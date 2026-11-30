import { db, enqueueOutbox, getDeviceId, getSyncValue, setSyncValue, uuidv7 } from './dexie';
import type {
  Annotation,
  Book,
  DailyStat,
  Goal,
  Medal,
  PageRead,
  ReviewLog,
  Shelf,
  Vocab,
} from '../types/models';

export interface SyncResult {
  status: 'idle' | 'synced' | 'offline' | 'error';
  pushed: number;
  pulled: number;
  error?: string;
}

const API_BASE = '/api';

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body instanceof Blob || init?.body instanceof ArrayBuffer
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      if (errJson.error?.message) msg = errJson.error.message;
    } catch {
      // ignore non-json
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function registerAccount(email: string, password: string) {
  return apiFetch<{ user: { id: string; email: string } }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function loginAccount(email: string, password: string) {
  return apiFetch<{ user: { id: string; email: string } }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export async function logoutAccount() {
  return apiFetch<{ ok: boolean }>('/auth/logout', { method: 'POST' });
}

export async function requestPasswordReset(email: string) {
  return apiFetch<{ ok: boolean }>('/auth/forgot', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function deleteCloudAccount() {
  return apiFetch<{ ok: boolean }>('/account', { method: 'DELETE' });
}

export async function reportWrongMeaning(payload: {
  word: string;
  currentMeaning: string;
  suggestedMeaning: string;
}) {
  return apiFetch<{ ok: boolean }>('/dict/report', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/**
 * Applies remote change record using Section 3.3 conflict rules:
 * - page_reads: union (earliest first_read_date, max seconds)
 * - medals: union (deterministic idempotent id)
 * - vocab: last_reviewed_at wins for SRS fields, updated_at LWW otherwise
 * - others: updated_at LWW
 */
async function applyRemoteChange(change: {
  table: string;
  id: string;
  op: string;
  data: Record<string, unknown>;
}): Promise<void> {
  const { table, data } = change;
  switch (table) {
    case 'shelves': {
      const row = data as unknown as Shelf;
      const local = await db.shelves.get(row.id);
      if (!local || row.updated_at >= local.updated_at) await db.shelves.put(row);
      break;
    }
    case 'books': {
      const row = data as unknown as Book;
      const local = await db.books.get(row.id);
      if (!local || row.updated_at >= local.updated_at) {
        await db.books.put({ ...row, local_only: local?.local_only });
      }
      break;
    }
    case 'goals': {
      const row = data as unknown as Goal;
      const local = await db.goals.get(row.id);
      if (!local || row.updated_at >= local.updated_at) await db.goals.put(row);
      break;
    }
    case 'page_reads': {
      const row = data as unknown as PageRead;
      const key = row.id || `${row.user_id}:${row.book_id}:${row.page}`;
      const local = await db.page_reads.get(key);
      if (!local) {
        await db.page_reads.put({ ...row, id: key });
      } else {
        const earliestDate =
          row.first_read_date < local.first_read_date ? row.first_read_date : local.first_read_date;
        await db.page_reads.put({
          ...local,
          ...row,
          id: key,
          first_read_date: earliestDate,
          seconds: Math.max(local.seconds, row.seconds),
          updated_at: Math.max(local.updated_at, row.updated_at),
        });
      }
      break;
    }
    case 'daily_stats': {
      const row = data as unknown as DailyStat;
      const key = row.id || `${row.user_id}:${row.date}:${row.book_id}`;
      const local = await db.daily_stats.get(key);
      if (!local) {
        await db.daily_stats.put({ ...row, id: key });
      } else {
        await db.daily_stats.put({
          ...local,
          ...row,
          id: key,
          new_pages: Math.max(local.new_pages, row.new_pages),
          seconds: Math.max(local.seconds, row.seconds),
          goal_met: Math.max(local.goal_met, row.goal_met),
          updated_at: Math.max(local.updated_at, row.updated_at),
        });
      }
      break;
    }
    case 'medals': {
      const row = data as unknown as Medal;
      const local = await db.medals.get(row.id);
      if (!local) await db.medals.put(row);
      break;
    }
    case 'vocab': {
      const row = data as unknown as Vocab;
      const local = await db.vocab.get(row.id);
      if (!local) {
        await db.vocab.put(row);
      } else {
        const useRemoteSrs = (row.last_reviewed_at ?? 0) >= (local.last_reviewed_at ?? 0);
        const base = row.updated_at >= local.updated_at ? row : local;
        const srsSource = useRemoteSrs ? row : local;
        await db.vocab.put({
          ...base,
          ease: srsSource.ease,
          interval_days: srsSource.interval_days,
          reps: srsSource.reps,
          lapses: srsSource.lapses,
          due_date: srsSource.due_date,
          last_reviewed_at: srsSource.last_reviewed_at,
        });
      }
      break;
    }
    case 'annotations': {
      const row = data as unknown as Annotation;
      const local = await db.annotations.get(row.id);
      if (!local || row.updated_at >= local.updated_at) await db.annotations.put(row);
      break;
    }
    case 'reviews': {
      const row = data as unknown as ReviewLog;
      const local = await db.reviews.get(row.id);
      if (!local) await db.reviews.put(row);
      break;
    }
  }
}

export async function runSync(wifiOnly = false): Promise<SyncResult> {
  if (!navigator.onLine) {
    return { status: 'offline', pushed: 0, pulled: 0 };
  }
  const accountId = await getSyncValue('account_user_id');
  if (!accountId) {
    return { status: 'idle', pushed: 0, pulled: 0 };
  }
  if (wifiOnly) {
    const conn = (navigator as unknown as { connection?: { type?: string } }).connection;
    if (conn?.type && conn.type !== 'wifi' && conn.type !== 'ethernet') {
      return { status: 'idle', pushed: 0, pulled: 0 };
    }
  }

  let pushed = 0;
  let pulled = 0;

  try {
    const deviceId = await getDeviceId();
    // 1. Push outbox in chunks of 500
    while (true) {
      const ops = await db.outbox.orderBy('ts').limit(500).toArray();
      if (ops.length === 0) break;
      const payloadOps = ops.map((o) => ({
        opId: o.opId,
        table: o.table,
        id: o.rowId,
        op: o.op,
        updated_at: o.ts,
        data: o.payload,
      }));
      await apiFetch('/sync/push', {
        method: 'POST',
        body: JSON.stringify({ deviceId, ops: payloadOps }),
      });
      await db.outbox.bulkDelete(ops.map((o) => o.opId));
      pushed += ops.length;
    }

    // 2. Pull paginated changes
    let cursor = (await getSyncValue('sync_cursor')) || '0';
    let hasMore = true;
    while (hasMore) {
      const res = await apiFetch<{
        changes: Array<{ table: string; id: string; op: string; data: Record<string, unknown> }>;
        cursor: string;
        hasMore: boolean;
      }>(`/sync/pull?cursor=${encodeURIComponent(cursor)}`);

      for (const ch of res.changes) {
        await applyRemoteChange(ch);
        pulled += 1;
      }
      cursor = res.cursor;
      hasMore = res.hasMore;
      await setSyncValue('sync_cursor', cursor);
    }

    await setSyncValue('last_synced_at', String(Date.now()));
    // Upload any locally stored PDFs that haven't synced to cloud yet
    syncPendingLocalPdfs(accountId).catch(() => {});
    return { status: 'synced', pushed, pulled };
  } catch (err) {
    return {
      status: 'error',
      pushed,
      pulled,
      error: err instanceof Error ? err.message : 'Sync failed',
    };
  }
}

export async function syncPendingLocalPdfs(userId: string): Promise<void> {
  if (!userId || userId === 'local' || !navigator.onLine) return;
  const books = await db.books
    .where('user_id')
    .equals(userId)
    .filter((b) => !b.deleted_at && !b.r2_key)
    .toArray();

  for (const book of books) {
    const fileRec = await db.files.get(book.id);
    if (!fileRec || fileRec.blob.size > 25 * 1024 * 1024) continue;
    try {
      await uploadBookPdfToR2(book, fileRec.blob);
    } catch {
      // retry on next sync cycle
    }
  }
}

export async function uploadBookPdfToR2(
  book: Book,
  blob: Blob,
  onProgress?: (pct: number) => void
): Promise<string | null> {
  const accountId = await getSyncValue('account_user_id');
  if (!accountId || !navigator.onLine) return null;

  const initRes = await apiFetch<{
    uploadId: string;
    key: string;
    partSize: number;
    uploadUrl: string;
  }>('/files/init', {
    method: 'POST',
    body: JSON.stringify({
      bookId: book.id,
      fileHash: book.file_hash,
      sizeBytes: blob.size,
      contentType: 'application/pdf',
    }),
  });

  const partSize = initRes.partSize || 512 * 1024;
  const totalParts = Math.max(1, Math.ceil(blob.size / partSize));
  const parts: Array<{ partNumber: number; etag: string }> = [];

  for (let i = 0; i < totalParts; i++) {
    const start = i * partSize;
    const end = Math.min(blob.size, start + partSize);
    const chunk = blob.slice(start, end);
    const putRes = await fetch(
      `${initRes.uploadUrl}?uploadId=${encodeURIComponent(initRes.uploadId)}&partNumber=${
        i + 1
      }&totalParts=${totalParts}`,
      {
        method: 'PUT',
        credentials: 'include',
        body: chunk,
      }
    );
    if (!putRes.ok) throw new Error(`Upload part ${i + 1} failed`);
    const partJson = (await putRes.json()) as { etag: string };
    parts.push({ partNumber: i + 1, etag: partJson.etag });
    onProgress?.(Math.round(((i + 1) / totalParts) * 100));
  }

  const doneRes = await apiFetch<{ r2_key: string }>('/files/complete', {
    method: 'POST',
    body: JSON.stringify({
      bookId: book.id,
      uploadId: initRes.uploadId,
      key: initRes.key,
      fileHash: book.file_hash,
      parts,
    }),
  });

  const updatedBook: Book = {
    ...book,
    r2_key: doneRes.r2_key,
    updated_at: Date.now(),
  };
  await db.books.put(updatedBook);
  await enqueueOutbox('books', book.id, 'upsert', updatedBook);
  return doneRes.r2_key;
}

export async function downloadBookPdfFromR2(bookId: string): Promise<Blob> {
  const urlRes = await apiFetch<{ url: string }>(`/files/${encodeURIComponent(bookId)}/url`);
  const res = await fetch(urlRes.url, { credentials: 'include' });
  if (!res.ok) throw new Error('Could not download PDF');
  const blob = await res.blob();
  await db.files.put({ bookId, blob, updatedAt: Date.now() });
  await db.books.update(bookId, { local_only: 0, updated_at: Date.now() });
  return blob;
}

export function createClientOpId(): string {
  return uuidv7();
}
