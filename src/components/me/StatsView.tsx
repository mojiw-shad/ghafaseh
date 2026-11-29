import React, { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/dexie';
import { computeReadingPace, evaluateDailyGoal } from '../../engines/goalEngine';
import { getVocabStatus } from '../../engines/srsEngine';
import { useAppStore, useT } from '../../store/useAppStore';
import {
  formatReadableDate,
  formatShortWeekday,
  getMonthDates,
  getSpecWeekday,
  getWeekDates,
} from '../../utils/calendar';

export const StatsView: React.FC = () => {
  const userId = useAppStore((s) => s.userId);
  const settings = useAppStore((s) => s.settings);
  const { t, lang, fmt, interp, todayKey } = useT();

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
  const pageTexts = useLiveQuery(() => db.pageText.toArray(), [], []);
  const medals = useLiveQuery(
    () => db.medals.where('user_id').equals(userId).toArray(),
    [userId],
    []
  );

  // Today minutes & active book rings
  const todayStats = dailyStats.filter((s) => s.date === todayKey);
  const todayMinutes = Math.round(
    todayStats.reduce((acc, s) => acc + (s.seconds || 0), 0) / 60
  );

  const activeGoals = goals.filter((g) => g.status === 'active');
  const bookMap = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);

  // Weekly bar chart data
  const weekDates = useMemo(
    () => getWeekDates(todayKey, settings.weekStart),
    [todayKey, settings.weekStart]
  );
  const weekBars = useMemo(() => {
    return weekDates.map((dk) => {
      const statsForDay = dailyStats.filter((ds) => ds.date === dk);
      const pages = statsForDay.reduce((a, s) => a + s.new_pages, 0);
      const target = statsForDay.reduce((a, s) => a + s.target, 0);
      return { dk, pages, target, label: formatShortWeekday(getSpecWeekday(dk), lang) };
    });
  }, [weekDates, dailyStats, lang]);
  const maxBar = Math.max(5, ...weekBars.map((b) => Math.max(b.pages, b.target)));

  // Monthly heatmap
  const monthDates = useMemo(
    () => getMonthDates(todayKey, settings.calendar),
    [todayKey, settings.calendar]
  );
  const dayMedalSet = useMemo(
    () => new Set(medals.filter((m) => m.kind === 'day').map((m) => m.period_key)),
    [medals]
  );

  // Speed & averages
  const pace = useMemo(() => computeReadingPace(pageReads, pageTexts), [pageReads, pageTexts]);
  const activeDaysCount = Math.max(1, new Set(dailyStats.map((d) => d.date)).size);
  const totalPages = pageReads.length;
  const totalSeconds = dailyStats.reduce((a, s) => a + (s.seconds || 0), 0);
  const avgPagesPerDay = Math.round((totalPages / activeDaysCount) * 10) / 10;
  const avgMinPerDay = Math.round(totalSeconds / 60 / activeDaysCount);

  // Vocab breakdown
  const newVocab = vocab.filter((v) => getVocabStatus(v) === 'new').length;
  const learningVocab = vocab.filter((v) => getVocabStatus(v) === 'learning').length;
  const masteredVocab = vocab.filter((v) => getVocabStatus(v) === 'mastered').length;

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold text-ink">{t.stats.title}</h1>

      {/* Today Section */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-ink">{t.stats.todaySection}</h2>
          <span className="text-xs font-semibold text-primary-text">
            {interp(t.stats.todayMinutes, { m: todayMinutes })}
          </span>
        </div>
        {activeGoals.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {activeGoals.map((g) => {
              const b = bookMap.get(g.book_id);
              const ev = evaluateDailyGoal(g, pageReads, todayKey, dailyStats);
              const pct =
                ev.targetToday > 0
                  ? Math.min(100, Math.round((ev.todayProgress / ev.targetToday) * 100))
                  : 0;
              return (
                <div
                  key={g.id}
                  className="p-3 rounded-chip bg-paper-2 border border-line flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-ink truncate" dir="auto">
                      {b?.title || ''}
                    </p>
                    <p className="text-[11px] text-ink-2 mt-0.5">
                      {interp(t.shelf.todayProgressShort, {
                        x: ev.todayProgress,
                        y: ev.targetToday,
                      })}
                    </p>
                  </div>
                  <span className="text-sm font-bold text-primary-text">{fmt(pct)}%</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Weekly SVG Bar Chart */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
        <h2 className="text-sm font-bold text-ink">{t.stats.weeklyChart}</h2>
        <div className="w-full">
          <svg viewBox="0 0 350 120" className="w-full h-32">
            {weekBars.map((b, idx) => {
              const barH = Math.round((b.pages / maxBar) * 82);
              const targetY = 92 - Math.round((b.target / maxBar) * 82);
              const x = idx * 48 + 14;
              return (
                <g key={b.dk}>
                  <rect
                    x={x}
                    y={92 - barH}
                    width={24}
                    height={Math.max(2, barH)}
                    rx={5}
                    fill={b.pages >= b.target && b.target > 0 ? '#6E8B6F' : '#C0502F'}
                  />
                  {b.target > 0 && (
                    <line
                      x1={x - 3}
                      y1={targetY}
                      x2={x + 27}
                      y2={targetY}
                      stroke="#E0A33A"
                      strokeWidth="2"
                      strokeDasharray="3 2"
                    />
                  )}
                  <text
                    x={x + 12}
                    y={112}
                    textAnchor="middle"
                    fontSize="10"
                    fill="currentColor"
                    opacity="0.7"
                  >
                    {b.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Monthly Heatmap */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
        <h2 className="text-sm font-bold text-ink">{t.stats.monthlyHeatmap}</h2>
        <div className="grid grid-cols-7 sm:grid-cols-10 gap-1.5">
          {monthDates.map((dk, i) => {
            const pages = dailyStats
              .filter((s) => s.date === dk)
              .reduce((a, s) => a + s.new_pages, 0);
            const hasMedal = dayMedalSet.has(dk);
            const levelCls = hasMedal
              ? 'bg-sage text-white font-bold'
              : pages > 10
                ? 'bg-primary text-white'
                : pages > 0
                  ? 'bg-accent/45 text-ink'
                  : 'bg-paper-2 text-ink-3';
            return (
              <div
                key={dk}
                title={`${dk}: ${pages}`}
                className={`h-8 rounded-md flex items-center justify-center text-[11px] ${levelCls}`}
              >
                {fmt(i + 1)}
              </div>
            );
          })}
        </div>
      </section>

      {/* Speed & Vocab Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-2">
          <h2 className="text-sm font-bold text-ink">{t.stats.speedSection}</h2>
          <div className="grid grid-cols-3 gap-2 text-center pt-1">
            <div className="p-2.5 rounded-chip bg-paper-2">
              <div className="text-lg font-bold text-ink">{fmt(avgPagesPerDay)}</div>
              <div className="text-[11px] text-ink-2">{t.stats.avgPagesDay}</div>
            </div>
            <div className="p-2.5 rounded-chip bg-paper-2">
              <div className="text-lg font-bold text-ink">{fmt(avgMinPerDay)}</div>
              <div className="text-[11px] text-ink-2">{t.stats.avgMinDay}</div>
            </div>
            <div className="p-2.5 rounded-chip bg-paper-2">
              <div className="text-lg font-bold text-primary-text">{fmt(pace.wpm)}</div>
              <div className="text-[11px] text-ink-2">{t.stats.readingSpeedWpm}</div>
            </div>
          </div>
        </section>

        <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-2">
          <h2 className="text-sm font-bold text-ink">{t.stats.vocabGrowth}</h2>
          <div className="grid grid-cols-3 gap-2 text-center pt-1">
            <div className="p-2.5 rounded-chip bg-paper-2">
              <div className="text-lg font-bold text-ink">{fmt(newVocab)}</div>
              <div className="text-[11px] text-ink-2">{t.vocab.filterNew}</div>
            </div>
            <div className="p-2.5 rounded-chip bg-paper-2">
              <div className="text-lg font-bold text-accent">{fmt(learningVocab)}</div>
              <div className="text-[11px] text-ink-2">{t.vocab.filterLearning}</div>
            </div>
            <div className="p-2.5 rounded-chip bg-paper-2">
              <div className="text-lg font-bold text-sage">{fmt(masteredVocab)}</div>
              <div className="text-[11px] text-ink-2">{t.vocab.filterMastered}</div>
            </div>
          </div>
        </section>
      </div>

      {/* Per-book Progress */}
      {books.length > 0 && (
        <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3">
          <h2 className="text-sm font-bold text-ink">{t.stats.perBookSection}</h2>
          <div className="space-y-2.5">
            {books.map((b) => {
              const bGoal = activeGoals.find((g) => g.book_id === b.id);
              const ev = bGoal ? evaluateDailyGoal(bGoal, pageReads, todayKey, dailyStats) : null;
              const secs = pageReads
                .filter((pr) => pr.book_id === b.id)
                .reduce((a, pr) => a + (pr.seconds || 0), 0);
              const pct = Math.min(100, Math.round((b.last_page / Math.max(1, b.page_count)) * 100));
              return (
                <div key={b.id} className="p-3 rounded-chip bg-paper-2 border border-line space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-ink truncate" dir="auto">
                      {b.title}
                    </span>
                    <span className="text-ink-2">
                      {fmt(pct)}% · {interp(t.stats.totalMinutes, { m: Math.round(secs / 60) })}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-line overflow-hidden">
                    <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                  {ev?.predictedEndDate && (
                    <p className="text-[11px] text-ink-3">
                      {t.goal.predictedFinish}:{' '}
                      {formatReadableDate(ev.predictedEndDate, lang, settings.calendar, true)}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
