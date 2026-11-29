import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  CheckSquare,
  Download,
  Play,
  Search,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { exportVocabAnkiTsv, exportVocabCsv, triggerDownload } from '../../db/backup';
import { db, enqueueOutbox } from '../../db/dexie';
import { getVocabStatus, type VocabMasteryStatus } from '../../engines/srsEngine';
import { speakEnglishWord } from '../../services/ttsService';
import { useAppStore, useT } from '../../store/useAppStore';
import type { Vocab, VocabType, VocabUsage } from '../../types/models';
import { ReviewSessionView } from './ReviewSessionView';

type SortKey = 'recent' | 'alpha' | 'due' | 'book';

export const VocabView: React.FC = () => {
  const userId = useAppStore((s) => s.userId);
  const settings = useAppStore((s) => s.settings);
  const openBookInReader = useAppStore((s) => s.openBookInReader);
  const showToast = useAppStore((s) => s.showToast);
  const { t, fmt, interp, todayKey } = useT();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | VocabMasteryStatus>('all');
  const [bookFilter, setBookFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | VocabType>('all');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [detailWord, setDetailWord] = useState<Vocab | null>(null);
  const [editMeaning, setEditMeaning] = useState('');
  const [editNote, setEditNote] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [reviewCards, setReviewCards] = useState<Vocab[] | null>(null);

  const vocabList = useLiveQuery(
    () =>
      db.vocab
        .where('user_id')
        .equals(userId)
        .filter((v) => !v.deleted_at)
        .toArray(),
    [userId],
    []
  );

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

  const dueCards = useMemo(() => {
    const newCards = vocabList.filter((v) => v.reps === 0).slice(0, settings.srsNewLimit);
    const dueReview = vocabList
      .filter((v) => v.reps > 0 && (!v.due_date || v.due_date <= todayKey))
      .slice(0, settings.srsReviewLimit);
    return [...dueReview, ...newCards];
  }, [vocabList, todayKey, settings.srsNewLimit, settings.srsReviewLimit]);

  const filtered = useMemo(() => {
    let list = vocabList;
    if (statusFilter !== 'all') {
      list = list.filter((v) => getVocabStatus(v) === statusFilter);
    }
    if (bookFilter !== 'all') {
      list = list.filter((v) => v.book_id === bookFilter);
    }
    if (typeFilter !== 'all') {
      list = list.filter((v) => v.type === typeFilter);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (v) =>
          v.text.toLowerCase().includes(q) ||
          (v.lemma && v.lemma.toLowerCase().includes(q)) ||
          v.meaning_fa.toLowerCase().includes(q)
      );
    }
    const sorted = [...list];
    if (sortBy === 'recent') sorted.sort((a, b) => b.created_at - a.created_at);
    else if (sortBy === 'alpha') sorted.sort((a, b) => a.text.localeCompare(b.text));
    else if (sortBy === 'due')
      sorted.sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
    else if (sortBy === 'book')
      sorted.sort((a, b) => (a.book_title || '').localeCompare(b.book_title || ''));
    return sorted;
  }, [vocabList, statusFilter, bookFilter, typeFilter, search, sortBy]);

  const openDetail = (v: Vocab) => {
    setDetailWord(v);
    setEditMeaning(v.meaning_fa);
    setEditNote(v.note || '');
  };

  const getUsages = (v: Vocab): VocabUsage[] => {
    if (v.usages_json) {
      try {
        const arr = JSON.parse(v.usages_json);
        if (Array.isArray(arr) && arr.length > 0) return arr;
      } catch {
        // fallback
      }
    }
    if (v.book_id && v.page) {
      return [
        {
          book_id: v.book_id,
          book_title: v.book_title || '',
          page: v.page,
          context_sentence: v.context_sentence || '',
          saved_at: v.created_at,
        },
      ];
    }
    return [];
  };

  const renderSentenceWithBoldWord = (sentence: string | null, word: string) => {
    if (!sentence) return null;
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = sentence.split(new RegExp(`(\\b${esc}\\b)`, 'i'));
    return (
      <p className="text-xs text-ink-2 font-serif line-clamp-2 ltr-isolate" dir="ltr">
        {parts.map((part, i) =>
          part.toLowerCase() === word.toLowerCase() ? (
            <strong key={i} className="text-ink font-bold">
              {part}
            </strong>
          ) : (
            <span key={i}>{part}</span>
          )
        )}
      </p>
    );
  };

  const handleBulkDelete = async () => {
    const now = Date.now();
    await db.transaction('rw', [db.vocab, db.outbox], async () => {
      for (const id of selectedIds) {
        const v = await db.vocab.get(id);
        if (v) {
          const upd = { ...v, deleted_at: now, updated_at: now };
          await db.vocab.put(upd);
          await enqueueOutbox('vocab', id, 'upsert', upd);
        }
      }
    });
    setSelectedIds(new Set());
    setSelectMode(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">{t.vocab.title}</h1>
          <p className="text-xs text-ink-2">{interp(t.vocab.wordCount, { n: vocabList.length })}</p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setSelectMode((v) => !v)}
            aria-label={t.vocab.deleteSelected}
            title={t.vocab.deleteSelected}
            className="h-10 px-3 rounded-chip border border-line text-xs text-ink-2 inline-flex items-center gap-1.5"
          >
            <CheckSquare className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => triggerDownload(exportVocabCsv(vocabList), 'ghafaseh-vocab.csv')}
            className="h-10 px-3 rounded-chip border border-line text-xs text-ink-2 inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerDownload(exportVocabAnkiTsv(vocabList), 'ghafaseh-anki.tsv');
              showToast({ message: t.vocab.ankiGuide, durationMs: 5000 });
            }}
            className="h-10 px-3 rounded-chip border border-line text-xs text-ink-2 inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Anki</span>
          </button>
        </div>
      </div>

      {/* Review CTA when due cards exist */}
      {dueCards.length > 0 && (
        <button
          type="button"
          onClick={() => setReviewCards(dueCards)}
          className="w-full h-12 rounded-full bg-primary text-white font-semibold shadow-subtle flex items-center justify-center gap-2 active:scale-[0.99] transition-transform"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>{interp(t.vocab.reviewToday, { n: dueCards.length })}</span>
        </button>
      )}

      {/* Search + Filters */}
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-ink-3 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.vocab.searchPlaceholder}
            className="w-full h-11 ps-9 pe-3 rounded-chip bg-card border border-line text-sm text-ink"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', t.vocab.filterAll],
              ['new', t.vocab.filterNew],
              ['learning', t.vocab.filterLearning],
              ['mastered', t.vocab.filterMastered],
            ] as const
          ).map(([st, label]) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`h-9 px-3 rounded-chip text-xs font-medium border ${
                statusFilter === st
                  ? 'bg-primary text-white border-primary'
                  : 'bg-card text-ink-2 border-line'
              }`}
            >
              {label}
            </button>
          ))}

          <select
            value={bookFilter}
            onChange={(e) => setBookFilter(e.target.value)}
            className="h-9 px-2.5 rounded-chip bg-card border border-line text-xs text-ink-2 max-w-[160px]"
          >
            <option value="all">{t.vocab.allBooks}</option>
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | VocabType)}
            className="h-9 px-2.5 rounded-chip bg-card border border-line text-xs text-ink-2"
          >
            <option value="all">{t.vocab.allTypes}</option>
            <option value="word">{t.vocab.typeWord}</option>
            <option value="phrase">{t.vocab.typePhrase}</option>
            <option value="sentence">{t.vocab.typeSentence}</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="h-9 px-2.5 rounded-chip bg-card border border-line text-xs text-ink-2"
          >
            <option value="recent">{t.vocab.sortRecent}</option>
            <option value="alpha">{t.vocab.sortAlpha}</option>
            <option value="due">{t.vocab.sortDue}</option>
            <option value="book">{t.vocab.sortBook}</option>
          </select>
        </div>
      </div>

      {selectMode && selectedIds.size > 0 && (
        <div className="bg-paper-2 border border-line rounded-card p-3 flex items-center justify-between text-xs">
          <span>{fmt(selectedIds.size)}</span>
          <button
            type="button"
            onClick={handleBulkDelete}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-danger text-white font-semibold"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t.vocab.deleteSelected}</span>
          </button>
        </div>
      )}

      {/* Word Cards */}
      {filtered.length === 0 ? (
        <div className="bg-card border border-line rounded-card p-10 text-center space-y-2 shadow-subtle">
          <p className="text-base font-bold text-ink">{t.vocab.emptyTitle}</p>
          <p className="text-xs text-ink-2">{t.vocab.emptySubtitle}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filtered.map((v) => {
            const isSel = selectedIds.has(v.id);
            return (
              <div
                key={v.id}
                onClick={() => {
                  if (selectMode) {
                    const next = new Set(selectedIds);
                    if (next.has(v.id)) next.delete(v.id);
                    else next.add(v.id);
                    setSelectedIds(next);
                  } else {
                    openDetail(v);
                  }
                }}
                className={`bg-card border rounded-card p-4 shadow-subtle cursor-pointer transition-colors space-y-1.5 ${
                  isSel ? 'border-primary ring-2 ring-primary/30' : 'border-line hover:border-primary/50'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-serif text-lg font-bold text-ink ltr-isolate" dir="ltr">
                      {v.text}
                    </span>
                    {v.ipa && (
                      <span className="ms-2 text-xs text-ink-3 font-mono ltr-isolate" dir="ltr">
                        {v.ipa}
                      </span>
                    )}
                  </div>
                  <span className="text-sm font-bold text-primary-text text-end">
                    {v.meaning_fa}
                  </span>
                </div>

                {renderSentenceWithBoldWord(v.context_sentence, v.text)}

                {v.book_title && (
                  <p className="text-[11px] text-ink-3">
                    <span dir="auto">{v.book_title}</span>
                    {v.page ? ` · ${fmt(v.page)}` : ''}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Word Detail Sheet */}
      {detailWord && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setDetailWord(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-line rounded-t-sheet md:rounded-card w-full max-w-lg max-h-[88dvh] overflow-y-auto p-5 pb-safe shadow-float space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="font-serif text-2xl font-bold text-ink ltr-isolate" dir="ltr">
                  {detailWord.text}
                </h2>
                <button
                  type="button"
                  onClick={() =>
                    speakEnglishWord(detailWord.text, settings.ttsAccent, settings.ttsRate)
                  }
                  className="p-2 rounded-full bg-paper-2 text-ink-2 hover:text-primary"
                >
                  <Volume2 className="w-4 h-4" />
                </button>
              </div>
              <button type="button" onClick={() => setDetailWord(null)}>
                <X className="w-5 h-5 text-ink-3" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-ink-2 mb-1">{t.translate.editMeaning}</label>
              <input
                type="text"
                value={editMeaning}
                onChange={(e) => setEditMeaning(e.target.value)}
                className="w-full h-11 px-3 rounded-chip bg-paper-2 border border-line text-sm"
              />
            </div>

            <div>
              <label className="block text-xs text-ink-2 mb-1">{t.vocab.mnemonicNote}</label>
              <textarea
                rows={2}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="w-full p-3 rounded-chip bg-paper-2 border border-line text-sm"
              />
            </div>

            {/* All Book Usages */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-ink-2">{t.vocab.usagesTitle}</h3>
              {getUsages(detailWord).map((u, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-chip bg-paper-2 border border-line text-xs space-y-1.5"
                >
                  <p className="font-serif text-ink ltr-isolate" dir="ltr">
                    {u.context_sentence}
                  </p>
                  <div className="flex items-center justify-between text-ink-3">
                    <span dir="auto">
                      {u.book_title} · {fmt(u.page)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDetailWord(null);
                        openBookInReader(u.book_id, {
                          page: u.page,
                          highlightWord: detailWord.text,
                        });
                      }}
                      className="inline-flex items-center gap-1 text-primary-text font-semibold hover:underline"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{t.vocab.jumpToPage}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={async () => {
                  const now = Date.now();
                  const del = { ...detailWord, deleted_at: now, updated_at: now };
                  await db.vocab.put(del);
                  await enqueueOutbox('vocab', detailWord.id, 'upsert', del);
                  setDetailWord(null);
                }}
                className="text-xs text-danger hover:underline inline-flex items-center gap-1"
              >
                <Trash2 className="w-4 h-4" />
                <span>{t.shelf.deleteBtn}</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const upd: Vocab = {
                    ...detailWord,
                    meaning_fa: editMeaning.trim() || detailWord.meaning_fa,
                    note: editNote.trim() || null,
                    updated_at: Date.now(),
                  };
                  await db.vocab.put(upd);
                  await enqueueOutbox('vocab', upd.id, 'upsert', upd);
                  setDetailWord(null);
                }}
                className="px-6 h-11 rounded-full bg-primary text-white text-sm font-semibold"
              >
                {t.shelf.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewCards && (
        <ReviewSessionView cards={reviewCards} onClose={() => setReviewCards(null)} />
      )}
    </div>
  );
};
