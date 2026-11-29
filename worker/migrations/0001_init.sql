-- Ghafaseh D1 Schema (Section 4.2 + Auth/Sync support tables)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  pass_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settings_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shelves (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_shelves_sync ON shelves (user_id, updated_at);

CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  shelf_id TEXT,
  title TEXT NOT NULL,
  author TEXT,
  file_hash TEXT NOT NULL,
  r2_key TEXT,
  size_bytes INTEGER,
  page_count INTEGER NOT NULL,
  has_text_layer INTEGER NOT NULL DEFAULT 1,
  spine_color TEXT,
  reading_dir TEXT NOT NULL DEFAULT 'ltr',
  sort_order INTEGER NOT NULL DEFAULT 0,
  last_page INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'new',
  finished_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE (user_id, file_hash)
);
CREATE INDEX IF NOT EXISTS idx_books_sync ON books (user_id, updated_at);

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  first_page INTEGER NOT NULL DEFAULT 1,
  last_page INTEGER NOT NULL,
  rest_weekdays TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  reminder_time TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_goals_sync ON goals (user_id, updated_at);

CREATE TABLE IF NOT EXISTS page_reads (
  user_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  page INTEGER NOT NULL,
  first_read_date TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, book_id, page)
);
CREATE INDEX IF NOT EXISTS idx_page_reads_sync ON page_reads (user_id, updated_at);

CREATE TABLE IF NOT EXISTS daily_stats (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  book_id TEXT NOT NULL,
  new_pages INTEGER NOT NULL DEFAULT 0,
  seconds INTEGER NOT NULL DEFAULT 0,
  target INTEGER NOT NULL DEFAULT 0,
  goal_met INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, date, book_id)
);
CREATE INDEX IF NOT EXISTS idx_daily_stats_sync ON daily_stats (user_id, updated_at);

CREATE TABLE IF NOT EXISTS medals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  tier TEXT,
  period_key TEXT NOT NULL,
  book_id TEXT,
  awarded_at INTEGER NOT NULL,
  meta_json TEXT,
  UNIQUE (user_id, kind, tier, period_key, book_id)
);
CREATE INDEX IF NOT EXISTS idx_medals_user ON medals (user_id, awarded_at);

CREATE TABLE IF NOT EXISTS vocab (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  lemma TEXT,
  pos TEXT,
  meaning_fa TEXT NOT NULL,
  meanings_json TEXT,
  context_sentence TEXT,
  book_id TEXT,
  book_title TEXT,
  page INTEGER,
  anchor_json TEXT,
  note TEXT,
  source_dict_version TEXT,
  ease REAL NOT NULL DEFAULT 2.5,
  interval_days INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  due_date TEXT,
  last_reviewed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_vocab_due ON vocab (user_id, due_date);
CREATE INDEX IF NOT EXISTS idx_vocab_lemma ON vocab (user_id, lemma);
CREATE INDEX IF NOT EXISTS idx_vocab_sync ON vocab (user_id, updated_at);

CREATE TABLE IF NOT EXISTS annotations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  page INTEGER NOT NULL,
  kind TEXT NOT NULL,
  rects_json TEXT,
  text TEXT,
  label_fa TEXT,
  vocab_id TEXT,
  color TEXT,
  note TEXT,
  anchor_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ann_page ON annotations (user_id, book_id, page);
CREATE INDEX IF NOT EXISTS idx_ann_sync ON annotations (user_id, updated_at);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  vocab_id TEXT NOT NULL,
  reviewed_at INTEGER NOT NULL,
  rating INTEGER NOT NULL,
  interval_before INTEGER,
  interval_after INTEGER
);
CREATE INDEX IF NOT EXISTS idx_reviews_sync ON reviews (user_id, reviewed_at);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  keys_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS applied_ops (
  op_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dict_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  word TEXT NOT NULL,
  current_meaning TEXT,
  suggested_meaning TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
