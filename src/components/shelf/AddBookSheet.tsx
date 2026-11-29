import React, { useRef, useState } from 'react';
import { CheckCircle2, FileUp, Lock, X } from 'lucide-react';
import { importPdfBook } from '../../services/bookImport';
import { playShelfSettleSound } from '../../engines/soundEngine';
import { useAppStore, useT } from '../../store/useAppStore';
import type { Book } from '../../types/models';

interface AddBookSheetProps {
  open: boolean;
  onClose: () => void;
  activeShelfId: string | null;
  initialFiles?: File[];
}

interface QueueEntry {
  name: string;
  stage: string;
  done: boolean;
  error?: string;
  duplicateBook?: Book;
}

export const AddBookSheet: React.FC<AddBookSheetProps> = ({
  open,
  onClose,
  activeShelfId,
  initialFiles,
}) => {
  const userId = useAppStore((s) => s.userId);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const showToast = useAppStore((s) => s.showToast);
  const openBookInReader = useAppStore((s) => s.openBookInReader);
  const { t, interp } = useT();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [processing, setProcessing] = useState(false);

  // Password modal state
  const [pwResolver, setPwResolver] = useState<{
    fileName: string;
    isRetry: boolean;
    resolve: (pw: string | null) => void;
  } | null>(null);
  const [pwInput, setPwInput] = useState('');

  React.useEffect(() => {
    if (open && initialFiles && initialFiles.length > 0 && !processing) {
      handleFiles(initialFiles);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFiles]);

  if (!open) return null;

  const requestPassword = (fileName: string, isRetry: boolean) =>
    new Promise<string | null>((resolve) => {
      setPwInput('');
      setPwResolver({ fileName, isRetry, resolve });
    });

  const handleFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    setProcessing(true);
    setQueue(list.map((f) => ({ name: f.name, stage: t.shelf.preparingBook, done: false })));

    let addedCount = 0;
    try {
      for (let i = 0; i < list.length; i++) {
        const file = list[i];
        try {
          const res = await importPdfBook(
            file,
            userId,
            activeShelfId,
            settings.readingDirDefault,
            {
              requestPassword,
              onStage: (st) => {
                setQueue((prev) =>
                  prev.map((q, idx) => (idx === i ? { ...q, stage: st } : q))
                );
              },
            }
          );

          if (res.ok) {
            addedCount += 1;
            playShelfSettleSound(settings.pageTurnSound);
            setQueue((prev) =>
              prev.map((q, idx) =>
                idx === i
                  ? { ...q, done: true, stage: interp(t.shelf.bookAdded, { title: res.book.title }) }
                  : q
              )
            );
          } else {
            const msg =
              res.reason === 'invalid_pdf'
                ? t.shelf.invalidPdf
                : res.reason === 'too_large'
                  ? t.shelf.fileTooLarge
                  : res.reason === 'duplicate'
                    ? t.shelf.duplicateBook
                    : res.reason === 'cancelled'
                      ? t.shelf.cancel
                      : t.shelf.corruptPdf;

            setQueue((prev) =>
              prev.map((q, idx) =>
                idx === i
                  ? {
                      ...q,
                      done: true,
                      error: msg,
                      duplicateBook: res.existingBook,
                    }
                  : q
              )
            );
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : t.shelf.corruptPdf;
          setQueue((prev) =>
            prev.map((q, idx) =>
              idx === i ? { ...q, done: true, error: errMsg || t.shelf.corruptPdf } : q
            )
          );
        }
      }

      if (addedCount > 0) {
        const nextCount = settings.booksAddedSinceBackup + addedCount;
        await updateSettings({ booksAddedSinceBackup: nextCount });
        if (userId === 'local' && nextCount >= 5) {
          showToast({ message: t.settings.backupReminder, durationMs: 5000 });
          await updateSettings({ booksAddedSinceBackup: 0 });
        }
      }
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
      style={{ backgroundColor: 'var(--sheet-backdrop)' }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-card border border-line rounded-t-sheet md:rounded-card w-full max-w-lg p-5 pb-safe shadow-float">
        <div className="w-9 h-1 rounded-full bg-line mx-auto mb-4 md:hidden" />
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-ink">{t.shelf.addPdf}</h2>
          <button
            type="button"
            onClick={() => {
              setQueue([]);
              onClose();
            }}
            disabled={processing}
            className="p-2 text-ink-3 hover:text-ink rounded-full disabled:opacity-40"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={processing}
          className="w-full border-2 border-dashed border-line hover:border-primary rounded-card py-8 px-4 flex flex-col items-center justify-center gap-2 text-center bg-paper/60 transition-colors"
        >
          <FileUp className="w-8 h-8 text-primary" />
          <span className="text-sm font-semibold text-ink">{t.shelf.addPdf}</span>
          <span className="text-xs text-ink-3">{t.shelf.dropToAdd}</span>
        </button>

        {queue.length > 0 && (
          <div className="mt-4 space-y-2 max-h-56 overflow-y-auto">
            {queue.map((item, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-3 p-3 rounded-chip bg-paper-2 border border-line text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink truncate ltr-isolate">{item.name}</p>
                  <p className={item.error ? 'text-danger mt-0.5' : 'text-ink-2 mt-0.5'}>
                    {item.error || item.stage}
                  </p>
                </div>
                {item.duplicateBook ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openBookInReader(item.duplicateBook!.id);
                    }}
                    className="px-3 py-1.5 rounded-full bg-primary text-white font-medium shrink-0"
                  >
                    {t.shelf.openBook}
                  </button>
                ) : item.done && !item.error ? (
                  <CheckCircle2 className="w-5 h-5 text-sage shrink-0" />
                ) : null}
              </div>
            ))}
          </div>
        )}

        {/* Password Modal for Encrypted PDF */}
        {pwResolver && (
          <div className="mt-4 p-4 rounded-card bg-paper border border-primary/40 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Lock className="w-4 h-4 text-primary" />
              <span>{t.shelf.passwordPrompt}</span>
            </div>
            {pwResolver.isRetry && (
              <p className="text-xs text-danger">{t.shelf.wrongPassword}</p>
            )}
            <input
              type="password"
              dir="ltr"
              autoFocus
              value={pwInput}
              onChange={(e) => setPwInput(e.target.value)}
              className="w-full h-11 px-3 rounded-chip bg-card border border-line text-ink"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  pwResolver.resolve(null);
                  setPwResolver(null);
                }}
                className="px-4 py-2 rounded-chip text-xs text-ink-2"
              >
                {t.shelf.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  pwResolver.resolve(pwInput);
                  setPwResolver(null);
                }}
                className="px-4 py-2 rounded-full bg-primary text-white text-xs font-semibold"
              >
                {t.shelf.openBook}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
