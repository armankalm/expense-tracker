import { HTTPException } from 'hono/http-exception';
import { db } from '../db/client.js';
import { expenses } from '../db/schema.js';
import { assertCategoryVisible, getAccountFor, isMember } from './access.js';

export type NewExpense = {
  id: string;
  accountId: string;
  categoryId: string;
  amount: number;
  note?: string | null;
  paidBy?: string;
  spentAt?: Date;
  source?: (typeof expenses.$inferInsert)['source'];
};

/** Создаёт трату с проверкой прав. Повтор с тем же id ничего не меняет и возвращает существующую запись. */
export async function createExpense(userId: string, input: NewExpense) {
  await getAccountFor(input.accountId, userId);
  await assertCategoryVisible(input.categoryId, userId, input.accountId);
  const paidBy = input.paidBy ?? userId;
  if (paidBy !== userId && !(await isMember(input.accountId, paidBy))) {
    throw new HTTPException(400, { message: 'Плательщик не состоит в счёте' });
  }
  const [row] = await db.insert(expenses).values({
    id: input.id,
    accountId: input.accountId,
    categoryId: input.categoryId,
    amount: input.amount,
    note: input.note ?? null,
    paidBy,
    createdBy: userId,
    spentAt: input.spentAt ?? new Date(),
    source: input.source ?? 'manual',
  }).onConflictDoNothing({ target: expenses.id }).returning();
  if (row) return row;
  const existing = await db.query.expenses.findFirst({ where: (e, { eq }) => eq(e.id, input.id) });
  if (!existing || existing.createdBy !== userId) throw new HTTPException(409, { message: 'Конфликт id траты' });
  return existing;
}
