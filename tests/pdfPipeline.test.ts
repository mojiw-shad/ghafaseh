import { describe, expect, it, vi } from 'vitest';
import type { PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { computeSafeCanvasScale, renderPageToCanvas } from '../src/services/pdfPipeline';

function mockPage(width: number, height: number): PDFPageProxy {
  return {
    getViewport: ({ scale }: { scale: number }) => ({
      width: width * scale,
      height: height * scale,
    }),
  } as unknown as PDFPageProxy;
}

describe('computeSafeCanvasScale', () => {
  it('fits a portrait A4 page strictly inside laptop height at zoom=1', () => {
    const page = mockPage(595, 842);
    const { viewportScale } = computeSafeCanvasScale(page, 1256, 1, 663);
    const fitted = page.getViewport({ scale: viewportScale });
    expect(fitted.height).toBeCloseTo(663, 4);
    expect(fitted.width).toBeCloseTo((595 / 842) * 663, 4);
    expect(fitted.width).toBeLessThanOrEqual(1256);
    expect(fitted.height).toBeLessThanOrEqual(663);
  });

  it('fits a portrait A4 page inside mobile width when width is limiting', () => {
    const page = mockPage(595, 842);
    const { viewportScale } = computeSafeCanvasScale(page, 374, 1, 795);
    const fitted = page.getViewport({ scale: viewportScale });
    expect(fitted.width).toBeCloseTo(374, 4);
    expect(fitted.height).toBeCloseTo((842 / 595) * 374, 4);
    expect(fitted.height).toBeLessThanOrEqual(795);
  });

  it('fits a landscape page within both maxCssWidth and maxCssHeight', () => {
    const page = mockPage(842, 595);
    const { viewportScale } = computeSafeCanvasScale(page, 600, 1, 663);
    const fitted = page.getViewport({ scale: viewportScale });
    expect(fitted.width).toBeCloseTo(600, 4);
    expect(fitted.height).toBeCloseTo((595 / 842) * 600, 4);
    expect(fitted.height).toBeLessThanOrEqual(663);
  });

  it('scales proportionally for zoom in (1.5x) and zoom out (0.75x)', () => {
    const page = mockPage(595, 842);
    const base = computeSafeCanvasScale(page, 1256, 1, 663);
    const zoomedIn = computeSafeCanvasScale(page, 1256, 1.5, 663);
    const zoomedOut = computeSafeCanvasScale(page, 1256, 0.75, 663);

    expect(zoomedIn.viewportScale).toBeCloseTo(base.viewportScale * 1.5, 6);
    expect(zoomedOut.viewportScale).toBeCloseTo(base.viewportScale * 0.75, 6);
  });

  it('clamps outputScale so rendered canvas stays within 4M pixels on extreme zoom', () => {
    const page = mockPage(595, 842);
    const { viewportScale, outputScale } = computeSafeCanvasScale(page, 1000, 4, 1000);
    const vp = page.getViewport({ scale: viewportScale });
    const pixels = vp.width * outputScale * (vp.height * outputScale);
    expect(pixels).toBeLessThanOrEqual(4_000_005);
  });

  it('forces LTR direction on canvas and 2D context even inside an RTL document', async () => {
    const prevDocDir = document.documentElement.dir;
    document.documentElement.dir = 'rtl';
    const canvas = document.createElement('canvas');
    const mockCtx = { direction: 'rtl' } as unknown as CanvasRenderingContext2D;
    const getCtxSpy = vi.spyOn(canvas, 'getContext').mockReturnValue(mockCtx);

    const page = {
      getViewport: ({ scale }: { scale: number }) => ({
        width: 595 * scale,
        height: 842 * scale,
      }),
      render: ({ canvasContext }: { canvasContext: CanvasRenderingContext2D }) => {
        expect(canvasContext.direction).toBe('ltr');
        return { promise: Promise.resolve(), cancel: () => {} };
      },
    } as unknown as PDFPageProxy;

    try {
      await renderPageToCanvas(page, canvas, 400, 1, new Map<number, RenderTask>(), 1, 600);
      expect(canvas.dir).toBe('ltr');
      expect(canvas.style.direction).toBe('ltr');
      expect(mockCtx.direction).toBe('ltr');
    } finally {
      getCtxSpy.mockRestore();
      document.documentElement.dir = prevDocDir;
    }
  });
});
