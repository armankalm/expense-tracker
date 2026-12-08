import { and, eq, gte, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { expenses, noSpendDays, type users } from '../db/schema.js';

type UserRow = typeof users.$inferSelect;

/**
 * Закрытый день: есть подтверждённая трата, которую человек внёс или оплатил (в любом счёте),
 * или отметка «Ничего не покупал(а)». Неделя — с понедельника по местному времени пользователя.
 */
export type DayState = 'logged' | 'free' | null;
export type Week = {
  today: string;
  days: { date: string; state: DayState }[];
  closed: number;
  /** Лучшая полная неделя за последние 12, 0 — истории ещё нет */
  best: number;
};

const WEEKS_BACK = 12;

export const isValidTz = (tz: string) => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};

/** Местная дата 'YYYY-MM-DD' в часовом поясе tz */
export function localDate(tz: string, d = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return localDate('Asia/Almaty', d);
  }
}

/** Сдвиг даты 'YYYY-MM-DD' на n дней (календарно, без часовых поясов) */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Понедельник недели, в которую попадает day */
export function mondayOf(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

export async function markNoSpend(u: UserRow) {
  const day = localDate(u.timezone);
  await db.insert(noSpendDays).values({ userId: u.id, day }).onConflictDoNothing();
  return day;
}

export async function unmarkNoSpend(u: UserRow) {
  await db.delete(noSpendDays).where(and(eq(noSpendDays.userId, u.id), eq(noSpendDays.day, localDate(u.timezone))));
}

/** Отмечено ли «Ничего не покупал(а)» сегодня — тогда напоминания до конца дня не нужны */
export async function noSpendToday(u: UserRow) {
  const n = await db.$count(noSpendDays, and(eq(noSpendDays.userId, u.id), eq(noSpendDays.day, localDate(u.timezone))));
  return n > 0;
}

export async function getWeek(u: UserRow): Promise<Week> {
  const today = localDate(u.timezone);
  const monday = mondayOf(today);
  const from = addDays(monday, -7 * WEEKS_BACK);
  // с запасом в сутки: граница недели считается по местной дате ниже
  const since = new Date(`${addDays(from, -1)}T00:00:00Z`);

  const localDay = sql<string>`to_char(${expenses.spentAt} at time zone ${u.timezone}, 'YYYY-MM-DD')`;
  const [logged, free] = await Promise.all([
    db.selectDistinct({ day: localDay }).from(expenses).where(and(
      or(eq(expenses.paidBy, u.id), eq(expenses.createdBy, u.id)),
      eq(expenses.status, 'confirmed'),
      gte(expenses.spentAt, since),
    )),
    db.select({ day: noSpendDays.day }).from(noSpendDays).where(and(eq(noSpendDays.userId, u.id), gte(noSpendDays.day, from))),
  ]);
  const loggedSet = new Set(logged.map((r) => r.day));
  const freeSet = new Set(free.map((r) => r.day));
  const state = (day: string): DayState => (loggedSet.has(day) ? 'logged' : freeSet.has(day) ? 'free' : null);

  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    // будущие дни не закрыты, даже если трата записана заранее
    return { date, state: date <= today ? state(date) : null };
  });

  let best = 0;
  for (let w = 1; w <= WEEKS_BACK; w++) {
    const start = addDays(monday, -7 * w);
    let n = 0;
    for (let i = 0; i < 7; i++) if (state(addDays(start, i))) n++;
    best = Math.max(best, n);
  }

  return { today, days, closed: days.filter((d) => d.state).length, best };
}
