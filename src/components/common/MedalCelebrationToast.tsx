import React, { useEffect, useState } from 'react';
import { Award, X } from 'lucide-react';
import { playMedalChime, triggerHaptic } from '../../engines/soundEngine';
import { useAppStore, useT } from '../../store/useAppStore';
import type { Medal } from '../../types/models';
import { MedalBadgeSvg } from './MedalBadgeSvg';

const CONFETTI_COLORS = ['#C0502F', '#E0A33A', '#6E8B6F', '#A9714B', '#5B7C99'];

export const MedalCelebrationToast: React.FC = () => {
  const medalQueue = useAppStore((s) => s.medalQueue);
  const isReaderInteracting = useAppStore((s) => s.isReaderInteracting);
  const consumeNextMedalBatch = useAppStore((s) => s.consumeNextMedalBatch);
  const settings = useAppStore((s) => s.settings);
  const { t, interp } = useT();

  const [activeBatch, setActiveBatch] = useState<Medal[]>([]);

  useEffect(() => {
    if (medalQueue.length === 0 || isReaderInteracting || activeBatch.length > 0) return;
    const timer = setTimeout(() => {
      const batch = consumeNextMedalBatch();
      if (batch.length > 0) {
        setActiveBatch(batch);
        playMedalChime(settings.celebrationSound);
        triggerHaptic(settings.celebrationHaptics, 20);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [
    medalQueue.length,
    isReaderInteracting,
    activeBatch.length,
    consumeNextMedalBatch,
    settings.celebrationSound,
    settings.celebrationHaptics,
  ]);

  useEffect(() => {
    if (activeBatch.length === 0) return;
    const timer = setTimeout(() => setActiveBatch([]), 5500);
    return () => clearTimeout(timer);
  }, [activeBatch]);

  if (activeBatch.length === 0) return null;

  const first = activeBatch[0];
  let metaTitle = '';
  let spineColor = '#8B4333';
  try {
    const parsed = first.meta_json ? JSON.parse(first.meta_json) : {};
    if (parsed.title) metaTitle = parsed.title;
    if (parsed.spineColor) spineColor = parsed.spineColor;
  } catch {
    // ignore
  }

  return (
    <div
      className="fixed top-4 inset-x-0 z-50 flex justify-center px-4 pointer-events-none"
      aria-live="polite"
    >
      {/* Subtle warm confetti (<= 24 particles, <= 1.6s) */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {Array.from({ length: 24 }).map((_, i) => (
          <span
            key={i}
            className="absolute top-0 w-2 h-2 rounded-full animate-bounce"
            style={{
              left: `${(i * 4.1 + 3) % 96}%`,
              backgroundColor: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
              opacity: 0.75,
              animationDuration: `${0.9 + (i % 5) * 0.14}s`,
              transform: `translateY(${(i % 6) * 28}px)`,
            }}
          />
        ))}
      </div>

      <div
        onClick={() => setActiveBatch([])}
        className="pointer-events-auto cursor-pointer max-w-sm w-full bg-card border border-line rounded-card shadow-float p-4 flex items-center gap-3"
      >
        <MedalBadgeSvg
          kind={first.kind}
          tier={first.tier}
          spineColor={spineColor}
          label={metaTitle}
          size={56}
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-primary-text">
            <Award className="w-3.5 h-3.5" />
            <span>
              {activeBatch.length > 1
                ? interp(t.vault.newMedalsCount, { n: activeBatch.length })
                : t.vault.title}
            </span>
          </div>
          <p className="text-sm font-semibold text-ink truncate mt-0.5">
            {metaTitle || `${first.kind} · ${first.period_key}`}
          </p>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setActiveBatch([]);
          }}
          className="text-ink-3 hover:text-ink p-1"
          aria-label="Dismiss"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
