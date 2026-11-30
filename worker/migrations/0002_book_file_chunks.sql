-- Chunked PDF file storage fallback in D1 when R2 is not yet enabled

CREATE TABLE IF NOT EXISTS book_file_chunks (
  user_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  data_b64 TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, book_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_book_chunks_book ON book_file_chunks (user_id, book_id);
