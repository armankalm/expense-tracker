import { randomUUID } from 'node:crypto';
import { and, eq, gte, inArray, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../db/client.js';
import { expenses, merchantRules } from '../db/schema.js';
import { assertCategoryVisible, getAccountFor, visibleCategories } from './access.js';
import { guessCategory } from './parse.js';

export { parseNotification, parseWalletAmount } from './wallet-parse.js';

/* ---------- угадывание категории ---------- */

const LEGAL_FORMS = new Set(['тоо', 'ип', 'ооо', 'ао', 'пао', 'llp', 'llc', 'ltd', 'too', 'ip', 'inc']);

/** «MAGNUM CASH&CARRY #12, ALMATY» → «magnum cash carry almaty» */
export function merchantKey(merchant: string) {
  // \b в JS не работает с кириллицей, поэтому юрформы убираем по словам
  return merchant.toLowerCase()
    .replace(/[^a-zа-яё]+/gi, ' ')
    .split(' ')
    .filter((w) => w && !LEGAL_FORMS.has(w))
    .join(' ')
    .slice(0, 80);
}

/** Подсказки по названиям магазинов (латиница из банковских транзакций); дополняют ключевые слова категорий */
const MERCHANT_HINTS: Record<string, string[]> = {
  groc: ['magnum', 'small', 'galmart', 'metro', 'anvar', 'arzan', 'market', 'supermarket', 'grocery', 'ramstore', 'interfood', 'toimart', 'пятерочка', 'перекресток', 'магнит', 'ашан', 'auchan', 'carrefour', 'lidl'],
  cafe: ['coffee', 'cafe', 'starbucks', 'kfc', 'mcdonald', 'burger', 'pizza', 'dodo', 'glovo', 'wolt', 'chocofood', 'restaurant', 'kofe', 'tomato', 'бургер', 'кофе'],
  taxi: ['yandex go', 'yandexgo', 'uber', 'indriver', 'indrive', 'taxi', 'qazaqoil', 'helios', 'sinooil', 'kmg', 'gazprom', 'lukoil', 'parking', 'onay'],
  home: ['kazakhtelecom', 'beeline', 'kcell', 'activ', 'tele2', 'altel', 'ikea', 'leroy', 'mts', 'megafon', 'rostelecom'],
  health: ['apteka', 'pharm', 'europharma', 'sadyhan', 'biosfera', 'invivo', 'olymp', 'аптека', 'clinic'],
  kids: ['toy', 'detsk', 'mothercare', 'lego', 'kids'],
  clothes: ['zara', 'lcwaikiki', 'lc waikiki', 'adidas', 'nike', 'bershka', 'pull bear', 'reserved', 'uniqlo', 'mango', 'h m', 'shoes'],
};

type Guess = { categoryId: string; guess: 'rule' | 'keyword' | 'none' };

export async function guessForMerchant(userId: string, accountId: string, merchant: string | null): Promise<Guess> {
  const cats = await visibleCategories(userId, accountId);
  const other = cats.find((c) => c.slug === 'other')!;
  if (!merchant) return { categoryId: other.id, guess: 'none' };
  const key = merchantKey(merchant);

  const [rule] = await db.select().from(merchantRules)
    .where(and(eq(merchantRules.accountId, accountId), eq(merchantRules.merchantKey, key))).limit(1);
  if (rule && cats.some((c) => c.id === rule.categoryId)) return { categoryId: rule.categoryId, guess: 'rule' };

  const byWords = guessCategory(key, cats);
  if (byWords) return { categoryId: byWords.id, guess: 'keyword' };
  const padded = ` ${key} `;
  for (const [slug, hints] of Object.entries(MERCHANT_HINTS)) {
    if (hints.some((h) => padded.includes(` ${h}`))) {
      const cat = cats.find((c) => c.slug === slug);
      if (cat) return { categoryId: cat.id, guess: 'keyword' };
    }
  }
  return { categoryId: other.id, guess: 'none' };
}

/** Запоминаем выбор: следующая покупка в этом магазине получит ту же категорию у всех участников счёта */
export async function learnRule(accountId: string, merchant: string, categoryId: string) {
  const key = merchantKey(merchant);
  if (!key) return;
  await db.insert(merchantRules).values({ accountId, merchantKey: key, categoryId })
    .onConflictDoUpdate({ target: [merchantRules.accountId, merchantRules.merchantKey], set: { categoryId, updatedAt: new Date() } });
}

/* ---------- создание и подтверждение ---------- */

export type IncomingPayment = {
  userId: string;
  accountId: string;
  amount: number;
  currency: string | null;
  merchant: string | null;
  card: string | null;
  rawAmount?: string;
  source?: AutoSource;
  /** Подсказка во «Входящих», например что автоматизация настроена с ошибкой */
  hint?: string;
};

export const AUTO_SOURCES = ['applepay', 'googlepay', 'bank_push'] as const;
export type AutoSource = (typeof AUTO_SOURCES)[number];

/**
 * Создаёт входящую трату. Повторное срабатывание автоматизации (та же сумма и магазин за 2 минуты,
 * или та же сумма из другого источника: Google Wallet и банк присылают уведомление об одной оплате)
 * возвращает уже созданную запись, а похожую ручную трату за ±15 минут помечаем как возможный дубль.
 */
export async function createInboxExpense(p: IncomingPayment) {
  const account = await getAccountFor(p.accountId, p.userId);
  const source = p.source ?? 'applepay';
  const now = new Date();
  const near = (min: number) => and(
    gte(expenses.spentAt, new Date(now.getTime() - min * 60_000)),
    lte(expenses.spentAt, new Date(now.getTime() + min * 60_000)),
  );

  const [repeat] = await db.select().from(expenses).where(and(
    eq(expenses.createdBy, p.userId), inArray(expenses.source, [...AUTO_SOURCES]), eq(expenses.amount, p.amount),
    // тот же магазин — повтор автоматизации; другой источник — та же оплата пришла и от Google Wallet, и от банка
    or(p.merchant ? eq(expenses.merchant, p.merchant) : sql`${expenses.merchant} is null`, ne(expenses.source, source)), near(2),
  )).limit(1);
  if (repeat) return { expense: repeat, account, repeated: true };

  const [dup] = p.amount > 0
    ? await db.select({ id: expenses.id }).from(expenses).where(and(
      eq(expenses.accountId, account.id), eq(expenses.paidBy, p.userId), eq(expenses.amount, p.amount),
      notInArray(expenses.source, [...AUTO_SOURCES]), near(15),
    )).limit(1)
    : [];

  const { categoryId, guess } = await guessForMerchant(p.userId, account.id, p.merchant);
  const foreign = p.currency && p.currency !== account.currency;
  const [expense] = await db.insert(expenses).values({
    id: randomUUID(),
    accountId: account.id,
    categoryId,
    paidBy: p.userId,
    createdBy: p.userId,
    amount: p.amount,
    // Валюту не конвертируем: оставляем исходную сумму в комментарии, человек поправит при подтверждении
    note: p.hint ?? (foreign ? `Оплата в ${p.currency}: ${p.rawAmount ?? p.amount}` : null),
    source,
    status: 'inbox',
    merchant: p.merchant,
    card: p.card,
    guess,
    duplicateOf: dup?.id ?? null,
    spentAt: now,
  }).returning();
  return { expense: expense!, account, repeated: false };
}

export async function getInboxItem(id: string, userId: string) {
  const row = await db.query.expenses.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  if (!row || row.createdBy !== userId || row.status !== 'inbox') throw new HTTPException(404, { message: 'Трата уже разобрана' });
  return row;
}

export async function confirmInbox(userId: string, id: string, patch: { categoryId?: string; accountId?: string; amount?: number; note?: string | null } = {}) {
  const row = await getInboxItem(id, userId);
  const accountId = patch.accountId ?? row.accountId;
  await getAccountFor(accountId, userId);
  const categoryId = patch.categoryId ?? row.categoryId;
  await assertCategoryVisible(categoryId, userId, accountId);
  const amount = patch.amount ?? row.amount;
  if (amount <= 0) throw new HTTPException(400, { message: 'Укажите сумму' });
  const [updated] = await db.update(expenses)
    .set({ status: 'confirmed', accountId, categoryId, amount, ...(patch.note !== undefined && { note: patch.note }) })
    .where(and(eq(expenses.id, id), eq(expenses.status, 'inbox'))).returning();
  if (!updated) throw new HTTPException(409, { message: 'Трата уже разобрана' });
  if (row.merchant) await learnRule(accountId, row.merchant, categoryId);
  return updated;
}
