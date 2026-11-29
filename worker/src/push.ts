import { Hono } from 'hono';
import { z } from 'zod';
import { jsonError, type AppBindings, type AppVariables } from './types';

export const pushAndMiscRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

const subscribeSchema = z.object({
  endpoint: z.string().url().max(600),
  keys: z.object({
    p256dh: z.string().min(10),
    auth: z.string().min(6),
  }),
});

pushAndMiscRoutes.post('/push/subscribe', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => null);
  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, 400, 'INVALID_SUBSCRIPTION', 'Invalid push subscription');
  }

  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, keys_json, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, keys_json=excluded.keys_json`
  )
    .bind(
      crypto.randomUUID(),
      userId,
      parsed.data.endpoint,
      JSON.stringify(parsed.data.keys),
      Date.now()
    )
    .run();

  return c.json({ ok: true });
});

pushAndMiscRoutes.delete('/push/subscribe', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ endpoint: z.string().url() }).safeParse(body);
  if (!parsed.success) {
    return jsonError(c, 400, 'INVALID_INPUT', 'Endpoint required');
  }
  await c.env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
    .bind(userId, parsed.data.endpoint)
    .run();
  return c.json({ ok: true });
});

pushAndMiscRoutes.post('/dict/report', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      word: z.string().min(1).max(120),
      currentMeaning: z.string().max(200).optional(),
      suggestedMeaning: z.string().min(1).max(200),
    })
    .safeParse(body);

  if (!parsed.success) {
    return jsonError(c, 400, 'INVALID_REPORT', 'Invalid dictionary report');
  }

  await c.env.DB.prepare(
    'INSERT INTO dict_reports (id, user_id, word, current_meaning, suggested_meaning, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(
      crypto.randomUUID(),
      userId,
      parsed.data.word,
      parsed.data.currentMeaning || '',
      parsed.data.suggestedMeaning,
      Date.now()
    )
    .run();

  return c.json({ ok: true });
});

pushAndMiscRoutes.get('/export', async (c) => {
  const userId = c.get('userId');
  const [shelves, books, goals, page_reads, daily_stats, medals, vocab, annotations, reviews] =
    await Promise.all([
      c.env.DB.prepare('SELECT * FROM shelves WHERE user_id = ?').bind(userId).all(),
      c.env.DB.prepare('SELECT * FROM books WHERE user_id = ?').bind(userId).all(),
      c.env.DB.prepare('SELECT * FROM goals WHERE user_id = ?').bind(userId).all(),
      c.env.DB.prepare('SELECT * FROM page_reads WHERE user_id = ?').bind(userId).all(),
      c.env.DB.prepare('SELECT * FROM daily_stats WHERE user_id = ?').bind(userId).all(),
      c.env.DB.prepare('SELECT * FROM medals WHERE user_id = ?').bind(userId).all(),
      c.env.DB.prepare('SELECT * FROM vocab WHERE user_id = ?').bind(userId).all(),
      c.env.DB.prepare('SELECT * FROM annotations WHERE user_id = ?').bind(userId).all(),
      c.env.DB.prepare('SELECT * FROM reviews WHERE user_id = ?').bind(userId).all(),
    ]);

  return c.json({
    schemaVersion: 1,
    exportedAt: Date.now(),
    shelves: shelves.results,
    books: books.results,
    goals: goals.results,
    page_reads: page_reads.results,
    daily_stats: daily_stats.results,
    medals: medals.results,
    vocab: vocab.results,
    annotations: annotations.results,
    reviews: reviews.results,
  });
});

/**
 * Hourly Cron Trigger (Section 9.3 & 12.4):
 * Logs active reminder candidates & evaluates idempotent completion summaries.
 */
export async function runHourlyCron(env: AppBindings): Promise<void> {
  const now = new Date();
  const hhmm = `${String(now.getUTCHours()).padStart(2, '0')}:${String(
    now.getUTCMinutes()
  ).padStart(2, '0')}`;

  const subs = await env.DB.prepare(
    `SELECT DISTINCT p.user_id, p.endpoint
     FROM push_subscriptions p
     JOIN goals g ON g.user_id = p.user_id
     WHERE g.status = 'active' AND g.deleted_at IS NULL AND g.reminder_time IS NOT NULL`
  ).all<{ user_id: string; endpoint: string }>();

  console.log(
    JSON.stringify({
      event: 'cron_hourly_tick',
      utcTime: hhmm,
      eligiblePushSubscriptions: subs.results?.length || 0,
    })
  );
}
