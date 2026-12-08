import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../db/client.js';
import { accountMembers, accounts, goalEntries, goals, type users } from '../db/schema.js';
import { addMonths, requiredContribution, simulate } from './compound.js';
import { addDays, localDate } from './days.js';

type UserRow = typeof users.$inferSelect;
type GoalRow = typeof goals.$inferSelect;

export const MILESTONES = [25, 50, 75, 100] as const;

export type GoalSummary = GoalRow & {
  accountName: string;
  accountType: 'shared' | 'personal';
  currency: string;
  saved: number;
  /** Сумма «Не купил» в текущем месяце */
  skipsMonth: number;
  skipsMonthCount: number;
  /** Сколько откладывать в неделю, чтобы успеть к сроку; null — без срока */
  weekly: number | null;
  /** Сколько откладывать в месяц (раз в месяц) до срока; null — без срока */
  monthly: number | null;
  /** Насколько впереди (+) или позади (−) равномерного графика; null — без срока */
  ahead: number | null;
};

const pct = (saved: number, target: number) => (target > 0 ? (saved / target) * 100 : 0);

/** Самая высокая веха, пройденная при переходе от before к after (null — ни одной) */
export function crossedMilestone(target: number, before: number, after: number): number | null {
  const a = pct(before, target), b = pct(after, target);
  return [...MILESTONES].reverse().find((m) => a < m && b >= m) ?? null;
}

const daysBetween = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5;

/** Сколько взносов раз в месяц (в ту же дату) успеет пройти до срока; не меньше одного */
function monthsUntil(from: string, to: string) {
  let n = 0;
  while (n < 1200 && addMonths(from, n + 1) <= to) n++;
  return Math.max(1, n);
}

/**
 * Темп: сколько нужно в неделю до срока и насколько опережаем равномерный график
 * (от стартовых накоплений в день создания до цели в день срока).
 */
export function plan(g: GoalRow, saved: number, startSaved: number, today: string, tz: string) {
  if (!g.deadline) return { weekly: null, monthly: null, ahead: null };
  const left = Math.max(0, g.target - saved);
  const daysLeft = daysBetween(today, g.deadline);
  const created = localDate(tz, g.createdAt);
  const total = Math.max(1, daysBetween(created, g.deadline));

  // Депозит: взнос в неделю с учётом сложного процента, график — та же модель от дня создания
  if (g.rate && g.rate > 0) {
    const deposit = { freq: 'weekly' as const, rate: g.rate, capitalization: g.capitalization, reinvest: g.reinvest, taxPct: g.taxPct };
    const weekly = left === 0 ? 0 : requiredContribution({ ...deposit, start: saved, days: Math.max(7, daysLeft), from: today }, g.target) ?? left;
    const monthly = left === 0 ? 0 : requiredContribution({ ...deposit, freq: 'monthly', start: saved, days: Math.max(0, daysLeft), from: today }, g.target) ?? left;
    const c0 = requiredContribution({ ...deposit, start: startSaved, days: total, from: created }, g.target) ?? 0;
    const elapsed = Math.min(total, Math.max(0, daysBetween(created, today)));
    const expected = simulate({ ...deposit, start: startSaved, contribution: c0, days: elapsed, from: created }).total;
    return { weekly, monthly, ahead: Math.round(saved - expected) };
  }

  const weeksLeft = Math.max(1, Math.ceil(daysLeft / 7));
  const passed = Math.min(1, Math.max(0, daysBetween(created, today) / total));
  const expected = startSaved + (g.target - startSaved) * passed;
  return { weekly: Math.ceil(left / weeksLeft), monthly: Math.ceil(left / monthsUntil(today, g.deadline)), ahead: Math.round(saved - expected) };
}

/** Цели во всех счетах пользователя (или в одном счёте / одна цель) с накоплениями и темпом */
export async function listGoals(u: UserRow, filter: { goalId?: string; accountId?: string } = {}): Promise<GoalSummary[]> {
  const today = localDate(u.timezone);
  const monthStart = `${today.slice(0, 8)}01`;
  // начало месяца по местному времени: для отбора записей с запасом в сутки, точная граница — ниже в SQL
  const since = new Date(`${addDays(monthStart, -1)}T00:00:00Z`);
  const localDay = sql`to_char(${goalEntries.createdAt} at time zone ${u.timezone}, 'YYYY-MM-DD')`;

  const rows = await db.select({
    goal: goals,
    accountName: accounts.name, accountType: accounts.type, currency: accounts.currency,
  }).from(goals)
    .innerJoin(accounts, eq(accounts.id, goals.accountId))
    .innerJoin(accountMembers, and(eq(accountMembers.accountId, goals.accountId), eq(accountMembers.userId, u.id)))
    .where(and(
      filter.goalId ? eq(goals.id, filter.goalId) : undefined,
      filter.accountId ? eq(goals.accountId, filter.accountId) : undefined,
    ))
    .orderBy(sql`${goals.deadline} asc nulls last`, asc(goals.createdAt));
  if (!rows.length) return [];

  const sums = await db.select({
    goalId: goalEntries.goalId,
    saved: sql<number>`coalesce(sum(${goalEntries.amount}), 0)::float8`,
    start: sql<number>`coalesce(sum(${goalEntries.amount}) filter (where ${goalEntries.kind} = 'start'), 0)::float8`,
    skips: sql<number>`coalesce(sum(${goalEntries.amount}) filter (where ${goalEntries.kind} = 'skip' and ${goalEntries.createdAt} >= ${since.toISOString()}::timestamptz and ${localDay} >= ${monthStart}), 0)::float8`,
    skipsN: sql<number>`(count(*) filter (where ${goalEntries.kind} = 'skip' and ${goalEntries.createdAt} >= ${since.toISOString()}::timestamptz and ${localDay} >= ${monthStart}))::int`,
  }).from(goalEntries)
    .where(inArray(goalEntries.goalId, rows.map((r) => r.goal.id)))
    .groupBy(goalEntries.goalId);
  const byId = new Map(sums.map((s) => [s.goalId, s]));

  return rows.map(({ goal, ...acc }) => {
    const s = byId.get(goal.id);
    const saved = s?.saved ?? 0;
    return {
      ...goal, ...acc, saved,
      skipsMonth: s?.skips ?? 0, skipsMonthCount: s?.skipsN ?? 0,
      ...plan(goal, saved, s?.start ?? 0, today, u.timezone),
    };
  });
}

export async function getGoal(u: UserRow, goalId: string) {
  const [g] = await listGoals(u, { goalId });
  if (!g) throw new HTTPException(404, { message: 'Цель не найдена' });
  return g;
}

/** История цели: кто и сколько внёс. Что именно не купили, не храним — в общей цели видна только сумма. */
export const goalHistory = (goalId: string) =>
  db.select({ id: goalEntries.id, userId: goalEntries.userId, kind: goalEntries.kind, amount: goalEntries.amount, createdAt: goalEntries.createdAt })
    .from(goalEntries).where(eq(goalEntries.goalId, goalId)).orderBy(desc(goalEntries.createdAt)).limit(200);

/** Отметка «достигнута»: ставим при 100%, снимаем, если запись отменили. Возвращает цель с актуальной отметкой. */
export async function syncAchieved(g: GoalSummary): Promise<GoalSummary> {
  const done = g.saved >= g.target;
  if (done === !!g.achievedAt) return g;
  const achievedAt = done ? new Date() : null;
  await db.update(goals).set({ achievedAt }).where(eq(goals.id, g.id));
  return { ...g, achievedAt };
}

/**
 * Ближайшая активная цель для напоминаний: сначала в счёте по умолчанию, затем по сроку.
 * null — целей нет.
 */
export async function nearestGoal(u: UserRow) {
  const list = (await listGoals(u)).filter((g) => !g.achievedAt && g.saved < g.target);
  return list.find((g) => g.accountId === u.defaultAccountId) ?? list[0] ?? null;
}

/** Цели со сроком, которым нужен взнос на этой неделе — для понедельничного дайджеста */
export async function weeklyPlan(u: UserRow) {
  return (await listGoals(u)).filter((g) => !g.achievedAt && g.weekly && g.weekly > 0);
}

/** Средние траты счёта за последние 3 полных месяца × 3 — подсказка для «Подушки безопасности» */
export async function cushionHint(accountId: string) {
  const [row] = await db.execute<{ avg: number | null }>(sql`
    select (sum(amount) / nullif(count(distinct date_trunc('month', spent_at)), 0))::float8 as avg
    from expenses
    where account_id = ${accountId} and status = 'confirmed'
      and spent_at >= date_trunc('month', now()) - interval '3 months' and spent_at < date_trunc('month', now())`);
  const avg = row?.avg ?? 0;
  return avg > 0 ? Math.round((avg * 3) / 10_000) * 10_000 : null;
}

