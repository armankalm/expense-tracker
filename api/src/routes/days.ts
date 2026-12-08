import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import { getWeek, isValidTz, markNoSpend, unmarkNoSpend } from '../lib/days.js';
import { type AppEnv, requireUser } from '../lib/session.js';
import { validate } from '../lib/validate.js';

/** Закрытые дни: неделя «X из 7» и отметка «Ничего не покупал(а)» за сегодня */
export const daysRoutes = new Hono<AppEnv>()
  .use(requireUser)
  // tz — пояс телефона: дни считаются по местной дате, а экран «Напоминания» открывают не все
  .get('/', validate('query', z.object({ tz: z.string().max(64).optional() })), async (c) => {
    let me = c.get('user');
    const { tz } = c.req.valid('query');
    if (tz && tz !== me.timezone && isValidTz(tz)) {
      [me] = await db.update(users).set({ timezone: tz }).where(eq(users.id, me.id)).returning() as [typeof me];
    }
    return c.json(await getWeek(me));
  })
  .post('/no-spend', async (c) => {
    const me = c.get('user');
    await markNoSpend(me);
    return c.json(await getWeek(me));
  })
  .delete('/no-spend', async (c) => {
    const me = c.get('user');
    await unmarkNoSpend(me);
    return c.json(await getWeek(me));
  });
