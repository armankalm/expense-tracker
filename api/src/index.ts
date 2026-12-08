import { timingSafeEqual } from 'node:crypto';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { prepareDb } from './db/client.js';
import { env, isProd } from './env.js';
import { accountsRoutes, invitesRoutes } from './routes/accounts.js';
import { auth } from './routes/auth.js';
import { categoriesRoutes } from './routes/categories.js';
import { daysRoutes } from './routes/days.js';
import { goalsRoutes } from './routes/goals.js';
import { hookReceiver, hookSettings, inboxRoutes } from './routes/hooks.js';
import { expensesRoutes } from './routes/expenses.js';
import { startReminders } from './reminders.js';
import { pushRoutes } from './routes/push.js';
import { settingsRoutes } from './routes/settings.js';
import { handleUpdate, startBot, type Update } from './telegram.js';

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const app = new Hono()
  .basePath('/api')
  // Токен из ссылки Apple Pay / Android не должен попадать в логи
  .use(logger((msg, ...rest) => console.log(msg.replace(/(\/hooks\/(?:applepay|android)\/)[\w-]{8,}/, '$1***'), ...rest)))
  .get('/health', (c) => c.json({ ok: true }))
  .route('/auth', auth)
  .route('/accounts', accountsRoutes)
  .route('/invites', invitesRoutes)
  .route('/categories', categoriesRoutes)
  .route('/expenses', expensesRoutes)
  .route('/inbox', inboxRoutes)
  .route('/hooks', hookReceiver)
  .route('/settings/hooks', hookSettings)
  .route('/settings', settingsRoutes)
  .route('/push', pushRoutes)
  .route('/days', daysRoutes)
  .route('/goals', goalsRoutes)
  .post('/telegram/webhook', async (c) => {
    const secret = c.req.header('x-telegram-bot-api-secret-token') ?? '';
    if (env.TELEGRAM_MODE !== 'webhook' || !safeEqual(secret, env.TELEGRAM_WEBHOOK_SECRET)) return c.body(null, 403);
    // Отвечаем Telegram сразу, обработку делаем после: иначе он повторит запрос
    const update = await c.req.json<Update>();
    void handleUpdate(update);
    return c.body(null, 200);
  });

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'Внутренняя ошибка' }, 500);
});

export type AppType = typeof app;

await prepareDb();
serve({ fetch: app.fetch, port: env.PORT }, (info) => console.log(`api: http://localhost:${info.port}`));
// Ошибка Telegram (неверный токен, нет сети) не должна ронять API
startBot().catch((err) => console.error('telegram: bot failed to start', err));
if (env.REMINDERS === 'on' || (isProd && env.REMINDERS !== 'off')) startReminders();
