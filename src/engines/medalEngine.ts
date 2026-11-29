import type {
  Book,
  CalendarType,
  DailyStat,
  Goal,
  Medal,
  PageRead,
  ReviewLog,
  Vocab,
} from '../types/models';
import { addDays, diffDays, getMonthDates, getMonthKey, getSpecWeekday, getWeekDates, getWeekKey } from '../utils/calendar';
import { parseRestWeekdays } from './goalEngine';
import { getVocabStatus } from './srsEngine';

export interface MedalEvaluationState {
  userId: string;
  todayKey: string;
  calendar: CalendarType;
  weekStart: number;
  streakShieldEnabled: boolean;
  books: Book[];
  goals: Goal[];
  pageReads: PageRead[];
  dailyStats: DailyStat[];
  vocab: Vocab[];
  reviews: ReviewLog[];
  existingMedals: Medal[];
}

export interface StreakInfo {
  currentStreak: number;
  bestStreak: number;
  shieldsAvailable: number;
  shieldSavedToday: boolean;
  shieldSavedDates: string[];
  brokenPreviousStreak: number;
}

export function buildMedalId(
  kind: Medal['kind'],
  tier: string,
  periodKey: string,
  bookId: string
): string {
  return `${kind}:${tier}:${periodKey}:${bookId}`;
}

/**
 * Pure streak & streak-shield calculator (Section 9.4).
 */
export function computeStreak(
  state: Pick<
    MedalEvaluationState,
    'todayKey' | 'goals' | 'pageReads' | 'dailyStats' | 'streakShieldEnabled'
  >
): StreakInfo {
  const { todayKey, goals, pageReads, dailyStats, streakShieldEnabled } = state;
  const activeGoals = goals.filter((g) => !g.deleted_at && (g.status === 'active' || g.status === 'done'));

  // Determine all dates that have any activity or goal
  const allDates = new Set<string>();
  pageReads.forEach((pr) => allDates.add(pr.first_read_date));
  dailyStats.forEach((ds) => allDates.add(ds.date));
  if (allDates.size === 0) {
    return {
      currentStreak: 0,
      bestStreak: 0,
      shieldsAvailable: 0,
      shieldSavedToday: false,
      shieldSavedDates: [],
      brokenPreviousStreak: 0,
    };
  }

  const minDate = Array.from(allDates).sort()[0];
  const restDaysForDate = (dateKey: string): boolean => {
    const wd = getSpecWeekday(dateKey);
    const coveringGoals = activeGoals.filter(
      (g) => g.start_date <= dateKey && g.end_date >= dateKey
    );
    if (coveringGoals.length === 0) return false;
    return coveringGoals.every((g) => parseRestWeekdays(g.rest_weekdays).includes(wd));
  };

  const isPausedOnDate = (dateKey: string): boolean => {
    if (activeGoals.length === 0) return false;
    return activeGoals.some((g) => {
      if (g.status !== 'paused' || !g.paused_at) return false;
      const pKey = new Date(g.paused_at).toISOString().slice(0, 10);
      return dateKey >= pKey;
    });
  };

  const metActivityOnDate = (dateKey: string): boolean => {
    const statsOnDate = dailyStats.filter((ds) => ds.date === dateKey);
    if (statsOnDate.some((ds) => ds.goal_met === 1)) return true;
    // If user has no active goal covering this date, >= 1 effective page counts
    const hasGoalThatDay = activeGoals.some(
      (g) => g.start_date <= dateKey && g.end_date >= dateKey && g.status === 'active'
    );
    if (!hasGoalThatDay) {
      return pageReads.some((pr) => pr.first_read_date === dateKey);
    }
    return false;
  };

  const span = Math.min(1200, Math.max(0, diffDays(minDate, todayKey)) + 1);
  let streak = 0;
  let best = 0;
  let shields = 0;
  let consecutiveSinceShield = 0;
  let brokenPrev = 0;
  const shieldSavedDates: string[] = [];

  for (let i = 0; i < span; i++) {
    const d = addDays(minDate, i);
    if (restDaysForDate(d) || isPausedOnDate(d)) {
      // Rest days & paused days neither break nor add to streak
      continue;
    }

    if (metActivityOnDate(d)) {
      streak += 1;
      consecutiveSinceShield += 1;
      if (streak > best) best = streak;
      if (streakShieldEnabled && consecutiveSinceShield >= 7) {
        shields = Math.min(2, shields + 1);
        consecutiveSinceShield = 0;
      }
    } else if (d < todayKey) {
      // Missed past active day
      if (streakShieldEnabled && shields > 0 && streak > 0) {
        shields -= 1;
        shieldSavedDates.push(d);
      } else {
        if (streak > 0) brokenPrev = streak;
        streak = 0;
        consecutiveSinceShield = 0;
      }
    }
  }

  return {
    currentStreak: streak,
    bestStreak: Math.max(best, streak),
    shieldsAvailable: shields,
    shieldSavedToday: shieldSavedDates.includes(addDays(todayKey, -1)),
    shieldSavedDates,
    brokenPreviousStreak: streak === 0 ? brokenPrev : 0,
  };
}

/**
 * Pure, strictly idempotent medal evaluation engine (Section 9.1 - 9.3).
 * Never duplicates an existing medal ID and never revokes previously earned medals.
 */
export function evaluateMedals(state: MedalEvaluationState, nowMs = Date.now()): Medal[] {
  const existingSet = new Set(state.existingMedals.map((m) => m.id));
  const newMedals: Medal[] = [];

  const award = (
    kind: Medal['kind'],
    tier: string,
    periodKey: string,
    bookId: string,
    meta: Record<string, unknown> = {}
  ) => {
    const id = buildMedalId(kind, tier, periodKey, bookId);
    if (existingSet.has(id)) return;
    existingSet.add(id);
    newMedals.push({
      id,
      user_id: state.userId,
      kind,
      tier,
      period_key: periodKey,
      book_id: bookId === 'global' ? null : bookId,
      awarded_at: nowMs,
      meta_json: JSON.stringify(meta),
    });
  };

  // 1. Day medals (bronze): goal_met == 1 and target > 0
  for (const ds of state.dailyStats) {
    if (ds.goal_met === 1 && ds.target > 0) {
      award('day', 'bronze', ds.date, ds.book_id, {
        pages: ds.new_pages,
        target: ds.target,
      });
    }
  }

  // 2. Week & Month medals per book
  const activeGoals = state.goals.filter((g) => !g.deleted_at);
  for (const g of activeGoals) {
    const restSet = new Set(parseRestWeekdays(g.rest_weekdays));
    const bookStats = state.dailyStats.filter((ds) => ds.book_id === g.book_id);
    const metDates = new Set(bookStats.filter((ds) => ds.goal_met === 1).map((ds) => ds.date));

    // Evaluate weeks intersecting [g.start_date .. min(todayKey, g.end_date)]
    const endCap = state.todayKey < g.end_date ? state.todayKey : g.end_date;
    const seenWeeks = new Set<string>();
    const span = Math.min(400, Math.max(0, diffDays(g.start_date, endCap)) + 1);
    for (let i = 0; i < span; i++) {
      const d = addDays(g.start_date, i);
      const wk = getWeekKey(d, state.weekStart);
      if (seenWeeks.has(wk)) continue;
      seenWeeks.add(wk);

      const weekDays = getWeekDates(d, state.weekStart).filter(
        (wd) => wd >= g.start_date && wd <= g.end_date && !restSet.has(getSpecWeekday(wd))
      );
      if (weekDays.length === 0) continue;
      const metCount = weekDays.filter((wd) => metDates.has(wd)).length;
      const weekEnded = weekDays[weekDays.length - 1] < state.todayKey;

      if (metCount === weekDays.length) {
        award('week', 'gold', wk, g.book_id, { metCount, total: weekDays.length });
      } else if (weekEnded && metCount / weekDays.length >= 0.7) {
        award('week', 'silver', wk, g.book_id, { metCount, total: weekDays.length });
      }
    }

    // Evaluate months intersecting goal
    const seenMonths = new Set<string>();
    for (let i = 0; i < span; i++) {
      const d = addDays(g.start_date, i);
      const mk = getMonthKey(d, state.calendar);
      if (seenMonths.has(mk)) continue;
      seenMonths.add(mk);

      const monthDays = getMonthDates(d, state.calendar).filter(
        (md) => md >= g.start_date && md <= g.end_date && !restSet.has(getSpecWeekday(md))
      );
      if (monthDays.length === 0) continue;
      const metCount = monthDays.filter((md) => metDates.has(md)).length;
      const monthEnded = monthDays[monthDays.length - 1] < state.todayKey;

      if (metCount === monthDays.length) {
        award('month', 'gold', mk, g.book_id, { metCount, total: monthDays.length });
      } else if (monthEnded && metCount / monthDays.length >= 0.7) {
        award('month', 'silver', mk, g.book_id, { metCount, total: monthDays.length });
      }
    }
  }

  // 3. Book medals (custom per finished book)
  const finishedBooks = state.books.filter((b) => !b.deleted_at && b.status === 'finished');
  for (const b of finishedBooks) {
    const goal = activeGoals.find((g) => g.book_id === b.id);
    const finishDate = b.finished_at
      ? new Date(b.finished_at).toISOString().slice(0, 10)
      : state.todayKey;
    const startDate = goal?.start_date || new Date(b.created_at).toISOString().slice(0, 10);
    const daysTaken = Math.max(1, diffDays(startDate, finishDate) + 1);
    const ahead = Boolean(goal && finishDate < goal.end_date);
    let noMissed = false;
    if (goal) {
      const restSet = new Set(parseRestWeekdays(goal.rest_weekdays));
      const metSet = new Set(
        state.dailyStats
          .filter((ds) => ds.book_id === b.id && ds.goal_met === 1)
          .map((ds) => ds.date)
      );
      const activeSpan = Math.min(400, Math.max(0, diffDays(goal.start_date, finishDate)) + 1);
      noMissed = true;
      for (let i = 0; i < activeSpan; i++) {
        const d = addDays(goal.start_date, i);
        if (!restSet.has(getSpecWeekday(d)) && !metSet.has(d)) {
          noMissed = false;
          break;
        }
      }
    }
    award('book', 'custom', finishDate, b.id, {
      title: b.title,
      spineColor: b.spine_color || '#8B4333',
      daysTaken,
      aheadOfSchedule: ahead,
      noMissedDays: noMissed,
    });
  }

  // 4. Streak medals (7 levels)
  const streakInfo = computeStreak(state);
  const streakMilestones = [3, 7, 14, 30, 60, 100, 365];
  for (const m of streakMilestones) {
    if (streakInfo.bestStreak >= m) {
      award('streak', `s${m}`, `streak-${m}`, 'global', { days: m });
    }
  }

  // 5. Vocab medals (saved & mastered)
  const activeVocab = state.vocab.filter((v) => !v.deleted_at);
  const savedCount = activeVocab.length;
  const masteredCount = activeVocab.filter((v) => getVocabStatus(v) === 'mastered').length;

  const vocabSavedTiers: Array<[number, string]> = [
    [10, 'bronze'],
    [50, 'bronze'],
    [100, 'silver'],
    [250, 'silver'],
    [500, 'gold'],
    [1000, 'gold'],
  ];
  for (const [threshold, tier] of vocabSavedTiers) {
    if (savedCount >= threshold) {
      award('vocab', tier, `saved-${threshold}`, 'global', { count: threshold });
    }
  }

  const vocabMasteredTiers: Array<[number, string]> = [
    [50, 'bronze'],
    [200, 'silver'],
    [500, 'gold'],
  ];
  for (const [threshold, tier] of vocabMasteredTiers) {
    if (masteredCount >= threshold) {
      award('vocab', tier, `mastered-${threshold}`, 'global', { count: threshold });
    }
  }

  // 6. Volume medals (pages read & hours read)
  const uniquePagesCount = new Set(
    state.pageReads.map((pr) => `${pr.book_id}:${pr.page}`)
  ).size;
  const totalHours =
    state.pageReads.reduce((acc, pr) => acc + (pr.seconds || 0), 0) / 3600;

  const pageTiers: Array<[number, string]> = [
    [100, 'bronze'],
    [500, 'silver'],
    [1000, 'silver'],
    [5000, 'gold'],
  ];
  for (const [pages, tier] of pageTiers) {
    if (uniquePagesCount >= pages) {
      award('volume', tier, `pages-${pages}`, 'global', { pages });
    }
  }

  const hourTiers: Array<[number, string]> = [
    [10, 'bronze'],
    [50, 'silver'],
    [100, 'gold'],
  ];
  for (const [hours, tier] of hourTiers) {
    if (totalHours >= hours) {
      award('volume', tier, `hours-${hours}`, 'global', { hours });
    }
  }

  // 7. Special medals
  if (finishedBooks.length >= 1) {
    award('special', 'special', 'first-book', 'global', { label: 'firstBook' });
  }
  if (savedCount >= 1) {
    award('special', 'special', 'first-translation', 'global', { label: 'firstTranslation' });
  }
  if (state.reviews.length >= 1) {
    award('special', 'special', 'first-review', 'global', { label: 'firstReview' });
  }
  const bigBook = finishedBooks.find((b) => b.page_count >= 500);
  if (bigBook) {
    award('special', 'special', 'big-book-500', bigBook.id, {
      label: 'bigBook500',
      title: bigBook.title,
    });
  }

  return newMedals;
}
