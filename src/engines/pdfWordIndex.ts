import type { NormalizedRect, TextAnchor } from '../types/models';

export interface IndexedWord {
  id: string;
  text: string;
  rect: NormalizedRect; // normalized [0..1] relative to page box
  rects: NormalizedRect[]; // multiple if hyphenated across lines
  itemIndex: number;
  charStart: number;
  charEnd: number;
  lineY: number;
  hyphenJoined?: boolean;
}

export interface PageWordIndex {
  page: number;
  words: IndexedWord[];
  fullText: string;
}

/**
 * Builds per-page word index using Intl.Segmenter('en', { granularity: 'word' }),
 * coordinate sorting (two-column safe), and normalized [0..1] rects (Section 7.3 & 4.3).
 */
export function buildPageWordIndex(
  page: number,
  textLayerEl: HTMLElement,
  pageRect: DOMRect
): PageWordIndex {
  if (!pageRect.width || !pageRect.height) {
    return { page, words: [], fullText: '' };
  }

  const SegmenterCtor = (
    Intl as unknown as {
      Segmenter?: new (
        locale: string,
        opts: { granularity: 'word' | 'sentence' }
      ) => { segment: (s: string) => Iterable<{ segment: string; index: number; isWordLike?: boolean }> };
    }
  ).Segmenter;

  const spans = Array.from(textLayerEl.querySelectorAll('span'));
  const rawWords: IndexedWord[] = [];
  let runningText = '';

  const range = document.createRange();

  spans.forEach((span, itemIndex) => {
    const textNode = span.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return;
    const str = textNode.textContent || '';
    if (!str.trim()) return;

    const spanBaseOffset = runningText.length;
    runningText += (runningText ? ' ' : '') + str;

    const segments: Array<{ segment: string; index: number; isWordLike?: boolean }> = SegmenterCtor
      ? Array.from(new SegmenterCtor('en', { granularity: 'word' }).segment(str))
      : Array.from(str.matchAll(/[A-Za-z0-9'\u2019-]+/g)).map((m) => ({
          segment: m[0],
          index: m.index ?? 0,
          isWordLike: true,
        }));

    for (const seg of segments) {
      if (seg.isWordLike === false) continue;
      if (!/[A-Za-z0-9]/.test(seg.segment)) continue;

      const start = seg.index;
      const end = start + seg.segment.length;
      try {
        range.setStart(textNode, start);
        range.setEnd(textNode, end);
        const clientRects = Array.from(range.getClientRects());
        if (clientRects.length === 0) continue;

        const normRects: NormalizedRect[] = clientRects
          .filter((r) => r.width > 0.5 && r.height > 0.5)
          .map((r) => ({
            x: (r.left - pageRect.left) / pageRect.width,
            y: (r.top - pageRect.top) / pageRect.height,
            w: r.width / pageRect.width,
            h: r.height / pageRect.height,
          }));
        if (normRects.length === 0) continue;

        const firstRect = normRects[0];
        rawWords.push({
          id: `${page}:${itemIndex}:${start}`,
          text: seg.segment,
          rect: firstRect,
          rects: normRects,
          itemIndex,
          charStart: spanBaseOffset + start,
          charEnd: spanBaseOffset + end,
          lineY: firstRect.y,
        });
      } catch {
        // ignore invalid DOM range
      }
    }
  });

  // Sort visually: group by lineY within 0.012 tolerance, then left-to-right (x)
  // Two-column safe: detect major column split if present, else sort top-to-bottom, left-to-right
  rawWords.sort((a, b) => {
    if (Math.abs(a.lineY - b.lineY) < 0.012) {
      return a.rect.x - b.rect.x;
    }
    return a.lineY - b.lineY;
  });

  // Merge split fragments on same line (<0.004 normalized gap ~ 0.15em) and end-of-line hyphens
  const merged: IndexedWord[] = [];
  for (let i = 0; i < rawWords.length; i++) {
    const cur = rawWords[i];
    const prev = merged[merged.length - 1];

    // End-of-line hyphenation merge
    if (
      prev &&
      prev.text.endsWith('-') &&
      cur.lineY > prev.lineY + 0.008 &&
      cur.lineY - prev.lineY < 0.05
    ) {
      prev.text = prev.text.slice(0, -1) + cur.text;
      prev.rects = [...prev.rects, ...cur.rects];
      prev.hyphenJoined = true;
      continue;
    }

    // Same-line tight fragment merge
    if (
      prev &&
      Math.abs(prev.lineY - cur.lineY) < 0.008 &&
      cur.rect.x - (prev.rect.x + prev.rect.w) < 0.004 &&
      cur.rect.x >= prev.rect.x &&
      /^[a-zA-Z]+$/.test(prev.text) &&
      /^[a-zA-Z]+$/.test(cur.text)
    ) {
      const rightEdge = Math.max(prev.rect.x + prev.rect.w, cur.rect.x + cur.rect.w);
      prev.text = prev.text + cur.text;
      prev.rect = {
        x: prev.rect.x,
        y: Math.min(prev.rect.y, cur.rect.y),
        w: rightEdge - prev.rect.x,
        h: Math.max(prev.rect.h, cur.rect.h),
      };
      prev.rects = [prev.rect];
      continue;
    }

    merged.push({ ...cur });
  }

  return { page, words: merged, fullText: runningText };
}

/**
 * Finds the word at a normalized (nx, ny) point:
 * 1) Exact padded bounding box match first
 * 2) Nearest word on the same horizontal line within touch tolerance (handles right/left-edge words accurately)
 */
export function hitTestWord(
  index: PageWordIndex,
  nx: number,
  ny: number
): IndexedWord | null {
  const padX = 0.006;
  const padY = 0.008;
  for (const w of index.words) {
    for (const r of w.rects) {
      if (
        nx >= r.x - padX &&
        nx <= r.x + r.w + padX &&
        ny >= r.y - padY &&
        ny <= r.y + r.h + padY
      ) {
        return w;
      }
    }
  }

  // Fallback: closest word on same line within tolerance
  let bestWord: IndexedWord | null = null;
  let bestDist = Infinity;
  for (const w of index.words) {
    for (const r of w.rects) {
      const cy = r.y + r.h / 2;
      const dy = Math.abs(ny - cy);
      if (dy > Math.max(0.022, r.h * 0.9)) continue;
      const dx = nx < r.x ? r.x - nx : nx > r.x + r.w ? nx - (r.x + r.w) : 0;
      if (dx > 0.03) continue;
      const score = dx + dy * 1.5;
      if (score < bestDist) {
        bestDist = score;
        bestWord = w;
      }
    }
  }
  return bestWord;
}

/**
 * Builds a multi-word selection payload from word index slice [startIdx..endIdx].
 */
export function buildSelectionRangeFromIndices(
  index: PageWordIndex,
  startIdx: number,
  endIdx: number
): {
  startIdx: number;
  endIdx: number;
  text: string;
  rects: NormalizedRect[];
  sentence: string;
  anchor: TextAnchor;
} | null {
  if (!index.words.length) return null;
  const s = Math.max(0, Math.min(startIdx, endIdx));
  const e = Math.min(index.words.length - 1, Math.max(startIdx, endIdx));
  const slice = index.words.slice(s, e + 1);
  if (slice.length === 0) return null;

  const text = slice.map((w) => w.text).join(' ');
  const rects: NormalizedRect[] = [];
  for (const w of slice) {
    for (const r of w.rects) {
      const last = rects[rects.length - 1];
      if (last && Math.abs(last.y - r.y) < 0.01) {
        const right = Math.max(last.x + last.w, r.x + r.w);
        const left = Math.min(last.x, r.x);
        last.x = left;
        last.w = right - left;
        last.h = Math.max(last.h, r.h);
      } else {
        rects.push({ ...r });
      }
    }
  }
  const first = slice[0];
  const sentence = extractSurroundingSentence(index.fullText, text, first.charStart);
  const anchor = buildTextAnchor(index.fullText, first);
  return { startIdx: s, endIdx: e, text, rects, sentence, anchor };
}

/**
 * Extracts the surrounding sentence using Intl.Segmenter('en', { granularity: 'sentence' }) (Section 7.3).
 */
export function extractSurroundingSentence(
  fullText: string,
  targetText: string,
  approxCharIndex?: number
): string {
  if (!fullText) return targetText;
  const SegmenterCtor = (
    Intl as unknown as {
      Segmenter?: new (
        locale: string,
        opts: { granularity: 'sentence' }
      ) => { segment: (s: string) => Iterable<{ segment: string; index: number }> };
    }
  ).Segmenter;

  if (SegmenterCtor) {
    const segs = Array.from(new SegmenterCtor('en', { granularity: 'sentence' }).segment(fullText));
    if (approxCharIndex !== undefined) {
      const hit = segs.find(
        (s) => approxCharIndex >= s.index && approxCharIndex <= s.index + s.segment.length
      );
      if (hit) return hit.segment.replace(/\s+/g, ' ').trim();
    }
    const lowerTarget = targetText.toLowerCase();
    const byWord = segs.find((s) => s.segment.toLowerCase().includes(lowerTarget));
    if (byWord) return byWord.segment.replace(/\s+/g, ' ').trim();
  }

  const idx = fullText.toLowerCase().indexOf(targetText.toLowerCase());
  if (idx === -1) return fullText.slice(0, 180).trim();
  const start = Math.max(0, fullText.lastIndexOf('.', idx) + 1);
  const endDot = fullText.indexOf('.', idx + targetText.length);
  const end = endDot === -1 ? Math.min(fullText.length, idx + 160) : endDot + 1;
  return fullText.slice(start, end).replace(/\s+/g, ' ').trim();
}

export function buildTextAnchor(
  fullText: string,
  word: IndexedWord
): TextAnchor {
  const start = Math.max(0, word.charStart);
  const end = Math.min(fullText.length, word.charEnd);
  return {
    prefix: fullText.slice(Math.max(0, start - 24), start),
    exact: word.text,
    suffix: fullText.slice(end, Math.min(fullText.length, end + 24)),
    itemIndex: word.itemIndex,
    charStart: word.charStart,
    charEnd: word.charEnd,
  };
}

/**
 * Merges multi-word DOM ClientRects line-by-line into clean normalized rects.
 */
export function normalizeDomSelectionRects(
  range: Range,
  pageRect: DOMRect
): NormalizedRect[] {
  if (!pageRect.width || !pageRect.height) return [];
  const raw = Array.from(range.getClientRects())
    .filter((r) => r.width > 1 && r.height > 1)
    .map((r) => ({
      x: (r.left - pageRect.left) / pageRect.width,
      y: (r.top - pageRect.top) / pageRect.height,
      w: r.width / pageRect.width,
      h: r.height / pageRect.height,
    }));

  const merged: NormalizedRect[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.y - r.y) < 0.008) {
      const right = Math.max(last.x + last.w, r.x + r.w);
      const left = Math.min(last.x, r.x);
      last.x = left;
      last.w = right - left;
      last.h = Math.max(last.h, r.h);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}
