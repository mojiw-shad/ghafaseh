import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { db, getActiveUserId } from './dexie';
import type {
  Annotation,
  Book,
  DailyStat,
  Goal,
  Medal,
  PageRead,
  ReviewLog,
  Shelf,
  UserSettings,
  Vocab,
} from '../types/models';

export interface BackupPayload {
  schemaVersion: 1;
  exportedAt: number;
  settings?: UserSettings;
  shelves: Shelf[];
  books: Book[];
  goals: Goal[];
  page_reads: PageRead[];
  daily_stats: DailyStat[];
  medals: Medal[];
  vocab: Vocab[];
  annotations: Annotation[];
  reviews: ReviewLog[];
}

export async function buildBackupPayload(settings?: UserSettings): Promise<BackupPayload> {
  const [shelves, books, goals, page_reads, daily_stats, medals, vocab, annotations, reviews] =
    await Promise.all([
      db.shelves.toArray(),
      db.books.toArray(),
      db.goals.toArray(),
      db.page_reads.toArray(),
      db.daily_stats.toArray(),
      db.medals.toArray(),
      db.vocab.toArray(),
      db.annotations.toArray(),
      db.reviews.toArray(),
    ]);

  return {
    schemaVersion: 1,
    exportedAt: Date.now(),
    settings,
    shelves,
    books,
    goals,
    page_reads,
    daily_stats,
    medals,
    vocab,
    annotations,
    reviews,
  };
}

export async function exportBackupJson(settings?: UserSettings): Promise<Blob> {
  const payload = await buildBackupPayload(settings);
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
}

export async function exportBackupZip(settings?: UserSettings): Promise<Blob> {
  const payload = await buildBackupPayload(settings);
  const files: Record<string, Uint8Array> = {
    'ghafaseh-backup.json': strToU8(JSON.stringify(payload, null, 2)),
  };
  const localFiles = await db.files.toArray();
  for (const f of localFiles) {
    const buf = new Uint8Array(await f.blob.arrayBuffer());
    files[`pdfs/${f.bookId}.pdf`] = buf;
  }
  const zipped = zipSync(files, { level: 1 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy.buffer], { type: 'application/zip' });
}

export interface ImportPreview {
  payload: BackupPayload;
  pdfFiles: Map<string, Blob>;
  newBooks: number;
  newVocab: number;
  newMedals: number;
}

export async function inspectBackupFile(file: File): Promise<ImportPreview> {
  let payload: BackupPayload;
  const pdfFiles = new Map<string, Blob>();

  if (file.name.toLowerCase().endsWith('.zip')) {
    const raw = new Uint8Array(await file.arrayBuffer());
    const entries = unzipSync(raw);
    const jsonBytes = entries['ghafaseh-backup.json'];
    if (!jsonBytes) throw new Error('Missing ghafaseh-backup.json inside ZIP');
    payload = JSON.parse(strFromU8(jsonBytes)) as BackupPayload;
    for (const [path, bytes] of Object.entries(entries)) {
      if (path.startsWith('pdfs/') && path.endsWith('.pdf')) {
        const bookId = path.slice(5, -4);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        pdfFiles.set(bookId, new Blob([copy.buffer], { type: 'application/pdf' }));
      }
    }
  } else {
    const text = await file.text();
    payload = JSON.parse(text) as BackupPayload;
  }

  if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.books)) {
    throw new Error('Invalid backup file format');
  }

  const [existingBookIds, existingVocabIds, existingMedalIds] = await Promise.all([
    db.books.toCollection().primaryKeys(),
    db.vocab.toCollection().primaryKeys(),
    db.medals.toCollection().primaryKeys(),
  ]);
  const bookSet = new Set(existingBookIds);
  const vocabSet = new Set(existingVocabIds);
  const medalSet = new Set(existingMedalIds);

  return {
    payload,
    pdfFiles,
    newBooks: payload.books.filter((b) => !bookSet.has(b.id)).length,
    newVocab: payload.vocab.filter((v) => !vocabSet.has(v.id)).length,
    newMedals: payload.medals.filter((m) => !medalSet.has(m.id)).length,
  };
}

export async function mergeBackupPreview(preview: ImportPreview): Promise<void> {
  const { payload, pdfFiles } = preview;
  const activeUid = await getActiveUserId();

  await db.transaction(
    'rw',
    [db.shelves, db.books, db.goals, db.page_reads, db.daily_stats, db.medals, db.vocab, db.annotations, db.reviews, db.files],
    async () => {
      for (const s of payload.shelves ?? []) {
        const cur = await db.shelves.get(s.id);
        if (!cur || s.updated_at > cur.updated_at) await db.shelves.put({ ...s, user_id: activeUid });
      }
      for (const b of payload.books ?? []) {
        const cur = await db.books.get(b.id);
        if (!cur || b.updated_at > cur.updated_at) await db.books.put({ ...b, user_id: activeUid });
      }
      for (const g of payload.goals ?? []) {
        const cur = await db.goals.get(g.id);
        if (!cur || g.updated_at > cur.updated_at) await db.goals.put({ ...g, user_id: activeUid });
      }
      for (const pr of payload.page_reads ?? []) {
        const key = `${activeUid}:${pr.book_id}:${pr.page}`;
        const cur = await db.page_reads.get(key);
        if (!cur) {
          await db.page_reads.put({ ...pr, id: key, user_id: activeUid });
        } else {
          await db.page_reads.put({
            ...cur,
            first_read_date: pr.first_read_date < cur.first_read_date ? pr.first_read_date : cur.first_read_date,
            seconds: Math.max(cur.seconds, pr.seconds),
            updated_at: Math.max(cur.updated_at, pr.updated_at),
          });
        }
      }
      for (const ds of payload.daily_stats ?? []) {
        const key = `${activeUid}:${ds.date}:${ds.book_id}`;
        const cur = await db.daily_stats.get(key);
        if (!cur || ds.updated_at > cur.updated_at) {
          await db.daily_stats.put({ ...ds, id: key, user_id: activeUid });
        }
      }
      for (const m of payload.medals ?? []) {
        const cur = await db.medals.get(m.id);
        if (!cur) await db.medals.put({ ...m, user_id: activeUid });
      }
      for (const v of payload.vocab ?? []) {
        const cur = await db.vocab.get(v.id);
        if (!cur || v.updated_at > cur.updated_at) await db.vocab.put({ ...v, user_id: activeUid });
      }
      for (const a of payload.annotations ?? []) {
        const cur = await db.annotations.get(a.id);
        if (!cur || a.updated_at > cur.updated_at) await db.annotations.put({ ...a, user_id: activeUid });
      }
      for (const r of payload.reviews ?? []) {
        const cur = await db.reviews.get(r.id);
        if (!cur) await db.reviews.put({ ...r, user_id: activeUid });
      }
      for (const [bookId, blob] of pdfFiles.entries()) {
        await db.files.put({ bookId, blob, updatedAt: Date.now() });
      }
    }
  );
}

function csvCell(val: string | number | null | undefined): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Vocab CSV with UTF-8 BOM for clean Persian rendering in Microsoft Excel (Section 10.4).
 */
export function exportVocabCsv(vocabList: Vocab[]): Blob {
  const header = 'word,lemma,meaning,sentence,book,page,date,status\r\n';
  const rows = vocabList
    .filter((v) => !v.deleted_at)
    .map((v) => {
      const status = v.reps === 0 ? 'new' : v.interval_days >= 21 ? 'mastered' : 'learning';
      const dateStr = new Date(v.created_at).toISOString().slice(0, 10);
      return [
        csvCell(v.text),
        csvCell(v.lemma),
        csvCell(v.meaning_fa),
        csvCell(v.context_sentence),
        csvCell(v.book_title),
        csvCell(v.page),
        csvCell(dateStr),
        csvCell(status),
      ].join(',');
    })
    .join('\r\n');
  return new Blob(['\uFEFF' + header + rows], { type: 'text/csv;charset=utf-8' });
}

/**
 * Anki TSV with 2 columns: Front (word + cloze sentence) and Back (meaning + full sentence).
 */
export function exportVocabAnkiTsv(vocabList: Vocab[]): Blob {
  const cleanTab = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim();
  const rows = vocabList
    .filter((v) => !v.deleted_at)
    .map((v) => {
      const sentence = v.context_sentence || '';
      const escapedWord = v.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const cloze = sentence
        ? sentence.replace(new RegExp(`\\b${escapedWord}\\b`, 'i'), '_____')
        : '';
      const front = cloze ? `${cleanTab(v.text)}<br><small>${cleanTab(cloze)}</small>` : cleanTab(v.text);
      const back = `${cleanTab(v.meaning_fa)}${v.ipa ? ` (${cleanTab(v.ipa)})` : ''}${
        sentence ? `<br><small>${cleanTab(sentence)}</small>` : ''
      }`;
      return `${front}\t${back}`;
    })
    .join('\n');
  return new Blob(['\uFEFF' + rows], { type: 'text/tab-separated-values;charset=utf-8' });
}

export function exportBookHighlightsMarkdown(book: Book, annotations: Annotation[]): Blob {
  const items = annotations
    .filter((a) => !a.deleted_at && (a.kind === 'highlight' || a.kind === 'note'))
    .sort((a, b) => a.page - b.page);
  const lines = [`# ${book.title}`, book.author ? `*${book.author}*` : '', ''];
  for (const a of items) {
    lines.push(`- **p.${a.page}** (${a.kind}): ${a.text || ''}`);
    if (a.note) lines.push(`  > ${a.note}`);
  }
  return new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
}

export function exportBookHighlightsCsv(book: Book, annotations: Annotation[]): Blob {
  const header = 'book,page,kind,color,text,note,date\r\n';
  const rows = annotations
    .filter((a) => !a.deleted_at && (a.kind === 'highlight' || a.kind === 'note'))
    .sort((a, b) => a.page - b.page)
    .map((a) =>
      [
        csvCell(book.title),
        csvCell(a.page),
        csvCell(a.kind),
        csvCell(a.color),
        csvCell(a.text),
        csvCell(a.note),
        csvCell(new Date(a.created_at).toISOString().slice(0, 10)),
      ].join(',')
    )
    .join('\r\n');
  return new Blob(['\uFEFF' + header + rows], { type: 'text/csv;charset=utf-8' });
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
