import { create } from 'zustand';
import {
  clearCachedAccountUserId,
  db,
  ensureDefaultShelves,
  getSyncValue,
  LOCAL_USER_ID,
  migrateLocalDataToAccount,
  setSyncValue,
} from '../db/dexie';
import { runSync, type SyncResult } from '../db/sync';
import { formatDigits, getTranslations, interpolate, type Translations } from '../i18n';
import { DEFAULT_SETTINGS, type Medal, type UserSettings } from '../types/models';
import { toLogicalDateKey } from '../utils/calendar';

export type AppTab = 'shelf' | 'vocab' | 'vault' | 'me';

export interface ToastItem {
  id: string;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
  durationMs?: number;
}

export interface BookFlipOrigin {
  bookId: string;
  rect: { left: number; top: number; width: number; height: number } | null;
  spineColor: string;
  coverUrl?: string;
}

interface AppState {
  initialized: boolean;
  userId: string;
  userEmail: string | null;
  isOnline: boolean;
  syncStatus: SyncResult['status'] | 'syncing';
  settings: UserSettings;
  activeTab: AppTab;

  // Active reader state
  openBookId: string | null;
  openBookOrigin: BookFlipOrigin | null;
  readerTargetPage: number | null;
  readerHighlightWord: string | null;
  isReaderInteracting: boolean;

  // Modals & queues
  authModalOpen: boolean;
  toasts: ToastItem[];
  medalQueue: Medal[];
  lastMedalShownAt: number;
  unseenMedalsCount: number;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  swNeedRefresh: boolean;
  swUpdateFn: (() => Promise<void>) | null;

  // Actions
  initApp: () => Promise<void>;
  updateSettings: (partial: Partial<UserSettings>) => Promise<void>;
  setActiveTab: (tab: AppTab) => void;
  openBookInReader: (
    bookId: string,
    opts?: { page?: number; highlightWord?: string; origin?: BookFlipOrigin }
  ) => void;
  closeReader: () => void;
  setReaderInteracting: (busy: boolean) => void;
  setAuthModalOpen: (open: boolean) => void;
  onSignedIn: (user: { id: string; email: string }) => Promise<void>;
  onSignedOut: () => Promise<void>;
  triggerSync: () => Promise<void>;
  showToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
  enqueueMedals: (medals: Medal[]) => void;
  consumeNextMedalBatch: () => Medal[];
  clearUnseenMedals: () => void;
  setDeferredInstallPrompt: (evt: BeforeInstallPromptEvent | null) => void;
  setSwUpdate: (needRefresh: boolean, updateFn: (() => Promise<void>) | null) => void;
  setIsOnline: (online: boolean) => void;
}

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function applyDocumentPreferences(settings: UserSettings) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.lang = settings.language;
  root.dir = settings.language === 'fa' ? 'rtl' : 'ltr';
  root.style.fontSize = `${Math.round((settings.uiTextScale / 100) * 16)}px`;
  document.title =
    settings.language === 'fa' ? 'قفسه — کتابخوان PDF' : 'Ghafaseh — PDF Book Reader';

  const resolvedTheme =
    settings.theme === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : settings.theme;
  root.setAttribute('data-theme', resolvedTheme);
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  userId: LOCAL_USER_ID,
  userEmail: null,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  syncStatus: 'idle',
  settings: DEFAULT_SETTINGS,
  activeTab: 'shelf',

  openBookId: null,
  openBookOrigin: null,
  readerTargetPage: null,
  readerHighlightWord: null,
  isReaderInteracting: false,

  authModalOpen: false,
  toasts: [],
  medalQueue: [],
  lastMedalShownAt: 0,
  unseenMedalsCount: 0,
  deferredInstallPrompt: null,
  swNeedRefresh: false,
  swUpdateFn: null,

  initApp: async () => {
    const [savedSettingsRaw, accountUid, accountEmail, migratedLabelMode] = await Promise.all([
      getSyncValue('user_settings'),
      getSyncValue('account_user_id'),
      getSyncValue('account_email'),
      getSyncValue('migrated_label_mode_tap_v1'),
    ]);

    let settings: UserSettings = DEFAULT_SETTINGS;
    if (savedSettingsRaw) {
      try {
        settings = { ...DEFAULT_SETTINGS, ...JSON.parse(savedSettingsRaw) };
      } catch {
        settings = DEFAULT_SETTINGS;
      }
    }
    if (!migratedLabelMode) {
      if (settings.labelMode === 'always') {
        settings = { ...settings, labelMode: 'tap' };
      }
      await setSyncValue('migrated_label_mode_tap_v1', '1');
    }
    settings = { ...settings, sessionCount: (settings.sessionCount || 0) + 1 };
    await setSyncValue('user_settings', JSON.stringify(settings));
    applyDocumentPreferences(settings);

    const uid = accountUid || LOCAL_USER_ID;
    await ensureDefaultShelves(uid, settings.language === 'fa' ? 'همه' : 'All');

    set({
      initialized: true,
      userId: uid,
      userEmail: accountEmail,
      settings,
    });

    if (accountUid && settings.syncEnabled && navigator.onLine) {
      get().triggerSync();
    }
  },

  updateSettings: async (partial) => {
    const next = { ...get().settings, ...partial };
    applyDocumentPreferences(next);
    set({ settings: next });
    await setSyncValue('user_settings', JSON.stringify(next));
  },

  setActiveTab: (tab) => {
    set({ activeTab: tab });
    if (tab === 'vault') set({ unseenMedalsCount: 0 });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0 });
    }
  },

  openBookInReader: (bookId, opts) =>
    set({
      openBookId: bookId,
      openBookOrigin: opts?.origin ?? null,
      readerTargetPage: opts?.page ?? null,
      readerHighlightWord: opts?.highlightWord ?? null,
    }),

  closeReader: () =>
    set({
      openBookId: null,
      openBookOrigin: null,
      readerTargetPage: null,
      readerHighlightWord: null,
      isReaderInteracting: false,
    }),

  setReaderInteracting: (busy) => set({ isReaderInteracting: busy }),
  setAuthModalOpen: (open) => set({ authModalOpen: open }),

  onSignedIn: async (user) => {
    await setSyncValue('account_user_id', user.id);
    await setSyncValue('account_email', user.email);
    await migrateLocalDataToAccount(user.id);
    await ensureDefaultShelves(user.id, get().settings.language === 'fa' ? 'همه' : 'All');
    set({ userId: user.id, userEmail: user.email, authModalOpen: false });
    await get().triggerSync();
  },

  onSignedOut: async () => {
    await clearCachedAccountUserId();
    await db.syncState.delete('account_user_id');
    await db.syncState.delete('account_email');
    await db.syncState.delete('sync_cursor');
    await db.outbox.clear();
    await ensureDefaultShelves(LOCAL_USER_ID, get().settings.language === 'fa' ? 'همه' : 'All');
    set({ userId: LOCAL_USER_ID, userEmail: null, syncStatus: 'idle' });
  },

  triggerSync: async () => {
    const { userId, settings, syncStatus } = get();
    if (userId === LOCAL_USER_ID || !settings.syncEnabled) return;
    if (syncStatus === 'syncing') return;
    set({ syncStatus: 'syncing' });
    const res = await runSync(settings.syncWifiOnly);
    set({ syncStatus: res.status });
  },

  showToast: (toast) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const item: ToastItem = { ...toast, id };
    set((s) => ({ toasts: [...s.toasts.slice(-2), item] }));
    const duration = toast.durationMs ?? (toast.onUndo ? 6000 : 3200);
    setTimeout(() => {
      get().dismissToast(id);
    }, duration);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  enqueueMedals: (medals) => {
    if (!medals.length) return;
    set((s) => ({
      medalQueue: [...s.medalQueue, ...medals],
      unseenMedalsCount: s.unseenMedalsCount + medals.length,
    }));
  },

  consumeNextMedalBatch: () => {
    const { medalQueue, isReaderInteracting, lastMedalShownAt } = get();
    if (medalQueue.length === 0 || isReaderInteracting) return [];
    const now = Date.now();
    if (now - lastMedalShownAt < 10000) return [];
    set({ medalQueue: [], lastMedalShownAt: now });
    return medalQueue;
  },

  clearUnseenMedals: () => set({ unseenMedalsCount: 0 }),
  setDeferredInstallPrompt: (evt) => set({ deferredInstallPrompt: evt }),
  setSwUpdate: (needRefresh, updateFn) =>
    set({ swNeedRefresh: needRefresh, swUpdateFn: updateFn }),
  setIsOnline: (online) => set({ isOnline: online }),
}));

export function useT(): {
  t: Translations;
  lang: UserSettings['language'];
  isRtl: boolean;
  fmt: (v: string | number) => string;
  interp: (tpl: string, vars: Record<string, string | number>) => string;
  todayKey: string;
} {
  const settings = useAppStore((s) => s.settings);
  const t = getTranslations(settings.language);
  return {
    t,
    lang: settings.language,
    isRtl: settings.language === 'fa',
    fmt: (v) => formatDigits(v, settings.language, settings.digitStyle),
    interp: (tpl, vars) => interpolate(tpl, vars, settings.language, settings.digitStyle),
    todayKey: toLogicalDateKey(Date.now(), settings.dayStartHour),
  };
}
