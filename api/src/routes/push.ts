import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client.js';
import { pushSubscriptions } from '../db/schema.js';
import { env } from '../env.js';
import { type AppEnv, requireUser } from '../lib/session.js';
import { validate } from '../lib/validate.js';
import { pushEnabled, sendPush } from '../push.js';

const endpoint = z.url().max(1000).refine((u) => u.startsWith('https://'), 'Нужен https');

/** Подписка устройства на push-уведомления */
export const pushRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get('/', async (c) => {
    const n = await db.$count(pushSubscriptions, eq(pushSubscriptions.userId, c.get('user').id));
    return c.json({ publicKey: pushEnabled ? env.VAPID_PUBLIC_KEY : null, devices: n });
  })
  .post('/subscribe', validate('json', z.object({
    endpoint,
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  })), async (c) => {
    const { endpoint: ep, keys } = c.req.valid('json');
    const userId = c.get('user').id;
    const userAgent = c.req.header('user-agent')?.slice(0, 300) ?? null;
    // тот же браузер под другим аккаунтом — подписка переходит к нему
    await db.insert(pushSubscriptions).values({ endpoint: ep, userId, p256dh: keys.p256dh, auth: keys.auth, userAgent })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: keys.p256dh, auth: keys.auth, userAgent } });
    return c.json({ ok: true });
  })
  .post('/unsubscribe', validate('json', z.object({ endpoint })), async (c) => {
    await db.delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.endpoint, c.req.valid('json').endpoint), eq(pushSubscriptions.userId, c.get('user').id)));
    return c.json({ ok: true });
  })
  .post('/test', async (c) => {
    const sent = await sendPush(c.get('user').id, {
      title: 'Push работает', body: 'Так будут выглядеть уведомления об оплатах и напоминания.', url: '/', tag: 'test',
    });
    return c.json({ sent });
  });
