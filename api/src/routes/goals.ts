import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../db/client.js';
import { categories, expenses, goalEntries, goals } from '../db/schema.js';
import { getAccountFor } from '../lib/access.js';
import { crossedMilestone, cushionHint, getGoal, goalHistory, listGoals, syncAchieved } from '../lib/goals.js';
import { type AppEnv, requireUser } from '../lib/session.js';
import { validate } from '../lib/validate.js';

const money = z.number().int().positive().max(1e12);
const goalInput = z.object({
  name: z.string().trim().min(1, 'Введите название цели').max(40),
  icon: z.string().max(30),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  target: money,
  deadline: z.iso.date().nullish(),
  location: z.string().trim().max(40).nullish(),
  /** Депозит: % годовых (null — без процентов), капитализация, реинвестирование, налог */
  rate: z.number().min(0).max(100).nullish(),
  capitalization: z.enum(['daily', 'monthly', 'quarterly', 'yearly']).optional(),
  reinvest: z.boolean().optional(),
  taxPct: z.number().min(0).max(100).optional(),
});

export const goalsRoutes = new Hono<AppEnv>()
  .use(requireUser)
  /** Все цели во всех моих счетах */
  .get('/', async (c) => c.json({ goals: await listGoals(c.get('user')) }))
  /**
   * Подсказки для счёта: частые траты (для «Не купил» — одно касание) и сумма подушки из реальных трат.
   * Пресеты — по моим тратам: что покупаю я, а не вся семья.
   */
  .get('/hints', validate('query', z.object({ accountId: z.uuid() })), async (c) => {
    const me = c.get('user');
    const { accountId } = c.req.valid('query');
    await getAccountFor(accountId, me.id);
    const presets = await db.select({
      categoryId: expenses.categoryId, amount: expenses.amount,
      name: categories.name, icon: categories.icon, color: categories.color, n: sql<number>`count(*)::int`,
    }).from(expenses).innerJoin(categories, eq(categories.id, expenses.categoryId))
      .where(and(
        eq(expenses.accountId, accountId), eq(expenses.paidBy, me.id), eq(expenses.status, 'confirmed'),
        gte(expenses.spentAt, new Date(Date.now() - 60 * 864e5)),
      ))
      .groupBy(expenses.categoryId, expenses.amount, categories.name, categories.icon, categories.color)
      // разовая крупная покупка — не пресет: только то, что повторялось
      .having(sql`count(*) >= 2`)
      .orderBy(desc(sql`count(*)`)).limit(4);
    return c.json({ presets: presets.map(({ n: _, ...p }) => p), cushion: await cushionHint(accountId) });
  })
  .get('/:id', async (c) => {
    const goal = await getGoal(c.get('user'), c.req.param('id'));
    return c.json({ goal, entries: await goalHistory(goal.id) });
  })
  /** Новая цель: общая в общем счёте, личная в личном. start — уже накопленное, цель начинается не с нуля */
  .post('/', validate('json', goalInput.extend({ accountId: z.uuid(), start: z.number().int().min(0).max(1e12).optional() })), async (c) => {
    const me = c.get('user');
    const { accountId, start, ...data } = c.req.valid('json');
    await getAccountFor(accountId, me.id);
    const [row] = await db.insert(goals).values({ ...data, accountId, createdBy: me.id }).returning();
    if (start) await db.insert(goalEntries).values({ id: randomUUID(), goalId: row!.id, userId: me.id, kind: 'start', amount: start });
    const goal = await syncAchieved(await getGoal(me, row!.id));
    return c.json({ goal }, 201);
  })
  .patch('/:id', validate('json', goalInput.partial()), async (c) => {
    const me = c.get('user');
    const goal = await getGoal(me, c.req.param('id'));
    await db.update(goals).set(c.req.valid('json')).where(eq(goals.id, goal.id));
    const updated = await syncAchieved(await getGoal(me, goal.id));
    return c.json({ goal: updated });
  })
  .delete('/:id', async (c) => {
    const goal = await getGoal(c.get('user'), c.req.param('id'));
    await db.delete(goals).where(eq(goals.id, goal.id));
    return c.json({ ok: true });
  })
  /**
   * Взнос или «Не купил». Возвращает цель и пройденную веху (25/50/75/100), чтобы показать её.
   * id задаёт клиент: повтор того же запроса ничего не добавляет.
   */
  .post('/:id/entries', validate('json', z.object({ id: z.uuid(), kind: z.enum(['deposit', 'skip', 'interest']), amount: money })), async (c) => {
    const me = c.get('user');
    const before = await getGoal(me, c.req.param('id'));
    const { id, kind, amount } = c.req.valid('json');
    const [added] = await db.insert(goalEntries).values({ id, goalId: before.id, userId: me.id, kind, amount }).onConflictDoNothing().returning();
    const goal = await syncAchieved(await getGoal(me, before.id));
    return c.json({ goal, milestone: added ? crossedMilestone(goal.target, before.saved, goal.saved) : null }, 201);
  })
  /** Отменить свою запись («Отменить» в тосте) */
  .delete('/:id/entries/:entryId', async (c) => {
    const me = c.get('user');
    const goal = await getGoal(me, c.req.param('id'));
    const [row] = await db.delete(goalEntries)
      .where(and(eq(goalEntries.id, c.req.param('entryId')), eq(goalEntries.goalId, goal.id), eq(goalEntries.userId, me.id)))
      .returning();
    if (!row) throw new HTTPException(404, { message: 'Запись не найдена' });
    const updated = await syncAchieved(await getGoal(me, goal.id));
    return c.json({ goal: updated });
  });
