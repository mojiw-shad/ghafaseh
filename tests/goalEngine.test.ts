import { describe, expect, it } from 'vitest';
import {
  computeMinDwellSeconds,
  computeResumedEndDate,
  evaluateDailyGoal,
  isBookCompleted,
} from '../src/engines/goalEngine';
import type { Book, DailyStat, Goal, PageRead } from '../src/types/models';
import { toLogicalDateKey } from '../src/utils/calendar';

const makeGoal = (overrides: Partial<Goal> = {}): Goal => ({
  id: 'g1',
  user_id: 'u1',
  book_id: 'b1',
  start_date: '2026-11-01',
  end_date: '2026-11-30',
  first_page: 1,
  last_page: 300,
  rest_weekdays: '[]',
  status: 'active',
  reminder_time: null,
  created_at: 1000,
  updated_at: 1000,
  deleted_at: null,
  ...overrides,
});

const makeBook = (overrides: Partial<Book> = {}): Book => ({
  id: 'b1',
  user_id: 'u1',
  shelf_id: null,
  title: 'Test Book',
  author: null,
  file_hash: 'abc',
  r2_key: null,
  size_bytes: 1000,
  page_count: 300,
  has_text_layer: 1,
  spine_color: '#8B4333',
  reading_dir: 'ltr',
  sort_order: 0,
  last_page: 1,
  status: 'reading',
  finished_at: null,
  created_at: 1000,
  updated_at: 1000,
  deleted_at: null,
  ...overrides,
});

describe('goalEngine (Section 8)', () => {
  it('computes minDwell correctly for 300 words and 0 words', () => {
    expect(computeMinDwellSeconds(0)).toBe(4);
    expect(computeMinDwellSeconds(300)).toBe(22.5);
  });

  it('freezes R0(today) during the day so target does not shrink mid-session', () => {
    const goal = makeGoal();
    const reads: PageRead[] = Array.from({ length: 5 }, (_, i) => ({
      user_id: 'u1',
      book_id: 'b1',
      page: i + 1,
      first_read_date: '2026-11-01',
      seconds: 30,
      updated_at: 2000,
    }));
    const ev = evaluateDailyGoal(goal, reads, '2026-11-01');
    expect(ev.r0Today).toBe(300);
    expect(ev.targetToday).toBe(10);
    expect(ev.todayProgress).toBe(5);
    expect(ev.remainingNow).toBe(295);
  });

  it('adapts smoothly after a missed day and suggests extension above 1.5x', () => {
    const goal = makeGoal({ start_date: '2026-11-01', end_date: '2026-11-03', last_page: 30 });
    // Initial target = 10/day. Day 1 missed. Day 2 has 2 days left -> 15/day (1.5x).
    const evDay2 = evaluateDailyGoal(goal, [], '2026-11-02');
    expect(evDay2.missedYesterday).toBe(true);
    expect(evDay2.targetToday).toBe(15);

    // Day 3 with 0 read -> 30/day (3x > 1.5x)
    const evDay3 = evaluateDailyGoal(goal, [], '2026-11-03');
    expect(evDay3.targetToday).toBe(30);
    expect(evDay3.suggestExtension).toBe(true);
  });

  it('handles rest days with target 0 and extra progress', () => {
    // 2026-11-06 is Friday -> specWeekday = 6
    const goal = makeGoal({ rest_weekdays: '[6]' });
    const ev = evaluateDailyGoal(goal, [], '2026-11-06');
    expect(ev.isRestDay).toBe(true);
    expect(ev.targetToday).toBe(0);
    expect(ev.goalMetToday).toBe(false);
  });

  it('handles overdue goals gracefully with a 7-day rolling target', () => {
    const goal = makeGoal({ start_date: '2026-11-01', end_date: '2026-11-10', last_page: 70 });
    const ev = evaluateDailyGoal(goal, [], '2026-11-15');
    expect(ev.isOverdue).toBe(true);
    expect(ev.targetToday).toBe(10); // ceil(70 / 7)
  });

  it('handles ahead of schedule detection', () => {
    const goal = makeGoal({ start_date: '2026-11-01', end_date: '2026-11-30', last_page: 300 });
    const reads: PageRead[] = Array.from({ length: 120 }, (_, i) => ({
      user_id: 'u1',
      book_id: 'b1',
      page: i + 1,
      first_read_date: '2026-11-01',
      seconds: 30,
      updated_at: 2000,
    }));
    const ev = evaluateDailyGoal(goal, reads, '2026-11-02');
    expect(ev.isAhead).toBe(true);
  });

  it('shifts end_date forward on resume after pause', () => {
    const pausedAt = new Date('2026-11-05T12:00:00Z').getTime();
    const goal = makeGoal({ status: 'paused', paused_at: pausedAt, end_date: '2026-11-30' });
    expect(computeResumedEndDate(goal, '2026-11-10')).toBe('2026-12-05');
  });

  it('respects dayStartHour boundary for night readers', () => {
    const lateNight = new Date(2026, 10, 10, 2, 30, 0).getTime(); // 02:30 AM Nov 10
    expect(toLogicalDateKey(lateNight, 0)).toBe('2026-11-10');
    expect(toLogicalDateKey(lateNight, 4)).toBe('2026-11-09');
  });

  it('marks book finished when last page read and >= 90% read', () => {
    const book = makeBook({ page_count: 10 });
    const reads: PageRead[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => ({
      user_id: 'u1',
      book_id: 'b1',
      page: p,
      first_read_date: '2026-11-01',
      seconds: 25,
      updated_at: 1000,
    }));
    expect(isBookCompleted(book, reads)).toBe(true);
    // Missing 2 pages out of 10 (80% < 90%) -> not finished
    expect(isBookCompleted(book, reads.slice(2))).toBe(false);
  });

  it('supports two-device union page counting without double counting', () => {
    const goal = makeGoal({ last_page: 20, end_date: '2026-11-02' });
    const reads: PageRead[] = [
      { user_id: 'u1', book_id: 'b1', page: 1, first_read_date: '2026-11-01', seconds: 30, updated_at: 10 },
      { user_id: 'u1', book_id: 'b1', page: 1, first_read_date: '2026-11-01', seconds: 45, updated_at: 20 },
    ];
    const stats: DailyStat[] = [];
    const ev = evaluateDailyGoal(goal, reads, '2026-11-01', stats);
    expect(ev.todayProgress).toBe(1);
  });
});
