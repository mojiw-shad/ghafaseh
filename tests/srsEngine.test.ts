import { describe, expect, it } from 'vitest';
import { calculateSrsNext, getVocabStatus } from '../src/engines/srsEngine';

describe('srsEngine (Section 10.3)', () => {
  it('implements SM-2 intervals and ease clamping', () => {
    const base = { ease: 2.5, interval_days: 0, reps: 0, lapses: 0 };

    const g1 = calculateSrsNext(base, 2, Date.now(), 0, 0);
    expect(g1.interval_days).toBe(1);
    expect(g1.reps).toBe(1);

    const g2 = calculateSrsNext(g1, 2, Date.now(), 0, 0);
    expect(g2.interval_days).toBe(3);
    expect(g2.reps).toBe(2);

    const g3 = calculateSrsNext(g2, 2, Date.now(), 0, 0);
    expect(g3.interval_days).toBe(8); // round(3 * 2.5) = 8

    // Easy from fresh card -> 4 days and ease +0.15
    const e1 = calculateSrsNext(base, 3, Date.now(), 0, 0);
    expect(e1.interval_days).toBe(4);
    expect(e1.ease).toBe(2.65);

    // Again resets reps & increments lapses, clamping ease >= 1.3
    const a1 = calculateSrsNext({ ease: 1.35, interval_days: 10, reps: 4, lapses: 1 }, 0);
    expect(a1.reps).toBe(0);
    expect(a1.interval_days).toBe(0);
    expect(a1.lapses).toBe(2);
    expect(a1.ease).toBe(1.3);
  });

  it('classifies vocab mastery correctly at 21 days', () => {
    expect(getVocabStatus({ reps: 0, interval_days: 0 })).toBe('new');
    expect(getVocabStatus({ reps: 2, interval_days: 10 })).toBe('learning');
    expect(getVocabStatus({ reps: 4, interval_days: 21 })).toBe('mastered');
  });
});
