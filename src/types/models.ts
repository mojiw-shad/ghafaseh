export type Language = 'fa' | 'en';
export type CalendarType = 'gregorian' | 'jalali';
export type DigitStyle = 'auto' | 'persian' | 'latin';
export type AppTheme = 'light' | 'dark' | 'system';
export type ReaderTheme = 'paper' | 'sepia' | 'dark';
export type LabelMode = 'always' | 'tap' | 'underline';
export type LabelSize = 'sm' | 'md' | 'lg';
export type PageTurnMode = 'swipe' | 'buttons' | 'tap';
export type TtsAccent = 'en-US' | 'en-GB';
export type HighlightColor = 'yellow' | 'peach' | 'green' | 'blue';
export type BookStatus = 'new' | 'reading' | 'finished';
export type GoalStatus = 'active' | 'paused' | 'done' | 'cancelled';
export type VocabType = 'word' | 'phrase' | 'sentence';
export type AnnotationKind = 'translation' | 'highlight' | 'note' | 'bookmark';
export type MedalKind = 'day' | 'week' | 'month' | 'book' | 'streak' | 'vocab' | 'volume' | 'special';
export type MedalTier = 'bronze' | 'silver' | 'gold' | 'custom' | 'special' | string;

export interface UserSettings {
  language: Language;
  calendar: CalendarType;
  weekStart: number; // 0 = Saturday .. 6 = Friday
  dayStartHour: number; // 0..6
  digitStyle: DigitStyle;
  theme: AppTheme;
  uiTextScale: number; // 100..150
  readerTheme: ReaderTheme;
  readerBrightness: number; // 65..115
  readerLayout: 'auto' | 'single' | 'spread';
  readingDirDefault: 'ltr' | 'rtl';
  pageTurnMode: PageTurnMode;
  pageTurnSound: boolean;
  labelMode: LabelMode;
  labelSize: LabelSize;
  autoSaveVocab: boolean;
  markRepeatedWords: boolean;
  ttsAccent: TtsAccent;
  ttsRate: number;
  onlineFallbackEnabled: boolean;
  defaultRestWeekdays: number[]; // e.g. [5] for Friday
  streakShieldEnabled: boolean;
  celebrationSound: boolean;
  celebrationHaptics: boolean;
  reminderTime: string; // 'HH:MM'
  srsNewLimit: number;
  srsReviewLimit: number;
  srsDirection: 'en-to-fa' | 'fa-to-en' | 'type';
  srsAutoPronounce: boolean;
  syncEnabled: boolean;
  syncWifiOnly: boolean;
  onboardingCompleted: boolean;
  sessionCount: number;
  lastBackupAt: number | null;
  booksAddedSinceBackup: number;
}

export const DEFAULT_SETTINGS: UserSettings = {
  language: 'fa',
  calendar: 'gregorian',
  weekStart: 0, // Saturday
  dayStartHour: 0,
  digitStyle: 'auto',
  theme: 'light',
  uiTextScale: 100,
  readerTheme: 'paper',
  readerBrightness: 100,
  readerLayout: 'auto',
  readingDirDefault: 'ltr',
  pageTurnMode: 'swipe',
  pageTurnSound: true,
  labelMode: 'always',
  labelSize: 'md',
  autoSaveVocab: true,
  markRepeatedWords: false,
  ttsAccent: 'en-US',
  ttsRate: 0.85,
  onlineFallbackEnabled: true,
  defaultRestWeekdays: [],
  streakShieldEnabled: true,
  celebrationSound: true,
  celebrationHaptics: true,
  reminderTime: '20:30',
  srsNewLimit: 10,
  srsReviewLimit: 100,
  srsDirection: 'en-to-fa',
  srsAutoPronounce: false,
  syncEnabled: true,
  syncWifiOnly: false,
  onboardingCompleted: false,
  sessionCount: 1,
  lastBackupAt: null,
  booksAddedSinceBackup: 0,
};

export interface Shelf {
  id: string;
  user_id: string;
  name: string;
  sort_order: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface Book {
  id: string;
  user_id: string;
  shelf_id: string | null;
  title: string;
  author: string | null;
  file_hash: string;
  r2_key: string | null;
  size_bytes: number | null;
  page_count: number;
  has_text_layer: number; // 1 | 0
  spine_color: string | null;
  reading_dir: 'ltr' | 'rtl';
  sort_order: number;
  last_page: number;
  status: BookStatus;
  finished_at: number | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  local_only?: number; // 1 if PDF removed from device but kept in account
}

export interface Goal {
  id: string;
  user_id: string;
  book_id: string;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD inclusive
  first_page: number;
  last_page: number;
  rest_weekdays: string; // JSON number[] (0=Sat..6=Fri)
  status: GoalStatus;
  reminder_time: string | null;
  paused_at?: number | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface PageRead {
  id?: string; // `${user_id}:${book_id}:${page}` for Dexie primary key
  user_id: string;
  book_id: string;
  page: number;
  first_read_date: string; // YYYY-MM-DD
  seconds: number;
  updated_at: number;
}

export interface DailyStat {
  id?: string; // `${user_id}:${date}:${book_id}`
  user_id: string;
  date: string; // YYYY-MM-DD
  book_id: string;
  new_pages: number;
  seconds: number;
  target: number;
  goal_met: number; // 0 | 1
  r0_snapshot?: number; // frozen remaining pages at start of day
  updated_at: number;
}

export interface Medal {
  id: string; // deterministic kind:tier:period_key:book_id
  user_id: string;
  kind: MedalKind;
  tier: MedalTier | null;
  period_key: string;
  book_id: string | null;
  awarded_at: number;
  meta_json: string | null;
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextAnchor {
  prefix: string;
  exact: string;
  suffix: string;
  itemIndex: number;
  charStart: number;
  charEnd: number;
}

export interface VocabUsage {
  book_id: string;
  book_title: string;
  page: number;
  context_sentence: string;
  saved_at: number;
}

export interface Vocab {
  id: string;
  user_id: string;
  type: VocabType;
  text: string;
  lemma: string | null;
  pos: string | null;
  ipa?: string | null;
  meaning_fa: string;
  meanings_json: string | null; // Record<string, string[]>
  context_sentence: string | null;
  book_id: string | null;
  book_title: string | null;
  page: number | null;
  anchor_json: string | null;
  usages_json?: string | null; // VocabUsage[]
  note: string | null;
  source_dict_version: string | null;
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_date: string | null;
  last_reviewed_at: number | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface Annotation {
  id: string;
  user_id: string;
  book_id: string;
  page: number;
  kind: AnnotationKind;
  rects_json: string | null;
  text: string | null;
  label_fa: string | null;
  vocab_id: string | null;
  color: string | null;
  note: string | null;
  anchor_json: string | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface ReviewLog {
  id: string;
  user_id: string;
  vocab_id: string;
  reviewed_at: number;
  rating: 0 | 1 | 2 | 3;
  interval_before: number;
  interval_after: number;
}

// Local-only Dexie stores (Section 4.1)
export interface LocalFileRecord {
  bookId: string;
  blob: Blob;
  updatedAt: number;
}

export interface LocalCoverRecord {
  bookId: string;
  dataUrl: string;
  dominantColor: string;
}

export interface LocalPageTextRecord {
  id: string; // `${bookId}:${page}`
  bookId: string;
  page: number;
  text: string;
  wordCount: number;
}

export interface DictRecord {
  w: string;
  forms: string[];
  pos: Record<string, string[]>;
  ipa: string;
  rank: number;
  phr: Array<{ t: string; fa: string }>;
  shard?: string;
}

export interface DictOverrideRecord {
  key: string; // `${lemma}:${pos}` or lowercase word
  meaning_fa: string;
  updated_at: number;
}

export interface OutboxOp {
  opId: string;
  table: string;
  rowId: string;
  op: 'upsert' | 'union' | 'delete';
  payload: unknown;
  ts: number;
}

export interface SyncStateRecord {
  key: string;
  value: string;
}
