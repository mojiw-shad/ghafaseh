import React, { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, FolderPlus, Plus, Search, Upload } from 'lucide-react';
import { db, enqueueOutbox, uuidv7 } from '../../db/dexie';
import {
  computeSpineHeight,
  computeSpineWidth,
  pickSpineTextColor,
} from '../../engines/coverColor';
import { evaluateDailyGoal } from '../../engines/goalEngine';
import { playShelfSettleSound } from '../../engines/soundEngine';
import { useAppStore, useT } from '../../store/useAppStore';
import type { Book, Shelf } from '../../types/models';
import { AddBookSheet } from './AddBookSheet';
import { BookDetailSheet } from './BookDetailSheet';
import { GoalSetupSheet } from '../reader/GoalSetupSheet';

type SortMode = 'manual' | 'recent' | 'title' | 'progress';

export const ShelfView: React.FC = () => {
  const userId = useAppStore((s) => s.userId);
  const settings = useAppStore((s) => s.settings);
  const openBookInReader = useAppStore((s) => s.openBookInReader);
  const { t, isRtl, fmt, interp, todayKey } = useT();

  const [search, setSearch] = useState('');
  const [selectedShelfId, setSelectedShelfId] = useState<string>('all');
  const [sortMode, setSortMode] = useState<SortMode>('manual');
  const [addOpen, setAddOpen] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [dragOverlay, setDragOverlay] = useState(false);

  const [detailBook, setDetailBook] = useState<Book | null>(null);
  const [goalBook, setGoalBook] = useState<Book | null>(null);
  const [newShelfMode, setNewShelfMode] = useState(false);
  const [newShelfName, setNewShelfName] = useState('');

  // Drag-and-drop spine reordering state
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const longPressTimer = useRef<number | null>(null);

  const books = useLiveQuery(
    () =>
      db.books
        .where('user_id')
        .equals(userId)
        .filter((b) => !b.deleted_at)
        .toArray(),
    [userId],
    []
  );

  const shelves = useLiveQuery(
    () =>
      db.shelves
        .where('user_id')
        .equals(userId)
        .filter((s) => !s.deleted_at)
        .sortBy('sort_order'),
    [userId],
    []
  );

  const covers = useLiveQuery(() => db.covers.toArray(), [], []);
  const goals = useLiveQuery(
    () =>
      db.goals
        .where('user_id')
        .equals(userId)
        .filter((g) => !g.deleted_at && g.status === 'active')
        .toArray(),
    [userId],
    []
  );
  const pageReads = useLiveQuery(
    () => db.page_reads.where('user_id').equals(userId).toArray(),
    [userId],
    []
  );
  const dailyStats = useLiveQuery(
    () => db.daily_stats.where('user_id').equals(userId).toArray(),
    [userId],
    []
  );

  const coverMap = useMemo(() => new Map(covers.map((c) => [c.bookId, c.dataUrl])), [covers]);
  const goalMap = useMemo(() => new Map(goals.map((g) => [g.book_id, g])), [goals]);

  const evalMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateDailyGoal>>();
    for (const g of goals) {
      map.set(g.book_id, evaluateDailyGoal(g, pageReads, todayKey, dailyStats));
    }
    return map;
  }, [goals, pageReads, todayKey, dailyStats]);

  // Continue Reading strip: up to 3 most recently updated reading/started books
  const continueBooks = useMemo(() => {
    return [...books]
      .filter((b) => b.status === 'reading' || b.last_page > 1 || goalMap.has(b.id))
      .sort((a, b) => b.updated_at - a.updated_at)
      .slice(0, 3);
  }, [books, goalMap]);

  const filteredBooks = useMemo(() => {
    let list = books;
    if (selectedShelfId === 'reading') {
      list = list.filter((b) => b.status === 'reading');
    } else if (selectedShelfId !== 'all') {
      list = list.filter((b) => b.shelf_id === selectedShelfId);
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          (b.author && b.author.toLowerCase().includes(q))
      );
    }

    const sorted = [...list];
    if (sortMode === 'manual') {
      sorted.sort((a, b) => a.sort_order - b.sort_order);
    } else if (sortMode === 'recent') {
      sorted.sort((a, b) => b.updated_at - a.updated_at);
    } else if (sortMode === 'title') {
      sorted.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortMode === 'progress') {
      sorted.sort(
        (a, b) =>
          b.last_page / Math.max(1, b.page_count) -
          a.last_page / Math.max(1, a.page_count)
      );
    }
    return sorted;
  }, [books, selectedShelfId, search, sortMode]);

  // Group books into bookcase rows (responsive books per row)
  const booksPerRow = typeof window !== 'undefined' && window.innerWidth >= 900 ? 10 : 6;
  const rows = useMemo(() => {
    const out: Book[][] = [];
    for (let i = 0; i < filteredBooks.length; i += booksPerRow) {
      out.push(filteredBooks.slice(i, i + booksPerRow));
    }
    return out;
  }, [filteredBooks, booksPerRow]);

  const handleOpenBookFromEl = (book: Book, el: HTMLElement | null) => {
    const rect = el ? el.getBoundingClientRect() : null;
    openBookInReader(book.id, {
      origin: {
        bookId: book.id,
        rect: rect
          ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          : null,
        spineColor: book.spine_color || '#8B4333',
        coverUrl: coverMap.get(book.id),
      },
    });
  };

  const handleCreateShelf = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newShelfName.trim();
    if (!name) return;
    const shelf: Shelf = {
      id: uuidv7(),
      user_id: userId,
      name,
      sort_order: shelves.length,
      updated_at: Date.now(),
      deleted_at: null,
    };
    await db.shelves.put(shelf);
    await enqueueOutbox('shelves', shelf.id, 'upsert', shelf);
    setNewShelfName('');
    setNewShelfMode(false);
    setSelectedShelfId(shelf.id);
  };

  const handleSpineDrop = async (targetBookId: string) => {
    if (!draggingId || draggingId === targetBookId) {
      setDraggingId(null);
      return;
    }
    const ordered = [...books].sort((a, b) => a.sort_order - b.sort_order);
    const fromIdx = ordered.findIndex((b) => b.id === draggingId);
    const toIdx = ordered.findIndex((b) => b.id === targetBookId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = ordered.splice(fromIdx, 1);
    ordered.splice(toIdx, 0, moved);
    const now = Date.now();
    await db.transaction('rw', [db.books, db.outbox], async () => {
      for (let i = 0; i < ordered.length; i++) {
        if (ordered[i].sort_order !== i) {
          const updated = { ...ordered[i], sort_order: i, updated_at: now };
          await db.books.put(updated);
          await enqueueOutbox('books', updated.id, 'upsert', updated);
        }
      }
    });
    playShelfSettleSound(settings.pageTurnSound);
    setDraggingId(null);
  };

  return (
    <div
      className="space-y-5 relative"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOverlay(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverlay(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          setDragOverlay(false);
          setDroppedFiles(Array.from(e.dataTransfer.files));
          setAddOpen(true);
        }
      }}
    >
      {/* Desktop Drag-Drop Overlay */}
      {dragOverlay && (
        <div className="fixed inset-0 z-40 bg-wood-bg/85 flex items-center justify-center p-6 pointer-events-none">
          <div className="border-2 border-dashed border-accent rounded-card p-10 text-center text-[#FBF4E6] max-w-md">
            <Upload className="w-12 h-12 mx-auto mb-3 text-accent" />
            <p className="text-base font-bold">{t.shelf.dropToAdd}</p>
          </div>
        </div>
      )}

      {/* Header + Search + Add CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">{t.shelf.title}</h1>
        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-56 max-w-xs">
            <Search className="w-4 h-4 text-ink-3 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.shelf.searchPlaceholder}
              className="w-full h-11 ps-9 pe-3 rounded-full bg-card border border-line text-sm text-ink focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setDroppedFiles([]);
              setAddOpen(true);
            }}
            className="hidden sm:inline-flex items-center gap-2 h-11 px-4 rounded-full bg-primary text-white text-sm font-semibold shadow-subtle active:scale-95 transition-transform"
          >
            <Plus className="w-4 h-4" />
            <span>{t.shelf.addPdf}</span>
          </button>
        </div>
      </div>

      {/* Continue Reading Strip */}
      {continueBooks.length > 0 && (
        <section aria-label={t.shelf.continueReading}>
          <h2 className="text-xs font-semibold text-ink-2 mb-2">{t.shelf.continueReading}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {continueBooks.map((book) => {
              const ev = evalMap.get(book.id);
              const pct = Math.min(
                100,
                Math.round((book.last_page / Math.max(1, book.page_count)) * 100)
              );
              const thumb = coverMap.get(book.id);
              return (
                <button
                  key={book.id}
                  type="button"
                  onClick={(e) => handleOpenBookFromEl(book, e.currentTarget)}
                  className="bg-card border border-line rounded-card p-3 shadow-subtle hover:shadow-card transition-shadow flex items-center gap-3 text-start min-h-[76px]"
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      className="w-11 h-16 object-cover rounded-md border border-line shrink-0"
                    />
                  ) : (
                    <div
                      className="w-11 h-16 rounded-md shrink-0"
                      style={{ backgroundColor: book.spine_color || '#8B4333' }}
                    />
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm text-ink truncate" dir="auto">
                      {book.title}
                    </p>
                    <p className="text-xs text-ink-2 mt-1">
                      {ev && ev.targetToday > 0
                        ? interp(t.shelf.todayProgressShort, {
                            x: ev.todayProgress,
                            y: ev.targetToday,
                          })
                        : `${fmt(pct)}${t.shelf.percentRead}`}
                    </p>
                  </div>
                  {/* Mini circular ring */}
                  <div className="relative w-10 h-10 shrink-0 flex items-center justify-center">
                    <svg viewBox="0 0 36 36" className="w-10 h-10 -rotate-90">
                      <circle
                        cx="18"
                        cy="18"
                        r="14"
                        fill="none"
                        stroke="var(--line)"
                        strokeWidth="3.5"
                      />
                      <circle
                        cx="18"
                        cy="18"
                        r="14"
                        fill="none"
                        stroke={ev?.goalMetToday ? 'var(--sage)' : 'var(--primary)'}
                        strokeWidth="3.5"
                        strokeDasharray={`${Math.round((pct / 100) * 88)} 88`}
                        strokeLinecap="round"
                      />
                    </svg>
                    <span className="text-[10px] font-bold text-ink-2 absolute">
                      {fmt(pct)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Shelves Chips + Sort */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedShelfId('all')}
            className={`h-9 px-3.5 rounded-chip text-xs font-medium shrink-0 border transition-colors ${
              selectedShelfId === 'all'
                ? 'bg-primary text-white border-primary'
                : 'bg-card text-ink-2 border-line hover:bg-paper-2'
            }`}
          >
            {t.shelf.allShelf}
          </button>
          <button
            type="button"
            onClick={() => setSelectedShelfId('reading')}
            className={`h-9 px-3.5 rounded-chip text-xs font-medium shrink-0 border transition-colors ${
              selectedShelfId === 'reading'
                ? 'bg-primary text-white border-primary'
                : 'bg-card text-ink-2 border-line hover:bg-paper-2'
            }`}
          >
            {t.shelf.readingShelf}
          </button>
          {shelves
            .filter((s) => !s.id.startsWith('shelf_all_'))
            .map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedShelfId(s.id)}
                className={`h-9 px-3.5 rounded-chip text-xs font-medium shrink-0 border transition-colors ${
                  selectedShelfId === s.id
                    ? 'bg-primary text-white border-primary'
                    : 'bg-card text-ink-2 border-line hover:bg-paper-2'
                }`}
              >
                {s.name}
              </button>
            ))}

          {!newShelfMode ? (
            <button
              type="button"
              onClick={() => setNewShelfMode(true)}
              className="h-9 px-3 rounded-chip text-xs text-primary-text border border-dashed border-line hover:border-primary inline-flex items-center gap-1 shrink-0"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>{t.shelf.newShelf}</span>
            </button>
          ) : (
            <form onSubmit={handleCreateShelf} className="inline-flex items-center gap-1.5 shrink-0">
              <input
                type="text"
                autoFocus
                value={newShelfName}
                onChange={(e) => setNewShelfName(e.target.value)}
                placeholder={t.shelf.shelfNamePlaceholder}
                className="h-9 px-2.5 rounded-chip bg-card border border-primary text-xs w-32"
              />
              <button
                type="submit"
                className="h-9 px-3 rounded-chip bg-primary text-white text-xs font-semibold"
              >
                {t.shelf.createShelf}
              </button>
              <button
                type="button"
                onClick={() => setNewShelfMode(false)}
                className="h-9 px-2 text-xs text-ink-3"
              >
                {t.shelf.cancel}
              </button>
            </form>
          )}
        </div>

        <select
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as SortMode)}
          className="h-9 px-2.5 rounded-chip bg-card border border-line text-xs text-ink-2"
          aria-label="Sort books"
        >
          <option value="manual">{t.shelf.sortManual}</option>
          <option value="recent">{t.shelf.sortRecent}</option>
          <option value="title">{t.shelf.sortTitle}</option>
          <option value="progress">{t.shelf.sortProgress}</option>
        </select>
      </div>

      {/* Wooden Bookcase */}
      {filteredBooks.length === 0 ? (
        <div className="rounded-card bg-wood-bg p-8 sm:p-12 text-center shadow-card">
          {/* Empty wood plank illustration */}
          <svg viewBox="0 0 260 110" className="w-56 h-24 mx-auto mb-3" aria-hidden="true">
            <rect x="20" y="72" width="220" height="16" rx="5" fill="#8B5A3C" />
            <rect x="22" y="72" width="216" height="4" rx="2" fill="#A9714B" />
            <path
              d="M95 68c0-18 14-34 35-34s35 16 35 34"
              fill="none"
              stroke="#E6D8BF"
              strokeOpacity="0.45"
              strokeWidth="2"
              strokeDasharray="4 4"
            />
          </svg>
          <p className="text-base font-bold text-[#FBF4E6]">{t.shelf.emptyTitle}</p>
          <p className="text-xs text-[#CDBBA0] mt-1 mb-5">{t.shelf.emptySubtitle}</p>
          <button
            type="button"
            onClick={() => {
              setDroppedFiles([]);
              setAddOpen(true);
            }}
            className="inline-flex items-center gap-2 h-12 px-6 rounded-full bg-primary text-white font-semibold shadow-float"
          >
            <Plus className="w-5 h-5" />
            <span>{t.shelf.addPdf}</span>
          </button>
        </div>
      ) : (
        <div className="rounded-card bg-wood-bg p-3 sm:p-5 shadow-card space-y-6">
          {rows.map((rowBooks, rIdx) => (
            <div key={rIdx}>
              <div
                role="list"
                className="flex items-end gap-1.5 sm:gap-2 px-2 min-h-[190px] overflow-x-auto pb-0.5"
                style={{ direction: isRtl ? 'rtl' : 'ltr' }}
              >
                {rowBooks.map((book) => {
                  const spineW = computeSpineWidth(book.page_count);
                  const spineH = computeSpineHeight(book.id);
                  const bg = book.spine_color || '#8B4333';
                  const fg = pickSpineTextColor(bg);
                  const ev = evalMap.get(book.id);
                  const goalUnmetToday = Boolean(ev && ev.targetToday > 0 && !ev.goalMetToday);

                  return (
                    <div
                      key={book.id}
                      role="listitem"
                      draggable
                      onDragStart={() => setDraggingId(book.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleSpineDrop(book.id)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setDetailBook(book);
                      }}
                      onPointerDown={() => {
                        longPressTimer.current = window.setTimeout(() => {
                          setDetailBook(book);
                        }, 520);
                      }}
                      onPointerUp={() => {
                        if (longPressTimer.current) {
                          clearTimeout(longPressTimer.current);
                          longPressTimer.current = null;
                        }
                      }}
                      onPointerLeave={() => {
                        if (longPressTimer.current) {
                          clearTimeout(longPressTimer.current);
                          longPressTimer.current = null;
                        }
                      }}
                      className={`group relative shrink-0 select-none transition-transform duration-150 hover:-translate-y-1.5 ${
                        draggingId === book.id ? 'opacity-60 scale-105' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => handleOpenBookFromEl(book, e.currentTarget)}
                        title={book.title}
                        aria-label={`${book.title}, ${fmt(
                          Math.round((book.last_page / Math.max(1, book.page_count)) * 100)
                        )}${t.shelf.percentRead}`}
                        className="relative flex flex-col items-center justify-between py-2.5 px-1 rounded-t-[5px] rounded-b-[2px] shadow-float focus:outline-none focus:ring-2 focus:ring-accent"
                        style={{
                          width: `${spineW}px`,
                          height: `${spineH}px`,
                          backgroundColor: bg,
                          color: fg,
                          backgroundImage:
                            'linear-gradient(90deg, rgba(255,255,255,0.16) 0%, transparent 25%, rgba(0,0,0,0.18) 100%)',
                        }}
                      >
                        {/* Status Ribbon at top */}
                        {book.status === 'finished' ? (
                          <span
                            className="w-4 h-5 bg-sage text-white rounded-b-sm flex items-center justify-center shadow-sm shrink-0"
                            title={t.shelf.statusFinished}
                          >
                            <Check className="w-2.5 h-2.5" strokeWidth={3} />
                          </span>
                        ) : book.status === 'reading' ? (
                          <span
                            className="w-2.5 h-4 bg-accent rounded-b-sm shadow-sm shrink-0"
                            title={t.shelf.statusReading}
                          />
                        ) : (
                          <span className="h-2 shrink-0" />
                        )}

                        {/* Vertical Spine Title */}
                        <span
                          className="spine-title text-[12px] sm:text-[13px] font-semibold tracking-tight overflow-hidden text-ellipsis whitespace-nowrap max-h-[120px]"
                          dir="auto"
                        >
                          {book.title}
                        </span>

                        {/* Unmet daily goal dot at bottom */}
                        {goalUnmetToday ? (
                          <span
                            className="w-2 h-2 rounded-full bg-accent ring-2 ring-black/20 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <span className="h-2 shrink-0" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
              {/* 14px Wood Plank */}
              <div className="wood-plank h-[14px] rounded-sm w-full" />
            </div>
          ))}
        </div>
      )}

      {/* Mobile Floating Action Button */}
      <button
        type="button"
        onClick={() => {
          setDroppedFiles([]);
          setAddOpen(true);
        }}
        className="sm:hidden fixed bottom-20 end-4 z-20 w-14 h-14 rounded-full bg-primary text-white shadow-float flex items-center justify-center active:scale-95 transition-transform"
        aria-label={t.shelf.addPdf}
      >
        <Plus className="w-6 h-6" />
      </button>

      <AddBookSheet
        open={addOpen}
        onClose={() => {
          setAddOpen(false);
          setDroppedFiles([]);
        }}
        activeShelfId={selectedShelfId !== 'all' && selectedShelfId !== 'reading' ? selectedShelfId : null}
        initialFiles={droppedFiles}
      />

      <BookDetailSheet
        book={detailBook}
        coverUrl={detailBook ? coverMap.get(detailBook.id) : undefined}
        goal={detailBook ? goalMap.get(detailBook.id) : undefined}
        shelves={shelves}
        onClose={() => setDetailBook(null)}
        onOpenBook={(b) => handleOpenBookFromEl(b, null)}
        onOpenGoal={(b) => setGoalBook(b)}
      />

      {goalBook && (
        <GoalSetupSheet
          book={goalBook}
          existingGoal={goalMap.get(goalBook.id) ?? null}
          onClose={() => setGoalBook(null)}
        />
      )}
    </div>
  );
};
