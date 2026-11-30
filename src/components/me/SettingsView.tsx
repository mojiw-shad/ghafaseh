import React, { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Bell,
  BookOpen,
  Download,
  HardDrive,
  Info,
  LogIn,
  LogOut,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  exportBackupJson,
  exportBackupZip,
  inspectBackupFile,
  mergeBackupPreview,
  triggerDownload,
  type ImportPreview,
} from '../../db/backup';
import { db, LOCAL_USER_ID } from '../../db/dexie';
import { deleteCloudAccount, logoutAccount } from '../../db/sync';
import {
  downloadAllShards,
  getDictIndex,
  isFullDictionaryDownloaded,
  type DictIndexMeta,
} from '../../engines/dictionaryEngine';
import { useAppStore, useT } from '../../store/useAppStore';
import { formatFullWeekday } from '../../utils/calendar';

export const SettingsView: React.FC = () => {
  const userId = useAppStore((s) => s.userId);
  const userEmail = useAppStore((s) => s.userEmail);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setAuthModalOpen = useAppStore((s) => s.setAuthModalOpen);
  const onSignedOut = useAppStore((s) => s.onSignedOut);
  const showToast = useAppStore((s) => s.showToast);
  const { t, lang, fmt, interp } = useT();

  const [dictMeta, setDictMeta] = useState<DictIndexMeta | null>(null);
  const [dictFull, setDictFull] = useState(false);
  const [dictDownloading, setDictDownloading] = useState(false);
  const [dictProgress, setDictProgress] = useState<{ done: number; total: number } | null>(null);
  const stopDictRef = useRef(false);

  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [aboutModal, setAboutModal] = useState<'dict' | 'privacy' | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const books = useLiveQuery(
    () => db.books.where('user_id').equals(userId).filter((b) => !b.deleted_at).toArray(),
    [userId],
    []
  );

  useEffect(() => {
    getDictIndex().then(setDictMeta);
    isFullDictionaryDownloaded().then(setDictFull);
  }, []);

  const totalBytes = books.reduce((a, b) => a + (b.local_only ? 0 : b.size_bytes || 0), 0);
  const formatMb = (bytes: number) => `${fmt((bytes / (1024 * 1024)).toFixed(1))} MB`;

  const handleDownloadFullDict = async () => {
    if (dictDownloading) {
      stopDictRef.current = true;
      setDictDownloading(false);
      return;
    }
    stopDictRef.current = false;
    setDictDownloading(true);
    const res = await downloadAllShards(
      (done, total) => setDictProgress({ done, total }),
      () => stopDictRef.current
    );
    setDictDownloading(false);
    if (res.completed) {
      setDictFull(true);
      showToast({ message: t.settings.dictDownloaded });
    }
  };

  const handleEnablePush = async () => {
    if (!('Notification' in window)) return;
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      showToast({ message: t.settings.enableNotifications });
    }
  };

  const isIos =
    typeof navigator !== 'undefined' &&
    /iphone|ipad|ipod/i.test(navigator.userAgent);

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold text-ink">{t.settings.title}</h1>

      {/* Account Card */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-ink">
            {userId === LOCAL_USER_ID ? t.auth.localModeBadge : userEmail}
          </p>
          <p className="text-xs text-ink-2 mt-0.5">{t.onboarding.localHint}</p>
        </div>
        {userId === LOCAL_USER_ID ? (
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="h-10 px-4 rounded-full bg-primary text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <LogIn className="w-4 h-4" />
            <span>{t.auth.loginBtn}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={async () => {
              await logoutAccount().catch(() => {});
              await onSignedOut();
            }}
            className="h-10 px-4 rounded-full border border-line text-xs text-ink-2 inline-flex items-center gap-1.5"
          >
            <LogOut className="w-4 h-4" />
            <span>{t.auth.logout}</span>
          </button>
        )}
      </section>

      {/* Appearance & Language */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3 text-xs">
        <h2 className="text-sm font-bold text-ink">{t.settings.appearance}</h2>

        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t.settings.language}</span>
          <div className="flex gap-1.5">
            {(['fa', 'en'] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => updateSettings({ language: l })}
                className={`h-9 px-3 rounded-chip border font-semibold ${
                  settings.language === l
                    ? 'bg-primary text-white border-primary'
                    : 'bg-paper-2 text-ink-2 border-line'
                }`}
              >
                {l === 'fa' ? 'فارسی' : 'English'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t.settings.theme}</span>
          <select
            value={settings.theme}
            onChange={(e) =>
              updateSettings({ theme: e.target.value as typeof settings.theme })
            }
            className="h-9 px-2.5 rounded-chip bg-paper-2 border border-line"
          >
            <option value="light">{t.settings.themeLight}</option>
            <option value="dark">{t.settings.themeDark}</option>
            <option value="system">{t.settings.themeSystem}</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t.settings.digits}</span>
          <select
            value={settings.digitStyle}
            onChange={(e) =>
              updateSettings({ digitStyle: e.target.value as typeof settings.digitStyle })
            }
            className="h-9 px-2.5 rounded-chip bg-paper-2 border border-line"
          >
            <option value="auto">{t.settings.digitsAuto}</option>
            <option value="persian">{t.settings.digitsPersian}</option>
            <option value="latin">{t.settings.digitsLatin}</option>
          </select>
        </div>

        <div>
          <div className="flex justify-between mb-1">
            <span className="text-ink-2">{t.settings.uiScale}</span>
            <span>{fmt(settings.uiTextScale)}%</span>
          </div>
          <input
            type="range"
            min={90}
            max={140}
            step={5}
            value={settings.uiTextScale}
            onChange={(e) => updateSettings({ uiTextScale: Number(e.target.value) })}
            className="w-full accent-primary"
          />
        </div>
      </section>

      {/* Calendar & Time */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3 text-xs">
        <h2 className="text-sm font-bold text-ink">{t.settings.calendarTime}</h2>

        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t.settings.calendarType}</span>
          <div className="flex gap-1.5">
            {(['gregorian', 'jalali'] as const).map((cal) => (
              <button
                key={cal}
                type="button"
                onClick={() => updateSettings({ calendar: cal })}
                className={`h-9 px-3 rounded-chip border font-semibold ${
                  settings.calendar === cal
                    ? 'bg-primary text-white border-primary'
                    : 'bg-paper-2 text-ink-2 border-line'
                }`}
              >
                {cal === 'gregorian' ? t.settings.gregorian : t.settings.jalali}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t.settings.weekStart}</span>
          <select
            value={settings.weekStart}
            onChange={(e) => updateSettings({ weekStart: Number(e.target.value) })}
            className="h-9 px-2.5 rounded-chip bg-paper-2 border border-line"
          >
            {[0, 1, 2, 3, 4, 5, 6].map((wd) => (
              <option key={wd} value={wd}>
                {formatFullWeekday(wd, lang)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t.settings.dayStartHour}</span>
          <select
            value={settings.dayStartHour}
            onChange={(e) => updateSettings({ dayStartHour: Number(e.target.value) })}
            className="h-9 px-2.5 rounded-chip bg-paper-2 border border-line"
          >
            {[0, 1, 2, 3, 4, 5, 6].map((h) => (
              <option key={h} value={h}>
                {fmt(String(h).padStart(2, '0'))}:00
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Translation, Dictionary & Reader */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3 text-xs">
        <h2 className="text-sm font-bold text-ink">{t.settings.translationGroup}</h2>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span className="text-ink-2">{t.settings.autoSaveVocab}</span>
          <input
            type="checkbox"
            checked={settings.autoSaveVocab}
            onChange={(e) => updateSettings({ autoSaveVocab: e.target.checked })}
            className="accent-primary w-4 h-4"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span className="text-ink-2">{t.settings.markRepeated}</span>
          <input
            type="checkbox"
            checked={settings.markRepeatedWords}
            onChange={(e) => updateSettings({ markRepeatedWords: e.target.checked })}
            className="accent-primary w-4 h-4"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span className="text-ink-2">{t.settings.onlineFallback}</span>
          <input
            type="checkbox"
            checked={settings.onlineFallbackEnabled}
            onChange={(e) => updateSettings({ onlineFallbackEnabled: e.target.checked })}
            className="accent-primary w-4 h-4"
          />
        </label>

        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t.reader.pageTurnMode}</span>
          <select
            value={settings.pageTurnMode}
            onChange={(e) =>
              updateSettings({ pageTurnMode: e.target.value as typeof settings.pageTurnMode })
            }
            className="h-9 px-2.5 rounded-chip bg-paper-2 border border-line"
          >
            <option value="swipe">{t.reader.turnSwipe}</option>
            <option value="buttons">{t.reader.turnButtons}</option>
            <option value="tap">{t.reader.turnTap}</option>
          </select>
        </div>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span className="text-ink-2">{t.settings.pageTurnSound}</span>
          <input
            type="checkbox"
            checked={settings.pageTurnSound}
            onChange={(e) => updateSettings({ pageTurnSound: e.target.checked })}
            className="accent-primary w-4 h-4"
          />
        </label>

        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-2">{t.settings.ttsAccent}</span>
          <select
            value={settings.ttsAccent}
            onChange={(e) =>
              updateSettings({ ttsAccent: e.target.value as 'en-US' | 'en-GB' })
            }
            className="h-9 px-2.5 rounded-chip bg-paper-2 border border-line"
          >
            <option value="en-US">US English</option>
            <option value="en-GB">UK English</option>
          </select>
        </div>

        <div className="pt-2 border-t border-line flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleDownloadFullDict}
            className="h-10 px-4 rounded-full bg-paper-2 border border-line font-semibold text-ink inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4 text-primary" />
            <span>
              {dictFull
                ? t.settings.dictDownloaded
                : dictDownloading && dictProgress
                  ? `${fmt(dictProgress.done)} / ${fmt(dictProgress.total)}`
                  : t.settings.downloadFullDict}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setAboutModal('dict')}
            className="text-sky font-semibold hover:underline inline-flex items-center gap-1"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>{t.settings.aboutDict}</span>
          </button>
        </div>
      </section>

      {/* Goals, Medals & SRS */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3 text-xs">
        <h2 className="text-sm font-bold text-ink">{t.settings.goalsMedalsGroup}</h2>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span className="text-ink-2">{t.settings.streakShield}</span>
          <input
            type="checkbox"
            checked={settings.streakShieldEnabled}
            onChange={(e) => updateSettings({ streakShieldEnabled: e.target.checked })}
            className="accent-primary w-4 h-4"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span className="text-ink-2">{t.settings.celebrationEffects}</span>
          <input
            type="checkbox"
            checked={settings.celebrationSound}
            onChange={(e) =>
              updateSettings({
                celebrationSound: e.target.checked,
                celebrationHaptics: e.target.checked,
              })
            }
            className="accent-primary w-4 h-4"
          />
        </label>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <div>
            <label className="block text-ink-2 mb-1">{t.settings.srsNewPerDay}</label>
            <input
              type="number"
              min={1}
              max={100}
              value={settings.srsNewLimit}
              onChange={(e) =>
                updateSettings({ srsNewLimit: Math.max(1, Number(e.target.value) || 10) })
              }
              className="w-full h-9 px-2.5 rounded-chip bg-paper-2 border border-line"
            />
          </div>
          <div>
            <label className="block text-ink-2 mb-1">{t.settings.srsReviewsPerDay}</label>
            <input
              type="number"
              min={5}
              max={500}
              value={settings.srsReviewLimit}
              onChange={(e) =>
                updateSettings({ srsReviewLimit: Math.max(5, Number(e.target.value) || 100) })
              }
              className="w-full h-9 px-2.5 rounded-chip bg-paper-2 border border-line"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleEnablePush}
          className="h-9 px-3.5 rounded-chip border border-line bg-paper-2 inline-flex items-center gap-1.5 font-medium"
        >
          <Bell className="w-3.5 h-3.5 text-primary" />
          <span>{t.settings.enableNotifications}</span>
        </button>
      </section>

      {/* Data, Storage & Backups */}
      <section className="bg-card border border-line rounded-card p-4 shadow-subtle space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-ink">{t.settings.dataGroup}</h2>
          <span className="inline-flex items-center gap-1 text-ink-2">
            <HardDrive className="w-3.5 h-3.5" />
            <span>
              {t.settings.storageUsed}: {formatMb(totalBytes)}
            </span>
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={async () => {
              const blob = await exportBackupJson(settings);
              triggerDownload(blob, `ghafaseh-backup-${new Date().toISOString().slice(0, 10)}.json`);
              await updateSettings({ lastBackupAt: Date.now(), booksAddedSinceBackup: 0 });
            }}
            className="h-10 px-4 rounded-chip border border-line bg-paper-2 font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.settings.exportJson}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              const blob = await exportBackupZip(settings);
              triggerDownload(blob, `ghafaseh-full-${new Date().toISOString().slice(0, 10)}.zip`);
              await updateSettings({ lastBackupAt: Date.now(), booksAddedSinceBackup: 0 });
            }}
            className="h-10 px-4 rounded-chip border border-line bg-paper-2 font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.settings.exportZip}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.zip"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const prev = await inspectBackupFile(f);
                setImportPreview(prev);
              } catch (err) {
                showToast({ message: err instanceof Error ? err.message : 'Error' });
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-10 px-4 rounded-chip border border-primary text-primary-text font-semibold inline-flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t.settings.importBackup}</span>
          </button>
        </div>

        {importPreview && (
          <div className="p-3 rounded-chip bg-paper-2 border border-primary/40 space-y-2">
            <p className="font-semibold text-ink">
              {interp(t.settings.importPreview, {
                books: importPreview.newBooks,
                vocab: importPreview.newVocab,
                medals: importPreview.newMedals,
              })}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  await mergeBackupPreview(importPreview);
                  setImportPreview(null);
                  showToast({ message: t.auth.syncedBadge });
                }}
                className="px-4 py-1.5 rounded-full bg-primary text-white font-semibold"
              >
                {t.settings.confirmImport}
              </button>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="px-3 py-1.5 text-ink-3"
              >
                {t.shelf.cancel}
              </button>
            </div>
          </div>
        )}

        {/* Per-book local file cleanup when backed up in R2 */}
        {userId !== LOCAL_USER_ID &&
          books.some((b) => b.r2_key && !b.local_only) && (
            <div className="space-y-1.5 pt-2 border-t border-line">
              {books
                .filter((b) => b.r2_key && !b.local_only)
                .map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-ink-2" dir="auto">
                      {b.title} ({formatMb(b.size_bytes || 0)})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await db.files.delete(b.id);
                        await db.books.update(b.id, { local_only: 1 });
                      }}
                      className="text-sky hover:underline shrink-0"
                    >
                      {t.settings.removeLocalPdf}
                    </button>
                  </div>
                ))}
            </div>
          )}

        {isIos && <p className="text-[11px] text-ink-3">{t.settings.iosInstallHint}</p>}

        <div className="pt-2 border-t border-line flex items-center justify-between">
          <button
            type="button"
            onClick={() => setAboutModal('privacy')}
            className="inline-flex items-center gap-1 text-sky hover:underline"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{t.settings.privacyAbout}</span>
          </button>

          {userId !== LOCAL_USER_ID && (
            <button
              type="button"
              onClick={async () => {
                if (window.confirm(t.settings.deleteAccount)) {
                  await deleteCloudAccount().catch(() => {});
                  await onSignedOut();
                }
              }}
              className="inline-flex items-center gap-1 text-danger hover:underline"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.settings.deleteAccount}</span>
            </button>
          )}
        </div>
      </section>

      {/* About Dictionary / Privacy Modal */}
      {aboutModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--sheet-backdrop)' }}
          onClick={() => setAboutModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-line rounded-card p-5 max-w-md w-full space-y-3 shadow-float text-xs leading-relaxed"
          >
            <div className="flex items-center gap-2 font-bold text-sm text-ink">
              <Info className="w-4 h-4 text-primary" />
              <span>
                {aboutModal === 'dict' ? t.settings.aboutDict : t.settings.privacyAbout}
              </span>
            </div>
            {aboutModal === 'dict' ? (
              <div className="space-y-2 text-ink-2">
                <p>
                  Version: <code className="ltr-isolate">{dictMeta?.version || 'dict-en-fa@20261129'}</code>
                </p>
                <p>
                  Words: <strong>{fmt(dictMeta?.totalWords || 13961)}</strong> · Phrases:{' '}
                  <strong>{fmt(dictMeta?.totalPhrases || 4044)}</strong>
                </p>
                <p>
                  Sources: Semnan University English-Persian Word Database (Apache-2.0) + Ghafaseh
                  Curated Literary Core (CC0/MIT). Zero AI models used.
                </p>
              </div>
            ) : (
              <div className="space-y-2 text-ink-2">
                <p>
                  {lang === 'fa'
                    ? 'تمامی فایل‌های PDF، یادداشت‌ها، لغت‌ها و آمار مطالعه خصوصی هستند و هرگز با شخص ثالث یا کتابخانه‌ی عمومی به اشتراک گذاشته نمی‌شوند. هیچ ردیاب یا سرویس هوش مصنوعی در برنامه وجود ندارد.'
                    : 'All uploaded PDFs, annotations, vocabulary, and reading statistics are strictly private and never shared. No third-party trackers or AI services are used.'}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setAboutModal(null)}
              className="w-full h-10 rounded-full bg-primary text-white font-semibold"
            >
              {t.shelf.cancel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
