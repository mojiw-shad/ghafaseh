import { describe, expect, it } from 'vitest';
import {
  buildSelectionRangeFromIndices,
  hitTestWord,
  type PageWordIndex,
} from '../src/engines/pdfWordIndex';

describe('pdfWordIndex (mobile edge word hit-testing & range expand)', () => {
  const sampleIndex: PageWordIndex = {
    page: 1,
    fullText: 'grab your security guy, and go, confidentiality guaranteed.',
    words: [
      {
        id: '1:0:0',
        text: 'go,',
        rect: { x: 0.56, y: 0.72, w: 0.06, h: 0.024 },
        rects: [{ x: 0.56, y: 0.72, w: 0.06, h: 0.024 }],
        itemIndex: 0,
        charStart: 28,
        charEnd: 31,
        lineY: 0.72,
      },
      {
        id: '1:0:1',
        text: 'confidentiality',
        rect: { x: 0.69, y: 0.72, w: 0.24, h: 0.024 },
        rects: [{ x: 0.69, y: 0.72, w: 0.24, h: 0.024 }],
        itemIndex: 1,
        charStart: 32,
        charEnd: 47,
        lineY: 0.72,
      },
    ],
  };

  it('hits right-edge word cleanly without grabbing text to its left', () => {
    const exactHit = hitTestWord(sampleIndex, 0.81, 0.732);
    expect(exactHit?.text).toBe('confidentiality');

    // Slight right/left edge tolerance still hits confidentiality, not go,
    const edgeHit = hitTestWord(sampleIndex, 0.945, 0.732);
    expect(edgeHit?.text).toBe('confidentiality');
  });

  it('expands selection across word indices cleanly', () => {
    const expanded = buildSelectionRangeFromIndices(sampleIndex, 0, 1);
    expect(expanded?.text).toBe('go, confidentiality');
    expect(expanded?.rects.length).toBe(1);
    expect(expanded?.rects[0].x).toBeCloseTo(0.56);
    expect(expanded?.rects[0].w).toBeCloseTo(0.37);
  });
});
