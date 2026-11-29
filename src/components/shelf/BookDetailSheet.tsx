import React, { useState } from 'react';
import { BookOpen, Target, Trash2, X } from 'lucide-react';
import { db, enqueueOutbox } from '../../db/dexie';
import { CURATED_SPINE_COLORS } from '../../engines/coverColor';
import { useAppStore, useT } from '../../store/useAppStore';
import type { Book, Goal, Shelf } from '../../types/models';

interface BookDetailSheetProps {
  book: Book | null;
  coverUrl?: string;
  goal?: Goal | null;
  shelves: Shelf[];
  onClose: () => void;
  onOpenBook: (book: Book) => void;
  onOpenGoal: (book: Book) => void;
}

export const BookDetailSheet: React.FC<BookDetailSheetProps> = ({
  book,
  coverUrl,
  goal,
  shelves,
  onClose,
  onOpenBook,
  onOpenGoal,
}) => {
  const showToast = useAppStore((s) => s.showToast);
  const { t, fmt, interp } = useT();

  const [title, setTitle] = useState(book?.title ?? '');
  const [author, setAuthor] = useState(book?.author ?? '');
  const [spineColor, setSpineColor] = useState(book?.spine_color ?? '');
  const [readingDir, setReadingDir] = useState<'ltr' | 'rtl'>(book?.reading_dir ?? 'ltr');
  const [shelfId, setShelfId] = useState<string>(book?.shelf_id ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [keepVocab, setKeepVocab] = useState(true);

  React.useEffect(() => {
    if (book) {
      setTitle(book.title);
      setAuthor(book.author ?? '');
      setSpineColor(book.spine_color ?? '');
      setReadingDir(book.reading_dir);
      setShelfId(book.shelf_id ?? '');
      setConfirmDelete(false);
      setKeepVocab(true);
    }
  }, [book]);

  if (!book) return null;

  const progressPct = Math.round((book.last_page / Math.max(1, book.page_count)) * 100);

  const handleSave = async () => {
    const cover = await db.covers.get(book.id);
    const updated: Book = {
      ...book,
      title: title.trim() || book.title,
      author: author.trim() || null,
      spine_color: spineColor || cover?.dominantColor || book.spine_color,
      reading_dir: readingDir,
      shelf_id: shelfId || null,
      updated_at: Date.now(),
    };
    await db.books.put(updated);
    await enqueueOutbox('books', book.id, 'upsert', updated);
    onClose();
  };

  const handleDelete = async () => {
    const now = Date.now();
    await db.transaction(
      'rw',
      [db.books, db.files, db.covers, db.pageText, db.annotations, db.goals, db.vocab, db.outbox],
      async () => {
        const softBook: Book = { ...book, deleted_at: now, updated_at: now };
        await db.books.put(softBook);
        await enqueueOutbox('books', book.id, 'upsert', softBook);

        await db.files.delete(book.id);
        await db.covers.delete(book.id);
        await db.pageText.where('bookId').equals(book.id).delete();

        const anns = await db.annotations.where('book_id').equals(book.id).toArray();
        for (const a of anns) {
          const upd = { ...a, deleted_at: now, updated_at: now };
          await db.annotations.put(upd);
          await enqueueOutbox('annotations', a.id, 'upsert', upd);
        }

        const bGoals = await db.goals.where('book_id').equals(book.id).toArray();
        for (const g of bGoals) {
          const upd = { ...g, status: 'cancelled' as const, deleted_at: now, updated_at: now };
          await db.goals.put(upd);
          await enqueueOutbox('goals', g.id, 'upsert', upd);
        }

        if (!keepVocab) {
          const bVocab = await db.vocab.where('book_id').equals(book.id).toArray();
          for (const v of bVocab) {
            const upd = { ...v, deleted_at: now, updated_at: now };
            await db.vocab.put(upd);
            await enqueueOutbox('vocab', v.id, 'upsert', upd);
          }
        }
      }
    );
    showToast({ message: book.title });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
      style={{ backgroundColor: 'var(--sheet-backdrop)' }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-card border border-line rounded-t-sheet md:rounded-card w-full max-w-lg max-h-[90dvh] overflow-y-auto p-5 pb-safe shadow-float">
        <div className="w-9 h-1 rounded-full bg-line mx-auto mb-4 md:hidden" />

        <div className="flex items-start gap-4 mb-5">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={book.title}
              className="w-16 h-24 object-cover rounded-lg border border-line shrink-0"
            />
          ) : (
            <div
              className="w-16 h-24 rounded-lg shrink-0"
              style={{ backgroundColor: book.spine_color || '#8B4333' }}
            />
          )}
          <div className="flex-1 min-w-0">
            <h2 className="font-bold text-base text-ink truncate" dir="auto">
              {book.title}
            </h2>
            <p className="text-xs text-ink-2 mt-1">
              {fmt(book.page_count)} {t.shelf.pagesUnit} · {fmt(progressPct)}
              {t.shelf.percentRead}
            </p>
            <p className="text-xs text-ink-3 mt-1">
              {goal ? `${goal.start_date} → ${goal.end_date}` : t.shelf.noGoalYet}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-ink-3 hover:text-ink rounded-full"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Primary Quick Actions */}
        <div className="grid grid-cols-2 gap-2.5 mb-5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenBook(book);
            }}
            className="h-11 rounded-full bg-primary text-white font-semibold text-sm flex items-center justify-center gap-2"
          >
            <BookOpen className="w-4 h-4" />
            {t.shelf.openBook}
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenGoal(book);
            }}
            className="h-11 rounded-full border-[1.5px] border-primary text-primary-text font-semibold text-sm flex items-center justify-center gap-2"
          >
            <Target className="w-4 h-4" />
            {t.shelf.setGoal}
          </button>
        </div>

        {!confirmDelete ? (
          <div className="space-y-4 border-t border-line pt-4">
            <h3 className="text-xs font-bold text-ink-2">{t.shelf.editBook}</h3>

            <div>
              <label className="block text-xs text-ink-2 mb-1">{t.shelf.bookTitle}</label>
              <input
                type="text"
                dir="auto"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-11 px-3 rounded-chip bg-paper-2 border border-line text-sm text-ink"
              />
            </div>

            <div>
              <label className="block text-xs text-ink-2 mb-1">{t.shelf.bookAuthor}</label>
              <input
                type="text"
                dir="auto"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                className="w-full h-11 px-3 rounded-chip bg-paper-2 border border-line text-sm text-ink"
              />
            </div>

            {/* 12 Warm Spine Colors */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs text-ink-2">{t.shelf.spineColor}</label>
                <button
                  type="button"
                  onClick={() => setSpineColor('')}
                  className="text-xs text-primary-text hover:underline"
                >
                  {t.shelf.autoColor}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {CURATED_SPINE_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setSpineColor(hex)}
                    className={`w-7 h-7 rounded-full border-2 transition-transform ${
                      spineColor === hex ? 'border-ink scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={hex}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-ink-2 mb-1">{t.shelf.readingDir}</label>
                <select
                  value={readingDir}
                  onChange={(e) => setReadingDir(e.target.value as 'ltr' | 'rtl')}
                  className="w-full h-11 px-2.5 rounded-chip bg-paper-2 border border-line text-xs text-ink"
                >
                  <option value="ltr">{t.shelf.ltrEnglish}</option>
                  <option value="rtl">{t.shelf.rtlPersian}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-ink-2 mb-1">{t.shelf.moveToShelf}</label>
                <select
                  value={shelfId}
                  onChange={(e) => setShelfId(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-chip bg-paper-2 border border-line text-xs text-ink"
                >
                  <option value="">{t.shelf.allShelf}</option>
                  {shelves.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 text-xs text-danger hover:underline px-2 py-2"
              >
                <Trash2 className="w-4 h-4" />
                {t.shelf.deleteBtn}
              </button>

              <button
                type="button"
                onClick={handleSave}
                className="px-6 h-11 rounded-full bg-primary text-white text-sm font-semibold"
              >
                {t.shelf.save}
              </button>
            </div>
          </div>
        ) : (
          <div className="border-t border-line pt-4 space-y-3">
            <p className="text-sm font-semibold text-ink">
              {interp(t.shelf.deleteConfirmTitle, { title: book.title })}
            </p>
            <label className="flex items-center gap-2 text-xs text-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={keepVocab}
                onChange={(e) => setKeepVocab(e.target.checked)}
                className="accent-primary w-4 h-4"
              />
              <span>{t.shelf.deleteKeepVocab}</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-4 h-10 rounded-chip border border-line text-xs text-ink-2"
              >
                {t.shelf.cancel}
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="px-4 h-10 rounded-full bg-danger text-white text-xs font-semibold"
              >
                {t.shelf.deleteBtn}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
