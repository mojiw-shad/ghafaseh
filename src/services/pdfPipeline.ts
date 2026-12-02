import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { db } from '../db/dexie';

type PdfJsModule = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJsModule> | null = null;

/**
 * Lazy-loads pdfjs-dist and configures bundled worker with isEvalSupported: false (Section 6.2 & 14.1).
 */
export async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;
      return mod;
    });
  }
  return pdfjsPromise;
}

export async function openPdfDocument(
  blob: Blob,
  password?: string
): Promise<PDFDocumentProxy> {
  const pdfjs = await getPdfJs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument({
    data,
    password,
    isEvalSupported: false,
    disableFontFace: false,
    useSystemFonts: false,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
  });
  return loadingTask.promise;
}

/**
 * Computes canvas scale fitting within maxCssWidth x maxCssHeight, capping DPR at 2 and total pixels at 4M (iOS memory safety, Section 6.2).
 */
export function computeSafeCanvasScale(
  page: PDFPageProxy,
  maxCssWidth: number,
  zoom = 1,
  maxCssHeight?: number
): { viewportScale: number; outputScale: number } {
  const unscaled = page.getViewport({ scale: 1 });
  const scaleW = maxCssWidth / Math.max(1, unscaled.width);
  const scaleH =
    maxCssHeight && maxCssHeight > 0
      ? maxCssHeight / Math.max(1, unscaled.height)
      : Number.POSITIVE_INFINITY;
  const fitScale = Math.min(scaleW, scaleH);
  const viewportScale = Math.max(0.2, fitScale * zoom);
  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

  const rawW = unscaled.width * viewportScale * dpr;
  const rawH = unscaled.height * viewportScale * dpr;
  const totalPixels = rawW * rawH;
  const maxPixels = 4_000_000;

  const pixelClamp = totalPixels > maxPixels ? Math.sqrt(maxPixels / totalPixels) : 1;
  return {
    viewportScale,
    outputScale: dpr * pixelClamp,
  };
}

/**
 * LRU cache of up to 8 rendered page canvases, releasing memory with canvas.width = 0 on eviction.
 */
export class PageCanvasLRU {
  private cache = new Map<string, HTMLCanvasElement>();
  private maxEntries: number;

  constructor(maxEntries = 8) {
    this.maxEntries = maxEntries;
  }

  get(key: string): HTMLCanvasElement | undefined {
    const val = this.cache.get(key);
    if (!val) return undefined;
    this.cache.delete(key);
    this.cache.set(key, val);
    return val;
  }

  set(key: string, canvas: HTMLCanvasElement): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) {
        const old = this.cache.get(oldestKey);
        if (old) {
          old.width = 0;
          old.height = 0;
        }
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, canvas);
  }

  clear(): void {
    for (const c of this.cache.values()) {
      c.width = 0;
      c.height = 0;
    }
    this.cache.clear();
  }
}

export async function renderPageToCanvas(
  page: PDFPageProxy,
  canvas: HTMLCanvasElement,
  cssWidth: number,
  zoom: number,
  activeTasks: Map<number, RenderTask>,
  pageNum: number,
  maxCssHeight?: number
): Promise<{ width: number; height: number; viewport: ReturnType<PDFPageProxy['getViewport']> }> {
  const existingTask = activeTasks.get(pageNum);
  if (existingTask) {
    existingTask.cancel();
    activeTasks.delete(pageNum);
  }

  const { viewportScale, outputScale } = computeSafeCanvasScale(page, cssWidth, zoom, maxCssHeight);
  const viewport = page.getViewport({ scale: viewportScale });

  canvas.dir = 'ltr';
  canvas.style.direction = 'ltr';
  canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
  canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.direction = 'ltr';

  const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;
  const task = page.render({
    canvasContext: ctx,
    viewport,
    transform,
  });
  activeTasks.set(pageNum, task);

  try {
    await task.promise;
  } finally {
    if (activeTasks.get(pageNum) === task) {
      activeTasks.delete(pageNum);
    }
  }

  return { width: Math.floor(viewport.width), height: Math.floor(viewport.height), viewport };
}

/**
 * Extracts text content from all pages in idle background chunks for full-book search & word counts.
 */
export async function indexBookTextInBackground(
  bookId: string,
  pdf: PDFDocumentProxy,
  onProgress?: (done: number, total: number) => void,
  shouldCancel?: () => boolean
): Promise<void> {
  const total = pdf.numPages;
  const existingCount = await db.pageText.where('bookId').equals(bookId).count();
  if (existingCount >= total) {
    onProgress?.(total, total);
    return;
  }

  for (let p = 1; p <= total; p++) {
    if (shouldCancel?.()) return;
    const id = `${bookId}:${p}`;
    const existing = await db.pageText.get(id);
    if (!existing) {
      try {
        const page = await pdf.getPage(p);
        const tc = await page.getTextContent();
        const text = tc.items
          .map((it) => ('str' in it ? it.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        const wordCount = text ? text.split(/\s+/).length : 0;
        await db.pageText.put({ id, bookId, page: p, text, wordCount });
      } catch {
        // ignore page error
      }
    }
    onProgress?.(p, total);
    // Yield to main thread so reading stays smooth
    if (p % 5 === 0) {
      await new Promise((r) => setTimeout(r, 12));
    }
  }
}
