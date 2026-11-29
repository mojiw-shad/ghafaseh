import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Calendar, Pause, Play, Trash2, X } from 'lucide-react';
import { db, enqueueOutbox, uuidv7 } from '../../db/dexie';
import {
  computeReadingPace,
  computeResumedEndDate,
  countActiveDays,
  parseRestWeekdays,
} from '../../engines/goalEngine';
import { useAppStore, useT } from '../../store/useAppStore';
import type { Book, Goal } from '../../types/models';
import { addDays, diffDays, formatReadableDate, formatShortWeekday } from '../../utils/calendar';

interface GoalSetupSheetProps {
  book: Book;
  existingGoal: Goal | null;
  onClose: () => void;
}

export const GoalSetupSheet: React.FC<GoalSetupSheetProps> = ({
  book,
  existingGoal,
  onClose,
}) => {
  const userId = useAppStore((s) => s.userId);
  const settings = useAppStore((s) => s.settings);
  const showToast = useAppStore((s) => s.showToast);
  const { t, lang, fmt, interp, todayKey } = useT();

  const initialDays = existingGoal
    ? Math.max(1, diffDays(todayKey, existingGoal.end_date) + 1)
    : 30;

  const [mode, setMode] = useState<'days' | 'date'>('days');
  const [daysCount, setDaysCount] = useState<number>(initialDays);
  const [endDate, setEndDate] = useState<string>(
    existingGoal?.end_date || addDays(todayKey, 29)
  );
  const [firstPage, setFirstPage] = useState<number>(
    existingGoal?.first_page ?? Math.max(1, book.last_page)
  );
  const [lastPage, setLastPage] = useState<number>(
    existingGoal?.last_page ?? book.page_count
  );
  const [restWeekdays, setRestWeekdays] = useState<number[]>(
    existingGoal
      ? parseRestWeekdays(existingGoal.rest_weekdays)
      : settings.defaultRestWeekdays
  );
  const [reminderTime, setReminderTime] = useState<string>(
    existingGoal?.reminder_time || settings.reminderTime || '20:30'
  );

  const pageReads = useLiveQuery(
    () => db.page_reads.where('user_id').equals(userId).toArray(),
    [userId],
    []
  );
  const pageTexts = useLiveQuery(
    () => db.pageText.where('bookId').equals(book.id).toArray(),
    [book.id],
    []
  );

  const pace = useMemo(() => computeReadingPace(pageReads, pageTexts), [pageReads, pageTexts]);

  const effectiveEndDate =
    mode === 'days' ? addDays(todayKey, Math.max(1, daysCount) - 1) : endDate;

  const safeFirst = Math.max(1, Math.min(book.page_count, firstPage));
  const safeLast = Math.max(safeFirst, Math.min(book.page_count, lastPage));
  const readInRange = pageReads.filter(
    (pr) => pr.book_id === book.id && pr.page >= safeFirst && pr.page <= safeLast
  ).length;
  const remainingPages = Math.max(1, safeLast - safeFirst + 1 - readInRange);
  const activeDays = Math.max(1, countActiveDays(todayKey, effectiveEndDate, restWeekdays));
  const pagesPerDay = Math.ceil(remainingPages / activeDays);
  const minutesPerDay = Math.max(1, Math.round((pagesPerDay * pace.avgSecondsPerPage) / 60));
  const isHeavy = pagesPerDay > 60 || minutesPerDay > 90;

  const toggleRestDay = (wd: number) => {
    setRestWeekdays((prev) =>
      prev.includes(wd) ? prev.filter((x) => x !== wd) : [...prev, wd]
    );
  };

  const handleSave = async () => {
    const now = Date.now();
    const goal: Goal = {
      id: existingGoal?.id || uuidv7(),
      user_id: userId,
      book_id: book.id,
      start_date: existingGoal?.start_date || todayKey,
      end_date: effectiveEndDate < todayKey ? todayKey : effectiveEndDate,
      first_page: safeFirst,
      last_page: safeLast,
      rest_weekdays: JSON.stringify(restWeekdays),
      status: 'active',
      reminder_time: reminderTime || null,
      paused_at: null,
      created_at: existingGoal?.created_at || now,
      updated_at: now,
      deleted_at: null,
    };
    await db.goals.put(goal);
    await enqueueOutbox('goals', goal.id, 'upsert', goal);
    onClose();
  };

  const handlePauseToggle = async () => {
    if (!existingGoal) return;
    const now = Date.now();
    if (existingGoal.status === 'paused') {
      const resumedEnd = computeResumedEndDate(existingGoal, todayKey);
      const upd: Goal = {
        ...existingGoal,
        status: 'active',
        end_date: resumedEnd,
        paused_at: null,
        updated_at: now,
      };
      await db.goals.put(upd);
      await enqueueOutbox('goals', upd.id, 'upsert', upd);
    } else {
      const upd: Goal = {
        ...existingGoal,
        status: 'paused',
        paused_at: now,
        updated_at: now,
      };
      await db.goals.put(upd);
      await enqueueOutbox('goals', upd.id, 'upsert', upd);
    }
    onClose();
  };

  const handleCancelGoal = async () => {
    if (!existingGoal) return;
    const upd: Goal = {
      ...existingGoal,
      status: 'cancelled',
      deleted_at: Date.now(),
      updated_at: Date.now(),
    };
    await db.goals.put(upd);
    await enqueueOutbox('goals', upd.id, 'upsert', upd);
    showToast({ message: t.goal.cancelGoal });
    onClose();
  };

  const presets = [7, 14, 30, 60];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
      style={{ backgroundColor: 'var(--sheet-backdrop)' }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-card border border-line rounded-t-sheet md:rounded-card w-full max-w-lg max-h-[90dvh] overflow-y-auto p-5 pb-safe shadow-float">
        <div className="w-9 h-1 rounded-full bg-line mx-auto mb-4 md:hidden" />

        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-bold text-ink">{t.goal.title}</h2>
            <p className="text-xs text-ink-2 truncate max-w-xs" dir="auto">
              {book.title} · {fmt(book.page_count)} {t.shelf.pagesUnit}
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

        {/* Mode Toggle */}
        <div className="flex gap-2 mb-4">
          <button
            type="button"
            onClick={() => setMode('days')}
            className={`flex-1 h-10 rounded-chip text-xs font-semibold border ${
              mode === 'days'
                ? 'bg-primary text-white border-primary'
                : 'bg-paper-2 text-ink-2 border-line'
            }`}
          >
            {t.goal.howManyDays}
          </button>
          <button
            type="button"
            onClick={() => setMode('date')}
            className={`flex-1 h-10 rounded-chip text-xs font-semibold border inline-flex items-center justify-center gap-1.5 ${
              mode === 'date'
                ? 'bg-primary text-white border-primary'
                : 'bg-paper-2 text-ink-2 border-line'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>{t.goal.byDate}</span>
          </button>
        </div>

        {mode === 'days' ? (
          <div className="flex items-center gap-2 mb-4 flex-wrap">
            {presets.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDaysCount(d)}
                className={`h-10 px-4 rounded-chip text-sm font-semibold border ${
                  daysCount === d
                    ? 'bg-primary text-white border-primary'
                    : 'bg-paper-2 text-ink border-line'
                }`}
              >
                {fmt(d)}
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={730}
              value={daysCount}
              onChange={(e) => setDaysCount(Math.max(1, Number(e.target.value) || 1))}
              className="h-10 w-24 px-3 rounded-chip bg-paper-2 border border-line text-sm text-ink text-center"
              aria-label={t.goal.customDays}
            />
          </div>
        ) : (
          <div className="mb-4">
            <input
              type="date"
              dir="ltr"
              min={todayKey}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full h-11 px-3 rounded-chip bg-paper-2 border border-line text-sm text-ink"
            />
          </div>
        )}

        {/* Live Pace Estimate Card */}
        <div className="bg-paper-2 border border-line rounded-card p-4 text-center mb-4">
          <div className="text-2xl font-bold text-primary-text">
            {interp(t.goal.pagesPerDayEstimate, { n: pagesPerDay })}
          </div>
          <div className="text-xs text-ink-2 mt-1">
            {interp(t.goal.minutesEstimate, { m: minutesPerDay })} ·{' '}
            {interp(t.goal.remainingPages, { n: remainingPages })} ·{' '}
            {formatReadableDate(effectiveEndDate, lang, settings.calendar, true)}
          </div>
          {isHeavy && (
            <p className="text-xs text-primary-text bg-primary/10 rounded-chip px-3 py-1.5 mt-2">
              {t.goal.heavyLoadHint}
            </p>
          )}
        </div>

        {/* Page Range */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          <div>
            <label className="block text-xs text-ink-2 mb-1">{t.goal.startFromPage}</label>
            <input
              type="number"
              min={1}
              max={book.page_count}
              value={firstPage}
              onChange={(e) => setFirstPage(Number(e.target.value) || 1)}
              className="w-full h-10 px-3 rounded-chip bg-paper-2 border border-line text-sm text-ink"
            />
          </div>
          <div>
            <label className="block text-xs text-ink-2 mb-1">{t.goal.endAtPage}</label>
            <input
              type="number"
              min={1}
              max={book.page_count}
              value={lastPage}
              onChange={(e) => setLastPage(Number(e.target.value) || book.page_count)}
              className="w-full h-10 px-3 rounded-chip bg-paper-2 border border-line text-sm text-ink"
            />
          </div>
        </div>

        {/* Rest Weekdays (0=Sat..6=Fri) */}
        <div className="mb-4">
          <label className="block text-xs text-ink-2 mb-1.5">{t.goal.restWeekdays}</label>
          <div className="flex flex-wrap gap-1.5">
            {[0, 1, 2, 3, 4, 5, 6].map((wd) => {
              const active = restWeekdays.includes(wd);
              return (
                <button
                  key={wd}
                  type="button"
                  onClick={() => toggleRestDay(wd)}
                  className={`h-9 px-3 rounded-chip text-xs font-medium border ${
                    active
                      ? 'bg-sage text-white border-sage'
                      : 'bg-paper-2 text-ink-2 border-line'
                  }`}
                >
                  {formatShortWeekday(wd, lang)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Reminder Time */}
        <div className="mb-5">
          <label className="block text-xs text-ink-2 mb-1">{t.goal.reminderTime}</label>
          <input
            type="time"
            dir="ltr"
            value={reminderTime}
            onChange={(e) => setReminderTime(e.target.value)}
            className="w-full h-10 px-3 rounded-chip bg-paper-2 border border-line text-sm text-ink"
          />
        </div>

        <button
          type="button"
          onClick={handleSave}
          className="w-full h-12 rounded-full bg-primary text-white font-semibold shadow-subtle"
        >
          {existingGoal ? t.goal.updateGoalBtn : t.goal.startGoalBtn}
        </button>

        {existingGoal && (
          <div className="flex items-center justify-between mt-3 pt-3 border-t border-line text-xs">
            <button
              type="button"
              onClick={handlePauseToggle}
              className="inline-flex items-center gap-1.5 text-ink-2 hover:text-ink py-2"
            >
              {existingGoal.status === 'paused' ? (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>{t.goal.resumeGoal}</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>{t.goal.pauseGoal}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleCancelGoal}
              className="inline-flex items-center gap-1.5 text-danger hover:underline py-2"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.goal.cancelGoal}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
