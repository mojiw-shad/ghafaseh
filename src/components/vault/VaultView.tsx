import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Flame, Shield, X } from 'lucide-react';
import { db } from '../../db/dexie';
import { computeStreak } from '../../engines/medalEngine';
import { getVocabStatus } from '../../engines/srsEngine';
import { useAppStore, useT } from '../../store/useAppStore';
import type { Medal } from '../../types/models';
import { formatMonthTitle, formatReadableDate, getMonthDates } from '../../utils/calendar';
import { MedalBadgeSvg } from '../common/MedalBadgeSvg';

export const VaultView: React.FC = () => {
  const userId = useAppStore((s) => s.userId);
  const settings = useAppStore((s) => s.settings);
  const { t, lang, fmt, interp, todayKey } = useT();

  const [selectedMedal, setSelectedMedal] = useState<Medal | null>(null);
  const [filterBookId, setFilterBookId] = useState<string>('all');

  const medals = useLiveQuery(
    () => db.medals.where('user_id').equals(userId).toArray(),
    [userId],
    []
  );
  const books = useLiveQuery(
    () => db.books.where('user_id').equals(userId).filter((b) => !b.deleted_at).toArray(),
    [userId],
    []
  );
  const goals = useLiveQuery(
    () => db.goals.where('user_id').equals(userId).filter((g) => !g.deleted_at).toArray(),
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
  const vocab = useLiveQuery(
    () => db.vocab.where('user_id').equals(userId).filter((v) => !v.deleted_at).toArray(),
    [userId],
    []
  );

  const streakInfo = useMemo(
    () =>
      computeStreak({
        todayKey,
        goals,
        pageReads,
        dailyStats,
        streakShieldEnabled: settings.streakShieldEnabled,
      }),
    [todayKey, goals, pageReads, dailyStats, settings.streakShieldEnabled]
  );

  const filteredMedals = useMemo(() => {
    const list =
      filterBookId === 'all'
        ? medals
        : medals.filter((m) => m.book_id === filterBookId || !m.book_id);
    return [...list].sort((a, b) => b.awarded_at - a.awarded_at);
  }, [medals, filterBookId]);

  const bookMedals = filteredMedals.filter((m) => m.kind === 'book');
  const weekMonthMedals = filteredMedals.filter((m) => m.kind === 'week' || m.kind === 'month');
  const dayMedalDates = new Set(
    filteredMedals.filter((m) => m.kind === 'day').map((m) => m.period_key)
  );
  const monthDays = useMemo(
    () => getMonthDates(todayKey, settings.calendar),
    [todayKey, settings.calendar]
  );

  const earnedIds = new Set(medals.map((m) => m.id));
  const savedVocabCount = vocab.length;
  const masteredVocabCount = vocab.filter((v) => getVocabStatus(v) === 'mastered').length;
  const totalPagesRead = new Set(pageReads.map((pr) => `${pr.book_id}:${pr.page}`)).size;
  const totalHoursRead = Math.floor(
    pageReads.reduce((acc, pr) => acc + (pr.seconds || 0), 0) / 3600
  );

  const vocabMilestones = [
    { key: 'saved-10', target: 10, cur: savedVocabCount, tier: 'bronze', kindLabel: lang === 'fa' ? 'ذخیره' : 'saved' },
    { key: 'saved-50', target: 50, cur: savedVocabCount, tier: 'bronze', kindLabel: lang === 'fa' ? 'ذخیره' : 'saved' },
    { key: 'saved-100', target: 100, cur: savedVocabCount, tier: 'silver', kindLabel: lang === 'fa' ? 'ذخیره' : 'saved' },
    { key: 'saved-250', target: 250, cur: savedVocabCount, tier: 'silver', kindLabel: lang === 'fa' ? 'ذخیره' : 'saved' },
    { key: 'saved-500', target: 500, cur: savedVocabCount, tier: 'gold', kindLabel: lang === 'fa' ? 'ذخیره' : 'saved' },
    { key: 'saved-1000', target: 1000, cur: savedVocabCount, tier: 'gold', kindLabel: lang === 'fa' ? 'ذخیره' : 'saved' },
    { key: 'mastered-50', target: 50, cur: masteredVocabCount, tier: 'bronze', kindLabel: lang === 'fa' ? 'مسلط' : 'mastered' },
    { key: 'mastered-200', target: 200, cur: masteredVocabCount, tier: 'silver', kindLabel: lang === 'fa' ? 'مسلط' : 'mastered' },
    { key: 'mastered-500', target: 500, cur: masteredVocabCount, tier: 'gold', kindLabel: lang === 'fa' ? 'مسلط' : 'mastered' },
  ];

  const volumeSpecialMilestones = [
    { id: 'volume:bronze:pages-100:global', label: `${fmt(100)} ${t.shelf.pagesUnit}`, cur: totalPagesRead, target: 100, kind: 'volume' as const, tier: 'bronze' },
    { id: 'volume:silver:pages-500:global', label: `${fmt(500)} ${t.shelf.pagesUnit}`, cur: totalPagesRead, target: 500, kind: 'volume' as const, tier: 'silver' },
    { id: 'volume:silver:pages-1000:global', label: `${fmt(1000)} ${t.shelf.pagesUnit}`, cur: totalPagesRead, target: 1000, kind: 'volume' as const, tier: 'silver' },
    { id: 'volume:gold:pages-5000:global', label: `${fmt(5000)} ${t.shelf.pagesUnit}`, cur: totalPagesRead, target: 5000, kind: 'volume' as const, tier: 'gold' },
    { id: 'volume:bronze:hours-10:global', label: `${fmt(10)}h`, cur: totalHoursRead, target: 10, kind: 'volume' as const, tier: 'bronze' },
    { id: 'volume:silver:hours-50:global', label: `${fmt(50)}h`, cur: totalHoursRead, target: 50, kind: 'volume' as const, tier: 'silver' },
    { id: 'volume:gold:hours-100:global', label: `${fmt(100)}h`, cur: totalHoursRead, target: 100, kind: 'volume' as const, tier: 'gold' },
    { id: 'special:special:first-book:global', label: lang === 'fa' ? 'اولین کتاب' : 'First Book', cur: books.some((b) => b.status === 'finished') ? 1 : 0, target: 1, kind: 'special' as const, tier: 'special' },
    { id: 'special:special:first-translation:global', label: lang === 'fa' ? 'اولین ترجمه' : 'First Gloss', cur: savedVocabCount > 0 ? 1 : 0, target: 1, kind: 'special' as const, tier: 'special' },
    { id: 'special:special:first-review:global', label: lang === 'fa' ? 'اولین مرور' : 'First Review', cur: earnedIds.has('special:special:first-review:global') ? 1 : 0, target: 1, kind: 'special' as const, tier: 'special' },
  ];

  const parseMeta = (m: Medal) => {
    try {
      return m.meta_json ? (JSON.parse(m.meta_json) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">{t.vault.title}</h1>
        <select
          value={filterBookId}
          onChange={(e) => setFilterBookId(e.target.value)}
          className="h-9 px-3 rounded-chip bg-card border border-line text-xs text-ink-2 max-w-[180px]"
        >
          <option value="all">{t.vocab.allBooks}</option>
          {books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>
      </div>

      {/* Streak Banner Card */}
      <div
        className="rounded-card p-5 text-white shadow-card flex flex-wrap items-center justify-between gap-4"
        style={{ background: 'linear-gradient(135deg, #4A3022 0%, #8B4333 100%)' }}
      >
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-full bg-accent/25 flex items-center justify-center">
            <Flame className="w-7 h-7 text-accent" />
          </div>
          <div>
            <p className="text-xl font-bold">
              {interp(t.vault.streakDays, { n: streakInfo.currentStreak })}
            </p>
            <p className="text-xs text-[#E6D8BF]">
              {interp(t.vault.bestStreak, { n: streakInfo.bestStreak })}
              {settings.streakShieldEnabled &&
                ` · ${interp(t.vault.shieldsCount, { n: streakInfo.shieldsAvailable })}`}
            </p>
            {streakInfo.shieldSavedToday && (
              <p className="text-xs text-accent mt-1">{t.vault.shieldSavedMsg}</p>
            )}
            {streakInfo.currentStreak === 0 && streakInfo.brokenPreviousStreak > 0 && (
              <p className="text-xs text-[#FBF4E6]/90 mt-1">
                {interp(t.vault.streakBrokenMsg, { n: streakInfo.brokenPreviousStreak })}
              </p>
            )}
          </div>
        </div>
        {settings.streakShieldEnabled && (
          <div className="flex items-center gap-1">
            {[0, 1].map((i) => (
              <Shield
                key={i}
                className={`w-6 h-6 ${
                  i < streakInfo.shieldsAvailable ? 'text-accent fill-accent/30' : 'text-white/25'
                }`}
              />
            ))}
          </div>
        )}
      </div>

      {/* Book Medals Showcase */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
        <h2 className="text-sm font-bold text-ink">{t.vault.bookMedals}</h2>
        {bookMedals.length === 0 ? (
          <div className="flex items-center gap-4 opacity-70">
            <MedalBadgeSvg kind="book" tier="custom" locked size={68} />
            <MedalBadgeSvg kind="book" tier="custom" locked size={68} />
          </div>
        ) : (
          <div className="flex flex-wrap gap-4">
            {bookMedals.map((m) => {
              const meta = parseMeta(m);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMedal(m)}
                  className="flex flex-col items-center gap-1.5 text-center w-24"
                >
                  <MedalBadgeSvg
                    kind="book"
                    tier="custom"
                    spineColor={String(meta.spineColor || '#8B4333')}
                    label={String(meta.title || '')}
                    size={76}
                  />
                  <span className="text-xs font-semibold text-ink line-clamp-1" dir="auto">
                    {String(meta.title || '')}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Week & Month Medals */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
        <h2 className="text-sm font-bold text-ink">{t.vault.weekMonthMedals}</h2>
        <div className="flex flex-wrap gap-3">
          {weekMonthMedals.length === 0 ? (
            <>
              <MedalBadgeSvg kind="week" tier="gold" locked size={56} />
              <MedalBadgeSvg kind="month" tier="gold" locked size={56} />
            </>
          ) : (
            weekMonthMedals.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelectedMedal(m)}
                className="flex flex-col items-center gap-1 w-20"
              >
                <MedalBadgeSvg kind={m.kind} tier={m.tier} size={58} />
                <span className="text-[11px] text-ink-2">{m.period_key}</span>
              </button>
            ))
          )}
        </div>
      </section>

      {/* Day Medals Monthly Calendar */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-ink">{t.vault.dayMedals}</h2>
          <span className="text-xs text-ink-2">
            {formatMonthTitle(todayKey, lang, settings.calendar)}
          </span>
        </div>
        <div className="grid grid-cols-7 gap-2">
          {monthDays.map((dk, idx) => {
            const hasMedal = dayMedalDates.has(dk);
            const isToday = dk === todayKey;
            return (
              <div
                key={dk}
                className={`h-10 rounded-chip flex flex-col items-center justify-center text-xs border ${
                  hasMedal
                    ? 'bg-accent/20 border-accent text-ink font-bold'
                    : isToday
                      ? 'border-primary text-primary-text font-semibold'
                      : 'border-line/60 text-ink-3'
                }`}
              >
                <span>{fmt(idx + 1)}</span>
                {hasMedal && <span className="w-1.5 h-1.5 rounded-full bg-primary mt-0.5" />}
              </div>
            );
          })}
        </div>
      </section>

      {/* Vocab Milestones (with warm-gray locked silhouettes + progress) */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
        <h2 className="text-sm font-bold text-ink">{t.vault.vocabMedals}</h2>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
          {vocabMilestones.map((item) => {
            const fullId = `vocab:${item.tier}:${item.key}:global`;
            const earned = medals.find((m) => m.id === fullId);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => earned && setSelectedMedal(earned)}
                className="flex flex-col items-center text-center gap-1"
              >
                <MedalBadgeSvg
                  kind="vocab"
                  tier={item.tier}
                  locked={!earned}
                  size={56}
                />
                <span className="text-[11px] font-medium text-ink">
                  {fmt(item.target)} {item.kindLabel}
                </span>
                {!earned && (
                  <span className="text-[10px] text-ink-3">
                    {interp(t.vault.lockedProgress, {
                      cur: Math.min(item.cur, item.target),
                      target: item.target,
                    })}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Volume & Special Medals */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
        <h2 className="text-sm font-bold text-ink">{t.vault.volumeSpecialMedals}</h2>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
          {volumeSpecialMilestones.map((item) => {
            const earned = medals.find((m) => m.id === item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => earned && setSelectedMedal(earned)}
                className="flex flex-col items-center text-center gap-1"
              >
                <MedalBadgeSvg
                  kind={item.kind}
                  tier={item.tier}
                  locked={!earned}
                  size={56}
                />
                <span className="text-[11px] font-medium text-ink">{item.label}</span>
                {!earned && (
                  <span className="text-[10px] text-ink-3">
                    {interp(t.vault.lockedProgress, {
                      cur: Math.min(item.cur, item.target),
                      target: item.target,
                    })}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Medal Detail Modal */}
      {selectedMedal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setSelectedMedal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-line rounded-card p-6 max-w-sm w-full text-center space-y-3 shadow-float relative"
          >
            <button
              type="button"
              onClick={() => setSelectedMedal(null)}
              className="absolute top-3 end-3 p-1.5 text-ink-3 hover:text-ink"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex justify-center">
              <MedalBadgeSvg
                kind={selectedMedal.kind}
                tier={selectedMedal.tier}
                spineColor={String(parseMeta(selectedMedal).spineColor || '#8B4333')}
                label={String(parseMeta(selectedMedal).title || '')}
                size={96}
              />
            </div>

            <h3 className="text-base font-bold text-ink">
              {String(parseMeta(selectedMedal).title || selectedMedal.period_key)}
            </h3>
            <p className="text-xs text-ink-2">
              {t.vault.earnedOn}{' '}
              {formatReadableDate(
                new Date(selectedMedal.awarded_at).toISOString().slice(0, 10),
                lang,
                settings.calendar,
                true
              )}
            </p>
            {selectedMedal.kind === 'book' && (
              <div className="flex flex-wrap justify-center gap-1.5 text-[11px]">
                <span className="px-2.5 py-1 rounded-full bg-paper-2 text-ink">
                  {interp(t.vault.daysTaken, {
                    n: Number(parseMeta(selectedMedal).daysTaken || 1),
                  })}
                </span>
                {Boolean(parseMeta(selectedMedal).aheadOfSchedule) && (
                  <span className="px-2.5 py-1 rounded-full bg-sage/20 text-sage font-semibold">
                    {t.vault.aheadBadge}
                  </span>
                )}
                {Boolean(parseMeta(selectedMedal).noMissedDays) && (
                  <span className="px-2.5 py-1 rounded-full bg-accent/20 text-ink font-semibold">
                    {t.vault.noMissedBadge}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
