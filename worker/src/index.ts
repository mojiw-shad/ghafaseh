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

function normalizePersianEdge(text: string): string {
  return text
    .replace(/\u064a|\u0649/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/\u0629/g, '\u0647')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

app.get('/api/health', (c) => c.json({ ok: true, service: 'ghafaseh-api' }));

// Public non-AI online dictionary/translation lookup (MyMemory + Free Dictionary API)
app.get('/api/translate/online', async (c) => {
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  const bucketKey = `translate:${ip}`;
  const now = Date.now();
  const bucket = rateBuckets.get(bucketKey);
  if (!bucket || bucket.resetAt < now) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + 60_000 });
  } else {
    bucket.count += 1;
    if (bucket.count > 60) {
      return jsonError(c, 429, 'RATE_LIMITED', 'Too many translation requests; please wait');
    }
  }

  const rawQ = (c.req.query('q') || '').replace(/\s+/g, ' ').trim();
  if (!rawQ || rawQ.length > 450) {
    return jsonError(c, 400, 'INVALID_QUERY', 'Query parameter q must be 1..450 characters');
  }

  const tokens = rawQ.split(/\s+/).filter(Boolean);
  const isSentence = tokens.length > 6;
  const maxMeaningLen = isSentence ? 500 : 80;
  const cleanSingleWord =
    tokens.length === 1 && /^[a-zA-Z][a-zA-Z'-]{0,40}$/.test(tokens[0])
      ? tokens[0].toLowerCase().replace(/^'+|'+$/g, '')
      : '';

  const meanings: string[] = [];
  const seen = new Set<string>();
  const addMeaning = (raw: string) => {
    const norm = normalizePersianEdge(raw);
    if (
      norm &&
      norm.length <= maxMeaningLen &&
      norm.toLowerCase() !== rawQ.toLowerCase() &&
      norm.toLowerCase() !== cleanSingleWord &&
      /[\u0600-\u06FF]/.test(norm) &&
      !seen.has(norm)
    ) {
      seen.add(norm);
      meanings.push(norm);
    }
  };

  let ipa = '';
  const englishDefinitions: Array<{ pos: string; definition: string }> = [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);

  try {
    const [myMemRes, dictRes] = await Promise.allSettled([
      fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(rawQ)}&langpair=en|fa`,
        {
          signal: controller.signal,
          headers: { 'User-Agent': 'Ghafaseh-PWA/1.0' },
        }
      ),
      cleanSingleWord
        ? fetch(
            `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanSingleWord)}`,
            {
              signal: controller.signal,
              headers: { 'User-Agent': 'Ghafaseh-PWA/1.0' },
            }
          )
        : Promise.resolve(null),
    ]);

    if (myMemRes.status === 'fulfilled' && myMemRes.value.ok) {
      const mmJson = (await myMemRes.value.json()) as {
        responseData?: { translatedText?: string };
        matches?: Array<{ translation?: string; quality?: number | string; match?: number | string }>;
      };
      if (mmJson.responseData?.translatedText) {
        addMeaning(mmJson.responseData.translatedText);
      }
      if (Array.isArray(mmJson.matches) && !isSentence) {
        for (const m of mmJson.matches) {
          if (meanings.length >= 5) break;
          const qScore = Number(m.quality ?? 0);
          const mScore = Number(m.match ?? 0);
          if ((qScore >= 50 || mScore >= 0.7) && m.translation) {
            addMeaning(m.translation);
          }
        }
      }
    }

    if (dictRes.status === 'fulfilled' && dictRes.value && dictRes.value.ok) {
      const dJson = (await dictRes.value.json()) as Array<{
        phonetic?: string;
        phonetics?: Array<{ text?: string }>;
        meanings?: Array<{
          partOfSpeech?: string;
          definitions?: Array<{ definition?: string }>;
        }>;
      }>;
      const first = dJson[0];
      if (first) {
        ipa = first.phonetic || first.phonetics?.find((p) => p.text)?.text || '';
        for (const m of first.meanings || []) {
          if (englishDefinitions.length >= 2) break;
          const defText = m.definitions?.[0]?.definition;
          if (defText) {
            englishDefinitions.push({
              pos: m.partOfSpeech || 'other',
              definition: defText,
            });
          }
        }
      }
    }
  } catch {
    // upstream timeout or network failure handled cleanly below
  } finally {
    clearTimeout(timer);
  }

  if (meanings.length > 0) {
    c.header('Cache-Control', 'public, max-age=3600');
  }

  return c.json({
    found: meanings.length > 0,
    word: rawQ,
    primaryMeaning: meanings[0] || '',
    meanings: meanings.slice(0, 5),
    ipa,
    englishDefinitions,
    source: meanings.length > 0 ? 'mymemory' : 'none',
  });
});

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
