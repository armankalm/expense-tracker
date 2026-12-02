import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { db } from '../db/client.js';
import { sessions, users } from '../db/schema.js';
import { isProd } from '../env.js';

const COOKIE = 'sid';
const TTL_DAYS = 180;

export type User = typeof users.$inferSelect;
export type AppEnv = { Variables: { user: User } };

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function startSession(c: Context, userId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + TTL_DAYS * 864e5);
  await db.insert(sessions).values({ tokenHash: hash(token), userId, expiresAt });
  setCookie(c, COOKIE, token, {
    httpOnly: true, secure: isProd, sameSite: 'Lax', path: '/', expires: expiresAt,
  });
}

export async function endSession(c: Context) {
  const token = getCookie(c, COOKIE);
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
  deleteCookie(c, COOKIE, { path: '/' });
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, COOKIE);
  if (!token) throw new HTTPException(401, { message: 'Нужно войти' });
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) throw new HTTPException(401, { message: 'Сессия истекла' });
  c.set('user', row.user);
  await next();
});
