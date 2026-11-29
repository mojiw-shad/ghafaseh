import React, { useEffect, useState } from 'react';
import type { BookFlipOrigin } from '../../store/useAppStore';

interface BookOpenAnimationProps {
  origin: BookFlipOrigin | null;
  onComplete: () => void;
}

export const BookOpenAnimation: React.FC<BookOpenAnimationProps> = ({
  origin,
  onComplete,
}) => {
  const [phase, setPhase] = useState<'start' | 'lift' | 'center' | 'open'>('start');
  const [simpleMode, setSimpleMode] = useState(false);

  useEffect(() => {
    if (!origin) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !origin.rect) {
      setSimpleMode(true);
      const t = setTimeout(onComplete, 200);
      return () => clearTimeout(t);
    }

    // Monitor FPS over first 10 frames; fall back to 200ms simple fade if < 40fps (Section 5.4)
    let frames = 0;
    const startTs = performance.now();
    let rafId = 0;
    const checkFps = () => {
      frames += 1;
      if (frames === 10) {
        const elapsed = performance.now() - startTs;
        const fps = (10 / Math.max(1, elapsed)) * 1000;
        if (fps < 40) {
          setSimpleMode(true);
        }
        return;
      }
      rafId = requestAnimationFrame(checkFps);
    };
    rafId = requestAnimationFrame(checkFps);

    const r1 = requestAnimationFrame(() => setPhase('lift'));
    const t1 = setTimeout(() => setPhase('center'), 220);
    const t2 = setTimeout(() => setPhase('open'), 520);
    const t3 = setTimeout(onComplete, 820);

    return () => {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(r1);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [origin, onComplete]);

  if (!origin) return null;

  if (simpleMode || !origin.rect) {
    return (
      <div
        className="fixed inset-0 z-50 bg-paper/90 flex items-center justify-center transition-opacity duration-200"
        aria-hidden="true"
      >
        <div
          className="w-44 h-64 rounded-card shadow-float transition-transform duration-200 scale-105"
          style={{ backgroundColor: origin.spineColor }}
        >
          {origin.coverUrl && (
            <img
              src={origin.coverUrl}
              alt=""
              className="w-full h-full object-cover rounded-card"
            />
          )}
        </div>
      </div>
    );
  }

  const r = origin.rect;
  const targetW = Math.min(340, window.innerWidth * 0.72);
  const targetH = Math.min(480, window.innerHeight * 0.68);
  const centerLeft = (window.innerWidth - targetW) / 2;
  const centerTop = (window.innerHeight - targetH) / 2;

  const isStart = phase === 'start';
  const isLift = phase === 'lift';

  return (
    <div
      className="fixed inset-0 z-50 pointer-events-none transition-colors duration-300"
      style={{
        backgroundColor: isStart ? 'rgba(59,42,32,0)' : 'rgba(59,42,32,0.45)',
        perspective: '1600px',
      }}
      aria-hidden="true"
    >
      <div
        className="fixed transition-all ease-out"
        style={{
          transitionDuration: isLift ? '220ms' : '300ms',
          left: isStart || isLift ? r.left : centerLeft,
          top: isStart || isLift ? (isLift ? r.top - 6 : r.top) : centerTop,
          width: isStart || isLift ? r.width : targetW,
          height: isStart || isLift ? r.height : targetH,
          transformStyle: 'preserve-3d',
          transform: isStart
            ? 'translate3d(0,0,0) scale(1)'
            : isLift
              ? 'translate3d(0,-6px,18px) scale(1.04)'
              : 'translate3d(0,0,0) scale(1)',
          opacity: phase === 'open' ? 0 : 1,
        }}
      >
        {/* Inside page preview */}
        <div className="absolute inset-0 bg-[#FFFBF3] rounded-r-lg shadow-float border border-line" />

        {/* Front cover swinging open */}
        <div
          className="absolute inset-0 rounded-lg shadow-float overflow-hidden transition-transform duration-300 ease-out"
          style={{
            backgroundColor: origin.spineColor,
            transformOrigin: 'left center',
            transform: phase === 'open' ? 'rotateY(-115deg)' : 'rotateY(0deg)',
          }}
        >
          {origin.coverUrl && (phase === 'center' || phase === 'open') && (
            <img
              src={origin.coverUrl}
              alt=""
              className="w-full h-full object-cover"
            />
          )}
        </div>
      </div>
    </div>
  );
};
