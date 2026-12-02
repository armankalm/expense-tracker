import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().default('postgres://wallet:wallet@localhost:5432/wallet'),
  MIGRATIONS_DIR: z.string().default('./drizzle'),
  /** Публичный адрес приложения, например https://wallet.example.com */
  APP_URL: z.string().url().default('http://localhost:5173'),
  TELEGRAM_BOT_TOKEN: z.string().min(1, 'Создайте бота у @BotFather и укажите токен'),
  /** Имя бота без «@» (если указали с «@», отрежем) */
  TELEGRAM_BOT_USERNAME: z.string().trim().min(1).transform((v) => v.replace(/^@/, '')),
  /** webhook — в проде; polling — локально, когда у машины нет публичного адреса */
  TELEGRAM_MODE: z.enum(['webhook', 'polling']).default('polling'),
  /** Секрет, который Telegram присылает в заголовке X-Telegram-Bot-Api-Secret-Token */
  TELEGRAM_WEBHOOK_SECRET: z.string().default(''),
  /**
   * Telegram Gateway (gateway.telegram.org): коды на любой номер с Telegram, платно.
   * Без токена код по номеру уходит только через бота — тем, кто уже поделился номером.
   */
  TELEGRAM_GATEWAY_TOKEN: z.string().default(''),
  /** Напоминания от бота: в продакшене включены, в разработке — только REMINDERS=on */
  REMINDERS: z.enum(['on', 'off']).optional(),
  /**
   * Ключи Web Push (VAPID): npx web-push generate-vapid-keys.
   * Без них push-уведомления выключены, всё приходит только в Telegram.
   */
  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  /** Контакт для служб push (Apple требует https:// или mailto:); по умолчанию — APP_URL */
  VAPID_SUBJECT: z.string().default(''),
});

export const env = schema.parse(process.env);
export const isProd = env.NODE_ENV === 'production';

if (env.TELEGRAM_MODE === 'webhook' && env.TELEGRAM_WEBHOOK_SECRET.length < 16) {
  throw new Error('TELEGRAM_WEBHOOK_SECRET должен быть не короче 16 символов в режиме webhook');
}
