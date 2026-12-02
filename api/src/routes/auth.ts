import { and, eq, gt, isNotNull, lt } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../db/client.js';
import { loginTokens, users } from '../db/schema.js';
import { env } from '../env.js';
import { rateLimit, validate } from '../lib/validate.js';
import { type AppEnv, endSession, randomToken, requireUser, startSession } from '../lib/session.js';
import { checkPhoneCode, sendPhoneCode } from '../lib/phone-auth.js';
import { createPhoneUser, formatPhone, normalizePhone, publicUser } from '../lib/users.js';

const phoneSchema = z.string().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) ctx.addIssue({ code: 'custom', message: 'Неверный номер телефона' });
  return p ?? '';
});

// Коды через Gateway платные: не даём одному IP рассылать их по чужим номерам
const phoneStartLimit = rateLimit(10, 3600_000);
const phoneVerifyLimit = rateLimit(30, 3600_000);

const LOGIN_TTL_MS = 10 * 60 * 1000;

export const auth = new Hono<AppEnv>()
  /**
   * Шаг 1. Приложение получает одноразовый токен и открывает ссылку на бота.
   * Ссылка t.me работает и в установленном PWA на iOS: открывается Telegram, потом пользователь возвращается.
   */
  .post('/telegram/start', async (c) => {
    await db.delete(loginTokens).where(lt(loginTokens.expiresAt, new Date()));
    // 32 байта в base64url = 43 символа: влезает и в /start (до 64), и в callback_data (до 64)
    const token = randomToken(32);
    await db.insert(loginTokens).values({ token, expiresAt: new Date(Date.now() + LOGIN_TTL_MS) });
    return c.json({
      token,
      botUrl: `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=login_${token}`,
      expiresInSec: LOGIN_TTL_MS / 1000,
    });
  })
  /** Шаг 2. Приложение опрашивает статус; после подтверждения в боте получает cookie сессии. */
  .get('/telegram/status', async (c) => {
    const token = c.req.query('token') ?? '';
    // Удаляем токен в момент выдачи сессии: второй запрос с тем же токеном ничего не получит
    const [row] = await db.delete(loginTokens)
      .where(and(eq(loginTokens.token, token), isNotNull(loginTokens.confirmedAt), gt(loginTokens.expiresAt, new Date())))
      .returning();
    if (!row?.userId) {
      const [pending] = await db.select({ t: loginTokens.token }).from(loginTokens)
        .where(and(eq(loginTokens.token, token), gt(loginTokens.expiresAt, new Date()))).limit(1);
      return c.json({ status: pending ? 'pending' : 'expired' } as const);
    }
    await startSession(c, row.userId);
    const [user] = await db.select().from(users).where(eq(users.id, row.userId));
    return c.json({ status: 'ok', user: publicUser(user!) } as const);
  })
  /** Вход по номеру, шаг 1: 4-значный код уходит в Telegram (ботом или через Gateway) */
  .post('/phone/start', phoneStartLimit, validate('json', z.object({ phone: phoneSchema })), async (c) => {
    const { phone } = c.req.valid('json');
    const r = await sendPhoneCode(phone);
    return c.json({ ...r, phone: formatPhone(phone) });
  })
  /** Шаг 2: проверка кода. Новому пользователю (номер пришёл через Gateway) нужно имя. */
  .post('/phone/verify', phoneVerifyLimit, validate('json', z.object({
    phone: phoneSchema,
    code: z.string().regex(/^\d{4}$/, 'Код — 4 цифры'),
    firstName: z.string().trim().min(1).max(40).optional(),
  })), async (c) => {
    const { phone, code, firstName } = c.req.valid('json');
    const [existing] = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
    // Имя проверяем до кода, чтобы не сжечь код на ошибке формы
    if (!existing && !firstName) throw new HTTPException(400, { message: 'Укажите имя' });
    await checkPhoneCode(phone, code);
    const user = existing ?? await createPhoneUser(phone, firstName!);
    await startSession(c, user.id);
    return c.json({ status: 'ok', user: publicUser(user) } as const);
  })
  .post('/logout', async (c) => {
    await endSession(c);
    return c.json({ ok: true });
  })
  .get('/me', requireUser, (c) => c.json({ user: publicUser(c.get('user')), defaultAccountId: c.get('user').defaultAccountId }));
