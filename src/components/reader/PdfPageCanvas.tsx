import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  buildPageWordIndex,
  buildTextAnchor,
  extractSurroundingSentence,
  hitTestWord,
  normalizeDomSelectionRects,
  type IndexedWord,
  type PageWordIndex,
} from '../../engines/pdfWordIndex';
import { getPdfJs, renderPageToCanvas } from '../../services/pdfPipeline';
import type {
  Annotation,
  LabelMode,
  LabelSize,
  NormalizedRect,
  ReaderTheme,
  TextAnchor,
} from '../../types/models';
import { AnnotationOverlay } from './AnnotationOverlay';

export interface SelectionPayload {
  page: number;
  text: string;
  sentence: string;
  rects: NormalizedRect[];
  anchor?: TextAnchor;
  startIdx?: number;
  endIdx?: number;
  screenX: number;
  screenY: number;
}

interface PdfPageCanvasProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  cssWidth: number;
  maxCssHeight?: number;
  zoom: number;
  readerTheme: ReaderTheme;
  brightness: number;
  annotations: Annotation[];
  activeSelectionRects?: NormalizedRect[];
  repeatedWordsSet: Set<string>;
  markRepeatedWords: boolean;
  labelMode: LabelMode;
  labelSize: LabelSize;
  activeTappedAnnId: string | null;
  pulseWord: string | null;
  activeTasksRef: React.MutableRefObject<Map<number, RenderTask>>;
  onWordIndexReady?: (page: number, idx: PageWordIndex) => void;
  onSelectPayload: (payload: SelectionPayload) => void;
  onTapAnnotation: (ann: Annotation) => void;
  onClearSelection: () => void;
  onInteraction?: () => void;
}

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdf,
  pageNumber,
  cssWidth,
  maxCssHeight,
  zoom,
  readerTheme,
  brightness,
  annotations,
  activeSelectionRects = [],
  repeatedWordsSet,
  markRepeatedWords,
  labelMode,
  labelSize,
  activeTappedAnnId,
  pulseWord,
  activeTasksRef,
  onWordIndexReady,
  onSelectPayload,
  onTapAnnotation,
  onClearSelection,
  onInteraction,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const wordIndexRef = useRef<PageWordIndex | null>(null);

  const [dims, setDims] = useState<{ w: number; h: number }>(() => {
    const rawH = cssWidth * 1.41;
    const fitH = maxCssHeight ? Math.min(rawH, maxCssHeight) : rawH;
    const fitW = Math.min(cssWidth, fitH / 1.41);
    return {
      w: Math.max(1, Math.floor(fitW * zoom)),
      h: Math.max(1, Math.floor(fitH * zoom)),
    };
  });

  // Mobile / iPad (touch & Apple Pencil) long-press & double-tap tracking (Section 6.3 & 7.1)
  const lpTimerRef = useRef<number | null>(null);
  const lpOriginRef = useRef<{ x: number; y: number } | null>(null);
  const lastTouchTapRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const touchSelectedRef = useRef(false);
  const lastTouchSelectAtRef = useRef<number>(0);
  const [repeatedRects, setRepeatedRects] = useState<Array<{ rect: NormalizedRect; word: string }>>(
    []
  );

  useEffect(() => {
    let cancelled = false;

    const runRender = async () => {
      if (!canvasRef.current || !textLayerRef.current) return;
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;

        const { width, height, viewport } = await renderPageToCanvas(
          page,
          canvasRef.current,
          cssWidth,
          zoom,
          activeTasksRef.current,
          pageNumber,
          maxCssHeight
        );
        if (cancelled) return;
        const floorW = Math.floor(width);
        const floorH = Math.floor(height);
        setDims({ w: floorW, h: floorH });

        // Render PDF.js TextLayer cleanly over canvas
        const textLayerEl = textLayerRef.current;
        if (!textLayerEl) return;
        textLayerEl.innerHTML = '';
        textLayerEl.style.setProperty('--scale-factor', String(viewport.scale));
        textLayerEl.style.width = `${floorW}px`;
        textLayerEl.style.height = `${floorH}px`;

        const pdfjs = await getPdfJs();
        const textContent = await page.getTextContent();
        if (cancelled) return;

        // Build spans via PDF.js TextLayer if available, else direct Util.transform positioning
        const TextLayerCtor = (pdfjs as unknown as {
          TextLayer?: new (opts: {
            textContentSource: unknown;
            container: HTMLElement;
            viewport: unknown;
          }) => { render: () => Promise<void> };
        }).TextLayer;

        if (TextLayerCtor) {
          const tl = new TextLayerCtor({
            textContentSource: textContent,
            container: textLayerEl,
            viewport,
          });
          await tl.render();
        } else {
          for (const item of textContent.items) {
            if (!('str' in item) || !item.str) continue;
            const tx = pdfjs.Util.transform(viewport.transform, item.transform);
            const fontH = Math.hypot(tx[2], tx[3]) || 12;
            const span = document.createElement('span');
            span.textContent = item.str;
            span.style.left = `${tx[4]}px`;
            span.style.top = `${tx[5] - fontH}px`;
            span.style.fontSize = `${fontH}px`;
            span.style.fontFamily = 'sans-serif';
            textLayerEl.appendChild(span);
          }
        }

        if (cancelled) return;
        const rect = textLayerEl.getBoundingClientRect();
        const idx = buildPageWordIndex(pageNumber, textLayerEl, rect);
        wordIndexRef.current = idx;
        onWordIndexReady?.(pageNumber, idx);
      } catch {
        // cancelled or invalid page
      }
    };

    runRender();
    return () => {
      cancelled = true;
    };
  }, [pdf, pageNumber, cssWidth, maxCssHeight, zoom, activeTasksRef, onWordIndexReady]);

  // Compute repeated words overlay when enabled
  useEffect(() => {
    if (!markRepeatedWords || !wordIndexRef.current) {
      setRepeatedRects([]);
      return;
    }
    const annotatedWords = new Set(
      annotations.filter((a) => !a.deleted_at && a.text).map((a) => a.text!.toLowerCase())
    );
    const hits: Array<{ rect: NormalizedRect; word: string }> = [];
    for (const w of wordIndexRef.current.words) {
      const low = w.text.toLowerCase();
      if (repeatedWordsSet.has(low) && !annotatedWords.has(low)) {
        hits.push({ rect: w.rect, word: w.text });
      }
    }
    setRepeatedRects(hits.slice(0, 60));
  }, [markRepeatedWords, repeatedWordsSet, annotations, dims.w]);

  const emitWordSelection = (word: IndexedWord, clientX: number, clientY: number) => {
    const idxObj = wordIndexRef.current;
    const fullText = idxObj?.fullText || '';
    const sentence = extractSurroundingSentence(fullText, word.text, word.charStart);
    const anchor = buildTextAnchor(fullText, word);
    const wordIdx = idxObj ? idxObj.words.findIndex((w) => w.id === word.id) : -1;

    // Anchor floating menu directly above the exact word rect when available
    let sx = clientX;
    let sy = clientY;
    if (textLayerRef.current && word.rects[0]) {
      const box = textLayerRef.current.getBoundingClientRect();
      sx = box.left + (word.rects[0].x + word.rects[0].w / 2) * box.width;
      sy = box.top + word.rects[0].y * box.height;
    }

    // Clear any native iOS DOM selection so blue handles never fight custom selection
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }

    onSelectPayload({
      page: pageNumber,
      text: word.text,
      sentence,
      rects: word.rects,
      anchor,
      startIdx: wordIdx >= 0 ? wordIdx : undefined,
      endIdx: wordIdx >= 0 ? wordIdx : undefined,
      screenX: sx,
      screenY: sy,
    });
  };

  const handleDomSelection = (clientX: number, clientY: number) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !textLayerRef.current) return;
    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) return;
    const range = sel.getRangeAt(0);
    if (!textLayerRef.current.contains(range.commonAncestorContainer)) return;

    const pageRect = textLayerRef.current.getBoundingClientRect();
    const rects = normalizeDomSelectionRects(range, pageRect);
    if (rects.length === 0) return;

    const fullText = wordIndexRef.current?.fullText || text;
    const sentence = extractSurroundingSentence(fullText, text);
    const firstBox = range.getBoundingClientRect();

    onSelectPayload({
      page: pageNumber,
      text,
      sentence,
      rects,
      screenX: firstBox.left + firstBox.width / 2 || clientX,
      screenY: firstBox.top || clientY,
    });
  };

  const canvasClass =
    readerTheme === 'dark'
      ? 'reader-canvas-dark'
      : readerTheme === 'sepia'
        ? 'reader-canvas-sepia'
        : 'reader-canvas-paper';

  return (
    <div
      ref={containerRef}
      dir="ltr"
      className={`relative mx-auto rounded-[4px] overflow-hidden select-none ${
        readerTheme === 'dark' ? 'shadow-[0_6px_24px_rgba(0,0,0,0.45)]' : 'shadow-card'
      }`}
      style={{
        width: dims.w,
        height: dims.h,
        backgroundColor:
          readerTheme === 'dark'
            ? '#14100D'
            : readerTheme === 'sepia'
              ? '#F1E4C8'
              : '#FFFFFF',
        filter: brightness !== 100 ? `brightness(${brightness}%)` : undefined,
      }}
      onPointerDown={(e) => {
        onInteraction?.();
        lpOriginRef.current = { x: e.clientX, y: e.clientY };
        touchSelectedRef.current = false;
        if (lpTimerRef.current) clearTimeout(lpTimerRef.current);

        // Mobile/iPad long-press 340ms (<10px move) -> custom word selection (bypasses native iOS handles)
        const isTouchLike = e.pointerType === 'touch' || e.pointerType === 'pen';
        if (isTouchLike) {
          const cx = e.clientX;
          const cy = e.clientY;
          lpTimerRef.current = window.setTimeout(() => {
            if (!textLayerRef.current || !wordIndexRef.current) return;
            const r = textLayerRef.current.getBoundingClientRect();
            const nx = (cx - r.left) / r.width;
            const ny = (cy - r.top) / r.height;
            const hit = hitTestWord(wordIndexRef.current, nx, ny);
            if (hit) {
              touchSelectedRef.current = true;
              lastTouchSelectAtRef.current = Date.now();
              emitWordSelection(hit, cx, cy);
            }
          }, 340);
        }
      }}
      onPointerMove={(e) => {
        if (lpOriginRef.current && lpTimerRef.current) {
          const dist = Math.hypot(
            e.clientX - lpOriginRef.current.x,
            e.clientY - lpOriginRef.current.y
          );
          if (dist > 10) {
            clearTimeout(lpTimerRef.current);
            lpTimerRef.current = null;
          }
        }
      }}
      onPointerUp={(e) => {
        if (lpTimerRef.current) {
          clearTimeout(lpTimerRef.current);
          lpTimerRef.current = null;
        }
        const isTouchLike = e.pointerType === 'touch' || e.pointerType === 'pen';
        if (isTouchLike) {
          // Support clean double-tap word selection on mobile/iPad too
          const now = Date.now();
          const prevTap = lastTouchTapRef.current;
          const moved = lpOriginRef.current
            ? Math.hypot(e.clientX - lpOriginRef.current.x, e.clientY - lpOriginRef.current.y)
            : 0;
          if (
            !touchSelectedRef.current &&
            moved < 10 &&
            prevTap &&
            now - prevTap.time < 320 &&
            Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 28
          ) {
            lastTouchTapRef.current = null;
            if (textLayerRef.current && wordIndexRef.current) {
              const r = textLayerRef.current.getBoundingClientRect();
              const nx = (e.clientX - r.left) / r.width;
              const ny = (e.clientY - r.top) / r.height;
              const hit = hitTestWord(wordIndexRef.current, nx, ny);
              if (hit) {
                lastTouchSelectAtRef.current = Date.now();
                emitWordSelection(hit, e.clientX, e.clientY);
              }
            }
          } else if (moved < 10 && !touchSelectedRef.current) {
            lastTouchTapRef.current = { x: e.clientX, y: e.clientY, time: now };
          }
          return; // Never read native iOS DOM selection on touch/pen
        }

        setTimeout(() => {
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed) {
            handleDomSelection(e.clientX, e.clientY);
          }
        }, 10);
      }}
      onDoubleClick={(e) => {
        if (!textLayerRef.current || !wordIndexRef.current) return;
        const r = textLayerRef.current.getBoundingClientRect();
        const nx = (e.clientX - r.left) / r.width;
        const ny = (e.clientY - r.top) / r.height;
        const hit = hitTestWord(wordIndexRef.current, nx, ny);
        if (hit) {
          emitWordSelection(hit, e.clientX, e.clientY);
        } else {
          handleDomSelection(e.clientX, e.clientY);
        }
      }}
      onContextMenu={(e) => {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) {
          e.preventDefault();
          handleDomSelection(e.clientX, e.clientY);
          return;
        }
        if (textLayerRef.current && wordIndexRef.current) {
          const r = textLayerRef.current.getBoundingClientRect();
          const nx = (e.clientX - r.left) / r.width;
          const ny = (e.clientY - r.top) / r.height;
          const hit = hitTestWord(wordIndexRef.current, nx, ny);
          if (hit) {
            e.preventDefault();
            emitWordSelection(hit, e.clientX, e.clientY);
          }
        }
      }}
    >
      {/* Layer 1: PDF Canvas */}
      <canvas ref={canvasRef} dir="ltr" style={{ direction: 'ltr' }} className={`block ${canvasClass}`} />

      {/* Layer 2: Transparent Text Layer for selection */}
      <div
        ref={textLayerRef}
        dir="ltr"
        className="ghafaseh-text-layer z-10"
        onClick={(e) => {
          if (Date.now() - lastTouchSelectAtRef.current < 450) {
            e.stopPropagation();
            e.preventDefault();
            return;
          }
          onClearSelection();
        }}
      />

      {/* Layer 3: Warm Annotations & Ruby Glosses (outside invert filter!) */}
      <AnnotationOverlay
        annotations={annotations}
        repeatedRects={repeatedRects}
        activeSelectionRects={activeSelectionRects}
        pageWidth={dims.w}
        pageHeight={dims.h}
        labelMode={labelMode}
        labelSize={labelSize}
        readerTheme={readerTheme}
        activeTappedId={activeTappedAnnId}
        pulseWord={pulseWord}
        onTapAnnotation={onTapAnnotation}
      />
    </div>
  );
};
