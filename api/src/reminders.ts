import { and, desc, eq, exists, gte, isNotNull, or, sql } from 'drizzle-orm';
import { db } from './db/client.js';
import { accounts, categories, expenses, pushSubscriptions, REMINDER_DEFAULTS, type ReminderSettings, users } from './db/schema.js';
import { weeklyDigest } from './digest.js';
import { noSpendToday } from './lib/days.js';
import { nearestGoal, weeklyPlan } from './lib/goals.js';
import { fmtMoney } from './lib/parse.js';
import { type PushMessage, sendPush } from './push.js';
import { appButton, send, wantsTelegram } from './telegram.js';

type UserRow = typeof users.$inferSelect;
export const reminderSettings = (u: UserRow): Required<ReminderSettings> => ({ ...REMINDER_DEFAULTS, ...u.reminders });

/** Местные час, минута и дата пользователя */
function localTime(tz: string, d = new Date()) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  } catch {
    return localTime('Asia/Almaty', d);
  }
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  // 0 — понедельник
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return { hour: Number(get('hour')), minute: Number(get('minute')), date, weekday };
}

/** Начало сегодняшнего дня в часовом поясе пользователя (UTC-момент) */
function startOfLocalDay(tz: string) {
  const now = new Date();
  const { hour, minute } = localTime(tz, now);
  return new Date(now.getTime() - (hour * 60 + minute) * 60_000 - now.getSeconds() * 1000 - now.getMilliseconds());
}

const isQuiet = (s: Required<ReminderSettings>, hour: number) => s.quiet && (hour >= 22 || hour < 9);

/**
 * Быстрые кнопки «Кофе 1 200»: два самых частых сочетания «категория + сумма» за 60 дней
 * в счёте по умолчанию. Если истории нет — без кнопок, только подсказка ответить текстом.
 */
async function quickButtons(u: UserRow) {
  if (!u.defaultAccountId) return [];
  const rows = await db.select({
    categoryId: expenses.categoryId, amount: expenses.amount, name: categories.name, n: sql<number>`count(*)::int`,
  }).from(expenses).innerJoin(categories, eq(categories.id, expenses.categoryId))
    .where(and(
      eq(expenses.paidBy, u.id), eq(expenses.accountId, u.defaultAccountId), eq(expenses.status, 'confirmed'),
      gte(expenses.spentAt, new Date(Date.now() - 60 * 864e5)),
    ))
    .groupBy(expenses.categoryId, expenses.amount, categories.name)
    .orderBy(desc(sql`count(*)`)).limit(2);
  const [acc] = await db.select({ currency: accounts.currency }).from(accounts).where(eq(accounts.id, u.defaultAccountId));
  return rows.map((r) => ({ text: `${r.name} ${fmtMoney(r.amount, acc?.currency)}`, callback_data: `q:${r.categoryId}:${r.amount}` }));
}

/** Push на подписанные устройства; бот — если Telegram не выключен или push не дошёл ни до одного устройства */
async function deliver(u: UserRow, push: PushMessage, telegram: () => Promise<unknown>) {
  const pushed = await sendPush(u.id, push).catch(() => 0);
  if (u.telegramId && (pushed === 0 || wantsTelegram(u))) await telegram();
}

/**
 * text — одна или несколько строк; последняя строка — вопрос, она же заголовок push.
 * goalButton — в боте кнопка «Не купил — в цель» (открывает приложение со шторкой «Не купил»).
 */
async function sendPrompt(u: UserRow, text: string, goalButton = false) {
  const lines = text.split('\n');
  await deliver(u, {
    title: lines.at(-1)!,
    body: lines.length > 1 ? lines.slice(0, -1).join(' ') : 'Нажмите, чтобы записать трату',
    url: '/?add=1', tag: 'reminder',
    actions: [{ action: 'open', title: 'Записать' }, { action: 'nospend', title: 'Ничего не покупал(а)' }],
  }, async () => {
    const quick = await quickButtons(u);
    const skipButton = appButton('Не купил — в цель', '/?skip=1');
    await send(u.telegramId!, `${text}\n\nНажмите кнопку или ответьте сообщением, например: <code>такси 2500</code>`, {
      inline_keyboard: [
        ...(quick.length ? [quick] : []),
        [{ text: 'Ничего не покупал(а)', callback_data: 'n:' }],
        ...(goalButton && skipButton ? [[skipButton]] : []),
      ],
    });
  });
  await db.update(users).set({ lastReminderAt: new Date() }).where(eq(users.id, u.id));
}

const esc = (t: string) => t.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!);

/**
 * Итоги прошлой недели и взнос в цели по плану — одним сообщением в понедельник, без отдельного уведомления.
 * false — прислать нечего (трат не было и взносов по плану нет). orCurrent — если прошлая неделя пуста, прислать текущую.
 */
export async function sendDigest(u: UserRow, orCurrent = false) {
  const d = (await weeklyDigest(u)) ?? (orCurrent ? await weeklyDigest(u, true) : null);
  const plan = (await weeklyPlan(u)).slice(0, 2);
  if (!d && !plan.length) return false;

  const goalLine = plan.length
    ? `По плану в ${plan.map((g) => `«${g.name}» — ${fmtMoney(g.weekly!, g.currency)}`).join(', в ')}. Отметьте, когда отложите.`
    : '';
  const goalUrl = plan[0] ? `/?goal=${plan[0].id}&deposit=1` : undefined;
  const push: PushMessage = d
    ? {
      title: plan.length ? `${d.title} · взнос в цели` : d.title,
      body: plan.length ? `${d.body.replace(/\s*Нажмите, чтобы посмотреть итоги\.$/, '')} ${goalLine}` : d.body,
      url: d.url, tag: 'digest',
    }
    : { title: 'Взнос в цели на эту неделю', body: goalLine, url: goalUrl, tag: 'digest' };
  if (goalUrl) {
    push.actions = [{ action: 'goal', title: 'Отметить взнос' }, ...(d ? [{ action: 'open', title: 'Итоги недели' }] : [])];
    push.actionUrls = { goal: goalUrl };
  }
  const text = [d?.text, goalLine && esc(goalLine)].filter(Boolean).join('\n\n');
  const buttons = [d ? appButton('Открыть итоги', d.url) : null, goalUrl ? appButton('Отметить взнос', goalUrl) : null]
    .filter((b): b is NonNullable<typeof b> => b !== null);
  await deliver(u, push, () => send(u.telegramId!, text, buttons.length ? { inline_keyboard: [buttons] } : undefined));
  return true;
}

const lastExpenseAt = async (userId: string) => {
  const [row] = await db.select({ at: sql<Date | null>`max(${expenses.createdAt})` }).from(expenses).where(eq(expenses.createdBy, userId));
  return row?.at ? new Date(row.at) : null;
};

const sent = new Set<string>();
const sentToday = (userId: string, date: string) => [...sent].filter((k) => k.startsWith(`${userId}:prompt:${date}`)).length;

async function tickUser(u: UserRow) {
  const s = reminderSettings(u);
  const { hour, minute, date, weekday } = localTime(u.timezone);
  const key = (kind: string) => `${u.id}:${kind}:${date}:${hour}:${kind === 'prompt' ? minute : ''}`;
  const once = async (kind: string, fn: () => Promise<void>) => {
    const k = key(kind);
    if (sent.has(k)) return;
    sent.add(k);
    await fn();
  };

  // Понедельник 10:00 — итоги прошлой недели (не зависят от режима напоминаний)
  if (s.digest && weekday === 0 && hour === 10 && minute === 0) {
    await once('digest', async () => { await sendDigest(u); });
    return;
  }
  if (s.mode === 'off' && !s.evening) return;

  // Вечер: итог дня (режим «Вечерний итог») или напоминание о неразобранных входящих
  if (hour === 21 && minute === 0 && (s.mode === 'evening' || s.evening)) {
    await once('evening', async () => {
      const [inbox] = await db.select({ n: sql<number>`count(*)::int` }).from(expenses)
        .where(and(eq(expenses.createdBy, u.id), eq(expenses.status, 'inbox')));
      const lines: string[] = [];
      // день уже закрыт «Ничего не покупал(а)» — итог дня не спрашиваем, о входящих всё равно напомним
      const dayClosed = s.mode === 'evening' && await noSpendToday(u);
      if (s.mode === 'evening' && !dayClosed) {
        const [today] = await db.select({ sum: sql<number>`coalesce(sum(${expenses.amount}),0)::float8`, n: sql<number>`count(*)::int` })
          .from(expenses).where(and(eq(expenses.paidBy, u.id), eq(expenses.status, 'confirmed'), gte(expenses.spentAt, startOfLocalDay(u.timezone))));
        lines.push(`Итог дня: ${today!.n ? `${today!.n} трат на ${fmtMoney(today!.sum)}` : 'трат не записано'}.`);
      }
      if (inbox!.n) lines.push(`Во «Входящих» ждут разбора: ${inbox!.n}.`);
      if (!lines.length) return;
      if (s.mode === 'evening' && !dayClosed) {
        // напоминание с названием цели работает лучше общего «что-то забыли?» (Karlan и др.)
        const goal = await nearestGoal(u);
        const ask = goal ? `Закройте день — до «${goal.name}» ${fmtMoney(goal.target - goal.saved, goal.currency)}` : 'Что-то забыли записать?';
        return sendPrompt(u, `${lines.join('\n')}\n${ask}`, !!goal);
      }
      const open = appButton('Разобрать', '/?inbox=1');
      await deliver(u, { title: 'Входящие ждут разбора', body: lines.join(' '), url: '/?inbox=1', tag: 'evening' },
        () => send(u.telegramId!, lines.join('\n'), open ? { inline_keyboard: [[open]] } : undefined));
    });
    return;
  }

  if (isQuiet(s, hour) || hour < 9 || hour > 21) return;
  const last = await lastExpenseAt(u.id);
  const since = (d: Date | null) => (d ? Date.now() - d.getTime() : Infinity);

  if (s.mode === 'hourly' && minute === 0) {
    if (s.skip && since(last) < 3600_000) return;
    if (await noSpendToday(u)) return;
    await once('prompt', () => sendPrompt(u, 'Были траты за последний час?'));
  }

  // Умные: 3+ часа без трат в обычное для трат время, не чаще раза в 3 часа и не больше 3 в день
  if (s.mode === 'smart' && minute % 15 === 0 && hour >= 10) {
    if (since(last) < 3 * 3600_000 || since(u.lastReminderAt) < 3 * 3600_000) return;
    if (sentToday(u.id, date) >= 3) return;
    if (await noSpendToday(u)) return;
    await once('prompt', () => sendPrompt(u, 'Несколько часов без трат — что-то покупали?'));
  }
}

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    // те, кому есть куда писать: бот или устройство, подписанное на push
    const list = await db.select().from(users).where(or(
      isNotNull(users.telegramId),
      exists(db.select({ x: sql`1` }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, users.id))),
    ));
    for (const u of list) await tickUser(u).catch((e) => console.error('reminder failed', u.id, e));
    if (sent.size > 50_000) sent.clear();
  } finally {
    running = false;
  }
}

/** Проверяем раз в минуту, в начале минуты */
export function startReminders() {
  const schedule = () => setTimeout(() => { void tick(); schedule(); }, 60_000 - (Date.now() % 60_000) + 500);
  schedule();
  console.log('reminders: scheduler started');
}
