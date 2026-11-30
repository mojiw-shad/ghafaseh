import { Hono } from 'hono';
import { authRoutes, requireSession } from './auth';
import { fileRoutes } from './files';
import { pushAndMiscRoutes, runHourlyCron } from './push';
import { syncRoutes } from './sync';
import { jsonError, type AppBindings, type AppVariables } from './types';

const app = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

// Simple per-isolate rate limiter for auth endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

app.use('/api/*', async (c, next) => {
  // Security headers (Section 14.1)
  c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  c.header('X-Content-Type-Options', 'nosniff');

  // Basic CSRF origin check for cookie-authenticated mutating requests
  const method = c.req.method;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const origin = c.req.header('Origin');
    const host = c.req.header('Host');
    if (origin && host && !origin.includes(host.split(':')[0])) {
      return jsonError(c, 403, 'CSRF_ORIGIN_MISMATCH', 'Cross-origin mutation rejected');
    }
  }

  await next();
});

app.use('/api/auth/*', async (c, next) => {
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || bucket.resetAt < now) {
    rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
  } else {
    bucket.count += 1;
    if (bucket.count > 25) {
      return jsonError(c, 429, 'RATE_LIMITED', 'Too many requests; please wait a moment');
    }
  }
  await next();
});

app.get('/api/health', (c) => c.json({ ok: true, service: 'ghafaseh-api' }));

app.route('/api/auth', authRoutes);

// Protected API routes
app.use('/api/me', requireSession);
app.use('/api/account', requireSession);
app.use('/api/sync/*', requireSession);
app.use('/api/files/*', requireSession);
app.use('/api/push/*', requireSession);
app.use('/api/dict/*', requireSession);
app.use('/api/export', requireSession);

app.get('/api/me', async (c) => {
  const userId = c.get('userId');
  const user = await c.env.DB.prepare('SELECT id, email, created_at, settings_json FROM users WHERE id = ?')
    .bind(userId)
    .first();
  return c.json({ user });
});

app.delete('/api/account', async (c) => {
  const userId = c.get('userId');
  const books = await c.env.DB.prepare('SELECT r2_key FROM books WHERE user_id = ? AND r2_key IS NOT NULL')
    .bind(userId)
    .all<{ r2_key: string }>();

  for (const row of books.results || []) {
    if (row.r2_key && c.env.BOOKS_BUCKET) {
      await c.env.BOOKS_BUCKET.delete(row.r2_key);
    }
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM reviews WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM annotations WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM vocab WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM medals WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM daily_stats WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM page_reads WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM goals WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM book_file_chunks WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM books WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM shelves WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM applied_ops WHERE user_id = ?').bind(userId),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId),
  ]);

  return c.json({ ok: true });
});

app.route('/api/sync', syncRoutes);
app.route('/api/files', fileRoutes);
app.route('/api', pushAndMiscRoutes);

app.all('*', (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.notFound();
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: AppBindings, ctx: ExecutionContext) {
    ctx.waitUntil(runHourlyCron(env));
  },
};
