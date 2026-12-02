import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  List,
  Search,
  Settings2,
  StickyNote,
  Target,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  exportBookHighlightsCsv,
  exportBookHighlightsMarkdown,
  triggerDownload,
} from '../../db/backup';
import { db, enqueueOutbox, uuidv7 } from '../../db/dexie';
import { downloadBookPdfFromR2, uploadBookPdfToR2 } from '../../db/sync';
import { extractWarmColorFromPixels } from '../../engines/coverColor';
import {
  fetchOnlineLookup,
  lookupText,
  translateSentenceFree,
  type LookupResult,
  type SentenceLookupResult,
} from '../../engines/dictionaryEngine';
import {
  computeMinDwellSeconds,
  evaluateDailyGoal,
  isBookCompleted,
} from '../../engines/goalEngine';
import { evaluateMedals } from '../../engines/medalEngine';
import {
  buildSelectionRangeFromIndices,
  type PageWordIndex,
} from '../../engines/pdfWordIndex';
import { playPageTurnSound, triggerHaptic } from '../../engines/soundEngine';
import {
  indexBookTextInBackground,
  openPdfDocument,
} from '../../services/pdfPipeline';
import { speakEnglishWord } from '../../services/ttsService';
import { useAppStore, useT } from '../../store/useAppStore';
import type {
  Annotation,
  Book,
  DailyStat,
  HighlightColor,
  PageRead,
  Vocab,
  VocabUsage,
} from '../../types/models';
import { formatReadableDate } from '../../utils/calendar';
import { GoalSetupSheet } from './GoalSetupSheet';
import { PdfPageCanvas, type SelectionPayload } from './PdfPageCanvas';
import { SelectionFloatingMenu } from './SelectionFloatingMenu';
import { TranslationCard } from './TranslationCard';

interface TocItem {
  title: string;
  page: number;
}

const EMPTY_ANNOTATIONS: Annotation[] = [];

interface ReaderViewProps {
  isAnimatingOpen?: boolean;
}

export const ReaderView: React.FC<ReaderViewProps> = ({ isAnimatingOpen = false }) => {
  const openBookId = useAppStore((s) => s.openBookId);
  const readerTargetPage = useAppStore((s) => s.readerTargetPage);
  const readerHighlightWord = useAppStore((s) => s.readerHighlightWord);
  const closeReader = useAppStore((s) => s.closeReader);
  const userId = useAppStore((s) => s.userId);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const showToast = useAppStore((s) => s.showToast);
  const enqueueMedals = useAppStore((s) => s.enqueueMedals);
  const setReaderInteracting = useAppStore((s) => s.setReaderInteracting);
  const { t, lang, isRtl, fmt, interp, todayKey } = useT();

  const book = useLiveQuery(
    () => (openBookId ? db.books.get(openBookId) : undefined),
    [openBookId]
  );
  const coverRec = useLiveQuery(
    () => (openBookId ? db.covers.get(openBookId) : undefined),
    [openBookId]
  );
  const activeGoal = useLiveQuery(
    () =>
      openBookId
        ? db.goals
            .where('book_id')
            .equals(openBookId)
            .filter((g) => !g.deleted_at && (g.status === 'active' || g.status === 'paused'))
            .first()
        : undefined,
    [openBookId]
  );
  const pageReads = useLiveQuery(
    () => (userId ? db.page_reads.where('user_id').equals(userId).toArray() : []),
    [userId],
    []
  );
  const dailyStats = useLiveQuery(
    () => (userId ? db.daily_stats.where('user_id').equals(userId).toArray() : []),
    [userId],
    []
  );
  const annotations = useLiveQuery(
    () =>
      openBookId
        ? db.annotations
            .where('book_id')
            .equals(openBookId)
            .filter((a) => !a.deleted_at)
            .toArray()
        : [],
    [openBookId],
    []
  );
  const userVocab = useLiveQuery(
    () =>
      userId
        ? db.vocab
            .where('user_id')
            .equals(userId)
            .filter((v) => !v.deleted_at)
            .toArray()
        : [],
    [userId],
    []
  );

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [downloadingCloud, setDownloadingCloud] = useState(false);
  const [missingFilePrompt, setMissingFilePrompt] = useState(false);
  const [pwPrompt, setPwPrompt] = useState(false);
  const [pwInput, setPwInput] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [jumpReturnPage, setJumpReturnPage] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [flipDirection, setFlipDirection] = useState<'next' | 'prev' | null>(null);
  const [dragDx, setDragDx] = useState(0);
  const [isDraggingPage, setIsDraggingPage] = useState(false);
  const attachInputRef = useRef<HTMLInputElement>(null);

  // Toolbars & panels
  const [showToolbar, setShowToolbar] = useState(true);
  const [showPill, setShowPill] = useState(true);
  const [pillExpanded, setPillExpanded] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'toc' | 'bookmarks' | 'highlights' | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [goalSheetOpen, setGoalSheetOpen] = useState(false);
  const [manualRangeOpen, setManualRangeOpen] = useState(false);
  const [manualFrom, setManualFrom] = useState(1);
  const [manualTo, setManualTo] = useState(1);
  const [finishCelebration, setFinishCelebration] = useState<{
    days: number;
    pages: number;
  } | null>(null);

  // Search & TOC state
  const [toc, setToc] = useState<TocItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [indexProgress, setIndexProgress] = useState<{ done: number; total: number } | null>(null);

  // Selection & translation state
  const [selection, setSelection] = useState<SelectionPayload | null>(null);
  const [activeCard, setActiveCard] = useState<{
    annotation: Annotation;
    lookup: LookupResult | null;
    sentenceResult: SentenceLookupResult | null;
  } | null>(null);
  const [activeTappedAnnId, setActiveTappedAnnId] = useState<string | null>(null);
  const [noteEditor, setNoteEditor] = useState<{
    existing?: Annotation;
    payload?: SelectionPayload;
    text: string;
  } | null>(null);

  const stageRef = useRef<HTMLElement>(null);
  const activeTasksRef = useRef<Map<number, RenderTask>>(new Map());
  const wordIndicesRef = useRef<Map<number, PageWordIndex>>(new Map());
  const lastTurnTimeRef = useRef<number>(Date.now());
  const lastActivityRef = useRef<number>(Date.now());
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastSwipeAtRef = useRef<number>(0);
  const activeAnnTapSeqRef = useRef<number>(0);
  const [stageSize, setStageSize] = useState({
    w: typeof window !== 'undefined' ? window.innerWidth : 1024,
    h: typeof window !== 'undefined' ? Math.max(300, window.innerHeight - 3) : 765,
  });
  const viewportWidth = stageSize.w;

  // Measure actual <main> stage dimensions via ResizeObserver
  const hasBook = Boolean(book);
  useEffect(() => {
    const el = stageRef.current;
    const measure = () => {
      if (el) {
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (w > 0 && h > 0) {
          setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
          return;
        }
      }
      const fw = window.innerWidth;
      const fh = Math.max(300, window.innerHeight - 3);
      setStageSize((prev) => (prev.w === fw && prev.h === fh ? prev : { w: fw, h: fh }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(measure) : null;
    if (ro && el) ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [hasBook]);

  const isSpread =
    settings.readerLayout === 'spread' ||
    (settings.readerLayout === 'auto' && viewportWidth >= 900);

  const twoPagesVisible = Boolean(
    pdf && isSpread && currentPage > 1 && currentPage + 1 <= pdf.numPages
  );

  const PAGE_NUMBER_RESERVE_H = 30; // h-6 (24px) + mt-1.5 (6px)
  const { pageMaxWidth, pageMaxHeight } = useMemo(() => {
    const isSm = stageSize.w >= 640;
    const padX = isSm ? 24 : 16; // px-2 sm:px-3
    const padY = isSm ? 20 : 12; // py-1.5 sm:py-2.5
    const gapX = twoPagesVisible ? 16 : 0; // gap-4
    const availW = Math.max(200, Math.min(1440, stageSize.w - padX));
    const maxW = twoPagesVisible
      ? Math.max(160, Math.floor((availW - gapX) / 2))
      : Math.max(200, Math.floor(availW));
    const maxH = Math.max(180, Math.floor(stageSize.h - padY - PAGE_NUMBER_RESERVE_H - 4));
    return { pageMaxWidth: maxW, pageMaxHeight: maxH };
  }, [stageSize.w, stageSize.h, twoPagesVisible]);

  // Open PDF document
  useEffect(() => {
    if (!book) return;
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    setLoadError(null);
    setMissingFilePrompt(false);
    setDownloadingCloud(false);
    setZoom(1);
    setCurrentPage(readerTargetPage || book.last_page || 1);

    const load = async (password?: string) => {
      try {
        let fileRec = await db.files.get(book.id);
        if (!fileRec && userId !== 'local' && navigator.onLine) {
          setDownloadingCloud(true);
          try {
            const blob = await downloadBookPdfFromR2(book.id);
            fileRec = { bookId: book.id, blob, updatedAt: Date.now() };
          } catch {
            fileRec = undefined;
          } finally {
            if (!cancelled) setDownloadingCloud(false);
          }
        }
        if (!fileRec) {
          if (!cancelled) setMissingFilePrompt(true);
          return;
        }
        const doc = await openPdfDocument(fileRec.blob, password);
        if (cancelled) {
          await doc.destroy();
          return;
        }
        loadedDoc = doc;
        setPdf(doc);
        setPwPrompt(false);

        // Ensure cover thumbnail exists on secondary devices
        const existingCover = await db.covers.get(book.id);
        if (!existingCover) {
          try {
            const p1 = await doc.getPage(1);
            const vpBase = p1.getViewport({ scale: 1 });
            const sc = Math.min(1.5, 600 / Math.max(vpBase.width, vpBase.height));
            const vp = p1.getViewport({ scale: sc });
            const c = document.createElement('canvas');
            c.dir = 'ltr';
            c.style.direction = 'ltr';
            c.width = Math.max(1, Math.floor(vp.width));
            c.height = Math.max(1, Math.floor(vp.height));
            const cCtx = c.getContext('2d');
            if (cCtx) {
              cCtx.direction = 'ltr';
              await p1.render({ canvasContext: cCtx, viewport: vp }).promise;
              const dataUrl = c.toDataURL('image/webp', 0.82);
              const sCan = document.createElement('canvas');
              sCan.width = 32;
              sCan.height = 32;
              const sCtx = sCan.getContext('2d');
              let domColor = book.spine_color || '#8B4333';
              if (sCtx) {
                sCtx.drawImage(c, 0, 0, 32, 32);
                domColor = extractWarmColorFromPixels(
                  sCtx.getImageData(0, 0, 32, 32).data,
                  book.id
                );
              }
              await db.covers.put({ bookId: book.id, dataUrl, dominantColor: domColor });
              c.width = 0;
              sCan.width = 0;
            }
          } catch {
            // ignore cover fallback error
          }
        }

        // Load TOC
        try {
          const outline = await doc.getOutline();
          if (outline && !cancelled) {
            const items: TocItem[] = [];
            for (const item of outline.slice(0, 60)) {
              let pageNum = 1;
              try {
                if (typeof item.dest === 'string') {
                  const dest = await doc.getDestination(item.dest);
                  if (dest?.[0]) pageNum = (await doc.getPageIndex(dest[0])) + 1;
                } else if (Array.isArray(item.dest) && item.dest[0]) {
                  pageNum = (await doc.getPageIndex(item.dest[0])) + 1;
                }
              } catch {
                // default page 1
              }
              items.push({ title: item.title, page: pageNum });
            }
            setToc(items);
          }
        } catch {
          // ignore TOC error
        }

        // Background text indexing
        indexBookTextInBackground(
          book.id,
          doc,
          (done, total) => {
            if (!cancelled) setIndexProgress({ done, total });
          },
          () => cancelled
        );
      } catch (err: unknown) {
        if (cancelled) return;
        const e = err as { name?: string };
        if (e?.name === 'PasswordException') {
          setPwPrompt(true);
        } else {
          setLoadError(t.shelf.corruptPdf);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
      activeTasksRef.current.forEach((task) => task.cancel());
      activeTasksRef.current.clear();
      loadedDoc?.destroy();
      setPdf(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id]);

  // Auto-hide top toolbar after 3s & daily pill after 3.5s
  useEffect(() => {
    if (!showToolbar) return;
    const tmr = setTimeout(() => setShowToolbar(false), 3000);
    return () => clearTimeout(tmr);
  }, [showToolbar, currentPage, zoom]);

  useEffect(() => {
    if (!showPill) return;
    const tmr = setTimeout(() => setShowPill(false), 3500);
    return () => clearTimeout(tmr);
  }, [showPill]);

  // Save last_page debounced + on visibilitychange/pagehide (Section 6.7)
  useEffect(() => {
    if (!book) return;
    const savePos = () => {
      if (book.last_page !== currentPage) {
        const updated: Book = {
          ...book,
          last_page: currentPage,
          status: book.status === 'new' && currentPage > 1 ? 'reading' : book.status,
          updated_at: Date.now(),
        };
        db.books.put(updated).catch(() => {});
        enqueueOutbox('books', book.id, 'upsert', updated).catch(() => {});
      }
    };
    const timer = setTimeout(savePos, 1000);
    const onHide = () => savePos();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [book, currentPage]);

  // Evaluate daily goal
  const goalEval = useMemo(() => {
    if (!activeGoal) return null;
    return evaluateDailyGoal(activeGoal, pageReads, todayKey, dailyStats);
  }, [activeGoal, pageReads, todayKey, dailyStats]);

  // Helper: Run idempotent medal evaluation and enqueue new medals
  const runMedalEvaluation = useCallback(async () => {
    const [allBooks, allGoals, allReads, allStats, allVocab, allReviews, existingMedals] =
      await Promise.all([
        db.books.where('user_id').equals(userId).toArray(),
        db.goals.where('user_id').equals(userId).toArray(),
        db.page_reads.where('user_id').equals(userId).toArray(),
        db.daily_stats.where('user_id').equals(userId).toArray(),
        db.vocab.where('user_id').equals(userId).toArray(),
        db.reviews.where('user_id').equals(userId).toArray(),
        db.medals.where('user_id').equals(userId).toArray(),
      ]);

    const earned = evaluateMedals({
      userId,
      todayKey,
      calendar: settings.calendar,
      weekStart: settings.weekStart,
      streakShieldEnabled: settings.streakShieldEnabled,
      books: allBooks,
      goals: allGoals,
      pageReads: allReads,
      dailyStats: allStats,
      vocab: allVocab,
      reviews: allReviews,
      existingMedals,
    });

    if (earned.length > 0) {
      await db.medals.bulkPut(earned);
      for (const m of earned) {
        await enqueueOutbox('medals', m.id, 'union', m);
      }
      enqueueMedals(earned);
    }
  }, [userId, todayKey, settings.calendar, settings.weekStart, settings.streakShieldEnabled, enqueueMedals]);

  // Page-read dwell tracker (Section 8.2) — batches DB writes every 15s (immediate on first read & flush on hide/unmount)
  useEffect(() => {
    if (!book || !pdf) return;
    const pagesToTrack =
      isSpread && currentPage > 1 && currentPage + 1 <= pdf.numPages
        ? [currentPage, currentPage + 1]
        : [currentPage];

    let elapsedActiveSec = 0;
    const pendingSecByPage = new Map<number, number>();
    const minDwellCache = new Map<number, number>();
    const markedPages = new Set<number>();
    let flushing = false;

    const flushDwell = async () => {
      if (flushing || pendingSecByPage.size === 0) return;
      flushing = true;
      const entries = Array.from(pendingSecByPage.entries());
      pendingSecByPage.clear();

      try {
        for (const [p, addSec] of entries) {
          if (addSec <= 0) continue;
          const key = `${userId}:${book.id}:${p}`;
          const existing = await db.page_reads.get(key);
          const now = Date.now();
          const isFirstRead = !existing;
          const nextRec: PageRead = {
            id: key,
            user_id: userId,
            book_id: book.id,
            page: p,
            first_read_date: existing?.first_read_date || todayKey,
            seconds: (existing?.seconds || 0) + addSec,
            updated_at: now,
          };
          await db.page_reads.put(nextRec);
          await enqueueOutbox('page_reads', key, 'union', nextRec);

          const statKey = `${userId}:${todayKey}:${book.id}`;
          const existingStat = await db.daily_stats.get(statKey);
          const target = goalEval?.targetToday ?? 0;
          const newPagesCount = (existingStat?.new_pages || 0) + (isFirstRead ? 1 : 0);
          const wasMet = (existingStat?.goal_met || 0) === 1;
          const nowMet = target > 0 && newPagesCount >= target ? 1 : 0;

          const statRec: DailyStat = {
            id: statKey,
            user_id: userId,
            date: todayKey,
            book_id: book.id,
            new_pages: newPagesCount,
            seconds: (existingStat?.seconds || 0) + addSec,
            target,
            goal_met: Math.max(existingStat?.goal_met || 0, nowMet),
            updated_at: now,
          };
          await db.daily_stats.put(statRec);
          await enqueueOutbox('daily_stats', statKey, 'upsert', statRec);

          if (isFirstRead) {
            if (!wasMet && nowMet === 1) {
              triggerHaptic(settings.celebrationHaptics, 20);
              showToast({ message: t.reader.goalCompletedToast });
            }

            // Check book completion (Section 8.5)
            const allBookReads = await db.page_reads.where('book_id').equals(book.id).toArray();
            if (book.status !== 'finished' && isBookCompleted(book, allBookReads, activeGoal)) {
              const finishedBook: Book = {
                ...book,
                status: 'finished',
                finished_at: now,
                updated_at: now,
              };
              await db.books.put(finishedBook);
              await enqueueOutbox('books', book.id, 'upsert', finishedBook);
              const daysTaken = Math.max(
                1,
                Math.ceil((now - book.created_at) / 86400000)
              );
              setFinishCelebration({ days: daysTaken, pages: book.page_count });
            }

            await runMedalEvaluation();
          }
        }
      } finally {
        flushing = false;
      }
    };

    const interval = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const idleSec = (Date.now() - lastActivityRef.current) / 1000;
      if (idleSec > 90) return; // Pause after 90s inactivity

      // Rapid flip protection: if user flipped < 1.5s ago, do not count yet
      if (Date.now() - lastTurnTimeRef.current < 1500) return;

      elapsedActiveSec += 1;
      let shouldFlushNow = false;

      for (const p of pagesToTrack) {
        let minDwell = minDwellCache.get(p);
        if (minDwell === undefined) {
          const pt = await db.pageText.get(`${book.id}:${p}`);
          minDwell = computeMinDwellSeconds(pt?.wordCount ?? 0);
          minDwellCache.set(p, minDwell);
        }
        if (elapsedActiveSec < minDwell) continue;

        const prevPending = pendingSecByPage.get(p) || 0;
        pendingSecByPage.set(p, prevPending + 1);

        if (!markedPages.has(p)) {
          markedPages.add(p);
          shouldFlushNow = true;
        }
      }

      if (shouldFlushNow || elapsedActiveSec % 15 === 0) {
        await flushDwell();
      }
    }, 1000);

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        void flushDwell();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      void flushDwell();
    };
  }, [
    book,
    pdf,
    currentPage,
    isSpread,
    userId,
    todayKey,
    goalEval?.targetToday,
    activeGoal,
    settings.celebrationHaptics,
    showToast,
    t.reader.goalCompletedToast,
    runMedalEvaluation,
  ]);

  const markActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  const goToPage = useCallback(
    (target: number, isLargeJump = false) => {
      if (!pdf) return;
      const clamped = Math.max(1, Math.min(pdf.numPages, target));
      if (clamped === currentPage) return;

      if (isLargeJump && Math.abs(clamped - currentPage) >= 5) {
        setJumpReturnPage(currentPage);
      }

      setFlipDirection(clamped > currentPage ? 'next' : 'prev');
      setTimeout(() => setFlipDirection(null), 380);

      lastTurnTimeRef.current = Date.now();
      markActivity();
      setSelection(null);
      setActiveCard(null);
      setReaderInteracting(false);
      setCurrentPage(clamped);
      playPageTurnSound(settings.pageTurnSound);
    },
    [pdf, currentPage, markActivity, setReaderInteracting, settings.pageTurnSound]
  );

  const stepPage = useCallback(
    (deltaSign: 1 | -1) => {
      const step = isSpread && currentPage > 1 ? 2 : 1;
      // Normalize spread alignment to even-odd pairs after cover page 1
      if (isSpread && deltaSign === 1 && currentPage === 1) {
        goToPage(2);
      } else if (isSpread && deltaSign === -1 && currentPage === 2) {
        goToPage(1);
      } else {
        goToPage(currentPage + deltaSign * step);
      }
    },
    [isSpread, currentPage, goToPage]
  );

  // Translation handler (Section 7 & 10.1 lemma deduplication)
  const executeTranslate = useCallback(
    async (payload: SelectionPayload, forceOnline = false) => {
      if (!book) return;
      markActivity();
      if (book.has_text_layer === 0) {
        showToast({ message: t.reader.scannedWarning });
        return;
      }

      const words = payload.text.trim().split(/\s+/).filter(Boolean);
      const isSentence = words.length > 6;

      let lookup: LookupResult | null = null;
      let sentenceRes: SentenceLookupResult | null = null;
      let labelFa = '';

      if (isSentence) {
        sentenceRes = await translateSentenceFree(payload.text, {
          onlineFallbackEnabled: settings.onlineFallbackEnabled || forceOnline,
        });
        labelFa = sentenceRes.translatedFa || sentenceRes.keywords.map((k) => k.meaning).slice(0, 3).join(' ');
      } else {
        lookup = await lookupText(payload.text, payload.sentence, {
          onlineFallbackEnabled: settings.onlineFallbackEnabled || forceOnline,
        });
        labelFa = lookup.primaryMeaning;
      }

      const now = Date.now();
      const annId = uuidv7();
      let vocabId: string | null = null;

      // Save to Vocab Book if meaning found & autoSaveVocab enabled (with lemma deduplication!)
      if (labelFa && settings.autoSaveVocab) {
        const lemmaKey = (lookup?.lemma || payload.text).toLowerCase();
        const existingVocab = await db.vocab
          .where('[user_id+lemma]')
          .equals([userId, lemmaKey])
          .filter((v) => !v.deleted_at)
          .first();

        const usage: VocabUsage = {
          book_id: book.id,
          book_title: book.title,
          page: payload.page,
          context_sentence: payload.sentence,
          saved_at: now,
        };

        if (existingVocab) {
          vocabId = existingVocab.id;
          let usages: VocabUsage[] = [];
          try {
            usages = existingVocab.usages_json ? JSON.parse(existingVocab.usages_json) : [];
          } catch {
            usages = [];
          }
          const alreadyAtPage = usages.some(
            (u) => u.book_id === book.id && u.page === payload.page
          );
          if (!alreadyAtPage) usages.push(usage);

          const updatedVocab: Vocab = {
            ...existingVocab,
            usages_json: JSON.stringify(usages),
            updated_at: now,
          };
          await db.vocab.put(updatedVocab);
          await enqueueOutbox('vocab', vocabId, 'upsert', updatedVocab);
        } else {
          vocabId = uuidv7();
          const newVocab: Vocab = {
            id: vocabId,
            user_id: userId,
            type: isSentence ? 'sentence' : words.length > 1 ? 'phrase' : 'word',
            text: payload.text,
            lemma: lemmaKey,
            pos: lookup?.matchedPos || null,
            ipa: lookup?.ipa || null,
            meaning_fa: labelFa,
            meanings_json: lookup ? JSON.stringify(lookup.posMeanings) : null,
            context_sentence: payload.sentence,
            book_id: book.id,
            book_title: book.title,
            page: payload.page,
            anchor_json: payload.anchor ? JSON.stringify(payload.anchor) : null,
            usages_json: JSON.stringify([usage]),
            note: null,
            source_dict_version: lookup?.dictVersion || null,
            ease: 2.5,
            interval_days: 0,
            reps: 0,
            lapses: 0,
            due_date: todayKey,
            last_reviewed_at: null,
            created_at: now,
            updated_at: now,
            deleted_at: null,
          };
          await db.vocab.put(newVocab);
          await enqueueOutbox('vocab', vocabId, 'upsert', newVocab);
        }
      }

      const ann: Annotation = {
        id: annId,
        user_id: userId,
        book_id: book.id,
        page: payload.page,
        kind: 'translation',
        rects_json: JSON.stringify(payload.rects),
        text: payload.text,
        label_fa: labelFa || null,
        vocab_id: vocabId,
        color: null,
        note: payload.sentence,
        anchor_json: payload.anchor ? JSON.stringify(payload.anchor) : null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      await db.annotations.put(ann);
      await enqueueOutbox('annotations', annId, 'upsert', ann);

      triggerHaptic(settings.celebrationHaptics, 12);
      setSelection(null);
      setActiveTappedAnnId(annId);
      setActiveCard({ annotation: ann, lookup, sentenceResult: sentenceRes });
      setReaderInteracting(false);
      await runMedalEvaluation();
    },
    [
      book,
      markActivity,
      showToast,
      t.reader.scannedWarning,
      settings.onlineFallbackEnabled,
      settings.autoSaveVocab,
      settings.celebrationHaptics,
      userId,
      todayKey,
      setReaderInteracting,
      runMedalEvaluation,
    ]
  );

  // Keyboard shortcuts (Section 6.3)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const dir = book?.reading_dir || 'ltr';

      if (e.key === 'Escape') {
        setSelection(null);
        setActiveCard(null);
        setDrawerTab(null);
        setSearchOpen(false);
        setDisplayOpen(false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key.toLowerCase() === 't' && selection) {
        e.preventDefault();
        executeTranslate(selection);
      } else if (e.key === 'ArrowRight') {
        stepPage(dir === 'ltr' ? 1 : -1);
      } else if (e.key === 'ArrowLeft') {
        stepPage(dir === 'ltr' ? -1 : 1);
      } else if (e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        stepPage(1);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        stepPage(-1);
      } else if (e.key === 'Home') {
        goToPage(1, true);
      } else if (e.key === 'End' && pdf) {
        goToPage(pdf.numPages, true);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [book?.reading_dir, selection, executeTranslate, stepPage, goToPage, pdf]);

  // Search results from db.pageText
  const searchResults = useLiveQuery(async () => {
    if (!openBookId || !searchQuery.trim()) return [];
    const q = searchQuery.trim().toLowerCase();
    const pages = await db.pageText.where('bookId').equals(openBookId).toArray();
    const hits: Array<{ page: number; snippet: string }> = [];
    for (const pt of pages.sort((a, b) => a.page - b.page)) {
      const idx = pt.text.toLowerCase().indexOf(q);
      if (idx !== -1) {
        const start = Math.max(0, idx - 35);
        const end = Math.min(pt.text.length, idx + q.length + 45);
        hits.push({ page: pt.page, snippet: pt.text.slice(start, end) });
        if (hits.length >= 40) break;
      }
    }
    return hits;
  }, [openBookId, searchQuery], []);

  const repeatedWordsSet = useMemo(
    () => new Set(userVocab.map((v) => (v.lemma || v.text).toLowerCase())),
    [userVocab]
  );

  const bookmarks = useMemo(
    () => annotations.filter((a) => a.kind === 'bookmark').sort((a, b) => a.page - b.page),
    [annotations]
  );
  const isCurrentBookmarked = bookmarks.some((b) => b.page === currentPage);

  const toggleBookmark = async () => {
    if (!book) return;
    const existing = bookmarks.find((b) => b.page === currentPage);
    if (existing) {
      const del = { ...existing, deleted_at: Date.now(), updated_at: Date.now() };
      await db.annotations.put(del);
      await enqueueOutbox('annotations', existing.id, 'upsert', del);
    } else {
      const now = Date.now();
      const bm: Annotation = {
        id: uuidv7(),
        user_id: userId,
        book_id: book.id,
        page: currentPage,
        kind: 'bookmark',
        rects_json: null,
        text: `${t.reader.bookmarksTab} · ${currentPage}`,
        label_fa: null,
        vocab_id: null,
        color: null,
        note: null,
        anchor_json: null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      await db.annotations.put(bm);
      await enqueueOutbox('annotations', bm.id, 'upsert', bm);
    }
  };

  const handleTapAnnotation = async (ann: Annotation) => {
    markActivity();
    if (ann.kind === 'note') {
      setNoteEditor({ existing: ann, text: ann.note || '' });
      return;
    }
    if (ann.kind === 'highlight') {
      setNoteEditor({ existing: ann, text: ann.note || '' });
      return;
    }
    if (ann.kind === 'translation') {
      if (activeTappedAnnId === ann.id && activeCard?.annotation.id === ann.id) {
        activeAnnTapSeqRef.current += 1;
        setActiveCard(null);
        setActiveTappedAnnId(null);
        return;
      }
      const seq = ++activeAnnTapSeqRef.current;
      setActiveTappedAnnId(ann.id);
      setSelection(null);
      setActiveCard({ annotation: ann, lookup: null, sentenceResult: null });
      const words = (ann.text || '').trim().split(/\s+/);
      if (words.length > 6) {
        const sRes = await translateSentenceFree(ann.text || '', {
          onlineFallbackEnabled: settings.onlineFallbackEnabled,
        });
        if (activeAnnTapSeqRef.current === seq) {
          setActiveCard({ annotation: ann, lookup: null, sentenceResult: sRes });
        }
      } else {
        const lookup = await lookupText(ann.text || '', ann.note || '', {
          onlineFallbackEnabled: settings.onlineFallbackEnabled,
        });
        if (activeAnnTapSeqRef.current === seq) {
          setActiveCard({ annotation: ann, lookup, sentenceResult: null });
        }
      }
    }
  };

  const readerBg =
    settings.readerTheme === 'dark'
      ? '#1E1611'
      : settings.readerTheme === 'sepia'
        ? '#E8D8BC'
        : '#FBF4E6';

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, Annotation[]>();
    for (const a of annotations) {
      const list = map.get(a.page);
      if (list) list.push(a);
      else map.set(a.page, [a]);
    }
    return map;
  }, [annotations]);

  const chromeSurfaceClass =
    settings.readerTheme === 'dark'
      ? 'bg-[#2A1F18] text-[#F1E6D0] border-[#4A392D]'
      : settings.readerTheme === 'sepia'
        ? 'bg-[#EFE1C6] text-[#3B2A20] border-[#D1BC97]'
        : 'bg-card text-ink border-line';
  const chromeHoverClass =
    settings.readerTheme === 'dark' ? 'hover:bg-[#3A2B22]' : 'hover:bg-paper-2';
  const chromeMutedTextClass =
    settings.readerTheme === 'dark' ? 'text-[#CDBBA0]' : 'text-ink-2';

  // Sync html/body/#root background, color-scheme, height & theme-color meta without body overflow:hidden
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const root = document.getElementById('root');
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');

    const prevHtmlBg = html.style.backgroundColor;
    const prevHtmlScheme = html.style.colorScheme;
    const prevHtmlH = html.style.height;
    const prevBodyBg = body.style.backgroundColor;
    const prevBodyBgImg = body.style.backgroundImage;
    const prevBodyH = body.style.height;
    const prevBodyMinH = body.style.minHeight;
    const prevRootH = root?.style.height ?? '';
    const prevThemeColor = themeMeta?.getAttribute('content') ?? '#C0502F';

    html.style.backgroundColor = readerBg;
    html.style.colorScheme = settings.readerTheme === 'dark' ? 'dark' : 'light';
    html.style.height = '100%';
    body.style.backgroundColor = readerBg;
    body.style.backgroundImage = 'none';
    body.style.height = '100%';
    body.style.minHeight = '100%';
    if (root) root.style.height = '100%';
    themeMeta?.setAttribute('content', readerBg);

    return () => {
      html.style.backgroundColor = prevHtmlBg;
      html.style.colorScheme = prevHtmlScheme;
      html.style.height = prevHtmlH;
      body.style.backgroundColor = prevBodyBg;
      body.style.backgroundImage = prevBodyBgImg;
      body.style.height = prevBodyH;
      body.style.minHeight = prevBodyMinH;
      if (root) root.style.height = prevRootH;
      themeMeta?.setAttribute('content', prevThemeColor);
    };
  }, [readerBg, settings.readerTheme]);

  if (!book) return null;

  const visiblePages = twoPagesVisible
    ? [currentPage, currentPage + 1]
    : [currentPage];

  const dailyPct =
    goalEval && goalEval.targetToday > 0
      ? Math.min(100, Math.round((goalEval.todayProgress / goalEval.targetToday) * 100))
      : Math.round((book.last_page / Math.max(1, book.page_count)) * 100);

  return (
    <div
      className={`${
        isAnimatingOpen ? 'fixed inset-0 z-40' : 'relative w-full h-full'
      } flex flex-col select-none overflow-hidden overscroll-none`}
      style={{
        backgroundColor: readerBg,
        touchAction: 'manipulation',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Persistent 3px Daily Progress Bar at top edge (Section 6.4 & 8.6) */}
      <div className="h-[3px] w-full bg-line/60 z-50 shrink-0">
        <div
          className="h-full transition-all duration-300"
          style={{
            width: `${dailyPct}%`,
            background: goalEval?.goalMetToday
              ? 'var(--sage)'
              : 'linear-gradient(90deg, var(--primary), var(--accent))',
          }}
        />
      </div>

      {/* Top Auto-Hiding Toolbar (absolute + unmounted when hidden to avoid iOS 26 fixed-edge sampler) */}
      {showToolbar && (
        <header
          className={`absolute top-[3px] inset-x-0 z-30 border-b px-3 py-2 flex items-center justify-between gap-2 ${chromeSurfaceClass}`}
        >
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={closeReader}
            className={`p-2 rounded-full ${chromeHoverClass} min-w-[44px] min-h-[44px] flex items-center justify-center`}
            aria-label={t.reader.backToShelf}
          >
            {isRtl ? <ArrowRight className="w-5 h-5" /> : <ArrowLeft className="w-5 h-5" />}
          </button>
          <h1 className="text-sm font-bold truncate" dir="auto">
            {book.title}
          </h1>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setGoalSheetOpen(true)}
            className={`p-2 rounded-full ${chromeHoverClass} ${chromeMutedTextClass} min-w-[40px] min-h-[40px] flex items-center justify-center`}
            title={t.shelf.setGoal}
            aria-label={t.shelf.setGoal}
          >
            <Target className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            className={`p-2 rounded-full ${chromeHoverClass} ${chromeMutedTextClass} min-w-[40px] min-h-[40px] flex items-center justify-center`}
            title={t.reader.searchInBook}
            aria-label={t.reader.searchInBook}
          >
            <Search className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawerTab('toc')}
            className={`p-2 rounded-full ${chromeHoverClass} ${chromeMutedTextClass} min-w-[40px] min-h-[40px] flex items-center justify-center`}
            title={t.reader.tocTab}
            aria-label={t.reader.tocTab}
          >
            <List className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={toggleBookmark}
            className={`p-2 rounded-full ${chromeHoverClass} min-w-[40px] min-h-[40px] flex items-center justify-center ${
              isCurrentBookmarked ? 'text-primary' : chromeMutedTextClass
            }`}
            aria-label={t.reader.bookmarksTab}
          >
            {isCurrentBookmarked ? (
              <BookmarkCheck className="w-5 h-5" />
            ) : (
              <Bookmark className="w-5 h-5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setDisplayOpen((v) => !v)}
            className={`p-2 rounded-full ${chromeHoverClass} ${chromeMutedTextClass} min-w-[40px] min-h-[40px] flex items-center justify-center`}
            title={t.reader.displaySettings}
            aria-label={t.reader.displaySettings}
          >
            <Settings2 className="w-5 h-5" />
          </button>
        </div>
        </header>
      )}

      {/* Daily Progress Pill (Section 8.6) */}
      {(showPill || pillExpanded || showToolbar) && (
        <div className="absolute top-14 inset-x-0 z-20 flex justify-center px-4 pointer-events-none">
          <button
            type="button"
            onClick={() => setPillExpanded((v) => !v)}
            className={`pointer-events-auto border rounded-full px-4 py-1.5 shadow-card text-xs font-medium flex items-center gap-2 ${chromeSurfaceClass}`}
          >
            {goalEval ? (
              goalEval.isRestDay ? (
                <span>{t.reader.restDayPill}</span>
              ) : (
                <>
                  {goalEval.goalMetToday && <CheckCircle2 className="w-3.5 h-3.5 text-sage" />}
                  <span>
                    {interp(t.reader.todayPill, {
                      x: goalEval.todayProgress,
                      y: goalEval.targetToday,
                    })}
                    {goalEval.extraPages > 0 ? ` (+${fmt(goalEval.extraPages)})` : ''}
                  </span>
                </>
              )
            ) : (
              <span>
                {interp(t.reader.noGoalPill, {
                  percent: Math.round((currentPage / Math.max(1, book.page_count)) * 100),
                })}
              </span>
            )}
          </button>
        </div>
      )}

      {/* Expanded Progress Card */}
      {pillExpanded && (
        <div className="absolute top-24 inset-x-0 z-30 flex justify-center px-4">
          <div className="bg-card border border-line rounded-card p-4 shadow-float max-w-sm w-full text-xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm text-ink">{t.goal.title}</span>
              <button type="button" onClick={() => setPillExpanded(false)}>
                <X className="w-4 h-4 text-ink-3" />
              </button>
            </div>
            {goalEval ? (
              <>
                <p className="text-ink-2">
                  {interp(t.goal.daysLeft, { n: goalEval.daysLeft })} ·{' '}
                  {interp(t.goal.remainingPages, { n: goalEval.remainingNow })}
                </p>
                {goalEval.predictedEndDate && (
                  <p className="text-ink-2">
                    {t.goal.predictedFinish}:{' '}
                    <strong>
                      {formatReadableDate(goalEval.predictedEndDate, lang, settings.calendar, true)}
                    </strong>
                  </p>
                )}
                {goalEval.missedYesterday && (
                  <p className="text-primary-text bg-primary/10 p-2 rounded-chip">
                    {interp(t.reader.missedDayMessage, { n: goalEval.targetToday })}
                  </p>
                )}
                {goalEval.isOverdue && (
                  <p className="text-primary-text">{t.reader.overdueStatus}</p>
                )}
                {goalEval.isAhead && (
                  <p className="text-sage font-medium">{t.reader.aheadMessage}</p>
                )}
              </>
            ) : (
              <p className="text-ink-2">{t.shelf.noGoalYet}</p>
            )}
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  setPillExpanded(false);
                  setGoalSheetOpen(true);
                }}
                className="text-primary-text font-semibold hover:underline"
              >
                {t.shelf.setGoal}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPillExpanded(false);
                  setManualFrom(1);
                  setManualTo(currentPage);
                  setManualRangeOpen(true);
                }}
                className="text-ink-2 hover:underline"
              >
                {t.reader.markRangeRead}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Page Stage */}
      <main
        ref={stageRef}
        className={`flex-1 min-h-0 flex px-2 py-1.5 sm:px-3 sm:py-2.5 relative ${
          isDraggingPage || flipDirection ? 'page-flip-stage' : ''
        } ${zoom > 1 ? 'overflow-auto' : 'overflow-hidden'}`}
        onClick={(e) => {
          if (Date.now() - lastSwipeAtRef.current < 350) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / rect.width;
          // Do not turn page if user has an active text selection
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed) return;

          if (
            activeCard ||
            activeTappedAnnId ||
            selection ||
            displayOpen ||
            searchOpen ||
            pillExpanded
          ) {
            activeAnnTapSeqRef.current += 1;
            setActiveCard(null);
            setActiveTappedAnnId(null);
            setSelection(null);
            setDisplayOpen(false);
            setSearchOpen(false);
            setPillExpanded(false);
            setReaderInteracting(false);
            return;
          }

          if (settings.pageTurnMode === 'tap') {
            const dir = book.reading_dir;
            if (relX < 0.25) {
              stepPage(dir === 'ltr' ? -1 : 1);
              return;
            }
            if (relX > 0.75) {
              stepPage(dir === 'ltr' ? 1 : -1);
              return;
            }
          }
          setShowToolbar((v) => !v);
          setSelection(null);
        }}
        onTouchStart={(e) => {
          if (e.touches.length === 1 && zoom <= 1) {
            swipeStartRef.current = {
              x: e.touches[0].clientX,
              y: e.touches[0].clientY,
              time: Date.now(),
            };
          }
        }}
        onTouchMove={(e) => {
          if (!swipeStartRef.current || zoom > 1 || e.touches.length !== 1) return;
          const dx = e.touches[0].clientX - swipeStartRef.current.x;
          const dy = e.touches[0].clientY - swipeStartRef.current.y;
          if (!isDraggingPage && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            setIsDraggingPage(true);
            setSelection(null);
          }
          if (isDraggingPage || (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.4)) {
            const clamped = Math.max(-pageMaxWidth, Math.min(pageMaxWidth, dx));
            setDragDx(clamped);
          }
        }}
        onTouchEnd={(e) => {
          if (!swipeStartRef.current || zoom > 1 || e.changedTouches.length !== 1) {
            setDragDx(0);
            setIsDraggingPage(false);
            return;
          }
          const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
          const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
          const dt = Date.now() - swipeStartRef.current.time;
          swipeStartRef.current = null;

          const thresholdPx = Math.max(56, pageMaxWidth * 0.24);
          const isFastFlick = Math.abs(dx) > 48 && dt < 320;
          if (
            Math.abs(dx) > Math.abs(dy) * 1.35 &&
            (Math.abs(dx) >= thresholdPx || isFastFlick)
          ) {
            lastSwipeAtRef.current = Date.now();
            const dir = book.reading_dir;
            if (dx < 0) stepPage(dir === 'ltr' ? 1 : -1);
            else stepPage(dir === 'ltr' ? -1 : 1);
          }
          setDragDx(0);
          setIsDraggingPage(false);
        }}
      >
        {pwPrompt ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="m-auto bg-card border border-line rounded-card p-6 max-w-sm w-full space-y-3 shadow-float"
          >
            <p className="text-sm font-semibold text-ink">{t.shelf.passwordPrompt}</p>
            <input
              type="password"
              dir="ltr"
              value={pwInput}
              onChange={(e) => setPwInput(e.target.value)}
              className="w-full h-11 px-3 rounded-chip bg-paper-2 border border-line"
            />
            <button
              type="button"
              onClick={async () => {
                const fileRec = await db.files.get(book.id);
                if (!fileRec) return;
                try {
                  const doc = await openPdfDocument(fileRec.blob, pwInput);
                  setPdf(doc);
                  setPwPrompt(false);
                } catch {
                  showToast({ message: t.shelf.wrongPassword });
                }
              }}
              className="w-full h-11 rounded-full bg-primary text-white font-semibold"
            >
              {t.shelf.openBook}
            </button>
          </div>
        ) : missingFilePrompt ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="m-auto bg-card border border-line rounded-card p-6 max-w-sm w-full text-center space-y-4 shadow-float"
          >
            <p className="text-xs leading-relaxed text-ink-2">{t.reader.missingLocalFile}</p>
            <input
              ref={attachInputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                const hdr = new TextDecoder().decode(await f.slice(0, 8).arrayBuffer());
                if (!hdr.startsWith('%PDF-')) {
                  showToast({ message: t.shelf.invalidPdf });
                  return;
                }
                const blob = new Blob([await f.arrayBuffer()], { type: 'application/pdf' });
                await db.files.put({ bookId: book.id, blob, updatedAt: Date.now() });
                await db.books.update(book.id, { local_only: 0, updated_at: Date.now() });
                if (userId !== 'local' && navigator.onLine) {
                  uploadBookPdfToR2(book, blob).catch(() => {});
                }
                try {
                  const doc = await openPdfDocument(blob);
                  setPdf(doc);
                  setMissingFilePrompt(false);
                } catch {
                  setLoadError(t.shelf.corruptPdf);
                }
              }}
            />
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => attachInputRef.current?.click()}
                className="w-full h-11 rounded-full bg-primary text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
              >
                <Upload className="w-4 h-4" />
                <span>{t.reader.attachPdfOnDevice}</span>
              </button>
              <button
                type="button"
                onClick={closeReader}
                className="w-full h-10 rounded-full border border-line text-xs text-ink-2"
              >
                {t.reader.backToShelf}
              </button>
            </div>
          </div>
        ) : loadError ? (
          <div className="m-auto bg-card border border-line rounded-card p-6 max-w-sm text-center space-y-3 shadow-float">
            <p className="text-sm text-danger">{loadError}</p>
            <button
              type="button"
              onClick={closeReader}
              className="px-5 py-2 rounded-full bg-primary text-white text-xs font-semibold"
            >
              {t.reader.backToShelf}
            </button>
          </div>
        ) : !pdf ? (
          <div className="m-auto flex flex-col items-center gap-3">
            {coverRec?.dataUrl && (
              <img
                src={coverRec.dataUrl}
                alt={book.title}
                className="w-56 h-80 object-cover rounded-card shadow-float"
              />
            )}
            <p className="text-xs text-ink-2">
              {downloadingCloud ? t.reader.downloadingFromCloud : t.shelf.preparingBook}
            </p>
          </div>
        ) : (
          <div
            className={`relative mx-auto my-auto flex items-start gap-4 shrink-0 ${
              !isDraggingPage
                ? 'transition-transform duration-200 ease-out ' +
                  (flipDirection === 'next'
                    ? 'animate-page-flip-next'
                    : flipDirection === 'prev'
                      ? 'animate-page-flip-prev'
                      : '')
                : ''
            }`}
            style={
              isDraggingPage && dragDx !== 0
                ? {
                    transformOrigin: dragDx < 0 ? 'left center' : 'right center',
                    transform: `translate3d(${dragDx * 0.14}px, 0, 0) rotateY(${Math.max(
                      -32,
                      Math.min(32, (dragDx / Math.max(200, pageMaxWidth)) * 28)
                    )}deg)`,
                  }
                : undefined
            }
          >
            {visiblePages.map((pNum) => (
              <div key={pNum} className="flex flex-col items-center shrink-0">
                <div className="relative">
                  <PdfPageCanvas
                    pdf={pdf}
                    pageNumber={pNum}
                    cssWidth={pageMaxWidth}
                    maxCssHeight={pageMaxHeight}
                    zoom={zoom}
                    readerTheme={settings.readerTheme}
                    brightness={settings.readerBrightness}
                    annotations={annotationsByPage.get(pNum) ?? EMPTY_ANNOTATIONS}
                    activeSelectionRects={
                      selection && selection.page === pNum ? selection.rects : []
                    }
                    repeatedWordsSet={repeatedWordsSet}
                    markRepeatedWords={settings.markRepeatedWords}
                    labelMode={settings.labelMode}
                    labelSize={settings.labelSize}
                    activeTappedAnnId={activeTappedAnnId}
                    pulseWord={readerHighlightWord}
                    activeTasksRef={activeTasksRef}
                    onWordIndexReady={(p, idx) => wordIndicesRef.current.set(p, idx)}
                    onSelectPayload={(payload) => {
                      markActivity();
                      setReaderInteracting(true);
                      setSelection(payload);
                    }}
                    onTapAnnotation={handleTapAnnotation}
                    onClearSelection={() => {
                      setSelection(null);
                      setReaderInteracting(false);
                    }}
                    onInteraction={markActivity}
                  />
                  {/* Dynamic Spine Fold Shadow when dragging or flipping */}
                  {(isDraggingPage || flipDirection) && (
                    <div
                      className="absolute inset-0 pointer-events-none z-30 rounded-[4px]"
                      style={{
                        background:
                          dragDx < 0 || flipDirection === 'next'
                            ? 'linear-gradient(90deg, rgba(59,42,32,0.16) 0%, transparent 26%, rgba(59,42,32,0.08) 100%)'
                            : 'linear-gradient(270deg, rgba(59,42,32,0.16) 0%, transparent 26%, rgba(59,42,32,0.08) 100%)',
                      }}
                    />
                  )}
                  {/* Bookmark Corner Ribbon */}
                  {bookmarks.some((b) => b.page === pNum) && (
                    <div className="absolute top-0 end-3 w-3.5 h-7 bg-primary rounded-b-sm shadow-sm z-30 pointer-events-none" />
                  )}
                </div>
                <div
                  data-testid={`page-number-${pNum}`}
                  className={`h-6 mt-1.5 flex items-center justify-center text-xs font-medium tabular-nums select-none ${
                    settings.readerTheme === 'dark'
                      ? 'text-[#D9CBB8]/85'
                      : settings.readerTheme === 'sepia'
                        ? 'text-[#5C4633]/85'
                        : 'text-[#6E5644]/85'
                  }`}
                >
                  {interp(t.reader.pageOf, { n: pNum, total: pdf.numPages })}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Dedicated Prev / Next Page Buttons when pageTurnMode === 'buttons' (compact corner pills, hidden while footer open) */}
      {settings.pageTurnMode === 'buttons' && pdf && !showToolbar && (
        <>
          <button
            type="button"
            disabled={
              book.reading_dir === 'ltr' ? currentPage <= 1 : currentPage >= pdf.numPages
            }
            onClick={(e) => {
              e.stopPropagation();
              stepPage(book.reading_dir === 'ltr' ? -1 : 1);
            }}
            style={{ bottom: 'max(16px, env(safe-area-inset-bottom))' }}
            className={`absolute left-3 z-30 min-w-[44px] min-h-[44px] px-3.5 rounded-full border shadow-float flex items-center gap-1 text-xs font-semibold disabled:opacity-30 active:scale-95 transition-transform ${chromeSurfaceClass}`}
            aria-label={book.reading_dir === 'ltr' ? t.reader.prevPage : t.reader.nextPage}
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">
              {book.reading_dir === 'ltr' ? t.reader.prevPage : t.reader.nextPage}
            </span>
          </button>

          <button
            type="button"
            disabled={
              book.reading_dir === 'ltr' ? currentPage >= pdf.numPages : currentPage <= 1
            }
            onClick={(e) => {
              e.stopPropagation();
              stepPage(book.reading_dir === 'ltr' ? 1 : -1);
            }}
            style={{ bottom: 'max(16px, env(safe-area-inset-bottom))' }}
            className={`absolute right-3 z-30 min-w-[44px] min-h-[44px] px-3.5 rounded-full border shadow-float flex items-center gap-1 text-xs font-semibold disabled:opacity-30 active:scale-95 transition-transform ${chromeSurfaceClass}`}
            aria-label={book.reading_dir === 'ltr' ? t.reader.nextPage : t.reader.prevPage}
          >
            <span className="hidden sm:inline">
              {book.reading_dir === 'ltr' ? t.reader.nextPage : t.reader.prevPage}
            </span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </>
      )}

      {/* Bottom Scrubber & Zoom Bar (absolute + unmounted when hidden to avoid iOS 26 fixed-edge sampler) */}
      {showToolbar && (
        <footer
          className={`absolute bottom-0 inset-x-0 z-30 border-t px-2 sm:px-3 py-2 pb-safe flex items-center gap-1.5 sm:gap-3 ${chromeSurfaceClass}`}
        >
          <button
            type="button"
            onClick={() => stepPage(-1)}
            disabled={currentPage <= 1}
            className={`p-2 rounded-full ${chromeHoverClass} disabled:opacity-30 shrink-0`}
            aria-label="Previous Page"
          >
            {isRtl ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />}
          </button>

          <input
            type="range"
            min={1}
            max={pdf?.numPages || book.page_count}
            value={currentPage}
            onChange={(e) => goToPage(Number(e.target.value), true)}
            className="flex-1 min-w-0 accent-primary"
            aria-label="Page Scrubber"
          />

          <span className={`hidden sm:inline-block text-xs font-medium ${chromeMutedTextClass} shrink-0 min-w-[76px] text-center`}>
            {interp(t.reader.pageOf, { n: currentPage, total: pdf?.numPages || book.page_count })}
          </span>

          <button
            type="button"
            onClick={() => stepPage(1)}
            disabled={currentPage >= (pdf?.numPages || book.page_count)}
            className={`p-2 rounded-full ${chromeHoverClass} disabled:opacity-30 shrink-0`}
            aria-label="Next Page"
          >
            {isRtl ? <ChevronLeft className="w-5 h-5" /> : <ChevronRight className="w-5 h-5" />}
          </button>

          <div
            className={`flex items-center gap-0.5 sm:gap-1 border-s ps-1.5 sm:ps-2 shrink-0 ${
              settings.readerTheme === 'dark' ? 'border-[#4A392D]' : 'border-line'
            }`}
          >
            <button
              type="button"
              disabled={zoom <= 0.5}
              onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
              className={`p-1.5 rounded-full ${chromeHoverClass} disabled:opacity-30`}
              aria-label="Zoom Out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className={`text-xs min-w-[38px] text-center rounded-chip px-1 py-0.5 ${chromeHoverClass} tabular-nums`}
              aria-label="Reset Zoom"
              title="100%"
            >
              {fmt(Math.round(zoom * 100))}%
            </button>
            <button
              type="button"
              disabled={zoom >= 4}
              onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}
              className={`p-1.5 rounded-full ${chromeHoverClass} disabled:opacity-30`}
              aria-label="Zoom In"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </footer>
      )}

      {/* Return to previous page after large jump */}
      {jumpReturnPage && (
        <button
          type="button"
          onClick={() => {
            const ret = jumpReturnPage;
            setJumpReturnPage(null);
            goToPage(ret);
          }}
          className="absolute bottom-16 start-4 z-30 px-3 py-1.5 rounded-full bg-[#3B2A20] text-[#FBF4E6] text-xs shadow-float"
        >
          {interp(t.reader.returnToPage, { n: jumpReturnPage })}
        </button>
      )}

      {/* Selection Floating Menu */}
      {selection && (
        <SelectionFloatingMenu
          x={selection.screenX}
          y={selection.screenY}
          canTranslate={book.has_text_layer === 1}
          canExpand={selection.startIdx !== undefined && selection.endIdx !== undefined}
          onExpandPrev={() => {
            const idxObj = wordIndicesRef.current.get(selection.page);
            if (!idxObj || selection.startIdx === undefined || selection.endIdx === undefined) return;
            const nextRange = buildSelectionRangeFromIndices(
              idxObj,
              selection.startIdx - 1,
              selection.endIdx
            );
            if (nextRange) setSelection({ ...selection, ...nextRange });
          }}
          onExpandNext={() => {
            const idxObj = wordIndicesRef.current.get(selection.page);
            if (!idxObj || selection.startIdx === undefined || selection.endIdx === undefined) return;
            const nextRange = buildSelectionRangeFromIndices(
              idxObj,
              selection.startIdx,
              selection.endIdx + 1
            );
            if (nextRange) setSelection({ ...selection, ...nextRange });
          }}
          onTranslate={() => executeTranslate(selection)}
          onHighlight={async (color: HighlightColor) => {
            const now = Date.now();
            const hl: Annotation = {
              id: uuidv7(),
              user_id: userId,
              book_id: book.id,
              page: selection.page,
              kind: 'highlight',
              rects_json: JSON.stringify(selection.rects),
              text: selection.text,
              label_fa: null,
              vocab_id: null,
              color,
              note: null,
              anchor_json: selection.anchor ? JSON.stringify(selection.anchor) : null,
              created_at: now,
              updated_at: now,
              deleted_at: null,
            };
            await db.annotations.put(hl);
            await enqueueOutbox('annotations', hl.id, 'upsert', hl);
            setSelection(null);
            setReaderInteracting(false);
          }}
          onNote={() => {
            setNoteEditor({ payload: selection, text: '' });
            setSelection(null);
          }}
          onPronounce={() => speakEnglishWord(selection.text, settings.ttsAccent, settings.ttsRate)}
          onCopy={() => {
            navigator.clipboard?.writeText(selection.text).catch(() => {});
            showToast({ message: t.translate.copied });
            setSelection(null);
          }}
        />
      )}

      {/* Translation Card */}
      {activeCard && (
        <TranslationCard
          annotation={activeCard.annotation}
          lookup={activeCard.lookup}
          sentenceResult={activeCard.sentenceResult}
          isSavedInVocab={Boolean(activeCard.annotation.vocab_id)}
          onClose={() => {
            activeAnnTapSeqRef.current += 1;
            setActiveCard(null);
            setActiveTappedAnnId(null);
          }}
          onSelectMeaning={async (newMeaning) => {
            const now = Date.now();
            const updatedAnn: Annotation = {
              ...activeCard.annotation,
              label_fa: newMeaning,
              updated_at: now,
            };
            await db.annotations.put(updatedAnn);
            await enqueueOutbox('annotations', updatedAnn.id, 'upsert', updatedAnn);
            if (updatedAnn.vocab_id) {
              const v = await db.vocab.get(updatedAnn.vocab_id);
              if (v) {
                const updV = { ...v, meaning_fa: newMeaning, updated_at: now };
                await db.vocab.put(updV);
                await enqueueOutbox('vocab', v.id, 'upsert', updV);
              }
            }
            setActiveCard({ ...activeCard, annotation: updatedAnn });
          }}
          onSaveToVocab={async (meaning) => {
            if (!meaning) return;
            const now = Date.now();
            const vId = uuidv7();
            const newV: Vocab = {
              id: vId,
              user_id: userId,
              type: 'word',
              text: activeCard.annotation.text || '',
              lemma: activeCard.lookup?.lemma || activeCard.annotation.text || '',
              pos: activeCard.lookup?.matchedPos || null,
              ipa: activeCard.lookup?.ipa || null,
              meaning_fa: meaning,
              meanings_json: activeCard.lookup
                ? JSON.stringify(activeCard.lookup.posMeanings)
                : null,
              context_sentence: activeCard.annotation.note || null,
              book_id: book.id,
              book_title: book.title,
              page: activeCard.annotation.page,
              anchor_json: activeCard.annotation.anchor_json,
              note: null,
              source_dict_version: activeCard.lookup?.dictVersion || null,
              ease: 2.5,
              interval_days: 0,
              reps: 0,
              lapses: 0,
              due_date: todayKey,
              last_reviewed_at: null,
              created_at: now,
              updated_at: now,
              deleted_at: null,
            };
            await db.vocab.put(newV);
            await enqueueOutbox('vocab', vId, 'upsert', newV);
            const updAnn = { ...activeCard.annotation, vocab_id: vId, updated_at: now };
            await db.annotations.put(updAnn);
            await enqueueOutbox('annotations', updAnn.id, 'upsert', updAnn);
            setActiveCard({ ...activeCard, annotation: updAnn });
            showToast({ message: t.translate.savedToVocab });
          }}
          onFetchOnline={async () => {
            const wordText = activeCard.annotation.text || '';
            const res = await fetchOnlineLookup(wordText);
            if (res.found && res.primaryMeaning && !activeCard.annotation.label_fa) {
              const now = Date.now();
              let nextVocabId = activeCard.annotation.vocab_id;
              if (settings.autoSaveVocab && !nextVocabId) {
                const vId = uuidv7();
                const words = wordText.trim().split(/\s+/).filter(Boolean);
                const newV: Vocab = {
                  id: vId,
                  user_id: userId,
                  type: words.length > 1 ? 'phrase' : 'word',
                  text: wordText,
                  lemma: (activeCard.lookup?.lemma || wordText).toLowerCase(),
                  pos: activeCard.lookup?.matchedPos || null,
                  ipa: res.ipa || activeCard.lookup?.ipa || null,
                  meaning_fa: res.primaryMeaning,
                  meanings_json: JSON.stringify({ online: res.meanings }),
                  context_sentence: activeCard.annotation.note || null,
                  book_id: book.id,
                  book_title: book.title,
                  page: activeCard.annotation.page,
                  anchor_json: activeCard.annotation.anchor_json,
                  note: null,
                  source_dict_version: activeCard.lookup?.dictVersion || null,
                  ease: 2.5,
                  interval_days: 0,
                  reps: 0,
                  lapses: 0,
                  due_date: todayKey,
                  last_reviewed_at: null,
                  created_at: now,
                  updated_at: now,
                  deleted_at: null,
                };
                await db.vocab.put(newV);
                await enqueueOutbox('vocab', vId, 'upsert', newV);
                nextVocabId = vId;
              }
              const updAnn: Annotation = {
                ...activeCard.annotation,
                label_fa: res.primaryMeaning,
                vocab_id: nextVocabId,
                updated_at: now,
              };
              await db.annotations.put(updAnn);
              await enqueueOutbox('annotations', updAnn.id, 'upsert', updAnn);
              setActiveCard((prev) => (prev ? { ...prev, annotation: updAnn } : null));
            }
            return res;
          }}
          onFetchSentenceOnline={async () => {
            const sRes = await translateSentenceFree(activeCard.annotation.text || '', {
              onlineFallbackEnabled: true,
            });
            const now = Date.now();
            const labelFa = sRes.translatedFa || activeCard.annotation.label_fa;
            const updAnn: Annotation = {
              ...activeCard.annotation,
              label_fa: labelFa,
              updated_at: now,
            };
            await db.annotations.put(updAnn);
            await enqueueOutbox('annotations', updAnn.id, 'upsert', updAnn);
            setActiveCard((prev) =>
              prev ? { ...prev, annotation: updAnn, sentenceResult: sRes } : null
            );
          }}
          onDeleteTranslation={async (alsoDeleteVocab) => {
            const removedAnn = activeCard.annotation;
            const now = Date.now();
            const softDel = { ...removedAnn, deleted_at: now, updated_at: now };
            await db.annotations.put(softDel);
            await enqueueOutbox('annotations', removedAnn.id, 'upsert', softDel);
            if (alsoDeleteVocab && removedAnn.vocab_id) {
              const v = await db.vocab.get(removedAnn.vocab_id);
              if (v) {
                const delV = { ...v, deleted_at: now, updated_at: now };
                await db.vocab.put(delV);
                await enqueueOutbox('vocab', v.id, 'upsert', delV);
              }
            }
            setActiveCard(null);
            showToast({
              message: t.translate.removeTranslation,
              undoLabel: t.translate.undo,
              durationMs: 6000,
              onUndo: async () => {
                const restored = { ...removedAnn, deleted_at: null, updated_at: Date.now() };
                await db.annotations.put(restored);
                await enqueueOutbox('annotations', restored.id, 'upsert', restored);
              },
            });
          }}
        />
      )}

      {/* Search Popover */}
      {searchOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed top-14 end-4 z-40 w-80 max-w-[92vw] bg-card border border-line rounded-card shadow-float p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-ink">{t.reader.searchInBook}</span>
            <button type="button" onClick={() => setSearchOpen(false)}>
              <X className="w-4 h-4 text-ink-3" />
            </button>
          </div>
          <input
            type="search"
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.reader.searchInBook}
            className="w-full h-10 px-3 rounded-chip bg-paper-2 border border-line text-xs"
          />
          {indexProgress && indexProgress.done < indexProgress.total && (
            <p className="text-[11px] text-ink-3">
              {t.reader.preparingSearch} ({fmt(indexProgress.done)}/{fmt(indexProgress.total)})
            </p>
          )}
          <div className="max-h-60 overflow-y-auto space-y-1.5">
            {searchResults.map((hit, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  goToPage(hit.page, true);
                  setSearchOpen(false);
                }}
                className="w-full text-start p-2 rounded-chip hover:bg-paper-2 text-xs space-y-0.5"
              >
                <span className="font-bold text-primary-text">
                  {t.vocab.jumpToPage} {fmt(hit.page)}
                </span>
                <p className="text-ink-2 line-clamp-2 ltr-isolate" dir="ltr">
                  …{hit.snippet}…
                </p>
              </button>
            ))}
            {searchQuery.trim() && searchResults.length === 0 && (
              <p className="text-xs text-ink-3 text-center py-3">{t.reader.noSearchResults}</p>
            )}
          </div>
        </div>
      )}

      {/* Display Settings Popover */}
      {displayOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed top-14 end-4 z-40 w-80 max-w-[92vw] bg-card border border-line rounded-card shadow-float p-4 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm text-ink">{t.reader.displaySettings}</span>
            <button type="button" onClick={() => setDisplayOpen(false)}>
              <X className="w-4 h-4 text-ink-3" />
            </button>
          </div>

          <div>
            <div className="grid grid-cols-3 gap-2">
              {(['paper', 'sepia', 'dark'] as const).map((rt) => (
                <button
                  key={rt}
                  type="button"
                  onClick={() => updateSettings({ readerTheme: rt })}
                  className={`h-9 rounded-chip border font-semibold ${
                    settings.readerTheme === rt
                      ? 'border-primary bg-primary text-white'
                      : 'border-line bg-paper-2 text-ink'
                  }`}
                >
                  {rt === 'paper'
                    ? t.reader.themePaper
                    : rt === 'sepia'
                      ? t.reader.themeSepia
                      : t.reader.themeDark}
                </button>
              ))}
            </div>
            {settings.readerTheme === 'dark' && (
              <p className="text-[11px] text-ink-3 mt-1.5">{t.reader.darkImagesNote}</p>
            )}
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <span>{t.reader.brightness}</span>
              <span>{fmt(settings.readerBrightness)}%</span>
            </div>
            <input
              type="range"
              min={65}
              max={115}
              value={settings.readerBrightness}
              onChange={(e) => updateSettings({ readerBrightness: Number(e.target.value) })}
              className="w-full accent-primary"
            />
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(['auto', 'single', 'spread'] as const).map((lay) => (
              <button
                key={lay}
                type="button"
                onClick={() => updateSettings({ readerLayout: lay })}
                className={`h-8 rounded-chip border ${
                  settings.readerLayout === lay
                    ? 'border-primary bg-primary text-white'
                    : 'border-line bg-paper-2 text-ink-2'
                }`}
              >
                {lay === 'auto'
                  ? t.reader.layoutAuto
                  : lay === 'single'
                    ? t.reader.layoutSingle
                    : t.reader.layoutSpread}
              </button>
            ))}
          </div>

          <div>
            <span className="block mb-1 text-ink-2">{t.reader.pageTurnMode}</span>
            <select
              value={settings.pageTurnMode}
              onChange={(e) =>
                updateSettings({ pageTurnMode: e.target.value as typeof settings.pageTurnMode })
              }
              className="w-full h-9 px-2 rounded-chip bg-paper-2 border border-line"
            >
              <option value="swipe">{t.reader.turnSwipe}</option>
              <option value="buttons">{t.reader.turnButtons}</option>
              <option value="tap">{t.reader.turnTap}</option>
            </select>
          </div>

          <div>
            <span className="block mb-1 text-ink-2">{t.reader.labelMode}</span>
            <select
              value={settings.labelMode}
              onChange={(e) =>
                updateSettings({ labelMode: e.target.value as typeof settings.labelMode })
              }
              className="w-full h-9 px-2 rounded-chip bg-paper-2 border border-line"
            >
              <option value="always">{t.reader.labelAlways}</option>
              <option value="tap">{t.reader.labelTap}</option>
              <option value="underline">{t.reader.labelUnderline}</option>
            </select>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(['sm', 'md', 'lg'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => updateSettings({ labelSize: sz })}
                className={`h-8 rounded-chip border ${
                  settings.labelSize === sz
                    ? 'border-primary bg-primary text-white'
                    : 'border-line bg-paper-2 text-ink-2'
                }`}
              >
                {sz === 'sm' ? t.reader.small : sz === 'md' ? t.reader.medium : t.reader.large}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Side Drawer: TOC / Bookmarks / Highlights & Notes */}
      {drawerTab && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setDrawerTab(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-80 max-w-[88vw] h-full bg-card border-s border-line p-4 flex flex-col shadow-float"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex gap-1">
                {(['toc', 'bookmarks', 'highlights'] as const).map((tabId) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setDrawerTab(tabId)}
                    className={`px-2.5 py-1.5 rounded-chip text-xs font-semibold ${
                      drawerTab === tabId ? 'bg-primary text-white' : 'text-ink-2 hover:bg-paper-2'
                    }`}
                  >
                    {tabId === 'toc'
                      ? t.reader.tocTab
                      : tabId === 'bookmarks'
                        ? t.reader.bookmarksTab
                        : t.reader.highlightsTab}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setDrawerTab(null)}>
                <X className="w-4 h-4 text-ink-3" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 text-xs">
              {drawerTab === 'toc' &&
                (toc.length === 0 ? (
                  <p className="text-ink-3 text-center py-6">{t.reader.noToc}</p>
                ) : (
                  toc.map((item, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        goToPage(item.page, true);
                        setDrawerTab(null);
                      }}
                      className="w-full text-start p-2.5 rounded-chip hover:bg-paper-2 flex items-center justify-between gap-2"
                    >
                      <span className="truncate" dir="auto">
                        {item.title}
                      </span>
                      <span className="text-ink-3 shrink-0">{fmt(item.page)}</span>
                    </button>
                  ))
                ))}

              {drawerTab === 'bookmarks' &&
                (bookmarks.length === 0 ? (
                  <p className="text-ink-3 text-center py-6">{t.reader.noBookmarks}</p>
                ) : (
                  bookmarks.map((bm) => (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={() => {
                        goToPage(bm.page, true);
                        setDrawerTab(null);
                      }}
                      className="w-full text-start p-2.5 rounded-chip bg-paper-2 flex items-center justify-between"
                    >
                      <span>{bm.text}</span>
                      <span className="text-primary-text font-semibold">{fmt(bm.page)}</span>
                    </button>
                  ))
                ))}

              {drawerTab === 'highlights' && (
                <>
                  <div className="flex gap-2 mb-2">
                    <button
                      type="button"
                      onClick={() =>
                        triggerDownload(
                          exportBookHighlightsMarkdown(book, annotations),
                          `${book.title}-notes.md`
                        )
                      }
                      className="flex-1 h-8 rounded-chip border border-line inline-flex items-center justify-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.reader.exportNotesMd}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerDownload(
                          exportBookHighlightsCsv(book, annotations),
                          `${book.title}-notes.csv`
                        )
                      }
                      className="flex-1 h-8 rounded-chip border border-line inline-flex items-center justify-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.reader.exportNotesCsv}</span>
                    </button>
                  </div>

                  {annotations.filter((a) => a.kind === 'highlight' || a.kind === 'note')
                    .length === 0 ? (
                    <p className="text-ink-3 text-center py-6">{t.reader.noHighlights}</p>
                  ) : (
                    annotations
                      .filter((a) => a.kind === 'highlight' || a.kind === 'note')
                      .sort((a, b) => a.page - b.page)
                      .map((ann) => (
                        <button
                          key={ann.id}
                          type="button"
                          onClick={() => {
                            goToPage(ann.page, true);
                            setDrawerTab(null);
                          }}
                          className="w-full text-start p-2.5 rounded-chip bg-paper-2 space-y-1"
                        >
                          <div className="flex items-center justify-between text-ink-3">
                            <span>{ann.kind === 'note' ? <StickyNote className="w-3.5 h-3.5 inline" /> : '■'}</span>
                            <span>{fmt(ann.page)}</span>
                          </div>
                          {ann.text && (
                            <p className="font-serif text-ink ltr-isolate" dir="ltr">
                              {ann.text}
                            </p>
                          )}
                          {ann.note && <p className="text-primary-text">{ann.note}</p>}
                        </button>
                      ))
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Note Editor Modal */}
      {noteEditor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setNoteEditor(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-line rounded-card p-5 max-w-md w-full space-y-3 shadow-float"
          >
            <h3 className="text-sm font-bold text-ink">{t.translate.note}</h3>
            <textarea
              rows={4}
              autoFocus
              value={noteEditor.text}
              onChange={(e) => setNoteEditor({ ...noteEditor, text: e.target.value })}
              placeholder={t.translate.notePlaceholder}
              className="w-full p-3 rounded-chip bg-paper-2 border border-line text-sm text-ink"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteEditor(null)}
                className="px-4 py-2 text-xs text-ink-2"
              >
                {t.shelf.cancel}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const now = Date.now();
                  if (noteEditor.existing) {
                    const upd: Annotation = {
                      ...noteEditor.existing,
                      note: noteEditor.text.trim(),
                      updated_at: now,
                    };
                    await db.annotations.put(upd);
                    await enqueueOutbox('annotations', upd.id, 'upsert', upd);
                  } else if (noteEditor.payload) {
                    const n: Annotation = {
                      id: uuidv7(),
                      user_id: userId,
                      book_id: book.id,
                      page: noteEditor.payload.page,
                      kind: 'note',
                      rects_json: JSON.stringify(noteEditor.payload.rects),
                      text: noteEditor.payload.text,
                      label_fa: null,
                      vocab_id: null,
                      color: null,
                      note: noteEditor.text.trim(),
                      anchor_json: noteEditor.payload.anchor
                        ? JSON.stringify(noteEditor.payload.anchor)
                        : null,
                      created_at: now,
                      updated_at: now,
                      deleted_at: null,
                    };
                    await db.annotations.put(n);
                    await enqueueOutbox('annotations', n.id, 'upsert', n);
                  }
                  setNoteEditor(null);
                  setReaderInteracting(false);
                }}
                className="px-5 py-2 rounded-full bg-primary text-white text-xs font-semibold"
              >
                {t.translate.saveNote}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Range Read Modal (Section 8.2) */}
      {manualRangeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setManualRangeOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-line rounded-card p-5 max-w-sm w-full space-y-4 shadow-float text-xs"
          >
            <h3 className="text-sm font-bold text-ink">{t.reader.markRangeRead}</h3>
            <p className="text-ink-2">{t.reader.markRangePrompt}</p>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="number"
                min={1}
                max={book.page_count}
                value={manualFrom}
                onChange={(e) => setManualFrom(Number(e.target.value) || 1)}
                className="h-10 px-3 rounded-chip bg-paper-2 border border-line"
              />
              <input
                type="number"
                min={1}
                max={book.page_count}
                value={manualTo}
                onChange={(e) => setManualTo(Number(e.target.value) || 1)}
                className="h-10 px-3 rounded-chip bg-paper-2 border border-line"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setManualRangeOpen(false)}
                className="px-4 py-2 text-ink-2"
              >
                {t.shelf.cancel}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const from = Math.max(1, Math.min(manualFrom, manualTo));
                  const to = Math.min(book.page_count, Math.max(manualFrom, manualTo));
                  const now = Date.now();
                  // Uses 'manual-prior' date < todayKey so it counts toward book total, NOT today's target (Section 8.2)
                  const priorDate = '1970-01-01';
                  await db.transaction('rw', [db.page_reads, db.outbox], async () => {
                    for (let p = from; p <= to; p++) {
                      const key = `${userId}:${book.id}:${p}`;
                      const cur = await db.page_reads.get(key);
                      if (!cur) {
                        const pr: PageRead = {
                          id: key,
                          user_id: userId,
                          book_id: book.id,
                          page: p,
                          first_read_date: priorDate,
                          seconds: 0,
                          updated_at: now,
                        };
                        await db.page_reads.put(pr);
                        await enqueueOutbox('page_reads', key, 'union', pr);
                      }
                    }
                  });
                  setManualRangeOpen(false);
                }}
                className="px-5 py-2 rounded-full bg-primary text-white font-semibold"
              >
                {t.shelf.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Goal Setup Sheet */}
      {goalSheetOpen && (
        <GoalSetupSheet
          book={book}
          existingGoal={activeGoal ?? null}
          onClose={() => setGoalSheetOpen(false)}
        />
      )}

      {/* Book Finished Celebration Modal */}
      {finishCelebration && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setFinishCelebration(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-line rounded-card p-6 max-w-sm w-full text-center space-y-3 shadow-float"
          >
            <CheckCircle2 className="w-12 h-12 text-sage mx-auto" />
            <h2 className="text-xl font-bold text-ink">{t.reader.bookFinishedTitle}</h2>
            <p className="text-sm text-ink-2">
              {interp(t.reader.bookFinishedBody, {
                days: finishCelebration.days,
                pages: finishCelebration.pages,
              })}
            </p>
            <button
              type="button"
              onClick={() => setFinishCelebration(null)}
              className="w-full h-11 rounded-full bg-primary text-white font-semibold"
            >
              {t.reader.backToShelf}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
