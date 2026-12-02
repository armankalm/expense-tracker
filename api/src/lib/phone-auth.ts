import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../db/client.js';
import { phoneCodes, users } from '../db/schema.js';
import { env } from '../env.js';
import { tg } from '../telegram.js';

const CODE_TTL_SEC = 5 * 60;
const RESEND_AFTER_SEC = 60;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

// Код короткий, поэтому хеш не защищает от перебора по утёкшей таблице; защищают лимиты попыток.
// Хешируем, чтобы коды хотя бы не светились в логах и дампах.
const hashCode = (phone: string, code: string) =>
  createHash('sha256').update(`${phone}:${code}:${env.TELEGRAM_BOT_TOKEN}`).digest('hex');

/** Telegram Gateway API: https://core.telegram.org/gateway/api */
async function sendViaGateway(phone: string, code: string) {
  const res = await fetch('https://gatewayapi.telegram.org/sendVerificationMessage', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.TELEGRAM_GATEWAY_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ phone_number: `+${phone}`, code, ttl: CODE_TTL_SEC }),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!json.ok) {
    console.error('gateway error', json.error);
    // PHONE_NUMBER_INVALID / номера нет в Telegram и т.п.
    throw new HTTPException(400, { message: 'Не удалось отправить код в Telegram на этот номер' });
  }
}

const sendViaBot = (telegramId: number, code: string) =>
  tg('sendMessage', {
    chat_id: telegramId,
    parse_mode: 'HTML',
    text: `Код для входа в «Общий кошелёк»: <b>${code}</b>\n\nДействует 5 минут. Никому его не сообщайте — даже если пишут «из поддержки».`,
  });

export type SendResult = { via: 'bot' | 'gateway'; isNew: boolean; resendInSec: number };

export async function sendPhoneCode(phone: string): Promise<SendResult> {
  const now = Date.now();
  const [prev] = await db.select().from(phoneCodes).where(eq(phoneCodes.phone, phone)).limit(1);
  if (prev && now - prev.sentAt.getTime() < RESEND_AFTER_SEC * 1000) {
    const wait = Math.ceil((RESEND_AFTER_SEC * 1000 - (now - prev.sentAt.getTime())) / 1000);
    throw new HTTPException(429, { message: `Повторно отправить код можно через ${wait} с` });
  }
  const sameWindow = prev && now - prev.windowStart.getTime() < 3600_000;
  if (sameWindow && prev.sendCount >= MAX_SENDS_PER_HOUR) {
    throw new HTTPException(429, { message: 'Слишком много кодов за час, попробуйте позже' });
  }

  const [user] = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  const code = String(randomInt(0, 10_000)).padStart(4, '0');

  let via: SendResult['via'] | null = null;
  if (user?.telegramId) {
    // Бесплатный путь: человек уже писал боту и поделился номером
    try { await sendViaBot(user.telegramId, code); via = 'bot'; } catch (e) { console.error('bot send failed', e); }
  }
  if (!via && env.TELEGRAM_GATEWAY_TOKEN) {
    await sendViaGateway(phone, code);
    via = 'gateway';
  }
  if (!via) {
    throw new HTTPException(400, {
      message: 'Этот номер ещё не привязан. Войдите один раз через кнопку Telegram и поделитесь номером в боте — потом можно входить по номеру.',
    });
  }

  const row = {
    codeHash: hashCode(phone, code),
    attempts: 0,
    expiresAt: new Date(now + CODE_TTL_SEC * 1000),
    sentAt: new Date(now),
    windowStart: sameWindow ? prev.windowStart : new Date(now),
    sendCount: sameWindow ? prev.sendCount + 1 : 1,
  };
  await db.insert(phoneCodes).values({ phone, ...row }).onConflictDoUpdate({ target: phoneCodes.phone, set: row });
  return { via, isNew: !user, resendInSec: RESEND_AFTER_SEC };
}

/** Проверяет код. Успех — код удаляется; ошибка — тратится попытка. */
export async function checkPhoneCode(phone: string, code: string) {
  // Попытку списываем атомарно до сравнения: параллельные запросы не обойдут лимит
  const [row] = await db.update(phoneCodes)
    .set({ attempts: sql`${phoneCodes.attempts} + 1` })
    .where(and(eq(phoneCodes.phone, phone), gt(phoneCodes.expiresAt, new Date()), lt(phoneCodes.attempts, MAX_ATTEMPTS)))
    .returning();
  if (!row) {
    const [exists] = await db.select({ p: phoneCodes.phone }).from(phoneCodes)
      .where(and(eq(phoneCodes.phone, phone), gt(phoneCodes.expiresAt, new Date()))).limit(1);
    throw new HTTPException(exists ? 429 : 400, {
      message: exists ? 'Слишком много попыток, запросите новый код' : 'Код устарел, запросите новый',
    });
  }

  const a = Buffer.from(hashCode(phone, code));
  const b = Buffer.from(row.codeHash);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    const left = MAX_ATTEMPTS - row.attempts;
    throw new HTTPException(400, { message: left > 0 ? `Неверный код, осталось попыток: ${left}` : 'Неверный код. Запросите новый' });
  }
  // Удаляем только если код тот же: иначе параллельный верный запрос мог уже его использовать
  const deleted = await db.delete(phoneCodes)
    .where(and(eq(phoneCodes.phone, phone), eq(phoneCodes.codeHash, row.codeHash))).returning();
  if (!deleted.length) throw new HTTPException(400, { message: 'Код уже использован' });
}
