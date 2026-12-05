import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import { env } from '../env.js';
import { type AppEnv, requireUser } from '../lib/session.js';
import { validate } from '../lib/validate.js';
import { pushEnabled } from '../push.js';
import { reminderSettings, sendDigest } from '../reminders.js';

const validTz = (tz: string) => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};

export const settingsRoutes = new Hono<AppEnv>()
  .use(requireUser)
  /** Уведомления приходят push-ом на подписанные устройства и/или от бота — приложению нужно знать, что доступно */
  .get('/reminders', (c) => {
    const me = c.get('user');
    return c.json({
      settings: reminderSettings(me),
      timezone: me.timezone,
      hasTelegram: me.telegramId !== null,
      pushEnabled,
      botUrl: `https://t.me/${env.TELEGRAM_BOT_USERNAME}`,
    });
  })
  .put('/reminders', validate('json', z.object({
    mode: z.enum(['smart', 'hourly', 'evening', 'off']).optional(),
    autoBank: z.boolean().optional(),
    quiet: z.boolean().optional(),
    skip: z.boolean().optional(),
    evening: z.boolean().optional(),
    family: z.boolean().optional(),
    telegram: z.boolean().optional(),
    digest: z.boolean().optional(),
    timezone: z.string().max(64).refine(validTz, 'Неизвестный часовой пояс').optional(),
  })), async (c) => {
    const me = c.get('user');
    const { timezone, ...patch } = c.req.valid('json');
    const [u] = await db.update(users)
      .set({ reminders: { ...me.reminders, ...patch }, ...(timezone && { timezone }) })
      .where(eq(users.id, me.id)).returning();
    return c.json({ settings: reminderSettings(u!), timezone: u!.timezone });
  })
  /** «Прислать итоги недели сейчас» — посмотреть, как выглядит */
  .post('/digest/test', async (c) => {
    const sent = await sendDigest(c.get('user'), true);
    return c.json({ sent });
  });
