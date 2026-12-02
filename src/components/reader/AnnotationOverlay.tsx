import React from 'react';
import { StickyNote } from 'lucide-react';
import type { Annotation, LabelMode, LabelSize, NormalizedRect, ReaderTheme } from '../../types/models';

interface AnnotationOverlayProps {
  annotations: Annotation[];
  repeatedRects?: Array<{ rect: NormalizedRect; word: string }>;
  activeSelectionRects?: NormalizedRect[];
  pageWidth: number;
  pageHeight: number;
  labelMode: LabelMode;
  labelSize: LabelSize;
  readerTheme: ReaderTheme;
  activeTappedId: string | null;
  pulseWord?: string | null;
  onTapAnnotation: (ann: Annotation) => void;
}

const HIGHLIGHT_COLORS: Record<string, string> = {
  yellow: 'rgba(255, 224, 138, 0.42)',
  peach: 'rgba(255, 194, 162, 0.42)',
  green: 'rgba(191, 224, 184, 0.42)',
  blue: 'rgba(185, 208, 230, 0.42)',
};

function parseRects(rectsJson: string | null): NormalizedRect[] {
  if (!rectsJson) return [];
  try {
    const arr = JSON.parse(rectsJson);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export const AnnotationOverlay: React.FC<AnnotationOverlayProps> = ({
  annotations,
  repeatedRects = [],
  activeSelectionRects = [],
  pageWidth,
  pageHeight,
  labelMode,
  labelSize,
  readerTheme,
  activeTappedId,
  pulseWord,
  onTapAnnotation,
}) => {
  if (!pageWidth || !pageHeight) return null;

  const isDark = readerTheme === 'dark';
  const underlineColor = isDark ? 'rgba(255, 120, 120, 0.55)' : 'rgba(229, 72, 77, 0.38)';
  const labelColor = isDark ? '#F0A184' : '#A84327';
  const labelBg = isDark ? 'rgba(42, 31, 24, 0.92)' : 'rgba(255, 253, 247, 0.9)';
  const sizeMultiplier = labelSize === 'sm' ? 0.54 : labelSize === 'lg' ? 0.72 : 0.62;

  const translations = annotations.filter((a) => !a.deleted_at && a.kind === 'translation');
  const highlights = annotations.filter((a) => !a.deleted_at && a.kind === 'highlight');
  const notes = annotations.filter((a) => !a.deleted_at && a.kind === 'note');

  // Horizontal collision avoidance per line for ruby labels (Section 7.2)
  interface PositionedLabel {
    ann: Annotation;
    rect: NormalizedRect;
    leftPx: number;
    topPx: number;
    fontPx: number;
    text: string;
    collapsed: boolean;
  }

  const labels: PositionedLabel[] = [];
  const rawLabels = translations
    .map((ann) => {
      const rects = parseRects(ann.rects_json);
      if (rects.length === 0 || !ann.label_fa) return null;
      const first = rects[0];
      const lineH = Math.max(12, first.h * pageHeight);
      const fontPx = Math.max(9, Math.round(lineH * sizeMultiplier));
      const rawText = ann.label_fa.trim();
      const shortText = rawText.length > 14 ? `${rawText.slice(0, 13)}…` : rawText;
      return {
        ann,
        rect: first,
        centerX: (first.x + first.w / 2) * pageWidth,
        topPx: Math.max(2, first.y * pageHeight - fontPx - 2),
        fontPx,
        text: shortText,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => a.rect.y - b.rect.y || a.centerX - b.centerX);

  for (const item of rawLabels) {
    let shiftX = 0;
    let collapsed = false;
    const estWidth = Math.min(96, item.text.length * item.fontPx * 0.65 + 8);
    for (const prev of labels) {
      if (Math.abs(prev.topPx - item.topPx) < item.fontPx + 4) {
        const prevEstW = prev.collapsed ? 14 : Math.min(96, prev.text.length * prev.fontPx * 0.65 + 8);
        if (Math.abs(prev.leftPx - (item.centerX + shiftX)) < (prevEstW + estWidth) / 2) {
          shiftX += 4;
          if (Math.abs(prev.leftPx - (item.centerX + shiftX)) < (prevEstW + estWidth) / 2 - 4) {
            collapsed = true;
          }
        }
      }
    }
    labels.push({
      ann: item.ann,
      rect: item.rect,
      leftPx: item.centerX + shiftX,
      topPx: item.topPx,
      fontPx: item.fontPx,
      text: item.text,
      collapsed,
    });
  }

  return (
    <div
      className="absolute inset-0 pointer-events-none select-none z-20"
      style={{ width: pageWidth, height: pageHeight }}
    >
      {/* Active Custom Word Selection Highlight */}
      {activeSelectionRects.map((r, i) => (
        <div
          key={`sel-${i}`}
          className="absolute rounded-[3px] border border-accent/80"
          style={{
            left: r.x * pageWidth - 2,
            top: r.y * pageHeight - 1,
            width: r.w * pageWidth + 4,
            height: r.h * pageHeight + 2,
            backgroundColor: 'rgba(224, 163, 58, 0.36)',
          }}
        />
      ))}

      {/* Highlights */}
      {highlights.map((ann) =>
        parseRects(ann.rects_json).map((r, i) => (
          <div
            key={`${ann.id}-hl-${i}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onTapAnnotation(ann);
            }}
            className="absolute pointer-events-auto cursor-pointer rounded-[2px]"
            style={{
              left: r.x * pageWidth,
              top: r.y * pageHeight,
              width: r.w * pageWidth,
              height: r.h * pageHeight,
              backgroundColor: HIGHLIGHT_COLORS[ann.color || 'yellow'] || HIGHLIGHT_COLORS.yellow,
            }}
          />
        ))
      )}

      {/* Repeated words subtle underline (optional setting) */}
      {repeatedRects.map((item, idx) => (
        <div
          key={`rep-${idx}`}
          className="absolute"
          style={{
            left: item.rect.x * pageWidth,
            top: (item.rect.y + item.rect.h) * pageHeight + 1,
            width: item.rect.w * pageWidth,
            height: 1,
            backgroundColor: underlineColor,
            opacity: 0.55,
          }}
        />
      ))}

      {/* Translation Soft Red Underlines & Pulse */}
      {translations.map((ann) => {
        const rects = parseRects(ann.rects_json);
        const isSentence = (ann.text || '').trim().split(/\s+/).length > 6;
        const shouldPulse =
          Boolean(pulseWord) &&
          ann.text?.toLowerCase() === pulseWord?.toLowerCase();

        return rects.map((r, i) => (
          <div
            key={`${ann.id}-ul-${i}`}
            data-testid={`translation-ul-${ann.id}-${i}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onTapAnnotation(ann);
            }}
            className={`absolute pointer-events-auto cursor-pointer ${
              shouldPulse ? 'animate-word-pulse rounded-sm bg-accent/25' : ''
            }`}
            style={{
              left: r.x * pageWidth,
              top: r.y * pageHeight,
              width: r.w * pageWidth,
              height: r.h * pageHeight + 3,
            }}
          >
            <div
              className="absolute bottom-0 inset-x-0 animate-underline"
              style={{
                height: isSentence ? 0 : '1.5px',
                borderBottom: isSentence ? `1.5px dashed ${underlineColor}` : undefined,
                backgroundColor: isSentence ? undefined : underlineColor,
                borderRadius: '999px',
              }}
            />
          </div>
        ));
      })}

      {/* Persian Ruby Gloss Labels */}
      {labels.map((lbl) => {
        const isSentence = (lbl.ann.text || '').trim().split(/\s+/).length > 6;
        if (isSentence) return null;
        if (labelMode === 'underline') return null;
        if (labelMode === 'tap' && activeTappedId !== lbl.ann.id) return null;

        return (
          <button
            key={`${lbl.ann.id}-lbl`}
            type="button"
            dir="rtl"
            data-testid={`ruby-label-${lbl.ann.id}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onTapAnnotation(lbl.ann);
            }}
            className="absolute pointer-events-auto animate-ruby px-1 py-0 leading-tight rounded-[3px] font-medium whitespace-nowrap shadow-subtle"
            style={{
              left: lbl.leftPx,
              top: lbl.topPx,
              transform: 'translateX(-50%)',
              fontSize: `${lbl.fontPx}px`,
              lineHeight: 1.18,
              color: labelColor,
              backgroundColor: labelBg,
              fontFamily: 'Vazirmatn, sans-serif',
            }}
          >
            {lbl.collapsed ? '•' : lbl.text}
          </button>
        );
      })}

      {/* Note Margin Pins */}
      {notes.map((ann) => {
        const rects = parseRects(ann.rects_json);
        const yPx = rects[0] ? rects[0].y * pageHeight : 40;
        return (
          <button
            key={`${ann.id}-note`}
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onTapAnnotation(ann);
            }}
            className="absolute pointer-events-auto end-1.5 w-6 h-6 rounded-full bg-accent text-[#3B2A20] shadow-subtle flex items-center justify-center"
            style={{ top: yPx }}
            title={ann.note || ''}
          >
            <StickyNote className="w-3.5 h-3.5" />
          </button>
        );
      })}
    </div>
  );
};
