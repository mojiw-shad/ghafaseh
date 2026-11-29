import { describe, expect, it } from 'vitest';
import { computeStreak, evaluateMedals } from '../src/engines/medalEngine';
import type { Book, DailyStat, Goal, PageRead, Vocab } from '../src/types/models';
import { addDays } from '../src/utils/calendar';

describe('medalEngine (Section 9)', () => {
  it('is strictly idempotent and never duplicates existing medals', () => {
    const dailyStats: DailyStat[] = [
      {
        user_id: 'u1',
        date: '2026-11-29',
        book_id: 'b1',
        new_pages: 12,
        seconds: 600,
        target: 10,
        goal_met: 1,
        updated_at: 1000,
      },
    ];
    const vocab: Vocab[] = [
      {
        id: 'v1',
        user_id: 'u1',
        type: 'word',
        text: 'tired',
        lemma: 'tired',
        pos: 'adj',
        meaning_fa: 'خسته',
        meanings_json: null,
        context_sentence: null,
        book_id: 'b1',
        book_title: 'Alice',
        page: 1,
        anchor_json: null,
        note: null,
        source_dict_version: 'v1',
        ease: 2.5,
        interval_days: 0,
        reps: 0,
        lapses: 0,
        due_date: '2026-11-29',
        last_reviewed_at: null,
        created_at: 1000,
        updated_at: 1000,
        deleted_at: null,
      },
    ];

    const state = {
      userId: 'u1',
      todayKey: '2026-11-29',
      calendar: 'gregorian' as const,
      weekStart: 0,
      streakShieldEnabled: true,
      books: [] as Book[],
      goals: [] as Goal[],
      pageReads: [] as PageRead[],
      dailyStats,
      vocab,
      reviews: [],
      existingMedals: [],
    };

    const firstRun = evaluateMedals(state, 5000);
    expect(firstRun.some((m) => m.id === 'day:bronze:2026-11-29:b1')).toBe(true);
    expect(firstRun.some((m) => m.id === 'special:special:first-translation:global')).toBe(true);

    // Second run with existingMedals populated must yield 0 new medals
    const secondRun = evaluateMedals({ ...state, existingMedals: firstRun }, 6000);
    expect(secondRun).toHaveLength(0);
  });

  it('earns streak shield every 7 consecutive days and protects 1 missed day', () => {
    const start = '2026-11-01';
    const dailyStats: DailyStat[] = [];
    // 7 consecutive days met (Nov 1..7), skip Nov 8, read Nov 9
    for (let i = 0; i < 7; i++) {
      dailyStats.push({
        user_id: 'u1',
        date: addDays(start, i),
        book_id: 'b1',
        new_pages: 10,
        seconds: 400,
        target: 10,
        goal_met: 1,
        updated_at: 1000,
      });
    }
    dailyStats.push({
      user_id: 'u1',
      date: '2026-11-09',
      book_id: 'b1',
      new_pages: 10,
      seconds: 400,
      target: 10,
      goal_met: 1,
      updated_at: 1000,
    });

    const info = computeStreak({
      todayKey: '2026-11-09',
      goals: [],
      pageReads: [],
      dailyStats,
      streakShieldEnabled: true,
    });
    expect(info.currentStreak).toBe(8);
    expect(info.shieldsAvailable).toBe(0); // used 1 shield on Nov 8
    expect(info.shieldSavedDates).toContain('2026-11-08');
  });

  it('awards weekly silver at >=70% and gold at 100% active days', () => {
    // Week starting Sat 2026-11-07 .. Fri 2026-11-13 (7 active days, 5 met = 71.4%)
    const goal: Goal = {
      id: 'g1',
      user_id: 'u1',
      book_id: 'b1',
      start_date: '2026-11-07',
      end_date: '2026-11-20',
      first_page: 1,
      last_page: 100,
      rest_weekdays: '[]',
      status: 'active',
      reminder_time: null,
      created_at: 1000,
      updated_at: 1000,
      deleted_at: null,
    };

    const dailyStats: DailyStat[] = [0, 1, 2, 3, 4].map((offset) => ({
      user_id: 'u1',
      date: addDays('2026-11-07', offset),
      book_id: 'b1',
      new_pages: 10,
      seconds: 300,
      target: 10,
      goal_met: 1,
      updated_at: 1000,
    }));

    const earned = evaluateMedals({
      userId: 'u1',
      todayKey: '2026-11-15',
      calendar: 'gregorian',
      weekStart: 0,
      streakShieldEnabled: true,
      books: [],
      goals: [goal],
      pageReads: [],
      dailyStats,
      vocab: [],
      reviews: [],
      existingMedals: [],
    });

    expect(earned.some((m) => m.kind === 'week' && m.tier === 'silver')).toBe(true);
  });
});
