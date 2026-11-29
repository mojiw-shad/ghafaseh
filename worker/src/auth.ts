import { Hono, type MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { jsonError, type AppBindings, type AppVariables } from './types';

const COOKIE_NAME = 'ghafaseh_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hashPassword(password: string, existingSaltHex?: string): Promise<string> {
  const salt = existingSaltHex
    ? fromHex(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `${toHex(salt)}:${toHex(derived)}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const computed = await hashPassword(password, saltHex);
  const [, compHex] = computed.split(':');
  return constantTimeEqual(fromHex(hashHex), fromHex(compHex));
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return toHex(digest);
}

export const requireSession: MiddlewareHandler<{
  Bindings: AppBindings;
  Variables: AppVariables;
}> = async (c, next) => {
  const sessionId = getCookie(c, COOKIE_NAME);
  if (!sessionId) {
    return jsonError(c, 401, 'UNAUTHORIZED', 'Authentication required');
  }
  const now = Date.now();
  const row = await c.env.DB.prepare(
    'SELECT s.user_id, u.email, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?'
  )
    .bind(sessionId)
    .first<{ user_id: string; email: string; expires_at: number }>();

  if (!row || row.expires_at < now) {
    return jsonError(c, 401, 'SESSION_EXPIRED', 'Session expired');
  }
  c.set('userId', row.user_id);
  c.set('userEmail', row.email);
  await next();
};

const credsSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
});

export const authRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

authRoutes.post('/register', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = credsSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, 400, 'INVALID_INPUT', 'Valid email and password (min 8 chars) required');
  }
  const email = parsed.data.email.trim().toLowerCase();
  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first();
  if (existing) {
    return jsonError(c, 409, 'EMAIL_EXISTS', 'Account already exists for this email');
  }

  const userId = crypto.randomUUID();
  const passHash = await hashPassword(parsed.data.password);
  const now = Date.now();

  await c.env.DB.prepare(
    'INSERT INTO users (id, email, pass_hash, created_at, settings_json) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(userId, email, passHash, now, '{}')
    .run();

  const sessionId = crypto.randomUUID() + toHex(crypto.getRandomValues(new Uint8Array(16)));
  await c.env.DB.prepare(
    'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(sessionId, userId, now + SESSION_TTL_MS, now)
    .run();

  setCookie(c, COOKIE_NAME, sessionId, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });

  return c.json({ user: { id: userId, email } }, 201);
});

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = credsSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(c, 400, 'INVALID_INPUT', 'Valid email and password required');
  }
  const email = parsed.data.email.trim().toLowerCase();
  const user = await c.env.DB.prepare('SELECT id, email, pass_hash FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string; email: string; pass_hash: string }>();

  if (!user || !(await verifyPassword(parsed.data.password, user.pass_hash))) {
    return jsonError(c, 401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  }

  const now = Date.now();
  const sessionId = crypto.randomUUID() + toHex(crypto.getRandomValues(new Uint8Array(16)));
  await c.env.DB.prepare(
    'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  )
    .bind(sessionId, user.id, now + SESSION_TTL_MS, now)
    .run();

  setCookie(c, COOKIE_NAME, sessionId, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });

  return c.json({ user: { id: user.id, email: user.email } });
});

authRoutes.post('/logout', async (c) => {
  const sessionId = getCookie(c, COOKIE_NAME);
  if (sessionId) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
  }
  deleteCookie(c, COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

authRoutes.post('/forgot', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ email: z.string().email() }).safeParse(body);
  if (!parsed.success) return jsonError(c, 400, 'INVALID_INPUT', 'Valid email required');

  const email = parsed.data.email.trim().toLowerCase();
  const user = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string }>();

  if (user) {
    const rawToken = toHex(crypto.getRandomValues(new Uint8Array(24)));
    const tokenHash = await sha256Hex(rawToken);
    await c.env.DB.prepare(
      'INSERT INTO password_resets (token_hash, user_id, expires_at, used) VALUES (?, ?, ?, 0)'
    )
      .bind(tokenHash, user.id, Date.now() + 1000 * 60 * 30)
      .run();
    console.log(JSON.stringify({ event: 'password_reset_issued', userId: user.id }));
  }

  return c.json({ ok: true });
});

authRoutes.post('/reset', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({ token: z.string().min(16), password: z.string().min(8).max(128) })
    .safeParse(body);
  if (!parsed.success) return jsonError(c, 400, 'INVALID_INPUT', 'Invalid reset payload');

  const tokenHash = await sha256Hex(parsed.data.token);
  const row = await c.env.DB.prepare(
    'SELECT user_id, expires_at, used FROM password_resets WHERE token_hash = ?'
  )
    .bind(tokenHash)
    .first<{ user_id: string; expires_at: number; used: number }>();

  if (!row || row.used === 1 || row.expires_at < Date.now()) {
    return jsonError(c, 400, 'INVALID_TOKEN', 'Reset token is invalid or expired');
  }

  const newHash = await hashPassword(parsed.data.password);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').bind(newHash, row.user_id),
    c.env.DB.prepare('UPDATE password_resets SET used = 1 WHERE token_hash = ?').bind(tokenHash),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id),
  ]);

  return c.json({ ok: true });
});
