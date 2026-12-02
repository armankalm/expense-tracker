import { and, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../db/client.js';
import { accountMembers, categories, expenses } from '../db/schema.js';
import { getAccountFor, otherCategoryId, visibleCategories } from '../lib/access.js';
import { validate } from '../lib/validate.js';
import { type AppEnv, requireUser } from '../lib/session.js';

const categoryInput = z.object({
  name: z.string().trim().min(1).max(40),
  icon: z.string().max(30).default('tag'),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#64748B'),
  /** null — «во всех моих счетах», иначе — только в этом счёте */
  accountId: z.uuid().nullable().default(null),
  keywords: z.array(z.string().trim().toLowerCase().min(2).max(30)).max(20).optional(),
});

async function editableCategory(id: string, userId: string) {
  const cat = await db.query.categories.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  if (!cat || !cat.ownerId) throw new HTTPException(404, { message: 'Категория не найдена' });
  // Свою категорию правит автор; категорию счёта — любой его участник
  if (cat.accountId) await getAccountFor(cat.accountId, userId);
  else if (cat.ownerId !== userId) throw new HTTPException(404, { message: 'Категория не найдена' });
  return cat;
}

export const categoriesRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get('/', validate('query', z.object({ accountId: z.uuid() })), async (c) => {
    const me = c.get('user');
    const { accountId } = c.req.valid('query');
    await getAccountFor(accountId, me.id);
    const list = await visibleCategories(me.id, accountId);
    // Сколько трат в каждой категории во всех моих счетах — для экрана «Категории»
    const myAccounts = db.select({ id: accountMembers.accountId }).from(accountMembers).where(eq(accountMembers.userId, me.id));
    const usage = list.length ? await db.select({ id: expenses.categoryId, n: sql<number>`count(*)::int` }).from(expenses)
      .where(and(inArray(expenses.categoryId, list.map((x) => x.id)), inArray(expenses.accountId, myAccounts), eq(expenses.status, 'confirmed')))
      .groupBy(expenses.categoryId) : [];
    return c.json({ categories: list.map((x) => ({ ...x, usage: usage.find((u) => u.id === x.id)?.n ?? 0 })) });
  })
  .post('/', validate('json', categoryInput), async (c) => {
    const me = c.get('user');
    const input = c.req.valid('json');
    if (input.accountId) await getAccountFor(input.accountId, me.id);
    // Новая категория встаёт в начало списка: её скорее всего сейчас и выберут
    const [cat] = await db.insert(categories).values({
      ...input, keywords: input.keywords ?? [input.name.toLowerCase()], ownerId: me.id, sort: 0,
    }).returning();
    return c.json({ category: cat }, 201);
  })
  .patch('/:id', validate('json', categoryInput.omit({ accountId: true }).partial()), async (c) => {
    const cat = await editableCategory(c.req.param('id'), c.get('user').id);
    const [updated] = await db.update(categories).set(c.req.valid('json')).where(eq(categories.id, cat.id)).returning();
    return c.json({ category: updated });
  })
  /** Удаление: траты переносятся в «Другое» */
  .delete('/:id', async (c) => {
    const cat = await editableCategory(c.req.param('id'), c.get('user').id);
    const other = await otherCategoryId();
    const moved = await db.transaction(async (tx) => {
      const rows = await tx.update(expenses).set({ categoryId: other }).where(eq(expenses.categoryId, cat.id)).returning({ id: expenses.id });
      await tx.delete(categories).where(eq(categories.id, cat.id));
      return rows.length;
    });
    return c.json({ ok: true, movedExpenses: moved });
  });
