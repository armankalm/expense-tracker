import { eq, inArray } from 'drizzle-orm';
import webpush from 'web-push';
import { db } from './db/client.js';
import { pushSubscriptions } from './db/schema.js';
import { env } from './env.js';

export const pushEnabled = !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

if (pushEnabled) {
  const subject = env.VAPID_SUBJECT || (env.APP_URL.startsWith('https://') ? env.APP_URL : 'mailto:wallet@example.com');
  webpush.setVapidDetails(subject, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
}

export type PushAction = { action: string; title: string };
/** То, что service worker покажет уведомлением (web/public/push-sw.js) */
export type PushMessage = {
  title: string;
  body: string;
  /** Куда открыть приложение по нажатию */
  url?: string;
  /** Одинаковый tag заменяет прошлое уведомление, а не копит их */
  tag?: string;
  /** Кнопки (Android, Chrome на компьютере); на iPhone не показываются */
  actions?: PushAction[];
  /** Для кнопок: какую трату подтверждать */
  expenseId?: string;
  /** Куда открыть приложение по конкретной кнопке: { goal: '/?goal=…&deposit=1' } */
  actionUrls?: Record<string, string>;
};

/** Шлём на все устройства пользователя. Отписанные (404/410) удаляем. Возвращает, на сколько устройств ушло. */
export async function sendPush(userId: string, msg: PushMessage): Promise<number> {
  if (!pushEnabled) return 0;
  const subs = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  if (!subs.length) return 0;
  const payload = JSON.stringify(msg);
  const gone: string[] = [];
  let ok = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
        TTL: 12 * 3600, urgency: 'high', ...(msg.tag && { topic: msg.tag.replace(/[^\w-]/g, '').slice(0, 32) }),
      });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) gone.push(s.endpoint);
      else console.error('push failed', code ?? e);
    }
  }));
  if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.endpoint, gone));
  return ok;
}

export const hasPush = async (userId: string) =>
  pushEnabled && (await db.select({ e: pushSubscriptions.endpoint }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).limit(1)).length > 0;
