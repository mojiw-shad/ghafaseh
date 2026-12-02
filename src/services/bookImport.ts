import { db, enqueueOutbox, uuidv7 } from '../db/dexie';
import { uploadBookPdfToR2 } from '../db/sync';
import { extractWarmColorFromPixels } from '../engines/coverColor';
import type { Book } from '../types/models';
import { getPdfJs } from './pdfPipeline';

export const MAX_PDF_BYTES = 200 * 1024 * 1024; // 200MB (Section 5.1)

export interface ImportBookCallbacks {
  requestPassword: (fileName: string, isRetry: boolean) => Promise<string | null>;
  onStage?: (stage: 'validate' | 'hash' | 'cover' | 'save') => void;
  onDuplicate?: (existingBook: Book) => void;
}

export type ImportBookOutcome =
  | { ok: true; book: Book; coverUrl: string }
  | { ok: false; reason: 'invalid_pdf' | 'too_large' | 'corrupt' | 'cancelled' | 'duplicate'; existingBook?: Book };

function titleCaseFromFilename(name: string): string {
  const base = name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base) return 'Untitled Book';
  return base.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

async function computeFileSha256(file: File): Promise<string> {
  // Streamed chunk hashing fallback or direct SubtleCrypto
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function importPdfBook(
  file: File,
  userId: string,
  shelfId: string | null,
  readingDirDefault: 'ltr' | 'rtl',
  callbacks: ImportBookCallbacks
): Promise<ImportBookOutcome> {
  callbacks.onStage?.('validate');
  if (file.size > MAX_PDF_BYTES) {
    return { ok: false, reason: 'too_large' };
  }

  // 1. Check %PDF- magic bytes (Section 5.1)
  const headerSlice = await file.slice(0, 8).arrayBuffer();
  const headerStr = new TextDecoder().decode(headerSlice);
  if (!headerStr.startsWith('%PDF-')) {
    return { ok: false, reason: 'invalid_pdf' };
  }

  // 2. Hash check for duplicates
  callbacks.onStage?.('hash');
  const fileHash = await computeFileSha256(file);
  const existing = await db.books
    .where('file_hash')
    .equals(fileHash)
    .filter((b) => b.user_id === userId && !b.deleted_at)
    .first();
  if (existing) {
    callbacks.onDuplicate?.(existing);
    return { ok: false, reason: 'duplicate', existingBook: existing };
  }

  // 3. Test open with PDF.js (handle password-protected or corrupt files)
  const pdfjs = await getPdfJs();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let password: string | undefined;
  let pdfDoc;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const task = pdfjs.getDocument({
        data: bytes.slice(),
        password,
        isEvalSupported: false,
      });
      pdfDoc = await task.promise;
      break;
    } catch (err: unknown) {
      const pdfErr = err as { name?: string; code?: number };
      if (pdfErr?.name === 'PasswordException') {
        const entered = await callbacks.requestPassword(file.name, attempt > 0);
        if (entered === null) {
          return { ok: false, reason: 'cancelled' };
        }
        password = entered;
      } else {
        return { ok: false, reason: 'corrupt' };
      }
    }
  }

  if (!pdfDoc) return { ok: false, reason: 'corrupt' };

  try {
    // 4. Metadata extraction
    let metaTitle = '';
    let metaAuthor: string | null = null;
    try {
      const meta = await pdfDoc.getMetadata();
      const info = meta.info as Record<string, unknown> | undefined;
      if (info && typeof info.Title === 'string') {
        const t = info.Title.trim();
        if (t && t.length >= 2 && t.length <= 120 && !/^microsoft|^untitled|^document/i.test(t)) {
          metaTitle = t;
        }
      }
      if (info && typeof info.Author === 'string' && info.Author.trim()) {
        metaAuthor = info.Author.trim().slice(0, 80);
      }
    } catch {
      // fallback to filename
    }

    const title = metaTitle || titleCaseFromFilename(file.name);
    const pageCount = pdfDoc.numPages;

    // 5. Render page 1 cover thumbnail (max 600px) & extract dominant warm color (32x32)
    callbacks.onStage?.('cover');
    const bookId = uuidv7();
    const page1 = await pdfDoc.getPage(1);
    const baseVp = page1.getViewport({ scale: 1 });
    const coverScale = Math.min(1.5, 600 / Math.max(baseVp.width, baseVp.height));
    const coverVp = page1.getViewport({ scale: coverScale });

    const coverCanvas = document.createElement('canvas');
    coverCanvas.dir = 'ltr';
    coverCanvas.style.direction = 'ltr';
    coverCanvas.width = Math.max(1, Math.floor(coverVp.width));
    coverCanvas.height = Math.max(1, Math.floor(coverVp.height));
    const coverCtx = coverCanvas.getContext('2d');
    if (coverCtx) {
      coverCtx.direction = 'ltr';
      await page1.render({ canvasContext: coverCtx, viewport: coverVp }).promise;
    }
    const coverUrl = coverCanvas.toDataURL('image/webp', 0.82);

    // 32x32 color sampling
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 32;
    sampleCanvas.height = 32;
    const sampleCtx = sampleCanvas.getContext('2d');
    let spineColor = '#8B4333';
    if (sampleCtx) {
      sampleCtx.drawImage(coverCanvas, 0, 0, 32, 32);
      const imgData = sampleCtx.getImageData(0, 0, 32, 32);
      spineColor = extractWarmColorFromPixels(imgData.data, bookId);
    }
    coverCanvas.width = 0;
    sampleCanvas.width = 0;

    // 6. Scan detection over first 5 pages (Section 5.1: < 20 chars/page avg -> scanned)
    const samplePages = Math.min(5, pageCount);
    let totalChars = 0;
    for (let p = 1; p <= samplePages; p++) {
      const pg = p === 1 ? page1 : await pdfDoc.getPage(p);
      const tc = await pg.getTextContent();
      const txt = tc.items.map((it) => ('str' in it ? it.str : '')).join('');
      totalChars += txt.replace(/\s+/g, '').length;
    }
    const avgChars = totalChars / Math.max(1, samplePages);
    const hasTextLayer = avgChars >= 20 ? 1 : 0;

    // 7. Save Blob & Book record
    callbacks.onStage?.('save');
    const now = Date.now();
    const existingBooksCount = await db.books.where('user_id').equals(userId).count();

    const book: Book = {
      id: bookId,
      user_id: userId,
      shelf_id: shelfId,
      title,
      author: metaAuthor,
      file_hash: fileHash,
      r2_key: null,
      size_bytes: file.size,
      page_count: pageCount,
      has_text_layer: hasTextLayer,
      spine_color: spineColor,
      reading_dir: readingDirDefault,
      sort_order: existingBooksCount,
      last_page: 1,
      status: 'new',
      finished_at: null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      local_only: 0,
    };

    const blob = new Blob([bytes], { type: 'application/pdf' });
    await db.transaction('rw', [db.files, db.covers, db.books, db.outbox], async () => {
      await db.files.put({ bookId, blob, updatedAt: now });
      await db.covers.put({ bookId, dataUrl: coverUrl, dominantColor: spineColor });
      await db.books.put(book);
      await enqueueOutbox('books', bookId, 'upsert', book);
    });

    // Request persistent storage after adding first book (Section 12.5)
    if (existingBooksCount === 0 && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }

    // Background upload to R2 if logged in
    if (userId !== 'local' && navigator.onLine) {
      uploadBookPdfToR2(book, blob).catch(() => {});
    }

    return { ok: true, book, coverUrl };
  } finally {
    await pdfDoc.destroy();
  }
}
