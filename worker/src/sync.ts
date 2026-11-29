import { Hono } from 'hono';
import { z } from 'zod';
import { jsonError, type AppBindings, type AppVariables } from './types';

const opSchema = z.object({
  opId: z.string().min(6).max(80),
  table: z.enum([
    'shelves',
    'books',
    'goals',
    'page_reads',
    'daily_stats',
    'medals',
    'vocab',
    'annotations',
    'reviews',
  ]),
  id: z.string().min(1).max(160),
  op: z.enum(['upsert', 'union', 'delete']),
  updated_at: z.number().int().nonnegative(),
  data: z.record(z.unknown()),
});

const pushSchema = z.object({
  deviceId: z.string().min(1).max(80),
  ops: z.array(opSchema).max(500),
});

export const syncRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

syncRoutes.post('/push', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => null);
  const parsed = pushSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, 400, 'INVALID_SYNC_PAYLOAD', 'Malformed sync ops batch');
  }

  let applied = 0;
  const now = Date.now();

  for (const item of parsed.data.ops) {
    // Idempotency check by opId (Section 13)
    const seen = await c.env.DB.prepare('SELECT op_id FROM applied_ops WHERE op_id = ?')
      .bind(item.opId)
      .first();
    if (seen) continue;

    const d = item.data;

    if (item.table === 'shelves') {
      await c.env.DB.prepare(
        `INSERT INTO shelves (id, user_id, name, sort_order, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, sort_order=excluded.sort_order,
           updated_at=excluded.updated_at, deleted_at=excluded.deleted_at
         WHERE excluded.updated_at >= shelves.updated_at`
      )
        .bind(
          String(d.id || item.id),
          userId,
          String(d.name || 'Shelf'),
          Number(d.sort_order || 0),
          Number(d.updated_at || item.updated_at),
          d.deleted_at ? Number(d.deleted_at) : null
        )
        .run();
    } else if (item.table === 'books') {
      await c.env.DB.prepare(
        `INSERT INTO books (id, user_id, shelf_id, title, author, file_hash, r2_key, size_bytes, page_count, has_text_layer, spine_color, reading_dir, sort_order, last_page, status, finished_at, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           shelf_id=excluded.shelf_id, title=excluded.title, author=excluded.author,
           r2_key=COALESCE(excluded.r2_key, books.r2_key),
           spine_color=excluded.spine_color, reading_dir=excluded.reading_dir,
           sort_order=excluded.sort_order, last_page=excluded.last_page,
           status=excluded.status, finished_at=excluded.finished_at,
           updated_at=excluded.updated_at, deleted_at=excluded.deleted_at
         WHERE excluded.updated_at >= books.updated_at`
      )
        .bind(
          String(d.id || item.id),
          userId,
          d.shelf_id ? String(d.shelf_id) : null,
          String(d.title || 'Book'),
          d.author ? String(d.author) : null,
          String(d.file_hash || ''),
          d.r2_key ? String(d.r2_key) : null,
          d.size_bytes ? Number(d.size_bytes) : null,
          Number(d.page_count || 1),
          Number(d.has_text_layer ?? 1),
          d.spine_color ? String(d.spine_color) : null,
          String(d.reading_dir || 'ltr'),
          Number(d.sort_order || 0),
          Number(d.last_page || 1),
          String(d.status || 'new'),
          d.finished_at ? Number(d.finished_at) : null,
          Number(d.created_at || now),
          Number(d.updated_at || item.updated_at),
          d.deleted_at ? Number(d.deleted_at) : null
        )
        .run();
    } else if (item.table === 'goals') {
      await c.env.DB.prepare(
        `INSERT INTO goals (id, user_id, book_id, start_date, end_date, first_page, last_page, rest_weekdays, status, reminder_time, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           start_date=excluded.start_date, end_date=excluded.end_date,
           first_page=excluded.first_page, last_page=excluded.last_page,
           rest_weekdays=excluded.rest_weekdays, status=excluded.status,
           reminder_time=excluded.reminder_time, updated_at=excluded.updated_at,
           deleted_at=excluded.deleted_at
         WHERE excluded.updated_at >= goals.updated_at`
      )
        .bind(
          String(d.id || item.id),
          userId,
          String(d.book_id),
          String(d.start_date),
          String(d.end_date),
          Number(d.first_page || 1),
          Number(d.last_page || 1),
          String(d.rest_weekdays || '[]'),
          String(d.status || 'active'),
          d.reminder_time ? String(d.reminder_time) : null,
          Number(d.created_at || now),
          Number(d.updated_at || item.updated_at),
          d.deleted_at ? Number(d.deleted_at) : null
        )
        .run();
    } else if (item.table === 'page_reads') {
      // Union: keep earliest first_read_date, max seconds
      await c.env.DB.prepare(
        `INSERT INTO page_reads (user_id, book_id, page, first_read_date, seconds, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, book_id, page) DO UPDATE SET
           first_read_date = MIN(page_reads.first_read_date, excluded.first_read_date),
           seconds = MAX(page_reads.seconds, excluded.seconds),
           updated_at = MAX(page_reads.updated_at, excluded.updated_at)`
      )
        .bind(
          userId,
          String(d.book_id),
          Number(d.page),
          String(d.first_read_date),
          Number(d.seconds || 0),
          Number(d.updated_at || item.updated_at)
        )
        .run();
    } else if (item.table === 'daily_stats') {
      await c.env.DB.prepare(
        `INSERT INTO daily_stats (user_id, date, book_id, new_pages, seconds, target, goal_met, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, date, book_id) DO UPDATE SET
           new_pages = MAX(daily_stats.new_pages, excluded.new_pages),
           seconds = MAX(daily_stats.seconds, excluded.seconds),
           target = excluded.target,
           goal_met = MAX(daily_stats.goal_met, excluded.goal_met),
           updated_at = MAX(daily_stats.updated_at, excluded.updated_at)`
      )
        .bind(
          userId,
          String(d.date),
          String(d.book_id),
          Number(d.new_pages || 0),
          Number(d.seconds || 0),
          Number(d.target || 0),
          Number(d.goal_met || 0),
          Number(d.updated_at || item.updated_at)
        )
        .run();
    } else if (item.table === 'medals') {
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO medals (id, user_id, kind, tier, period_key, book_id, awarded_at, meta_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          String(d.id || item.id),
          userId,
          String(d.kind),
          d.tier ? String(d.tier) : null,
          String(d.period_key),
          d.book_id ? String(d.book_id) : null,
          Number(d.awarded_at || now),
          d.meta_json ? String(d.meta_json) : null
        )
        .run();
    } else if (item.table === 'vocab') {
      await c.env.DB.prepare(
        `INSERT INTO vocab (id, user_id, type, text, lemma, pos, meaning_fa, meanings_json, context_sentence, book_id, book_title, page, anchor_json, note, source_dict_version, ease, interval_days, reps, lapses, due_date, last_reviewed_at, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           meaning_fa = CASE WHEN excluded.updated_at >= vocab.updated_at THEN excluded.meaning_fa ELSE vocab.meaning_fa END,
           note = CASE WHEN excluded.updated_at >= vocab.updated_at THEN excluded.note ELSE vocab.note END,
           deleted_at = CASE WHEN excluded.updated_at >= vocab.updated_at THEN excluded.deleted_at ELSE vocab.deleted_at END,
           ease = CASE WHEN COALESCE(excluded.last_reviewed_at,0) >= COALESCE(vocab.last_reviewed_at,0) THEN excluded.ease ELSE vocab.ease END,
           interval_days = CASE WHEN COALESCE(excluded.last_reviewed_at,0) >= COALESCE(vocab.last_reviewed_at,0) THEN excluded.interval_days ELSE vocab.interval_days END,
           reps = CASE WHEN COALESCE(excluded.last_reviewed_at,0) >= COALESCE(vocab.last_reviewed_at,0) THEN excluded.reps ELSE vocab.reps END,
           lapses = CASE WHEN COALESCE(excluded.last_reviewed_at,0) >= COALESCE(vocab.last_reviewed_at,0) THEN excluded.lapses ELSE vocab.lapses END,
           due_date = CASE WHEN COALESCE(excluded.last_reviewed_at,0) >= COALESCE(vocab.last_reviewed_at,0) THEN excluded.due_date ELSE vocab.due_date END,
           last_reviewed_at = MAX(COALESCE(vocab.last_reviewed_at,0), COALESCE(excluded.last_reviewed_at,0)),
           updated_at = MAX(vocab.updated_at, excluded.updated_at)`
      )
        .bind(
          String(d.id || item.id),
          userId,
          String(d.type || 'word'),
          String(d.text || ''),
          d.lemma ? String(d.lemma) : null,
          d.pos ? String(d.pos) : null,
          String(d.meaning_fa || ''),
          d.meanings_json ? String(d.meanings_json) : null,
          d.context_sentence ? String(d.context_sentence) : null,
          d.book_id ? String(d.book_id) : null,
          d.book_title ? String(d.book_title) : null,
          d.page ? Number(d.page) : null,
          d.anchor_json ? String(d.anchor_json) : null,
          d.note ? String(d.note) : null,
          d.source_dict_version ? String(d.source_dict_version) : null,
          Number(d.ease ?? 2.5),
          Number(d.interval_days ?? 0),
          Number(d.reps ?? 0),
          Number(d.lapses ?? 0),
          d.due_date ? String(d.due_date) : null,
          d.last_reviewed_at ? Number(d.last_reviewed_at) : null,
          Number(d.created_at || now),
          Number(d.updated_at || item.updated_at),
          d.deleted_at ? Number(d.deleted_at) : null
        )
        .run();
    } else if (item.table === 'annotations') {
      await c.env.DB.prepare(
        `INSERT INTO annotations (id, user_id, book_id, page, kind, rects_json, text, label_fa, vocab_id, color, note, anchor_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           label_fa=excluded.label_fa, color=excluded.color, note=excluded.note,
           vocab_id=excluded.vocab_id, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at
         WHERE excluded.updated_at >= annotations.updated_at`
      )
        .bind(
          String(d.id || item.id),
          userId,
          String(d.book_id),
          Number(d.page),
          String(d.kind),
          d.rects_json ? String(d.rects_json) : null,
          d.text ? String(d.text) : null,
          d.label_fa ? String(d.label_fa) : null,
          d.vocab_id ? String(d.vocab_id) : null,
          d.color ? String(d.color) : null,
          d.note ? String(d.note) : null,
          d.anchor_json ? String(d.anchor_json) : null,
          Number(d.created_at || now),
          Number(d.updated_at || item.updated_at),
          d.deleted_at ? Number(d.deleted_at) : null
        )
        .run();
    } else if (item.table === 'reviews') {
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO reviews (id, user_id, vocab_id, reviewed_at, rating, interval_before, interval_after)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          String(d.id || item.id),
          userId,
          String(d.vocab_id),
          Number(d.reviewed_at || now),
          Number(d.rating || 2),
          Number(d.interval_before || 0),
          Number(d.interval_after || 0)
        )
        .run();
    }

    await c.env.DB.prepare(
      'INSERT OR IGNORE INTO applied_ops (op_id, user_id, applied_at) VALUES (?, ?, ?)'
    )
      .bind(item.opId, userId, now)
      .run();

    applied += 1;
  }

  return c.json({ applied, conflicts: [], cursor: String(now) });
});

syncRoutes.get('/pull', async (c) => {
  const userId = c.get('userId');
  const cursorRaw = c.req.query('cursor') || '0';
  const since = Math.max(0, Number(cursorRaw) || 0);
  const now = Date.now();

  const changes: Array<{ table: string; id: string; op: string; data: unknown }> = [];

  const pullTable = async (sql: string, table: string, op = 'upsert') => {
    const res = await c.env.DB.prepare(sql).bind(userId, since).all();
    for (const row of res.results || []) {
      const r = row as Record<string, unknown>;
      changes.push({
        table,
        id: String(r.id || `${r.book_id}:${r.page || r.date}`),
        op,
        data: r,
      });
    }
  };

  await Promise.all([
    pullTable('SELECT * FROM shelves WHERE user_id = ? AND updated_at > ? LIMIT 200', 'shelves'),
    pullTable('SELECT * FROM books WHERE user_id = ? AND updated_at > ? LIMIT 200', 'books'),
    pullTable('SELECT * FROM goals WHERE user_id = ? AND updated_at > ? LIMIT 200', 'goals'),
    pullTable('SELECT * FROM page_reads WHERE user_id = ? AND updated_at > ? LIMIT 500', 'page_reads', 'union'),
    pullTable('SELECT * FROM daily_stats WHERE user_id = ? AND updated_at > ? LIMIT 300', 'daily_stats'),
    pullTable('SELECT * FROM medals WHERE user_id = ? AND awarded_at > ? LIMIT 200', 'medals', 'union'),
    pullTable('SELECT * FROM vocab WHERE user_id = ? AND updated_at > ? LIMIT 400', 'vocab'),
    pullTable('SELECT * FROM annotations WHERE user_id = ? AND updated_at > ? LIMIT 500', 'annotations'),
    pullTable('SELECT * FROM reviews WHERE user_id = ? AND reviewed_at > ? LIMIT 300', 'reviews'),
  ]);

  return c.json({
    changes,
    cursor: String(now),
    hasMore: false,
  });
});
