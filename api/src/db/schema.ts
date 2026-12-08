import { sql } from 'drizzle-orm';
import {
  bigint, boolean, date, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const ts = () => timestamp({ withTimezone: true });

export type ReminderMode = 'smart' | 'hourly' | 'evening' | 'off';
export type ReminderSettings = Partial<{
  mode: ReminderMode;
  /** Сообщение от бота с кнопками после оплаты Apple Pay / Google Pay */
  autoBank: boolean;
  /** Тихие часы 22:00–09:00 */
  quiet: boolean;
  /** Не напоминать час после последней траты */
  skip: boolean;
  /** В 21:00 — если остались неразобранные входящие */
  evening: boolean;
  /** Сообщать о тратах других участников общих счетов */
  family: boolean;
  /** Дублировать уведомления в Telegram (push на телефон приходит, если устройство подписано) */
  telegram: boolean;
  /** Итоги прошлой недели в понедельник в 10:00 */
  digest: boolean;
}>;
export const REMINDER_DEFAULTS: Required<ReminderSettings> = {
  mode: 'smart', autoBank: true, quiet: true, skip: true, evening: true, family: false, telegram: true, digest: true,
};

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  /** null — пользователь пришёл по номеру через Gateway и ещё не писал боту */
  telegramId: bigint({ mode: 'number' }).unique(),
  /** E.164 без «+», например 77011234567 */
  phone: text().unique(),
  firstName: text().notNull(),
  lastName: text(),
  username: text(),
  color: text().notNull().default('#2563EB'),
  /** Счёт, в который бот пишет траты вида «кофе 1200» и куда идут автотраты (Apple Pay) */
  defaultAccountId: uuid(),
  /** sha256 от токена персональной ссылки для Команд iOS; сама ссылка показывается один раз */
  hookTokenHash: text().unique(),
  hookLastUsedAt: timestamp({ withTimezone: true }),
  /** Настройки напоминаний (приходят от бота) */
  reminders: jsonb().$type<ReminderSettings>().notNull().default(sql`'{}'::jsonb`),
  /** Часовой пояс телефона: напоминания по местному времени */
  timezone: text().notNull().default('Asia/Almaty'),
  lastReminderAt: timestamp({ withTimezone: true }),
  createdAt: ts().notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  /** sha256 от токена из cookie: утечка таблицы не даёт войти */
  tokenHash: text().primaryKey(),
  userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: ts().notNull(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

/** Подписки на push-уведомления: одна на браузер/установленное приложение */
export const pushSubscriptions = pgTable('push_subscriptions', {
  endpoint: text().primaryKey(),
  userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
  p256dh: text().notNull(),
  auth: text().notNull(),
  userAgent: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [index('push_user_idx').on(t.userId)]);

/**
 * «Ничего не покупал(а)»: день закрыт без трат. Дни с тратами отдельно не храним — их видно по expenses.
 * day — местная дата пользователя (его часовой пояс на момент отметки).
 */
export const noSpendDays = pgTable('no_spend_days', {
  userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
  day: date({ mode: 'string' }).notNull(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.day] })]);

/** Одноразовый вход: приложение → t.me/<bot>?start=login_<token> → «Войти» в боте → приложение забирает сессию */
export const loginTokens = pgTable('login_tokens', {
  token: text().primaryKey(),
  userId: uuid().references(() => users.id, { onDelete: 'cascade' }),
  confirmedAt: ts(),
  expiresAt: ts().notNull(),
});

/** Одноразовые 4-значные коды входа по номеру телефона */
export const phoneCodes = pgTable('phone_codes', {
  phone: text().primaryKey(),
  codeHash: text().notNull(),
  attempts: integer().notNull().default(0),
  expiresAt: ts().notNull(),
  sentAt: ts().notNull(),
  /** Начало часового окна и число отправок в нём — защита от спама кодами */
  windowStart: ts().notNull(),
  sendCount: integer().notNull().default(1),
});

export const accountType = pgEnum('account_type', ['shared', 'personal']);

export const accounts = pgTable('accounts', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  type: accountType().notNull(),
  icon: text().notNull().default('users'),
  color: text().notNull().default('#3B82F6'),
  currency: text().notNull().default('KZT'),
  /** Месячный бюджет в целых единицах валюты, 0 — без бюджета */
  budget: bigint({ mode: 'number' }).notNull().default(0),
  inviteCode: text().unique(),
  ownerId: uuid().notNull().references(() => users.id),
  createdAt: ts().notNull().defaultNow(),
});

export const accountMembers = pgTable('account_members', {
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
  joinedAt: ts().notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.accountId, t.userId] }), index('members_user_idx').on(t.userId)]);

/**
 * Категории трёх видов:
 *  - системные: ownerId = null;
 *  - свои «во всех счетах»: ownerId задан, accountId = null;
 *  - свои «только в счёте»: accountId задан (их видят все участники счёта).
 */
export const categories = pgTable('categories', {
  id: uuid().primaryKey().defaultRandom(),
  slug: text(),
  name: text().notNull(),
  icon: text().notNull(),
  color: text().notNull(),
  keywords: text().array().notNull().default(sql`'{}'::text[]`),
  ownerId: uuid().references(() => users.id, { onDelete: 'cascade' }),
  accountId: uuid().references(() => accounts.id, { onDelete: 'cascade' }),
  sort: integer().notNull().default(50),
  archived: boolean().notNull().default(false),
}, (t) => [uniqueIndex('categories_slug_idx').on(t.slug)]);

export const expenseSource = pgEnum('expense_source', ['manual', 'telegram', 'applepay', 'bank_push', 'qr', 'googlepay']);

/**
 * confirmed — обычная трата; inbox — пришла автоматически (Apple Pay, Google Pay, push банка) и ждёт подтверждения.
 * Входящие видит только тот, кто платил, в суммы счёта они не входят.
 */
export const expenseStatus = pgEnum('expense_status', ['confirmed', 'inbox']);
/** Как угадана категория входящей траты: по запомненному магазину, по словам в названии или никак */
export const guessKind = pgEnum('guess_kind', ['rule', 'keyword', 'none']);

export const expenses = pgTable('expenses', {
  /** UUID создаёт клиент: повтор из офлайн-очереди не создаёт дубль */
  id: uuid().primaryKey(),
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  categoryId: uuid().notNull().references(() => categories.id),
  /** Кто платил */
  paidBy: uuid().notNull().references(() => users.id),
  /** Кто внёс запись */
  createdBy: uuid().notNull().references(() => users.id),
  /** Сумма в целых единицах валюты (₸ без тиынов) */
  amount: bigint({ mode: 'number' }).notNull(),
  note: text(),
  source: expenseSource().notNull().default('manual'),
  status: expenseStatus().notNull().default('confirmed'),
  /** Название продавца из Apple Pay / уведомления Google Pay, как его прислал банк */
  merchant: text(),
  /** Карта, которой платили (имя из Wallet) */
  card: text(),
  guess: guessKind(),
  /** Похожая трата, внесённая вручную: вероятно, та же покупка */
  duplicateOf: uuid(),
  spentAt: ts().notNull().defaultNow(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('expenses_account_spent_idx').on(t.accountId, t.spentAt),
  index('expenses_inbox_idx').on(t.createdBy, t.status),
]);

/**
 * Цели-копилки. Цель принадлежит счёту, где её создали: общая — в общем счёте (видят и пополняют все участники),
 * личная — в личном. Живут отдельно от бюджета: записи целей тратами не считаются и в отчёты не попадают.
 * Wallet деньги не переводит — только считает, сколько отложено.
 */
export const goals = pgTable('goals', {
  id: uuid().primaryKey().defaultRandom(),
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  name: text().notNull(),
  icon: text().notNull().default('target'),
  color: text().notNull().default('#22D3EE'),
  /** Сколько нужно, в целых единицах валюты счёта */
  target: bigint({ mode: 'number' }).notNull(),
  /** Срок (местная дата); null — без срока */
  deadline: date({ mode: 'string' }),
  /** Где лежат деньги: «Kaspi Депозит», «наличные» — только подпись */
  location: text(),
  /** Депозит: % годовых; null — деньги лежат без процентов. Расчёт — lib/compound.ts */
  rate: doublePrecision(),
  /** Капитализация процентов: daily | monthly | quarterly | yearly */
  capitalization: text().$type<'daily' | 'monthly' | 'quarterly' | 'yearly'>().notNull().default('monthly'),
  /** true — проценты прибавляются к вкладу (сложный процент); false — выплачиваются */
  reinvest: boolean().notNull().default(true),
  /** % налога с вознаграждения по вкладу */
  taxPct: doublePrecision().notNull().default(0),
  createdBy: uuid().notNull().references(() => users.id),
  /** Когда накоплено 100%; снимается, если запись отменили */
  achievedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [index('goals_account_idx').on(t.accountId)]);

/**
 * start — накопления на момент создания; deposit — взнос; skip — «Не купил»: сумма отказа от покупки (что именно не купили, не храним);
 * interest — проценты по депозиту, которые начислил банк (отмечает человек)
 */
export const goalEntryKind = pgEnum('goal_entry_kind', ['start', 'deposit', 'skip', 'interest']);

export const goalEntries = pgTable('goal_entries', {
  /** UUID создаёт клиент: повтор запроса не создаёт дубль, «Отменить» знает, что удалять */
  id: uuid().primaryKey(),
  goalId: uuid().notNull().references(() => goals.id, { onDelete: 'cascade' }),
  /** Кто внёс — в общей цели история показывает имя и сумму */
  userId: uuid().notNull().references(() => users.id),
  kind: goalEntryKind().notNull(),
  amount: bigint({ mode: 'number' }).notNull(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [index('goal_entries_goal_idx').on(t.goalId, t.createdAt)]);

/** «Магазин → категория» в рамках счёта: выбрали раз — дальше подставляется всем участникам */
export const merchantRules = pgTable('merchant_rules', {
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  merchantKey: text().notNull(),
  categoryId: uuid().notNull().references(() => categories.id, { onDelete: 'cascade' }),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.accountId, t.merchantKey] })]);
