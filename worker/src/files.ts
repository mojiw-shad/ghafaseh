import { Hono } from 'hono';
import { z } from 'zod';
import { jsonError, type AppBindings, type AppVariables } from './types';

export const fileRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

fileRoutes.use('*', async (c, next) => {
  if (!c.env.BOOKS_BUCKET) {
    return jsonError(
      c,
      503,
      'R2_NOT_ENABLED',
      'Cloud PDF storage (R2) is not enabled in Cloudflare Dashboard yet; local PDFs still work offline.'
    );
  }
  await next();
});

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

  const maxFile = Number(c.env.MAX_FILE_BYTES) || 209715200;
  const maxUser = Number(c.env.MAX_USER_R2_BYTES) || 2147483648;
  if (parsed.data.sizeBytes > maxFile) {
    return jsonError(c, 413, 'FILE_TOO_LARGE', 'File exceeds 200MB limit');
  }

  // Enforce per-user R2 storage quota
  const usageRow = await c.env.DB.prepare(
    'SELECT COALESCE(SUM(size_bytes), 0) AS used FROM books WHERE user_id = ? AND deleted_at IS NULL AND r2_key IS NOT NULL'
  )
    .bind(userId)
    .first<{ used: number }>();

  if ((usageRow?.used || 0) + parsed.data.sizeBytes > maxUser) {
    return jsonError(c, 507, 'QUOTA_EXCEEDED', 'Account storage limit reached');
  }

  const key = `users/${userId}/books/${parsed.data.bookId}.pdf`;
  const bucket = c.env.BOOKS_BUCKET!;
  const mpu = await bucket.createMultipartUpload(key, {
    httpMetadata: { contentType: 'application/pdf' },
  });

  return c.json({
    uploadId: mpu.uploadId,
    key,
    partSize: 8 * 1024 * 1024,
    uploadUrl: `/api/files/${encodeURIComponent(parsed.data.bookId)}/part`,
  });
});

fileRoutes.put('/:bookId/part', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId');
  const uploadId = c.req.query('uploadId');
  const partNumber = Number(c.req.query('partNumber'));

  if (!uploadId || !partNumber || partNumber < 1) {
    return jsonError(c, 400, 'INVALID_PART', 'Missing uploadId or partNumber');
  }

  const key = `users/${userId}/books/${bookId}.pdf`;
  const mpu = c.env.BOOKS_BUCKET!.resumeMultipartUpload(key, uploadId);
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

  const expectedPrefix = `users/${userId}/books/`;
  if (!parsed.data.key.startsWith(expectedPrefix)) {
    return jsonError(c, 403, 'FORBIDDEN', 'Invalid object ownership key');
  }

  const mpu = c.env.BOOKS_BUCKET!.resumeMultipartUpload(parsed.data.key, parsed.data.uploadId);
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
  const book = await c.env.DB.prepare(
    'SELECT r2_key FROM books WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
  )
    .bind(bookId, userId)
    .first<{ r2_key: string | null }>();

  if (!book?.r2_key) {
    return jsonError(c, 404, 'FILE_NOT_FOUND', 'File not found in cloud storage');
  }

  return c.json({ url: `/api/files/${encodeURIComponent(bookId)}/download` });
});

fileRoutes.get('/:bookId/download', async (c) => {
  const userId = c.get('userId');
  const bookId = c.req.param('bookId');
  const book = await c.env.DB.prepare(
    'SELECT r2_key FROM books WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
  )
    .bind(bookId, userId)
    .first<{ r2_key: string | null }>();

  if (!book?.r2_key) {
    return jsonError(c, 404, 'FILE_NOT_FOUND', 'File not found');
  }

  const obj = await c.env.BOOKS_BUCKET!.get(book.r2_key);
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
  await c.env.BOOKS_BUCKET!.delete(key);
  await c.env.DB.prepare('UPDATE books SET r2_key = NULL, updated_at = ? WHERE id = ? AND user_id = ?')
    .bind(Date.now(), bookId, userId)
    .run();
  return c.json({ ok: true });
});
