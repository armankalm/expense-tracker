import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { db } from '../db/client.js';
import { accountMembers, accounts, expenses, users } from '../db/schema.js';
import { env } from '../env.js';
import { getAccountFor } from '../lib/access.js';
import { validate } from '../lib/validate.js';
import { type AppEnv, randomToken, requireUser } from '../lib/session.js';

const accountInput = z.object({
  name: z.string().trim().min(1).max(60),
  type: z.enum(['shared', 'personal']),
  icon: z.string().max(30).default('users'),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#3B82F6'),
  currency: z.string().length(3).default('KZT'),
  budget: z.number().int().min(0).default(0),
});

const range = z.object({ from: z.coerce.date(), to: z.coerce.date() });

const inviteUrl = (code: string | null) => (code ? `${env.APP_URL}/join/${code}` : null);

export const accountsRoutes = new Hono<AppEnv>()
  .use(requireUser)
  /** Мои счета с участниками и суммой трат за период (from..to — границы месяца в часовом поясе клиента) */
  .get('/', validate('query', range), async (c) => {
    const me = c.get('user');
    const { from, to } = c.req.valid('query');
    const mine = await db.select({ account: accounts }).from(accounts)
      .innerJoin(accountMembers, eq(accountMembers.accountId, accounts.id))
      .where(eq(accountMembers.userId, me.id))
      .orderBy(accounts.type, accounts.createdAt);
    const ids = mine.map((r) => r.account.id);
    if (!ids.length) return c.json({ accounts: [] });

    const members = await db.select({
      accountId: accountMembers.accountId, id: users.id, firstName: users.firstName, color: users.color,
    }).from(accountMembers).innerJoin(users, eq(users.id, accountMembers.userId))
      .where(inArray(accountMembers.accountId, ids)).orderBy(accountMembers.joinedAt);

    const totals = await db.select({ accountId: expenses.accountId, spent: sql<number>`coalesce(sum(${expenses.amount}),0)::float8` })
      .from(expenses)
      .where(and(inArray(expenses.accountId, ids), eq(expenses.status, 'confirmed'), gte(expenses.spentAt, from), lt(expenses.spentAt, to)))
      .groupBy(expenses.accountId);

    return c.json({
      accounts: mine.map(({ account: a }) => ({
        ...a,
        inviteCode: undefined,
        inviteUrl: a.ownerId === me.id ? inviteUrl(a.inviteCode) : null,
        isOwner: a.ownerId === me.id,
        members: members.filter((m) => m.accountId === a.id).map(({ accountId: _, ...m }) => m),
        spent: totals.find((t) => t.accountId === a.id)?.spent ?? 0,
      })),
    });
  })
  .post('/', validate('json', accountInput), async (c) => {
    const me = c.get('user');
    const input = c.req.valid('json');
    const account = await db.transaction(async (tx) => {
      const [a] = await tx.insert(accounts).values({
        ...input, ownerId: me.id, inviteCode: input.type === 'shared' ? randomToken(12) : null,
      }).returning();
      await tx.insert(accountMembers).values({ accountId: a!.id, userId: me.id });
      return a!;
    });
    return c.json({ account: { ...account, inviteCode: undefined, inviteUrl: inviteUrl(account.inviteCode) } }, 201);
  })
  .patch('/:id', validate('json', accountInput.omit({ type: true }).partial()), async (c) => {
    const me = c.get('user');
    const account = await getAccountFor(c.req.param('id'), me.id);
    if (account.ownerId !== me.id) throw new HTTPException(403, { message: 'Менять счёт может только владелец' });
    const [updated] = await db.update(accounts).set(c.req.valid('json')).where(eq(accounts.id, account.id)).returning();
    return c.json({ account: { ...updated, inviteCode: undefined } });
  })
  /** Новая ссылка-приглашение; старая перестаёт работать */
  .post('/:id/invite', async (c) => {
    const me = c.get('user');
    const account = await getAccountFor(c.req.param('id'), me.id);
    if (account.ownerId !== me.id || account.type !== 'shared') throw new HTTPException(403, { message: 'Нельзя пригласить в этот счёт' });
    const code = randomToken(12);
    await db.update(accounts).set({ inviteCode: code }).where(eq(accounts.id, account.id));
    return c.json({ inviteUrl: inviteUrl(code) });
  })
  .delete('/:id/members/me', async (c) => {
    const me = c.get('user');
    const account = await getAccountFor(c.req.param('id'), me.id);
    if (account.ownerId === me.id) throw new HTTPException(400, { message: 'Владелец не может выйти из счёта' });
    await db.delete(accountMembers).where(and(eq(accountMembers.accountId, account.id), eq(accountMembers.userId, me.id)));
    return c.json({ ok: true });
  });

/** Приглашения: просмотр и вступление по коду из ссылки /join/<code> */
export const invitesRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get('/:code', async (c) => {
    const [a] = await db.select({ id: accounts.id, name: accounts.name, icon: accounts.icon, color: accounts.color })
      .from(accounts).where(eq(accounts.inviteCode, c.req.param('code'))).limit(1);
    if (!a) throw new HTTPException(404, { message: 'Приглашение недействительно' });
    const members = await db.select({ firstName: users.firstName, color: users.color }).from(accountMembers)
      .innerJoin(users, eq(users.id, accountMembers.userId)).where(eq(accountMembers.accountId, a.id));
    return c.json({ account: a, members });
  })
  .post('/:code/join', async (c) => {
    const me = c.get('user');
    const [a] = await db.select({ id: accounts.id }).from(accounts)
      .where(and(eq(accounts.inviteCode, c.req.param('code')), eq(accounts.type, 'shared'))).limit(1);
    if (!a) throw new HTTPException(404, { message: 'Приглашение недействительно' });
    await db.insert(accountMembers).values({ accountId: a.id, userId: me.id }).onConflictDoNothing();
    return c.json({ accountId: a.id });
  });
