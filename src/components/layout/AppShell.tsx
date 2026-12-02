import React from 'react';
import {
  Award,
  BookOpen,
  BookText,
  Cloud,
  CloudOff,
  Download,
  Globe,
  RefreshCw,
  User,
} from 'lucide-react';
import { LOCAL_USER_ID } from '../../db/dexie';
import { useAppStore, useT, type AppTab } from '../../store/useAppStore';

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const unseenMedalsCount = useAppStore((s) => s.unseenMedalsCount);
  const userId = useAppStore((s) => s.userId);
  const isOnline = useAppStore((s) => s.isOnline);
  const syncStatus = useAppStore((s) => s.syncStatus);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const deferredInstallPrompt = useAppStore((s) => s.deferredInstallPrompt);
  const setDeferredInstallPrompt = useAppStore((s) => s.setDeferredInstallPrompt);
  const swNeedRefresh = useAppStore((s) => s.swNeedRefresh);
  const swUpdateFn = useAppStore((s) => s.swUpdateFn);
  const setAuthModalOpen = useAppStore((s) => s.setAuthModalOpen);
  const openBookId = useAppStore((s) => s.openBookId);
  const { t } = useT();

  const navItems: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'shelf', label: t.nav.shelf, icon: BookOpen },
    { id: 'vocab', label: t.nav.vocab, icon: BookText },
    { id: 'vault', label: t.nav.vault, icon: Award },
    { id: 'me', label: t.nav.me, icon: User },
  ];

  const handleInstall = async () => {
    if (!deferredInstallPrompt) return;
    await deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    setDeferredInstallPrompt(null);
  };

  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-paper text-ink">
      {/* Tablet / Desktop Logical Start-Side Navigation Rail */}
      <aside className="hidden md:flex md:flex-col md:w-20 lg:w-56 shrink-0 border-e border-line bg-card/70 py-5 px-2 lg:px-3 justify-between sticky top-0 h-dvh">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2">
            <img
              src="/icons/favicon.svg"
              alt={t.appName}
              className="w-9 h-9 rounded-lg shrink-0"
            />
            <span className="hidden lg:inline font-bold text-lg text-ink">
              {t.appName}
            </span>
          </div>

          <nav className="space-y-1.5" aria-label="Primary">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  title={item.label}
                  className={`w-full flex flex-col lg:flex-row items-center justify-center lg:justify-start gap-1 lg:gap-3 px-1.5 lg:px-3 py-2 lg:py-2.5 rounded-chip min-h-[44px] transition-colors relative ${
                    active
                      ? 'bg-primary text-white font-semibold shadow-subtle'
                      : 'text-ink-2 hover:bg-paper-2'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="text-[11px] leading-tight lg:text-sm">{item.label}</span>
                  {item.id === 'vault' && unseenMedalsCount > 0 && (
                    <span className="w-2.5 h-2.5 rounded-full bg-accent absolute top-2 end-2" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 px-1">
          <button
            type="button"
            onClick={() =>
              updateSettings({ language: settings.language === 'fa' ? 'en' : 'fa' })
            }
            title={settings.language === 'fa' ? 'English' : 'فارسی'}
            aria-label={settings.language === 'fa' ? 'Switch to English' : 'تغییر زبان به فارسی'}
            className="w-full flex items-center justify-center lg:justify-start gap-2 px-2.5 py-2 rounded-chip border border-line text-xs text-ink-2 hover:bg-paper-2 min-h-[40px]"
          >
            <Globe className="w-4 h-4 shrink-0" />
            <span className="hidden lg:inline">
              {settings.language === 'fa' ? 'English' : 'فارسی'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (userId === LOCAL_USER_ID) setAuthModalOpen(true);
            }}
            title={
              !isOnline
                ? t.auth.offlineBadge
                : userId === LOCAL_USER_ID
                  ? t.auth.localModeBadge
                  : syncStatus === 'syncing'
                    ? t.auth.syncing
                    : t.auth.syncedBadge
            }
            aria-label={
              !isOnline
                ? t.auth.offlineBadge
                : userId === LOCAL_USER_ID
                  ? t.auth.localModeBadge
                  : syncStatus === 'syncing'
                    ? t.auth.syncing
                    : t.auth.syncedBadge
            }
            className="w-full flex items-center justify-center lg:justify-start gap-2 px-2.5 py-2 rounded-chip bg-paper-2 text-xs text-ink-2 min-h-[40px]"
          >
            {!isOnline ? (
              <CloudOff className="w-4 h-4 text-ink-3 shrink-0" />
            ) : (
              <Cloud className="w-4 h-4 text-sage shrink-0" />
            )}
            <span className="hidden lg:inline truncate">
              {!isOnline
                ? t.auth.offlineBadge
                : userId === LOCAL_USER_ID
                  ? t.auth.localModeBadge
                  : syncStatus === 'syncing'
                    ? t.auth.syncing
                    : t.auth.syncedBadge}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* SW Update or PWA Install Banner */}
        {(swNeedRefresh || (deferredInstallPrompt && settings.sessionCount >= 2)) && (
          <div className="bg-paper-2 border-b border-line px-4 py-2 flex items-center justify-between gap-3 text-xs">
            {swNeedRefresh ? (
              <>
                <span className="text-ink font-medium">{t.settings.updateReady}</span>
                <button
                  type="button"
                  onClick={() => swUpdateFn?.()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-primary text-white font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {t.settings.refreshNow}
                </button>
              </>
            ) : (
              <>
                <span className="text-ink font-medium">{t.settings.installApp}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleInstall}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-primary text-white font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t.settings.installApp}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeferredInstallPrompt(null)}
                    className="text-ink-3 px-2 py-1"
                  >
                    {t.shelf.cancel}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        <main className="flex-1 w-full max-w-[1200px] mx-auto px-3 sm:px-6 py-4 pb-24 md:pb-8">
          {children}
        </main>
      </div>

      {/* Mobile Bottom 4-Tab Bar (hidden while fullscreen ReaderView is active to prevent iOS compositor bleed-through) */}
      {!openBookId && (
        <nav
          className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-card/95 backdrop-blur border-t border-line flex items-center justify-around pt-1.5 pb-safe"
          aria-label="Mobile Navigation"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center min-w-[64px] min-h-[48px] relative text-xs ${
                  active ? 'text-primary-text font-semibold' : 'text-ink-2'
                }`}
              >
                <Icon className="w-5 h-5 mb-0.5" />
                <span>{item.label}</span>
                {item.id === 'vault' && unseenMedalsCount > 0 && (
                  <span className="w-2 h-2 rounded-full bg-accent absolute top-1.5 end-4" />
                )}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
};
