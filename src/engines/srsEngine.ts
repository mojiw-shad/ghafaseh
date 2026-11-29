import type { Vocab } from '../types/models';
import { addDays, toLogicalDateKey } from '../utils/calendar';

export type SrsRating = 0 | 1 | 2 | 3; // 0=Again, 1=Hard, 2=Good, 3=Easy
export type VocabMasteryStatus = 'new' | 'learning' | 'mastered';

export interface SrsUpdateResult {
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_date: string;
  last_reviewed_at: number;
}

export function getVocabStatus(vocab: Pick<Vocab, 'reps' | 'interval_days'>): VocabMasteryStatus {
  if (vocab.reps === 0) return 'new';
  if (vocab.interval_days >= 21) return 'mastered';
  return 'learning';
}

function clampEase(ease: number): number {
  return Math.round(Math.min(3.0, Math.max(1.3, ease)) * 100) / 100;
}

/**
 * SM-2 Spaced Repetition calculation (Section 10.3).
 * @param fuzzFactor Optional deterministic number in [-1, 1] for +/-5% fuzz when interval > 7 days.
 */
export function calculateSrsNext(
  vocab: Pick<Vocab, 'ease' | 'interval_days' | 'reps' | 'lapses'>,
  rating: SrsRating,
  nowMs = Date.now(),
  dayStartHour = 0,
  fuzzFactor?: number
): SrsUpdateResult {
  let ease = vocab.ease || 2.5;
  let interval = vocab.interval_days || 0;
  let reps = vocab.reps || 0;
  let lapses = vocab.lapses || 0;

  if (rating === 0) {
    reps = 0;
    interval = 0;
    lapses += 1;
    ease = clampEase(ease - 0.2);
  } else if (rating === 1) {
    ease = clampEase(ease - 0.15);
    interval = Math.max(1, Math.round(Math.max(1, interval) * 1.2));
  } else if (rating === 2) {
    if (reps === 0) {
      interval = 1;
    } else if (reps === 1) {
      interval = 3;
    } else {
      interval = Math.max(1, Math.round(interval * ease));
    }
    reps += 1;
  } else {
    // rating === 3 (Easy)
    if (reps === 0) {
      interval = 4;
    } else {
      interval = Math.max(1, Math.round(Math.max(1, interval) * ease * 1.3));
    }
    reps += 1;
    ease = clampEase(ease + 0.15);
  }

  // +/-5% fuzz for intervals > 7 days so cards don't clump
  if (interval > 7) {
    const f = fuzzFactor !== undefined ? fuzzFactor : Math.random() * 2 - 1;
    interval = Math.max(1, Math.round(interval * (1 + f * 0.05)));
  }

  const todayKey = toLogicalDateKey(nowMs, dayStartHour);
  const due_date = interval === 0 ? todayKey : addDays(todayKey, interval);

  return {
    ease,
    interval_days: interval,
    reps,
    lapses,
    due_date,
    last_reviewed_at: nowMs,
  };
}

export function previewSrsIntervals(
  vocab: Pick<Vocab, 'ease' | 'interval_days' | 'reps' | 'lapses'>
): Record<SrsRating, number> {
  return {
    0: calculateSrsNext(vocab, 0, Date.now(), 0, 0).interval_days,
    1: calculateSrsNext(vocab, 1, Date.now(), 0, 0).interval_days,
    2: calculateSrsNext(vocab, 2, Date.now(), 0, 0).interval_days,
    3: calculateSrsNext(vocab, 3, Date.now(), 0, 0).interval_days,
  };
}
