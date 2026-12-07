import { createHash } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../db/client.js';
import { expenses, users } from '../db/schema.js';
import { env } from '../env.js';
import { getAccountFor } from '../lib/access.js';
import { confirmInbox, createInboxExpense, type IncomingPayment, parseNotification, parseWalletAmount } from '../lib/inbox.js';
import { fmtMoney } from '../lib/parse.js';
import { type AppEnv, randomToken, requireUser } from '../lib/session.js';
import { rateLimit, validate } from '../lib/validate.js';
import { reminderSettings } from '../reminders.js';
import { notifyFamily, notifyInbox } from '../telegram.js';

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const hookUrl = (token: string) => `${env.APP_URL}/api/hooks/applepay/${token}`;
const androidUrl = (token: string) => `${env.APP_URL}/api/hooks/android/${token}`;

/** Метка MacroDroid/Tasker, которую приложение не подставило: «{not_title}», «[not_title]», «%NTITLE» — считаем пустой */
const UNFILLED = /^(?:\{[a-z_]+\}|\[[a-z_]+\]|%[a-z_]+)$/i;
const str = (v: unknown, max = 120) =>
  (typeof v === 'string' && v.trim() && !UNFILLED.test(v.trim()) ? v.trim().slice(0, max) : null);

/**
 * В «Командах» вместо переменной вписали текст: пришло само название свойства («Сумма», «Продавец», «Карта»).
 * Значение не настоящее — отбрасываем и подсказываем, как исправить.
 */
const LABEL = /^(?:сумма|amount|продавец|merchant|магазин|карта(?: или пропуск)?|card(?: or pass)?|входные данные команды|shortcut input|название|name)$/i;
const SHORTCUT_TEXT_HINT = 'Команда прислала названия полей вместо данных оплаты. В «Командах» в действии «Получить содержимое URL» '
  + 'значения справа должны быть синими переменными «Входные данные команды» → Сумма / Продавец / Карта, а не набранным текстом. '
  + 'Подробно: Счета → Apple Pay и Google Pay.';

type User = typeof users.$inferSelect;
const NO_LINK = 'Ссылка недействительна. Создайте новую в приложении: Счета → Apple Pay и Google Pay.';

const findByToken = async (token: string) =>
  (await db.select().from(users).where(eq(users.hookTokenHash, hashToken(token))).limit(1))[0];

async function readBody(c: Context): Promise<Record<string, unknown>> {
  const ct = c.req.header('content-type') ?? '';
  // поля можно передать и в адресе (?title=…&text=…) — так проще в некоторых приложениях автоматизации
  const query = c.req.query();
  if (ct.includes('json')) return { ...query, ...(await c.req.json().catch(() => ({}))) };
  if (ct.includes('form')) return { ...query, ...(await c.req.parseBody().catch(() => ({}))) };
  const raw = (await c.req.text().catch(() => '')).trim().slice(0, 2000);
  if (!raw) return query;
  // простой текст из MacroDroid: «[app_name]\n[not_title]\n[notification]»;
  // две строки — заголовок и текст, одна — только текст
  const lines = raw.split(/\r?\n/);
  if (lines.length >= 3) return { ...query, app: lines[0], title: lines[1], text: lines.slice(2).join('\n') };
  if (lines.length === 2) return { ...query, title: lines[0], text: lines[1] };
  return { ...query, text: raw };
}

/** Общая часть: кладём во входящие, отмечаем ссылку как рабочую, бот пишет сообщение */
async function receive(c: Context, user: User, p: Omit<IncomingPayment, 'userId' | 'accountId'>) {
  const accountId = user.defaultAccountId;
  if (!accountId) return c.text('Не выбран счёт для автотрат: Счета → Apple Pay и Google Pay.', 400);
  const { expense, account, repeated } = await createInboxExpense({ ...p, userId: user.id, accountId });
  await db.update(users).set({ hookLastUsedAt: new Date() }).where(eq(users.id, user.id));
  if (!repeated && reminderSettings(user).autoBank) {
    notifyInbox(user, expense, account).catch((e) => console.error('notify inbox failed', e));
  }
  const what = expense.amount ? fmtMoney(expense.amount, account.currency) : 'сумма не пришла';
  return c.text(`${expense.merchant ?? 'Покупка'} · ${what} — ${repeated ? 'уже во входящих' : 'во входящих'}`);
}

/**
 * Приём оплат без сессии: авторизация по секретному токену в ссылке. Ответ — короткий текст, его можно показать уведомлением.
 *  - /applepay — Команды iOS (автоматизация «Транзакция» → «Получить содержимое URL»): amount, merchant, card;
 *  - /android — MacroDroid/Tasker пересылают уведомление Google Wallet или банка: title, text, app
 *    (или уже разобранные amount, merchant, card).
 */
export const hookReceiver = new Hono()
  .post('/applepay/:token', rateLimit(120, 3600_000), async (c) => {
    const user = await findByToken(c.req.param('token'));
    if (!user) return c.text(NO_LINK, 401);
    const body = await readBody(c);
    const fields = { amount: str(body.amount, 60), merchant: str(body.merchant), card: str(body.card, 60) };
    const typed = Object.values(fields).some((v) => v && LABEL.test(v));
    const real = (v: string | null) => (v && !LABEL.test(v) ? v : null);
    // Иногда Команды присылают оплату без суммы — всё равно кладём во входящие, сумму введут руками
    const parsed = typeof body.amount === 'number' ? parseWalletAmount(body.amount) : parseWalletAmount(real(fields.amount));
    if (parsed?.refund) return c.text('Возврат на карту — не записываем как трату');
    const res = await receive(c, user, {
      amount: parsed?.amount ?? 0, currency: parsed?.currency ?? null,
      merchant: real(fields.merchant), card: real(fields.card), rawAmount: real(fields.amount) ?? undefined, source: 'applepay',
      hint: typed ? SHORTCUT_TEXT_HINT : undefined,
    });
    return typed && res.ok ? c.text(SHORTCUT_TEXT_HINT) : res;
  })
  .post('/android/:token', rateLimit(240, 3600_000), async (c) => {
    const user = await findByToken(c.req.param('token'));
    if (!user) return c.text(NO_LINK, 401);
    const body = await readBody(c);
    const app = str(body.app, 80);
    const fromWallet = /google|wallet|gpay/i.test(`${app ?? ''} ${str(body.source, 40) ?? ''}`);

    // Уже разобранные поля (как у Apple Pay) — если автоматизация достаёт их сама
    if (body.amount !== undefined && body.amount !== '') {
      const parsed = parseWalletAmount(body.amount);
      if (!parsed) return c.text('Не поняли сумму — ничего не записали');
      if (parsed.refund) return c.text('Возврат на карту — не записываем как трату');
      return receive(c, user, {
        amount: parsed.amount, currency: parsed.currency, merchant: str(body.merchant), card: str(body.card, 60),
        rawAmount: str(body.amount, 60) ?? undefined, source: fromWallet || !app ? 'googlepay' : 'bank_push',
      });
    }

    const n = parseNotification({ title: str(body.title, 200), text: str(body.text, 1000), app });
    // Уведомление без суммы (карта добавлена, реклама) или не трата (возврат, пополнение, код) — пропускаем молча
    if (!n) return c.text('В уведомлении нет суммы — пропускаем');
    if (n.refund) return c.text('Это не покупка — пропускаем');
    return receive(c, user, {
      amount: n.amount, currency: n.currency, merchant: n.merchant, card: n.card,
      source: fromWallet || n.wallet ? 'googlepay' : 'bank_push',
    });
  });

/** Настройка ссылки (одна на iPhone и Android) */
export const hookSettings = new Hono<AppEnv>()
  .use(requireUser)
  .get('/applepay', async (c) => {
    const me = c.get('user');
    return c.json({ connected: !!me.hookTokenHash, lastUsedAt: me.hookLastUsedAt, accountId: me.defaultAccountId });
  })
  /** Новая ссылка; старая перестаёт работать. Показываем её один раз — в базе только хеш. */
  .post('/applepay/token', async (c) => {
    const token = randomToken(24);
    await db.update(users).set({ hookTokenHash: hashToken(token), hookLastUsedAt: null }).where(eq(users.id, c.get('user').id));
    return c.json({ url: hookUrl(token), androidUrl: androidUrl(token) });
  })
  .delete('/applepay/token', async (c) => {
    await db.update(users).set({ hookTokenHash: null }).where(eq(users.id, c.get('user').id));
    return c.json({ ok: true });
  })
  /** Счёт для автотрат (тот же, куда пишет бот) */
  .put('/applepay', validate('json', z.object({ accountId: z.uuid() })), async (c) => {
    const me = c.get('user');
    const account = await getAccountFor(c.req.valid('json').accountId, me.id);
    await db.update(users).set({ defaultAccountId: account.id }).where(eq(users.id, me.id));
    return c.json({ accountId: account.id });
  });

/** Входящие: автотраты, которые ждут подтверждения. Видит только тот, кто платил. */
export const inboxRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get('/', async (c) => {
    const rows = await db.select().from(expenses)
      .where(and(eq(expenses.createdBy, c.get('user').id), eq(expenses.status, 'inbox')))
      .orderBy(asc(expenses.spentAt));
    return c.json({ items: rows });
  })
  .post('/:id/confirm', validate('json', z.object({
    categoryId: z.uuid().optional(),
    accountId: z.uuid().optional(),
    amount: z.number().int().positive().max(1e12).optional(),
    note: z.string().trim().max(200).nullish(),
  })), async (c) => {
    const expense = await confirmInbox(c.get('user').id, c.req.param('id'), c.req.valid('json'));
    void notifyFamily(expense).catch(() => {});
    return c.json({ expense });
  })
  /** «Подтвердить все»: с угаданными категориями; траты без суммы пропускаем */
  .post('/confirm-all', async (c) => {
    const me = c.get('user');
    const rows = await db.select({ id: expenses.id, amount: expenses.amount }).from(expenses)
      .where(and(eq(expenses.createdBy, me.id), eq(expenses.status, 'inbox')));
    let confirmed = 0;
    for (const r of rows) {
      if (r.amount <= 0) continue;
      try { void notifyFamily(await confirmInbox(me.id, r.id)).catch(() => {}); confirmed++; } catch (e) {
        if (!(e instanceof HTTPException)) throw e;
      }
    }
    return c.json({ confirmed, skipped: rows.length - confirmed });
  });
