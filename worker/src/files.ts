import { Hono } from 'hono';
import { z } from 'zod';
import { jsonError, type AppBindings, type AppVariables } from './types';

export const fileRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

const D1_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB fallback limit per PDF in D1
const D1_PART_SIZE = 512 * 1024; // 512 KB chunks (~683 KB base64, within D1 1 MB row limit)

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const parts: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(parts.join(''));
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

const initSchema = z.object({
  bookId: z.string().min(4).max(120),
  fileHash: z.string().min(16).max(128),
  sizeBytes: z.number().int().positive(),
  contentType: z.literal('application/pdf'),
});

const completeSchema = z.object({
  bookId: z.string().min(4).max(120),
  uploadId: z.string().min(1),
  key: z.string().min(4),
  fileHash: z.string().min(16).max(128),
  parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string() })).min(1),
});

fileRoutes.post('/init', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => null);
  const parsed = initSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, 400, 'INVALID_FILE_META', 'Invalid PDF upload metadata');
  }

  const bucket = c.env.BOOKS_BUCKET;
  const maxFile = bucket
    ? Number(c.env.MAX_FILE_BYTES) || 209715200
    : D1_MAX_FILE_BYTES;
  const maxUser = Number(c.env.MAX_USER_R2_BYTES) || 2147483648;

  if (parsed.data.sizeBytes > maxFile) {
    return jsonError(
      c,
      413,
      'FILE_TOO_LARGE',
      bucket ? 'File exceeds 200MB limit' : 'File exceeds 25MB cloud sync limit (R2 not enabled)'
    );
  }

  const usageRow = await c.env.DB.prepare(
    'SELECT COALESCE(SUM(size_bytes), 0) AS used FROM books WHERE user_id = ? AND deleted_at IS NULL AND r2_key IS NOT NULL'
  )
    .bind(userId)
    .first<{ used: number }>();

  if ((usageRow?.used || 0) + parsed.data.sizeBytes > maxUser) {
    return jsonError(c, 507, 'QUOTA_EXCEEDED', 'Account storage limit reached');
  }

  if (bucket) {
    const key = `users/${userId}/books/${parsed.data.bookId}.pdf`;
    const mpu = await bucket.createMultipartUpload(key, {
      httpMetadata: { contentType: 'application/pdf' },
    });

    return c.json({
      uploadId: mpu.uploadId,
      key,
      partSize: 8 * 1024 * 1024,
      uploadUrl: `/api/files/${encodeURIComponent(parsed.data.bookId)}/part`,
    });
  }

  // D1 chunked storage fallback
  await c.env.DB.prepare('DELETE FROM book_file_chunks WHERE user_id = ? AND book_id = ?')
    .bind(userId, parsed.data.bookId)
    .run();

  const uploadId = `d1_${crypto.randomUUID()}`;
  const key = `d1://${userId}/${parsed.data.bookId}`;
  return c.json({
    uploadId,
    key,
    partSize: D1_PART_SIZE,
    uploadUrl: `/api/files/${encodeURIComponent(parsed.data.bookId)}/part`,
  });
});

fileRoutes.put('/:bookId/part', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId');
  const uploadId = c.req.query('uploadId');
  const partNumber = Number(c.req.query('partNumber'));
  const totalParts = Number(c.req.query('totalParts') || 0);

  if (!uploadId || !partNumber || partNumber < 1) {
    return jsonError(c, 400, 'INVALID_PART', 'Missing uploadId or partNumber');
  }

  if (uploadId.startsWith('d1_')) {
    const buf = await c.req.arrayBuffer();
    if (!buf || buf.byteLength === 0) {
      return jsonError(c, 400, 'EMPTY_BODY', 'Missing file part payload');
    }
    if (buf.byteLength > D1_PART_SIZE + 64 * 1024) {
      return jsonError(c, 413, 'PART_TOO_LARGE', 'Chunk exceeds limit');
    }
    const b64 = arrayBufferToBase64(buf);
    await c.env.DB.prepare(
      `INSERT OR REPLACE INTO book_file_chunks (user_id, book_id, chunk_index, total_chunks, data_b64, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(userId, bookId, partNumber - 1, totalParts, b64, Date.now())
      .run();

    return c.json({ partNumber, etag: `d1-${partNumber}` });
  }

  const bucket = c.env.BOOKS_BUCKET;
  if (!bucket) {
    return jsonError(c, 503, 'R2_NOT_ENABLED', 'Cloud PDF storage (R2) is not enabled');
  }

  const key = `users/${userId}/books/${bookId}.pdf`;
  const mpu = bucket.resumeMultipartUpload(key, uploadId);
  const body = c.req.raw.body;
  if (!body) {
    return jsonError(c, 400, 'EMPTY_BODY', 'Missing file part payload');
  }

  const uploadedPart = await mpu.uploadPart(partNumber, body);
  return c.json({ partNumber, etag: uploadedPart.etag });
});

fileRoutes.post('/complete', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => null);
  const parsed = completeSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, 400, 'INVALID_COMPLETE', 'Invalid multipart completion payload');
  }

  const expectedD1Key = `d1://${userId}/${parsed.data.bookId}`;
  if (parsed.data.key === expectedD1Key && parsed.data.uploadId.startsWith('d1_')) {
    const countRow = await c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM book_file_chunks WHERE user_id = ? AND book_id = ?'
    )
      .bind(userId, parsed.data.bookId)
      .first<{ cnt: number }>();

    const total = parsed.data.parts.length;
    if ((countRow?.cnt || 0) < total) {
      return jsonError(c, 400, 'INCOMPLETE_CHUNKS', 'Missing uploaded PDF chunks');
    }

    await c.env.DB.prepare(
      'UPDATE book_file_chunks SET total_chunks = ? WHERE user_id = ? AND book_id = ?'
    )
      .bind(total, userId, parsed.data.bookId)
      .run();

    await c.env.DB.prepare(
      'UPDATE books SET r2_key = ?, updated_at = ? WHERE id = ? AND user_id = ?'
    )
      .bind(expectedD1Key, Date.now(), parsed.data.bookId, userId)
      .run();

    return c.json({ r2_key: expectedD1Key });
  }

  const bucket = c.env.BOOKS_BUCKET;
  if (!bucket) {
    return jsonError(c, 503, 'R2_NOT_ENABLED', 'Cloud PDF storage (R2) is not enabled');
  }

  const expectedPrefix = `users/${userId}/books/`;
  if (!parsed.data.key.startsWith(expectedPrefix)) {
    return jsonError(c, 403, 'FORBIDDEN', 'Invalid object ownership key');
  }

  const mpu = bucket.resumeMultipartUpload(parsed.data.key, parsed.data.uploadId);
  await mpu.complete(parsed.data.parts);

  await c.env.DB.prepare(
    'UPDATE books SET r2_key = ?, updated_at = ? WHERE id = ? AND user_id = ?'
  )
    .bind(parsed.data.key, Date.now(), parsed.data.bookId, userId)
    .run();

  return c.json({ r2_key: parsed.data.key });
});

fileRoutes.get('/:bookId/url', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId');

  const [book, chunkRow] = await Promise.all([
    c.env.DB.prepare(
      'SELECT r2_key FROM books WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
    )
      .bind(bookId, userId)
      .first<{ r2_key: string | null }>(),
    c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM book_file_chunks WHERE user_id = ? AND book_id = ?'
    )
      .bind(userId, bookId)
      .first<{ cnt: number }>(),
  ]);

  const hasD1Chunks = (chunkRow?.cnt || 0) > 0;
  if (!book?.r2_key && !hasD1Chunks) {
    return jsonError(c, 404, 'FILE_NOT_FOUND', 'File not found in cloud storage');
  }

  return c.json({ url: `/api/files/${encodeURIComponent(bookId)}/download` });
});

fileRoutes.get('/:bookId/download', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId');

  const [book, metaRow] = await Promise.all([
    c.env.DB.prepare(
      'SELECT r2_key FROM books WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
    )
      .bind(bookId, userId)
      .first<{ r2_key: string | null }>(),
    c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM book_file_chunks WHERE user_id = ? AND book_id = ?'
    )
      .bind(userId, bookId)
      .first<{ cnt: number }>(),
  ]);

  const chunkCount = metaRow?.cnt || 0;
  if ((book?.r2_key?.startsWith('d1://') || !book?.r2_key) && chunkCount > 0) {
    const db = c.env.DB;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for (let idx = 0; idx < chunkCount; idx++) {
            const row = await db
              .prepare(
                'SELECT data_b64 FROM book_file_chunks WHERE user_id = ? AND book_id = ? AND chunk_index = ?'
              )
              .bind(userId, bookId, idx)
              .first<{ data_b64: string }>();
            if (!row) {
              controller.error(new Error(`Missing PDF chunk ${idx}`));
              return;
            }
            controller.enqueue(base64ToUint8Array(row.data_b64));
          }
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'application/pdf',
        'Cache-Control': 'private, no-store',
      },
    });
  }

  if (!book?.r2_key || !c.env.BOOKS_BUCKET) {
    return jsonError(c, 404, 'FILE_NOT_FOUND', 'File not found');
  }

  const obj = await c.env.BOOKS_BUCKET.get(book.r2_key);
  if (!obj) return jsonError(c, 404, 'R2_MISSING', 'File object missing');

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('Content-Type', 'application/pdf');
  headers.set('Cache-Control', 'private, no-store');
  return new Response(obj.body, { headers });
});

fileRoutes.delete('/:bookId', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId');
  const key = `users/${userId}/books/${bookId}.pdf`;

  if (c.env.BOOKS_BUCKET) {
    await c.env.BOOKS_BUCKET.delete(key);
  }
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM book_file_chunks WHERE user_id = ? AND book_id = ?').bind(
      userId,
      bookId
    ),
    c.env.DB.prepare(
      'UPDATE books SET r2_key = NULL, updated_at = ? WHERE id = ? AND user_id = ?'
    ).bind(Date.now(), bookId, userId),
  ]);
  return c.json({ ok: true });
});
