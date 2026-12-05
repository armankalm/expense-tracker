import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { db } from './db/client.js';
import { accountMembers, accounts, categories, expenses, users } from './db/schema.js';
import { fmtMoney } from './lib/parse.js';
import type { PushMessage } from './push.js';

type UserRow = typeof users.$inferSelect;

/** Понедельник 00:00 текущей недели в часовом поясе пользователя (UTC-момент) */
export function weekStart(tz: string, now = new Date()) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  } catch {
    return weekStart('Asia/Almaty', now);
  }
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  // местное «сейчас» как будто в UTC → смещение пояса
  const localAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const offset = localAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  const dow = (new Date(Date.UTC(get('year'), get('month') - 1, get('day'))).getUTCDay() + 6) % 7;
  const mondayLocal = Date.UTC(get('year'), get('month') - 1, get('day') - dow);
  return new Date(mondayLocal - offset);
}

const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!);
const pct = (now: number, was: number) => (was ? Math.round(((now - was) / was) * 100) : null);
const pctLabel = (p: number | null) => (p === null ? '' : p === 0 ? ' (как неделей раньше)' : ` (${p > 0 ? '+' : '−'}${Math.abs(p)}%)`);

/**
 * Итоги прошлой недели (пн–вс) по всем счетам пользователя.
 * current — текущая неделя на сегодня (для проверки, пока прошлая пуста).
 * null — трат не было ни в одном счёте.
 */
export async function weeklyDigest(u: UserRow, current = false): Promise<PushMessage & { text: string } | null> {
  const thisMonday = weekStart(u.timezone);
  const weekEnd = current ? new Date(thisMonday.getTime() + 7 * 864e5) : thisMonday;
  const from = new Date(weekEnd.getTime() - 7 * 864e5);
  const prevFrom = new Date(weekEnd.getTime() - 14 * 864e5);

  const sums = await db.select({
    accountId: expenses.accountId, name: accounts.name, currency: accounts.currency,
    week: sql<number>`coalesce(sum(${expenses.amount}) filter (where ${expenses.spentAt} >= ${from.toISOString()}::timestamptz), 0)::float8`,
    prev: sql<number>`coalesce(sum(${expenses.amount}) filter (where ${expenses.spentAt} < ${from.toISOString()}::timestamptz), 0)::float8`,
  }).from(expenses)
    .innerJoin(accountMembers, and(eq(accountMembers.accountId, expenses.accountId), eq(accountMembers.userId, u.id)))
    .innerJoin(accounts, eq(accounts.id, expenses.accountId))
    .where(and(eq(expenses.status, 'confirmed'), gte(expenses.spentAt, prevFrom), lt(expenses.spentAt, weekEnd)))
    .groupBy(expenses.accountId, accounts.name, accounts.currency);

  const active = sums.filter((s) => s.week > 0).sort((a, b) => b.week - a.week);
  const main = active[0];
  if (!main) return null;

  const [top] = await db.select({ name: categories.name, sum: sql<number>`sum(${expenses.amount})::float8` })
    .from(expenses).innerJoin(categories, eq(categories.id, expenses.categoryId))
    .where(and(eq(expenses.accountId, main.accountId), eq(expenses.status, 'confirmed'), gte(expenses.spentAt, from), lt(expenses.spentAt, weekEnd)))
    .groupBy(categories.name).orderBy(desc(sql`sum(${expenses.amount})`)).limit(1);

  const title = `${current ? 'Эта неделя пока' : 'Неделя'} в «${main.name}»: ${fmtMoney(main.week, main.currency)}${pctLabel(pct(main.week, main.prev))}`;
  const parts: string[] = [];
  if (top) parts.push(`Больше всего — ${top.name}, ${fmtMoney(top.sum, main.currency)}.`);
  const others = active.slice(1, 3).map((a) => `${a.name} ${fmtMoney(a.week, a.currency)}`);
  if (others.length) parts.push(`Ещё: ${others.join(', ')}.`);
  parts.push('Нажмите, чтобы посмотреть итоги.');
  const body = parts.join(' ');
  return { title, body, text: `<b>${esc(title)}</b>\n${esc(parts.slice(0, -1).join('\n'))}`, url: `/?digest=${main.accountId}${current ? '&w=0' : ''}`, tag: 'digest' };
}
