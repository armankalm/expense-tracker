import { eq, sql } from 'drizzle-orm';
import { db, type Tx } from '../db/client.js';
import { accountMembers, accounts, categories, expenses, loginTokens, sessions, users } from '../db/schema.js';
import { USER_COLORS } from '../db/seed.js';

export type TelegramFrom = { id: number; first_name: string; last_name?: string; username?: string };
export type UserRow = typeof users.$inferSelect;

/** Номер → E.164 без «+». 8XXXXXXXXXX (KZ/RU) превращается в 7XXXXXXXXXX. null, если не похоже на номер. */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('8')) d = `7${d.slice(1)}`;
  if (d.length === 10 && d.startsWith('7') && !input.trim().startsWith('+')) d = `7${d}`; // 701… без кода страны
  return d.length >= 10 && d.length <= 15 ? d : null;
}

export const formatPhone = (p: string) =>
  p.length === 11 && p.startsWith('7') ? `+7 ${p.slice(1, 4)} ${p.slice(4, 7)}-${p.slice(7, 9)}-${p.slice(9)}` : `+${p}`;

/** Новый пользователь сразу получает личный счёт «Личное», чтобы было куда записывать траты */
async function createUser(tx: Tx, values: Omit<typeof users.$inferInsert, 'color'>) {
  const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(users)) as [{ n: number }];
  const [user] = await tx.insert(users).values({ ...values, color: USER_COLORS[n % USER_COLORS.length]! }).returning();
  const [personal] = await tx.insert(accounts).values({
    name: 'Личное', type: 'personal', icon: 'wallet', color: '#F59E0B', ownerId: user!.id,
  }).returning();
  await tx.insert(accountMembers).values({ accountId: personal!.id, userId: user!.id });
  const [withDefault] = await tx.update(users).set({ defaultAccountId: personal!.id }).where(eq(users.id, user!.id)).returning();
  return withDefault!;
}

/** Находит или создаёт пользователя по Telegram ID, обновляя имя и username */
export async function upsertTelegramUser(from: TelegramFrom) {
  return db.transaction(async (tx) => {
    const profile = { firstName: from.first_name, lastName: from.last_name ?? null, username: from.username ?? null };
    const [existing] = await tx.select().from(users).where(eq(users.telegramId, from.id)).limit(1);
    if (existing) {
      const [updated] = await tx.update(users).set(profile).where(eq(users.id, existing.id)).returning();
      return updated!;
    }
    return createUser(tx, { telegramId: from.id, ...profile });
  });
}

/** Вход по номеру через Gateway, когда такого номера ещё нет: создаём пользователя без Telegram ID */
export const createPhoneUser = (phone: string, firstName: string) =>
  db.transaction((tx) => createUser(tx, { phone, firstName }));

/**
 * Пользователь поделился номером в боте.
 * Если этим номером уже входили через Gateway (отдельная учётка без Telegram ID), сливаем учётки в одну.
 */
export async function linkPhone(tgUser: UserRow, phone: string): Promise<'linked' | 'merged' | 'taken'> {
  return db.transaction(async (tx) => {
    const [other] = await tx.select().from(users).where(eq(users.phone, phone)).limit(1);
    if (!other || other.id === tgUser.id) {
      await tx.update(users).set({ phone }).where(eq(users.id, tgUser.id));
      return 'linked';
    }
    if (other.telegramId !== null) return 'taken';
    await mergeUsers(tx, tgUser, other.id);
    return 'merged';
  });
}

/** Переносит всё из учётки from в into и удаляет from. Telegram ID и профиль берутся из from. */
async function mergeUsers(tx: Tx, from: UserRow, intoId: string) {
  await tx.execute(sql`
    insert into account_members (account_id, user_id, joined_at)
    select account_id, ${intoId}, joined_at from account_members where user_id = ${from.id}
    on conflict do nothing`);
  await tx.delete(accountMembers).where(eq(accountMembers.userId, from.id));
  await tx.update(accounts).set({ ownerId: intoId }).where(eq(accounts.ownerId, from.id));
  await tx.update(expenses).set({ paidBy: intoId }).where(eq(expenses.paidBy, from.id));
  await tx.update(expenses).set({ createdBy: intoId }).where(eq(expenses.createdBy, from.id));
  await tx.update(categories).set({ ownerId: intoId }).where(eq(categories.ownerId, from.id));
  await tx.update(sessions).set({ userId: intoId }).where(eq(sessions.userId, from.id));
  await tx.update(loginTokens).set({ userId: intoId }).where(eq(loginTokens.userId, from.id));
  await tx.delete(users).where(eq(users.id, from.id)); // освобождаем unique telegram_id
  await tx.update(users).set({
    telegramId: from.telegramId, firstName: from.firstName, lastName: from.lastName, username: from.username,
  }).where(eq(users.id, intoId));
}

export const publicUser = (u: UserRow) => ({
  id: u.id, firstName: u.firstName, lastName: u.lastName, username: u.username, color: u.color,
  phone: u.phone ? formatPhone(u.phone) : null,
});
