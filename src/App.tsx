import React, { useEffect, useState } from 'react';
import { AuthModal } from './components/auth/AuthModal';
import { MedalCelebrationToast } from './components/common/MedalCelebrationToast';
import { ToastHost } from './components/common/ToastHost';
import { AppShell } from './components/layout/AppShell';
import { MeView } from './components/me/MeView';
import { OnboardingView } from './components/onboarding/OnboardingView';
import { ReaderView } from './components/reader/ReaderView';
import { BookOpenAnimation } from './components/shelf/BookOpenAnimation';
import { ShelfView } from './components/shelf/ShelfView';
import { VaultView } from './components/vault/VaultView';
import { VocabView } from './components/vocab/VocabView';
import { ensureCoreDictionaryLoaded } from './engines/dictionaryEngine';
import {
  useAppStore,
  useT,
  type BeforeInstallPromptEvent,
} from './store/useAppStore';

export const App: React.FC = () => {
  const initialized = useAppStore((s) => s.initialized);
  const initApp = useAppStore((s) => s.initApp);
  const settings = useAppStore((s) => s.settings);
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const openBookId = useAppStore((s) => s.openBookId);
  const openBookOrigin = useAppStore((s) => s.openBookOrigin);
  const triggerSync = useAppStore((s) => s.triggerSync);
  const setIsOnline = useAppStore((s) => s.setIsOnline);
  const setDeferredInstallPrompt = useAppStore((s) => s.setDeferredInstallPrompt);
  const isOnline = useAppStore((s) => s.isOnline);
  const { t } = useT();

  const [animatingOpen, setAnimatingOpen] = useState(false);

  useEffect(() => {
    initApp();
    ensureCoreDictionaryLoaded();
  }, [initApp]);

  // URL shortcut handling (?tab=vocab)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'vocab' || tab === 'vault' || tab === 'me' || tab === 'shelf') {
      setActiveTab(tab);
    }
  }, [setActiveTab]);

  // Network & sync lifecycle listeners (Section 3.3)
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      triggerSync();
    };
    const onOffline = () => setIsOnline(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') triggerSync();
    };
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    const interval = setInterval(() => triggerSync(), 60000);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      clearInterval(interval);
    };
  }, [setIsOnline, triggerSync, setDeferredInstallPrompt]);

  useEffect(() => {
    if (openBookId && openBookOrigin) {
      setAnimatingOpen(true);
    } else {
      setAnimatingOpen(false);
    }
  }, [openBookId, openBookOrigin]);

  if (!initialized) {
    return (
      <div className="min-h-dvh bg-paper flex flex-col items-center justify-center gap-3 p-6">
        <div className="w-40 h-3 wood-plank rounded-full" />
        <p className="text-sm font-bold text-ink">{t.appName}</p>
      </div>
    );
  }

  return (
    <>
      {!isOnline && !openBookId && (
        <div className="bg-paper-2 border-b border-line text-center text-[11px] text-ink-2 py-1 px-3">
          {t.auth.offlineBanner}
        </div>
      )}

      {!settings.onboardingCompleted ? (
        <OnboardingView />
      ) : (
        <div className={openBookId && !animatingOpen ? 'hidden' : undefined}>
          <AppShell>
            {activeTab === 'shelf' && <ShelfView />}
            {activeTab === 'vocab' && <VocabView />}
            {activeTab === 'vault' && <VaultView />}
            {activeTab === 'me' && <MeView />}
          </AppShell>
        </div>
      )}

      {openBookId && <ReaderView isAnimatingOpen={animatingOpen} />}

      {animatingOpen && openBookOrigin && (
        <BookOpenAnimation
          origin={openBookOrigin}
          onComplete={() => setAnimatingOpen(false)}
        />
      )}

      <AuthModal />
      <MedalCelebrationToast />
      <ToastHost />
    </>
  );
};

export default App;
