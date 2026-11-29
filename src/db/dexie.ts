import Dexie, { type Table } from 'dexie';
import type {
  Annotation,
  Book,
  DailyStat,
  DictOverrideRecord,
  DictRecord,
  Goal,
  LocalCoverRecord,
  LocalFileRecord,
  LocalPageTextRecord,
  Medal,
  OutboxOp,
  PageRead,
  ReviewLog,
  Shelf,
  SyncStateRecord,
  Vocab,
} from '../types/models';

export const LOCAL_USER_ID = 'local';

let lastTimestamp = 0;
let seqCounter = 0;

/**
 * Generates a time-ordered UUIDv7 string on the client (Section 3.3).
 */
export function uuidv7(): string {
  let now = Date.now();
  if (now === lastTimestamp) {
    seqCounter = (seqCounter + 1) & 0xfff;
    if (seqCounter === 0) now += 1;
  } else {
    lastTimestamp = now;
    seqCounter = Math.floor(Math.random() * 0x100);
  }

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  // 48-bit big-endian timestamp
  bytes[0] = (now / 2 ** 40) & 0xff;
  bytes[1] = (now / 2 ** 32) & 0xff;
  bytes[2] = (now / 2 ** 24) & 0xff;
  bytes[3] = (now / 2 ** 16) & 0xff;
  bytes[4] = (now / 2 ** 8) & 0xff;
  bytes[5] = now & 0xff;

  // Version 7 (0111) + 12-bit monotonic sequence
  bytes[6] = 0x70 | ((seqCounter >> 8) & 0x0f);
  bytes[7] = seqCounter & 0xff;

  // Variant 10xx
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class GhafasehDB extends Dexie {
  files!: Table<LocalFileRecord, string>;
  covers!: Table<LocalCoverRecord, string>;
  pageText!: Table<LocalPageTextRecord, string>;
  dict!: Table<DictRecord, string>;
  dictMeta!: Table<SyncStateRecord, string>;
  dictOverrides!: Table<DictOverrideRecord, string>;
  outbox!: Table<OutboxOp, string>;
  syncState!: Table<SyncStateRecord, string>;

  shelves!: Table<Shelf, string>;
  books!: Table<Book, string>;
  goals!: Table<Goal, string>;
  page_reads!: Table<PageRead, string>;
  daily_stats!: Table<DailyStat, string>;
  medals!: Table<Medal, string>;
  vocab!: Table<Vocab, string>;
  annotations!: Table<Annotation, string>;
  reviews!: Table<ReviewLog, string>;

  constructor() {
    super('ghafaseh_db');
    this.version(1).stores({
      files: 'bookId',
      covers: 'bookId',
      pageText: 'id, bookId, page',
      dict: 'w, shard, rank',
      dictMeta: 'key',
      dictOverrides: 'key',
      outbox: 'opId, table, ts',
      syncState: 'key',

      shelves: 'id, user_id, sort_order, updated_at, deleted_at',
      books: 'id, user_id, shelf_id, file_hash, status, sort_order, updated_at, deleted_at',
      goals: 'id, user_id, book_id, status, updated_at, deleted_at',
      page_reads: 'id, [user_id+book_id+page], book_id, first_read_date, updated_at',
      daily_stats: 'id, [user_id+date+book_id], date, book_id, updated_at',
      medals: 'id, user_id, kind, period_key, book_id, awarded_at',
      vocab: 'id, user_id, lemma, [user_id+lemma], [user_id+due_date], book_id, updated_at, deleted_at',
      annotations: 'id, user_id, [user_id+book_id+page], book_id, vocab_id, kind, updated_at, deleted_at',
      reviews: 'id, user_id, vocab_id, reviewed_at',
    });
  }
}

export const db = new GhafasehDB();

let cachedAccountUserId: string | null | undefined = undefined;

export async function getSyncValue(key: string): Promise<string | null> {
  const rec = await db.syncState.get(key);
  const val = rec ? rec.value : null;
  if (key === 'account_user_id') cachedAccountUserId = val;
  return val;
}

export async function setSyncValue(key: string, value: string): Promise<void> {
  if (key === 'account_user_id') cachedAccountUserId = value;
  await db.syncState.put({ key, value });
}

export async function clearCachedAccountUserId(): Promise<void> {
  cachedAccountUserId = null;
}

export async function getActiveUserId(): Promise<string> {
  const uid = await getSyncValue('account_user_id');
  return uid || LOCAL_USER_ID;
}

export async function getDeviceId(): Promise<string> {
  let did = await getSyncValue('device_id');
  if (!did) {
    did = `d_${uuidv7().slice(0, 8)}`;
    await setSyncValue('device_id', did);
  }
  return did;
}

export async function enqueueOutbox(
  table: string,
  rowId: string,
  op: 'upsert' | 'union' | 'delete',
  payload: unknown
): Promise<void> {
  let accountId = cachedAccountUserId;
  if (accountId === undefined) {
    // Avoid touching db.syncState if called inside an active Dexie transaction
    if (Dexie.currentTransaction) {
      const pUid = (payload as { user_id?: string } | null)?.user_id;
      accountId = pUid && pUid !== LOCAL_USER_ID ? pUid : null;
    } else {
      accountId = await getSyncValue('account_user_id');
    }
  }
  if (!accountId) return; // Local-only mode does not queue cloud sync ops until signed in
  await db.outbox.put({
    opId: uuidv7(),
    table,
    rowId,
    op,
    payload,
    ts: Date.now(),
  });
}

export async function ensureDefaultShelves(userId: string, allLabel: string): Promise<void> {
  const count = await db.shelves.where('user_id').equals(userId).count();
  if (count === 0) {
    const now = Date.now();
    await db.shelves.put({
      id: `shelf_all_${userId}`,
      user_id: userId,
      name: allLabel,
      sort_order: 0,
      updated_at: now,
      deleted_at: null,
    });
  }
}

export async function migrateLocalDataToAccount(accountUserId: string): Promise<void> {
  if (accountUserId === LOCAL_USER_ID) return;
  await db.transaction(
    'rw',
    [db.shelves, db.books, db.goals, db.page_reads, db.daily_stats, db.medals, db.vocab, db.annotations, db.reviews, db.outbox],
    async () => {
      const migrateTable = async <T extends { user_id: string }>(table: Table<T, string>, name: string, opType: 'upsert' | 'union' = 'upsert') => {
        const rows = await table.where('user_id').equals(LOCAL_USER_ID).toArray();
        for (const r of rows) {
          const updated = { ...r, user_id: accountUserId };
          await table.put(updated);
          const id = (updated as unknown as { id: string }).id;
          await db.outbox.put({
            opId: uuidv7(),
            table: name,
            rowId: id,
            op: opType,
            payload: updated,
            ts: Date.now(),
          });
        }
      };

      await migrateTable(db.shelves, 'shelves');
      await migrateTable(db.books, 'books');
      await migrateTable(db.goals, 'goals');
      await migrateTable(db.page_reads, 'page_reads', 'union');
      await migrateTable(db.daily_stats, 'daily_stats');
      await migrateTable(db.medals, 'medals', 'union');
      await migrateTable(db.vocab, 'vocab');
      await migrateTable(db.annotations, 'annotations');
      await migrateTable(db.reviews, 'reviews');
    }
  );
}
