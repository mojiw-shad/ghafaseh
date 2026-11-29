import type { Book, DailyStat, Goal, LocalPageTextRecord, PageRead } from '../types/models';
import { addDays, diffDays, getSpecWeekday } from '../utils/calendar';

export interface DailyGoalEvaluation {
  bookId: string;
  goalId: string;
  todayKey: string;
  isRestDay: boolean;
  isPaused: boolean;
  isOverdue: boolean;
  isAhead: boolean;
  daysLeft: number;
  totalRangePages: number;
  readTotalInRange: number;
  r0Today: number;
  remainingNow: number;
  targetToday: number;
  todayProgress: number;
  goalMetToday: boolean;
  extraPages: number;
  missedYesterday: boolean;
  suggestExtension: boolean;
  initialTarget: number;
  predictedEndDate: string | null;
}

export function parseRestWeekdays(raw: string): number[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((n) => typeof n === 'number') : [];
  } catch {
    return [];
  }
}

/**
 * Section 8.2: minDwell = max(4s, 0.25 * (wordCount / (200 / 60)))
 */
export function computeMinDwellSeconds(wordCount: number): number {
  if (!wordCount || wordCount <= 0) return 4;
  const expectedReadTime = wordCount / (200 / 60);
  return Math.max(4, Math.round(0.25 * expectedReadTime * 10) / 10);
}

/**
 * Counts active (non-rest) days in [fromDate .. toDate] inclusive.
 */
export function countActiveDays(
  fromDate: string,
  toDate: string,
  restWeekdays: number[]
): number {
  if (fromDate > toDate) return 0;
  const restSet = new Set(restWeekdays);
  const totalSpan = diffDays(fromDate, toDate) + 1;
  let active = 0;
  for (let i = 0; i < totalSpan; i++) {
    const d = addDays(fromDate, i);
    if (!restSet.has(getSpecWeekday(d))) active += 1;
  }
  return active;
}

/**
 * Pure adaptive daily goal engine (Section 8.3).
 */
export function evaluateDailyGoal(
  goal: Goal,
  pageReads: PageRead[],
  todayKey: string,
  dailyStats: DailyStat[] = []
): DailyGoalEvaluation {
  const restWeekdays = parseRestWeekdays(goal.rest_weekdays);
  const restSet = new Set(restWeekdays);
  const isRestDay = restSet.has(getSpecWeekday(todayKey));
  const isPaused = goal.status === 'paused';

  const first = Math.max(1, goal.first_page);
  const last = Math.max(first, goal.last_page);
  const totalRangePages = last - first + 1;

  const bookReads = pageReads.filter(
    (pr) => pr.book_id === goal.book_id && pr.page >= first && pr.page <= last
  );

  // R0(today): unread pages at start of today (excludes pages first read TODAY, so target stays frozen all day)
  const readBeforeToday = new Set(
    bookReads.filter((pr) => pr.first_read_date < todayKey).map((pr) => pr.page)
  );
  const readTodayPages = new Set(
    bookReads.filter((pr) => pr.first_read_date === todayKey).map((pr) => pr.page)
  );
  const readAllPages = new Set(bookReads.map((pr) => pr.page));

  const r0Today = Math.max(0, totalRangePages - readBeforeToday.size);
  const remainingNow = Math.max(0, totalRangePages - readAllPages.size);
  const todayProgress = readTodayPages.size;

  const isOverdue = todayKey > goal.end_date && remainingNow > 0 && goal.status === 'active';
  const daysLeft = isOverdue ? 7 : countActiveDays(todayKey, goal.end_date, restWeekdays);

  let targetToday = 0;
  if (!isPaused && goal.status === 'active' && !isRestDay && r0Today > 0) {
    const divisor = Math.max(1, daysLeft);
    targetToday = Math.ceil(r0Today / divisor);
  }

  const goalMetToday = targetToday > 0 && todayProgress >= targetToday;
  const extraPages = targetToday > 0 && todayProgress > targetToday ? todayProgress - targetToday : 0;

  // Initial daily target across full goal duration
  const initialActiveDays = Math.max(1, countActiveDays(goal.start_date, goal.end_date, restWeekdays));
  const initialTarget = Math.ceil(totalRangePages / initialActiveDays);

  // Check if yesterday was an active goal day with 0 pages read
  const yesterdayKey = addDays(todayKey, -1);
  let missedYesterday = false;
  if (
    goal.status === 'active' &&
    !isPaused &&
    yesterdayKey >= goal.start_date &&
    yesterdayKey <= goal.end_date &&
    !restSet.has(getSpecWeekday(yesterdayKey))
  ) {
    const readYesterday = bookReads.some((pr) => pr.first_read_date === yesterdayKey);
    const statYesterday = dailyStats.find(
      (s) => s.book_id === goal.book_id && s.date === yesterdayKey
    );
    if (!readYesterday && (!statYesterday || statYesterday.new_pages === 0)) {
      missedYesterday = true;
    }
  }

  const suggestExtension = missedYesterday && targetToday > initialTarget * 1.5;

  // Ahead of schedule check: remainingNow < idealRemainingAtToday
  const remainingActiveAfterToday = countActiveDays(
    addDays(todayKey, 1),
    goal.end_date,
    restWeekdays
  );
  const isAhead =
    !isOverdue &&
    remainingNow > 0 &&
    remainingNow <= remainingActiveAfterToday * initialTarget * 0.85;

  // Predict finish date based on recent reading rate
  let predictedEndDate: string | null = null;
  if (remainingNow === 0) {
    predictedEndDate = todayKey;
  } else {
    const recentDates = new Set(bookReads.map((pr) => pr.first_read_date));
    const avgPagesPerActiveDay =
      recentDates.size > 0 ? bookReads.length / recentDates.size : Math.max(1, targetToday);
    const activeDaysNeeded = Math.ceil(remainingNow / Math.max(1, avgPagesPerActiveDay));
    let cursor = todayKey;
    let counted = 0;
    for (let i = 0; i < 1500 && counted < activeDaysNeeded; i++) {
      if (!restSet.has(getSpecWeekday(cursor))) counted += 1;
      if (counted < activeDaysNeeded) cursor = addDays(cursor, 1);
    }
    predictedEndDate = cursor;
  }

  return {
    bookId: goal.book_id,
    goalId: goal.id,
    todayKey,
    isRestDay,
    isPaused,
    isOverdue,
    isAhead,
    daysLeft,
    totalRangePages,
    readTotalInRange: readAllPages.size,
    r0Today,
    remainingNow,
    targetToday,
    todayProgress,
    goalMetToday,
    extraPages,
    missedYesterday,
    suggestExtension,
    initialTarget,
    predictedEndDate,
  };
}

/**
 * Shifts goal end_date forward when resuming a paused goal (Section 8.3).
 */
export function computeResumedEndDate(goal: Goal, todayKey: string): string {
  if (!goal.paused_at) return goal.end_date;
  const pausedDateKey = new Date(goal.paused_at).toISOString().slice(0, 10);
  const pausedDays = Math.max(0, diffDays(pausedDateKey, todayKey));
  return addDays(goal.end_date, pausedDays);
}

/**
 * Section 8.5: Finished when last page of range is read AND >=90% of range is read.
 */
export function isBookCompleted(
  book: Book,
  pageReads: PageRead[],
  goal?: Goal | null
): boolean {
  if (book.status === 'finished') return true;
  const first = goal ? Math.max(1, goal.first_page) : 1;
  const last = goal ? Math.max(first, goal.last_page) : Math.max(1, book.page_count);
  const totalRange = last - first + 1;
  const readSet = new Set(
    pageReads
      .filter((pr) => pr.book_id === book.id && pr.page >= first && pr.page <= last)
      .map((pr) => pr.page)
  );
  return readSet.has(last) && readSet.size / totalRange >= 0.9;
}

/**
 * Computes average seconds per page (default 100s) and WPM from recent 20 read pages (Section 8.1).
 */
export function computeReadingPace(
  pageReads: PageRead[],
  pageTexts: LocalPageTextRecord[] = []
): { avgSecondsPerPage: number; wpm: number } {
  const recent = [...pageReads]
    .filter((pr) => pr.seconds > 2)
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 20);

  if (recent.length < 3) {
    return { avgSecondsPerPage: 100, wpm: 180 };
  }

  const totalSeconds = recent.reduce((acc, r) => acc + r.seconds, 0);
  const avgSecondsPerPage = Math.round(totalSeconds / recent.length);

  const textMap = new Map(pageTexts.map((pt) => [`${pt.bookId}:${pt.page}`, pt.wordCount]));
  let totalWords = 0;
  let wordsSeconds = 0;
  for (const r of recent) {
    const wc = textMap.get(`${r.book_id}:${r.page}`);
    if (wc && wc > 10) {
      totalWords += wc;
      wordsSeconds += r.seconds;
    }
  }
  const wpm = wordsSeconds > 0 ? Math.round((totalWords / wordsSeconds) * 60) : 180;
  return { avgSecondsPerPage, wpm };
}
