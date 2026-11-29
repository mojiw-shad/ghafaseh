import type { Context } from 'hono';

export interface AppBindings {
  DB: D1Database;
  BOOKS_BUCKET?: R2Bucket;
  ASSETS?: Fetcher;
  MAX_USER_R2_BYTES: string;
  MAX_FILE_BYTES: string;
  SESSION_SECRET?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
}

export interface AppVariables {
  userId: string;
  userEmail: string;
}

export type AppContext = Context<{ Bindings: AppBindings; Variables: AppVariables }>;

export function jsonError(c: Context, status: number, code: string, message: string) {
  return c.json({ error: { code, message } }, status as 400);
}
