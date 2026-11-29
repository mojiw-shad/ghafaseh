import React from 'react';
import { Copy, Languages, StickyNote, Volume2 } from 'lucide-react';
import { useT } from '../../store/useAppStore';
import type { HighlightColor } from '../../types/models';

interface SelectionFloatingMenuProps {
  x: number;
  y: number;
  canTranslate: boolean;
  onTranslate: () => void;
  onHighlight: (color: HighlightColor) => void;
  onNote: () => void;
  onPronounce: () => void;
  onCopy: () => void;
}

const HL_DOTS: Array<{ color: HighlightColor; hex: string }> = [
  { color: 'yellow', hex: '#FFE08A' },
  { color: 'peach', hex: '#FFC2A2' },
  { color: 'green', hex: '#BFE0B8' },
  { color: 'blue', hex: '#B9D0E6' },
];

export const SelectionFloatingMenu: React.FC<SelectionFloatingMenuProps> = ({
  x,
  y,
  canTranslate,
  onTranslate,
  onHighlight,
  onNote,
  onPronounce,
  onCopy,
}) => {
  const { t } = useT();

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="fixed z-40 -translate-x-1/2 -translate-y-full bg-[#3B2A20] text-[#FBF4E6] rounded-xl px-2 py-1.5 shadow-float flex items-center gap-1 text-xs transition-opacity duration-120"
      style={{
        left: Math.min(window.innerWidth - 160, Math.max(160, x)),
        top: Math.max(64, y - 10),
      }}
      role="toolbar"
    >
      {canTranslate && (
        <button
          type="button"
          onClick={onTranslate}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary text-white font-semibold whitespace-nowrap min-h-[36px]"
        >
          <Languages className="w-3.5 h-3.5" />
          <span>{t.translate.translate}</span>
        </button>
      )}

      <div className="flex items-center gap-1 px-1.5 border-x border-white/15">
        {HL_DOTS.map((d) => (
          <button
            key={d.color}
            type="button"
            onClick={() => onHighlight(d.color)}
            className="w-5 h-5 rounded-full border border-white/40 hover:scale-110 transition-transform"
            style={{ backgroundColor: d.hex }}
            aria-label={`${t.translate.highlight} ${d.color}`}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={onNote}
        className="p-2 rounded-lg hover:bg-white/10"
        title={t.translate.note}
        aria-label={t.translate.note}
      >
        <StickyNote className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        onClick={onPronounce}
        className="p-2 rounded-lg hover:bg-white/10"
        title={t.translate.pronounce}
        aria-label={t.translate.pronounce}
      >
        <Volume2 className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        onClick={onCopy}
        className="p-2 rounded-lg hover:bg-white/10"
        title={t.translate.copy}
        aria-label={t.translate.copy}
      >
        <Copy className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
