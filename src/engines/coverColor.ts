/**
 * Spine dimensions, 12 curated warm colors, cover color extraction (Section 5.2 & 5.3),
 * and WCAG contrast selection.
 */

export const CURATED_SPINE_COLORS: readonly string[] = [
  '#8B4333', // Terracotta Rust
  '#3E6B5C', // Sage Forest
  '#3A526B', // Slate Indigo
  '#7D5E3C', // Warm Umber
  '#5A4972', // Plum Dusk
  '#A66E43', // Ochre Clay
  '#8C4042', // Oxblood Rose
  '#4A5357', // Charcoal Slate
  '#6E6338', // Olive Ochre
  '#9E4B32', // Sienna Brick
  '#43616E', // Deep Teal
  '#6D4C3D', // Espresso Walnut
];

export function hashBookId(bookId: string): number {
  let h = 2166136261;
  for (let i = 0; i < bookId.length; i++) {
    h ^= bookId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Section 5.2: w = clamp(22, 20 + pageCount * 0.09, 64)
 */
export function computeSpineWidth(pageCount: number): number {
  return Math.round(Math.min(64, Math.max(22, 20 + pageCount * 0.09)));
}

/**
 * Section 5.2: h = 150 + (hash(bookId) mod 5) * 8
 */
export function computeSpineHeight(bookId: string): number {
  return 150 + (hashBookId(bookId) % 5) * 8;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  const toHex = (v: number) => v.toString(16).padStart(2, '0');
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`.toUpperCase();
}

/**
 * Extracts warm muted dominant color from a 32x32 RGBA pixel buffer (Section 5.3).
 */
export function extractWarmColorFromPixels(
  pixels: Uint8ClampedArray,
  bookId: string
): string {
  const buckets = new Array(12).fill(0);
  const satSums = new Array(12).fill(0);
  const lightSums = new Array(12).fill(0);

  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3];
    if (a < 128) continue;
    const [h, s, l] = rgbToHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
    if (l > 92 || l < 8) continue; // Discard near-white and near-black
    const bucket = Math.floor(((h % 360) + 360) % 360 / 30);
    buckets[bucket] += 1;
    satSums[bucket] += s;
    lightSums[bucket] += l;
  }

  let bestBucket = -1;
  let bestCount = 0;
  for (let b = 0; b < 12; b++) {
    if (buckets[b] > bestCount) {
      bestCount = buckets[b];
      bestBucket = b;
    }
  }

  if (bestBucket === -1 || bestCount < 8) {
    return CURATED_SPINE_COLORS[hashBookId(bookId) % CURATED_SPINE_COLORS.length];
  }

  const hue = bestBucket * 30 + 15;
  const avgS = satSums[bestBucket] / bestCount;
  const avgL = lightSums[bestBucket] / bestCount;

  // Clamp to warm muted range: S in [25..60], L in [28..45]
  const clampedS = Math.min(60, Math.max(25, avgS));
  const clampedL = Math.min(45, Math.max(28, avgL));
  return hslToHex(hue, clampedS, clampedL);
}

/**
 * Chooses cream (#FBF4E6) or dark brown (#3B2A20) text for >= 4.5:1 contrast (Section 5.2).
 */
export function pickSpineTextColor(bgHex: string): '#FBF4E6' | '#3B2A20' {
  const hex = bgHex.replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const toLin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);

  const contrastCream = (0.91 + 0.05) / (lum + 0.05);
  const contrastBrown = (lum + 0.05) / (0.025 + 0.05);
  return contrastCream >= contrastBrown ? '#FBF4E6' : '#3B2A20';
}
