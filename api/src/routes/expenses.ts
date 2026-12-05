import { and, desc, eq, gte, lt } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../db/client.js';
import { expenses } from '../db/schema.js';
import { assertCategoryVisible, getAccountFor, isMember } from '../lib/access.js';
import { createExpense } from '../lib/expenses.js';
import { notifyFamily } from '../telegram.js';
import { validate } from '../lib/validate.js';
import { type AppEnv, requireUser } from '../lib/session.js';

const expenseInput = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  categoryId: z.uuid(),
  amount: z.number().int().positive().max(1e12),
  note: z.string().trim().max(200).nullish(),
  paidBy: z.uuid().optional(),
  spentAt: z.coerce.date().optional(),
  source: z.enum(['manual', 'qr']).default('manual'),
});

async function ownExpense(id: string, userId: string) {
  const row = await db.query.expenses.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  // Входящие (автотраты) до подтверждения видит и меняет только тот, кто платил
  if (!row || (row.status === 'inbox' && row.createdBy !== userId) || !(await isMember(row.accountId, userId))) throw new HTTPException(404, { message: 'Трата не найдена' });
  return row;
}

export const expensesRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get('/', validate('query', z.object({
    accountId: z.uuid(), from: z.coerce.date(), to: z.coerce.date(),
    // отчёт по одной категории / одному участнику
    categoryId: z.uuid().optional(), paidBy: z.uuid().optional(),
  })), async (c) => {
    const me = c.get('user');
    const { accountId, from, to, categoryId, paidBy } = c.req.valid('query');
    await getAccountFor(accountId, me.id);
    const rows = await db.select().from(expenses)
      .where(and(
        eq(expenses.accountId, accountId), eq(expenses.status, 'confirmed'), gte(expenses.spentAt, from), lt(expenses.spentAt, to),
        categoryId ? eq(expenses.categoryId, categoryId) : undefined,
        paidBy ? eq(expenses.paidBy, paidBy) : undefined,
      ))
      .orderBy(desc(expenses.spentAt))
      .limit(2000);
    return c.json({ expenses: rows });
  })
  .post('/', validate('json', expenseInput), async (c) => {
    const expense = await createExpense(c.get('user').id, c.req.valid('json'));
    // Повтор из офлайн-очереди возвращает существующую запись — уведомлять второй раз не нужно
    if (Date.now() - new Date(expense.createdAt).getTime() < 10_000) void notifyFamily(expense).catch(() => {});
    return c.json({ expense }, 201);
  })
  .patch('/:id', validate('json', expenseInput.omit({ id: true, source: true }).partial()), async (c) => {
    const me = c.get('user');
    const row = await ownExpense(c.req.param('id'), me.id);
    const patch = c.req.valid('json');
    const accountId = patch.accountId ?? row.accountId;
    if (patch.accountId) await getAccountFor(patch.accountId, me.id);
    if (patch.categoryId || patch.accountId) await assertCategoryVisible(patch.categoryId ?? row.categoryId, me.id, accountId);
    if (patch.paidBy && !(await isMember(accountId, patch.paidBy))) throw new HTTPException(400, { message: 'Плательщик не состоит в счёте' });
    const [updated] = await db.update(expenses).set(patch).where(eq(expenses.id, row.id)).returning();
    return c.json({ expense: updated });
  })
  .delete('/:id', async (c) => {
    const row = await ownExpense(c.req.param('id'), c.get('user').id);
    await db.delete(expenses).where(eq(expenses.id, row.id));
    return c.json({ ok: true, expense: row });
  });
