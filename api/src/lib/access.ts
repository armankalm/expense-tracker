import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../db/client.js';
import { accountMembers, accounts, categories } from '../db/schema.js';

export async function isMember(accountId: string, userId: string) {
  const [row] = await db.select({ a: accountMembers.accountId }).from(accountMembers)
    .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, userId))).limit(1);
  return !!row;
}

/** Счёт, если пользователь в нём состоит; иначе 404 (не раскрываем, что счёт существует) */
export async function getAccountFor(accountId: string, userId: string) {
  const [row] = await db.select({ account: accounts }).from(accounts)
    .innerJoin(accountMembers, eq(accountMembers.accountId, accounts.id))
    .where(and(eq(accounts.id, accountId), eq(accountMembers.userId, userId))).limit(1);
  if (!row) throw new HTTPException(404, { message: 'Счёт не найден' });
  return row.account;
}

/** Категории, доступные пользователю в данном счёте */
export function visibleCategories(userId: string, accountId: string) {
  return db.select().from(categories)
    .where(and(
      eq(categories.archived, false),
      or(
        isNull(categories.ownerId),
        eq(categories.accountId, accountId),
        and(eq(categories.ownerId, userId), isNull(categories.accountId)),
      ),
    ))
    .orderBy(asc(categories.sort), asc(categories.name));
}

export async function assertCategoryVisible(categoryId: string, userId: string, accountId: string) {
  const list = await visibleCategories(userId, accountId);
  const cat = list.find((c) => c.id === categoryId);
  if (!cat) throw new HTTPException(400, { message: 'Категория недоступна в этом счёте' });
  return cat;
}

export async function otherCategoryId() {
  const [row] = await db.select({ id: categories.id }).from(categories).where(eq(categories.slug, 'other')).limit(1);
  return row!.id;
}
