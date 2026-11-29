import React, { useMemo, useState } from 'react';
import { CheckCircle2, RotateCcw, Volume2, X } from 'lucide-react';
import { db, enqueueOutbox, uuidv7 } from '../../db/dexie';
import { evaluateMedals } from '../../engines/medalEngine';
import { calculateSrsNext, previewSrsIntervals, type SrsRating } from '../../engines/srsEngine';
import { speakEnglishWord } from '../../services/ttsService';
import { useAppStore, useT } from '../../store/useAppStore';
import type { ReviewLog, Vocab } from '../../types/models';

interface ReviewSessionViewProps {
  cards: Vocab[];
  onClose: () => void;
}

export const ReviewSessionView: React.FC<ReviewSessionViewProps> = ({ cards, onClose }) => {
  const userId = useAppStore((s) => s.userId);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const enqueueMedals = useAppStore((s) => s.enqueueMedals);
  const { t, fmt, interp, todayKey } = useT();

  const [queue, setQueue] = useState<Vocab[]>(() => [...cards]);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [typedAnswer, setTypedAnswer] = useState('');
  const [typedChecked, setTypedChecked] = useState<boolean | null>(null);
  const [reviewedTotal, setReviewedTotal] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);

  const current = queue[index];
  const isDone = !current;
  const intervals = useMemo(() => (current ? previewSrsIntervals(current) : null), [current]);

  const buildCloze = (sentence: string | null, word: string) => {
    if (!sentence) return '';
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return sentence.replace(new RegExp(`\\b${esc}\\b`, 'i'), '_____');
  };

  const handleRate = async (rating: SrsRating) => {
    if (!current) return;
    const now = Date.now();
    const nextSrs = calculateSrsNext(current, rating, now, settings.dayStartHour);
    const updatedVocab: Vocab = {
      ...current,
      ...nextSrs,
      updated_at: now,
    };

    const reviewLog: ReviewLog = {
      id: uuidv7(),
      user_id: userId,
      vocab_id: current.id,
      reviewed_at: now,
      rating,
      interval_before: current.interval_days,
      interval_after: nextSrs.interval_days,
    };

    await db.transaction('rw', [db.vocab, db.reviews, db.outbox], async () => {
      await db.vocab.put(updatedVocab);
      await enqueueOutbox('vocab', updatedVocab.id, 'upsert', updatedVocab);
      await db.reviews.put(reviewLog);
      await enqueueOutbox('reviews', reviewLog.id, 'upsert', reviewLog);
    });

    setReviewedTotal((c) => c + 1);
    if (rating >= 2) setCorrectCount((c) => c + 1);

    // If "Again", re-insert ~10 cards later in this session (Section 10.3)
    if (rating === 0) {
      const nextQueue = [...queue];
      const insertAt = Math.min(nextQueue.length, index + 10);
      nextQueue.splice(insertAt, 0, updatedVocab);
      setQueue(nextQueue);
    }

    const nextIdx = index + 1;
    setFlipped(false);
    setTypedAnswer('');
    setTypedChecked(null);
    setIndex(nextIdx);

    if (nextIdx >= queue.length && rating !== 0) {
      // Evaluate medals (e.g., first-review, vocab mastered)
      const [books, goals, pageReads, dailyStats, vocab, reviews, existingMedals] =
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
        books,
        goals,
        pageReads,
        dailyStats,
        vocab,
        reviews,
        existingMedals,
      });
      if (earned.length > 0) {
        await db.medals.bulkPut(earned);
        for (const m of earned) await enqueueOutbox('medals', m.id, 'union', m);
        enqueueMedals(earned);
      }
    }
  };

  const revealCard = () => {
    setFlipped(true);
    if (settings.srsAutoPronounce && current) {
      speakEnglishWord(current.text, settings.ttsAccent, settings.ttsRate);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-paper flex flex-col p-4 sm:p-6">
      <div className="max-w-lg w-full mx-auto flex flex-col flex-1">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 mb-4">
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-paper-2 text-ink"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex-1 h-2 bg-line rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-300"
              style={{
                width: `${Math.min(
                  100,
                  Math.round((index / Math.max(1, queue.length)) * 100)
                )}%`,
              }}
            />
          </div>

          <select
            value={settings.srsDirection}
            onChange={(e) =>
              updateSettings({ srsDirection: e.target.value as typeof settings.srsDirection })
            }
            className="h-9 px-2 rounded-chip bg-card border border-line text-xs text-ink-2"
            aria-label={t.vocab.directionLabel}
          >
            <option value="en-to-fa">{t.vocab.dirEnFa}</option>
            <option value="fa-to-en">{t.vocab.dirFaEn}</option>
            <option value="type">{t.vocab.dirType}</option>
          </select>
        </div>

        {isDone ? (
          <div className="my-auto bg-card border border-line rounded-card p-8 text-center shadow-card space-y-4">
            <CheckCircle2 className="w-14 h-14 text-sage mx-auto" />
            <h2 className="text-xl font-bold text-ink">{t.vocab.sessionDoneTitle}</h2>
            <p className="text-sm text-ink-2">
              {interp(t.vocab.sessionDoneBody, { total: reviewedTotal, correct: correctCount })}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="w-full h-12 rounded-full bg-primary text-white font-semibold"
            >
              {t.vocab.backToVocab}
            </button>
          </div>
        ) : (
          <div className="flex-1 flex flex-col justify-center gap-5">
            <div
              onClick={() => {
                if (!flipped && settings.srsDirection !== 'type') revealCard();
              }}
              className="bg-card border border-line rounded-card shadow-card p-6 sm:p-8 min-h-[280px] flex flex-col items-center justify-center text-center cursor-pointer transition-all"
            >
              {/* Front */}
              {!flipped ? (
                <div className="space-y-4 w-full">
                  {settings.srsDirection === 'fa-to-en' || settings.srsDirection === 'type' ? (
                    <p className="text-2xl font-bold text-primary-text">{current.meaning_fa}</p>
                  ) : (
                    <>
                      <p className="font-serif text-3xl font-bold text-ink ltr-isolate" dir="ltr">
                        {current.text}
                      </p>
                      {current.ipa && (
                        <p className="text-xs text-ink-3 font-mono ltr-isolate" dir="ltr">
                          {current.ipa}
                        </p>
                      )}
                    </>
                  )}

                  {current.context_sentence && (
                    <p
                      className="text-sm text-ink-2 font-serif leading-relaxed ltr-isolate"
                      dir="ltr"
                    >
                      {buildCloze(current.context_sentence, current.text)}
                    </p>
                  )}

                  {settings.srsDirection === 'type' && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex gap-2 max-w-xs mx-auto pt-2"
                    >
                      <input
                        type="text"
                        dir="ltr"
                        value={typedAnswer}
                        onChange={(e) => setTypedAnswer(e.target.value)}
                        placeholder={t.vocab.typeAnswerPlaceholder}
                        className="flex-1 h-11 px-3 rounded-chip bg-paper-2 border border-line text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setTypedChecked(
                            typedAnswer.trim().toLowerCase() === current.text.toLowerCase()
                          );
                          revealCard();
                        }}
                        className="px-4 h-11 rounded-full bg-primary text-white text-xs font-semibold"
                      >
                        {t.vocab.checkAnswer}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                /* Back */
                <div className="space-y-4 w-full">
                  {typedChecked !== null && (
                    <span
                      className={`inline-block px-3 py-1 rounded-full text-xs font-semibold ${
                        typedChecked ? 'bg-sage/20 text-sage' : 'bg-danger/15 text-danger'
                      }`}
                    >
                      {typedAnswer}
                    </span>
                  )}
                  <div className="flex items-center justify-center gap-2">
                    <p className="font-serif text-2xl font-bold text-ink ltr-isolate" dir="ltr">
                      {current.text}
                    </p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        speakEnglishWord(current.text, settings.ttsAccent, settings.ttsRate);
                      }}
                      className="p-2 rounded-full bg-paper-2 text-ink-2 hover:text-primary"
                      aria-label={t.translate.pronounce}
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-xl font-bold text-primary-text">{current.meaning_fa}</p>
                  {current.context_sentence && (
                    <p className="text-sm text-ink-2 font-serif ltr-isolate" dir="ltr">
                      {current.context_sentence}
                    </p>
                  )}
                  {current.note && <p className="text-xs text-sky">{current.note}</p>}
                </div>
              )}
            </div>

            {!flipped ? (
              <button
                type="button"
                onClick={revealCard}
                className="w-full h-12 rounded-full bg-primary text-white font-semibold shadow-subtle flex items-center justify-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{t.vocab.showAnswer}</span>
              </button>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    [0, t.vocab.again, 'bg-danger text-white'],
                    [1, t.vocab.hard, 'bg-paper-2 text-ink border border-line'],
                    [2, t.vocab.good, 'bg-sage text-white'],
                    [3, t.vocab.easy, 'bg-sky text-white'],
                  ] as const
                ).map(([rating, label, cls]) => (
                  <button
                    key={rating}
                    type="button"
                    onClick={() => handleRate(rating)}
                    className={`h-14 rounded-card font-semibold text-xs flex flex-col items-center justify-center gap-0.5 shadow-subtle ${cls}`}
                  >
                    <span>{label}</span>
                    {intervals && (
                      <span className="text-[10px] opacity-85">
                        {intervals[rating] === 0
                          ? '10'
                          : `${fmt(intervals[rating])} ${t.vocab.dayUnit}`}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
