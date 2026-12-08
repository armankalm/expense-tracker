import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { db } from './db/client.js';
import { accountMembers, accounts, expenses, loginTokens, users } from './db/schema.js';
import { env } from './env.js';
import { getAccountFor, visibleCategories } from './lib/access.js';
import { getWeek, markNoSpend } from './lib/days.js';
import { createExpense } from './lib/expenses.js';
import { confirmInbox, getInboxItem } from './lib/inbox.js';
import { fmtMoney, guessCategory, parseQuickLine } from './lib/parse.js';
import { formatPhone, linkPhone, normalizePhone, type TelegramFrom, upsertTelegramUser } from './lib/users.js';
import { sendPush } from './push.js';

/* ---------- минимальный клиент Bot API ---------- */

type InlineButton = { text: string; callback_data?: string; url?: string };
type Markup =
  | { inline_keyboard: InlineButton[][] }
  | { keyboard: { text: string; request_contact?: boolean }[][]; resize_keyboard?: boolean; one_time_keyboard?: boolean }
  | { remove_keyboard: true };

export async function tg<T = unknown>(method: string, body: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { ok: boolean; result: T; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description}`);
  return json.result;
}

export const send = (chatId: number, text: string, markup?: Markup) =>
  tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', reply_markup: markup, link_preview_options: { is_disabled: true } });

const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!);

/* ---------- типы входящих обновлений (только нужные поля) ---------- */

type Message = {
  message_id: number; chat: { id: number; type: string }; from?: TelegramFrom; text?: string;
  contact?: { phone_number: string; user_id?: number };
};
type CallbackQuery = { id: string; from: TelegramFrom; data?: string; message?: Message };
export type Update = { update_id: number; message?: Message; callback_query?: CallbackQuery };

/* ---------- обработка ---------- */

export async function handleUpdate(update: Update) {
  try {
    if (update.message) await onMessage(update.message);
    else if (update.callback_query) await onCallback(update.callback_query);
  } catch (err) {
    console.error('telegram update failed', update.update_id, err);
  }
}

async function onMessage(msg: Message) {
  if (!msg.from || msg.chat.type !== 'private') return;
  if (msg.contact) return onContact(msg.chat.id, msg.from, msg.contact);
  if (!msg.text) return;
  const text = msg.text.trim();
  const chatId = msg.chat.id;

  if (text.startsWith('/start')) {
    const payload = text.slice('/start'.length).trim();
    if (payload.startsWith('login_')) return askLoginConfirm(chatId, msg.from, payload.slice('login_'.length));
    await upsertTelegramUser(msg.from);
    return send(chatId,
      'Привет! Это бот «Общего кошелька».\n\n'
      + 'Пишите траты прямо сюда: <code>кофе 1200</code>, <code>такси 2 500</code>, <code>1.5к продукты</code>.\n'
      + '/account — выбрать счёт для записи\n',
      appButton('Открыть приложение') ? { inline_keyboard: [[appButton('Открыть приложение')!]] } : undefined);
  }

  if (text === '/account') return chooseAccount(chatId, msg.from);
  if (text === '/phone') return askPhone(chatId);

  return quickExpense(chatId, msg.from, text);
}

async function askLoginConfirm(chatId: number, from: TelegramFrom, token: string) {
  const [row] = await db.select().from(loginTokens)
    .where(and(eq(loginTokens.token, token), gt(loginTokens.expiresAt, new Date()), isNull(loginTokens.confirmedAt)))
    .limit(1);
  if (!row) return send(chatId, 'Ссылка для входа устарела. Нажмите «Войти через Telegram» в приложении ещё раз.');
  await upsertTelegramUser(from);
  return send(chatId,
    'Войти в «Общий кошелёк»?\n\nПодтверждайте, только если вы сами только что нажали «Войти» в приложении.',
    { inline_keyboard: [[{ text: '✅ Войти', callback_data: `l:${token}` }]] });
}

const askPhone = (chatId: number) =>
  send(chatId, 'Поделитесь номером — тогда в приложение можно будет входить по номеру телефона: код придёт сюда.', {
    keyboard: [[{ text: '📱 Поделиться номером', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true,
  });

async function onContact(chatId: number, from: TelegramFrom, contact: NonNullable<Message['contact']>) {
  // Принимаем только свой контакт, отправленный кнопкой, а не пересланную визитку
  if (contact.user_id !== from.id) return send(chatId, 'Отправьте свой номер кнопкой «Поделиться номером».');
  const phone = normalizePhone(contact.phone_number);
  if (!phone) return send(chatId, 'Не получилось разобрать номер.', { remove_keyboard: true });
  const user = await upsertTelegramUser(from);
  const result = await linkPhone(user, phone);
  const text = {
    linked: `Номер ${formatPhone(phone)} привязан. Теперь можно входить по номеру — код придёт сюда.`,
    merged: `Номер ${formatPhone(phone)} привязан, учётки объединены: счета и траты теперь в одном профиле.`,
    taken: 'Этот номер уже привязан к другому Telegram-аккаунту.',
  }[result];
  return send(chatId, text, { remove_keyboard: true });
}

async function chooseAccount(chatId: number, from: TelegramFrom) {
  const user = await upsertTelegramUser(from);
  const list = await db.select({ id: accounts.id, name: accounts.name }).from(accounts)
    .innerJoin(accountMembers, eq(accountMembers.accountId, accounts.id))
    .where(eq(accountMembers.userId, user.id));
  return send(chatId, 'В какой счёт записывать траты из чата?', {
    inline_keyboard: list.map((a) => [{
      text: `${a.id === user.defaultAccountId ? '● ' : ''}${a.name}`, callback_data: `a:${a.id}`,
    }]),
  });
}

async function quickExpense(chatId: number, from: TelegramFrom, text: string) {
  const parsed = parseQuickLine(text);
  if (!parsed) return send(chatId, 'Не нашёл сумму. Пример: <code>кофе 1200</code>');
  const user = await upsertTelegramUser(from);
  if (!user.defaultAccountId) return chooseAccount(chatId, from);
  const account = await getAccountFor(user.defaultAccountId, user.id);
  const cats = await visibleCategories(user.id, account.id);
  const cat = guessCategory(parsed.text, cats) ?? cats.find((c) => c.slug === 'other')!;
  const expense = await createExpense(user.id, {
    id: randomUUID(),
    accountId: account.id,
    categoryId: cat.id,
    amount: parsed.amount,
    note: parsed.text || null,
    source: 'telegram',
  });
  void notifyFamily(expense).catch(() => {});
  return send(chatId,
    `✓ <b>${esc(cat.name)}</b> · ${fmtMoney(expense.amount, account.currency)}${parsed.text ? ` · ${esc(parsed.text)}` : ''}\nСчёт: ${esc(account.name)}`,
    { inline_keyboard: [[{ text: 'Отменить', callback_data: `u:${expense.id}` }]] });
}

/** Кнопка-ссылка на приложение. Telegram не принимает http://localhost, поэтому в разработке её нет. */
export function appButton(text: string, path = '/'): InlineButton | null {
  return env.APP_URL.startsWith('https://') ? { text, url: `${env.APP_URL}${path}` } : null;
}

/**
 * Трата в общем счёте → сообщение тем участникам, кто включил «Сообщать о тратах в общих счетах».
 * По умолчанию выключено: всё и так видно в ленте приложения.
 */
export async function notifyFamily(e: typeof expenses.$inferSelect) {
  if (e.status !== 'confirmed') return;
  const account = await db.query.accounts.findFirst({ where: (t, { eq }) => eq(t.id, e.accountId) });
  if (!account || account.type !== 'shared') return;
  const members = await db.select({ user: users }).from(accountMembers)
    .innerJoin(users, eq(users.id, accountMembers.userId))
    .where(eq(accountMembers.accountId, account.id));
  const payer = members.find((m) => m.user.id === e.paidBy)?.user;
  const cat = await db.query.categories.findFirst({ where: (t, { eq }) => eq(t.id, e.categoryId), columns: { name: true } });
  const what = e.note || e.merchant;
  for (const { user } of members) {
    if (user.id === e.createdBy || !user.reminders?.family) continue;
    const pushed = await sendPush(user.id, {
      title: `${payer?.firstName ?? 'Кто-то'}: ${cat?.name ?? 'Трата'} · ${fmtMoney(e.amount, account.currency)}`,
      body: `${what ? `${what} · ` : ''}счёт «${account.name}»`,
      url: '/', tag: `family-${e.id}`,
    }).catch(() => 0);
    if (!user.telegramId || (pushed > 0 && !wantsTelegram(user))) continue;
    await send(user.telegramId,
      `${esc(payer?.firstName ?? 'Кто-то')}: <b>${esc(cat?.name ?? 'Трата')}</b> · ${fmtMoney(e.amount, account.currency)}${what ? ` · ${esc(what)}` : ''}\nСчёт «${esc(account.name)}»`,
    ).catch(() => {});
  }
}

async function onCallback(q: CallbackQuery) {
  const [kind, arg] = (q.data ?? '').split(/:(.*)/s) as [string, string | undefined];
  const msg = q.message;
  const edit = (text: string) => msg && tg('editMessageText', {
    chat_id: msg.chat.id, message_id: msg.message_id, text, parse_mode: 'HTML',
  });
  const user = await upsertTelegramUser(q.from);

  if (kind === 'l' && arg) {
    const [row] = await db.update(loginTokens).set({ userId: user.id, confirmedAt: new Date() })
      .where(and(eq(loginTokens.token, arg), gt(loginTokens.expiresAt, new Date()), isNull(loginTokens.confirmedAt)))
      .returning();
    await tg('answerCallbackQuery', { callback_query_id: q.id, text: row ? 'Готово' : 'Ссылка устарела' });
    await edit(row ? '✅ Вход подтверждён. Вернитесь в приложение.' : 'Ссылка для входа устарела.');
    if (row && !user.phone && msg) await askPhone(msg.chat.id);
    return;
  }

  if (kind === 'a' && arg) {
    const account = await getAccountFor(arg, user.id);
    await db.update(users).set({ defaultAccountId: account.id }).where(eq(users.id, user.id));
    await tg('answerCallbackQuery', { callback_query_id: q.id });
    await edit(`Траты из чата теперь записываются в «${esc(account.name)}».`);
    return;
  }

  if (['c', 'k', 's', 'x', 'b'].includes(kind) && arg) return onInboxCallback(q, kind, arg, user.id);

  // Быстрая кнопка из напоминания: «Кафе 1 200 ₸» → трата в счёт по умолчанию
  if (kind === 'q' && arg) {
    const [categoryId, amountStr] = arg.split(':') as [string, string];
    if (!user.defaultAccountId) return void (await tg('answerCallbackQuery', { callback_query_id: q.id, text: 'Выберите счёт: /account' }));
    const account = await getAccountFor(user.defaultAccountId, user.id);
    const expense = await createExpense(user.id, {
      id: randomUUID(), accountId: account.id, categoryId, amount: Number(amountStr), source: 'telegram',
    });
    void notifyFamily(expense).catch(() => {});
    const cat = await db.query.categories.findFirst({ where: (t, { eq }) => eq(t.id, categoryId), columns: { name: true } });
    await tg('answerCallbackQuery', { callback_query_id: q.id, text: 'Записано' });
    if (msg) {
      await tg('editMessageText', {
        chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: 'HTML',
        text: `✓ <b>${esc(cat?.name ?? '')}</b> · ${fmtMoney(expense.amount, account.currency)}\nСчёт: ${esc(account.name)}`,
        reply_markup: { inline_keyboard: [[{ text: 'Отменить', callback_data: `u:${expense.id}` }]] },
      });
    }
    return;
  }

  // «Ничего не покупал(а)»: закрываем день, напоминаний до конца дня больше не будет
  if (kind === 'n') {
    await markNoSpend(user);
    const week = await getWeek(user);
    await tg('answerCallbackQuery', { callback_query_id: q.id, text: 'День закрыт' });
    await edit(`✓ День закрыт без трат — ${week.closed} из 7 на этой неделе.\nСегодня больше не напоминаем. Если что-то купите — напишите сюда, например «кофе 1200».`);
    return;
  }

  if (kind === 'u' && arg) {
    const [deleted] = await db.delete(expenses)
      .where(and(eq(expenses.id, arg), eq(expenses.createdBy, user.id))).returning();
    await tg('answerCallbackQuery', { callback_query_id: q.id, text: deleted ? 'Отменено' : 'Уже удалено' });
    if (deleted) await edit(`<s>${esc(msg?.text ?? 'Трата')}</s>\nОтменено`);
    return;
  }

  await tg('answerCallbackQuery', { callback_query_id: q.id });
}

/* ---------- входящие из Apple Pay / Google Pay: разбор прямо в чате ---------- */

type ExpenseRow = typeof expenses.$inferSelect;
type AccountRow = { id: string; name: string; currency: string };

const GUESS_LABEL = { rule: 'запомнено', keyword: 'по названию', none: 'не угадали' } as const;

function inboxText(e: ExpenseRow, account: AccountRow, categoryName: string) {
  const lines = [
    `💳 <b>${esc(e.merchant ?? 'Покупка')}</b> · ${e.amount ? fmtMoney(e.amount, account.currency) : 'сумма не пришла'}`,
    `${e.card ? `Карта: ${esc(e.card)} · ` : ''}счёт «${esc(account.name)}»`,
    `Категория: <b>${esc(categoryName)}</b>${e.guess ? ` (${GUESS_LABEL[e.guess]})` : ''}`,
  ];
  if (e.note) lines.push(esc(e.note));
  if (e.duplicateOf) lines.push('⚠️ Похоже, эту покупку уже внесли вручную');
  return lines.join('\n');
}

function inboxButtons(e: ExpenseRow, categoryName: string): Markup {
  if (!e.amount) {
    const open = appButton('Ввести сумму в приложении', '/?inbox=1');
    return { inline_keyboard: [...(open ? [[open]] : []), [{ text: 'Не учитывать', callback_data: `x:${e.id}` }]] };
  }
  return {
    inline_keyboard: [
      [{ text: `✓ ${categoryName}`, callback_data: `c:${e.id}` }],
      [{ text: 'Другая категория', callback_data: `k:${e.id}` }, { text: 'Не учитывать', callback_data: `x:${e.id}` }],
    ],
  };
}

const catName = async (id: string) =>
  (await db.query.categories.findFirst({ where: (t, { eq }) => eq(t.id, id), columns: { name: true } }))?.name ?? 'Другое';

/** Пользователь выключил дубли в Telegram — бот пишет, только если push не дошёл ни до одного устройства */
export const wantsTelegram = (u: typeof users.$inferSelect) => u.reminders?.telegram !== false;

/**
 * Новая автотрата: push на телефон (на Android — кнопка «✓ Категория» прямо в уведомлении)
 * и сообщение бота с кнопками: подтвердить, сменить категорию, не учитывать.
 */
export async function notifyInbox(user: typeof users.$inferSelect, e: ExpenseRow, account: AccountRow) {
  const name = await catName(e.categoryId);
  const pushed = await sendPush(user.id, {
    title: `${e.merchant ?? 'Покупка'} · ${e.amount ? fmtMoney(e.amount, account.currency) : 'сумма не пришла'}`,
    body: e.amount
      ? `${name}${e.guess ? ` (${GUESS_LABEL[e.guess]})` : ''} · счёт «${account.name}». Подтвердить?`
      : 'Откройте, чтобы ввести сумму',
    url: '/?inbox=1', tag: `inbox-${e.id}`, expenseId: e.id,
    actions: e.amount ? [{ action: 'confirm', title: `✓ ${name}` }, { action: 'open', title: 'Изменить' }] : [],
  }).catch(() => 0);
  if (!user.telegramId || (pushed > 0 && !wantsTelegram(user))) return;
  await send(user.telegramId, inboxText(e, account, name), inboxButtons(e, name));
}

async function onInboxCallback(q: CallbackQuery, kind: string, arg: string, userId: string) {
  const msg = q.message;
  const editMsg = (text: string, markup?: Markup) => msg && tg('editMessageText', {
    chat_id: msg.chat.id, message_id: msg.message_id, text, parse_mode: 'HTML', reply_markup: markup,
  });
  const answer = (text?: string) => tg('answerCallbackQuery', { callback_query_id: q.id, text });
  const [id, idx] = arg.split(':') as [string, string | undefined];

  let item: ExpenseRow;
  try {
    item = await getInboxItem(id, userId);
  } catch {
    await answer('Уже разобрано');
    return void (await editMsg(`${esc(msg?.text ?? 'Трата')}\n\nУже разобрано в приложении.`));
  }
  const account = await getAccountFor(item.accountId, userId);

  if (kind === 'x') {
    await db.delete(expenses).where(eq(expenses.id, item.id));
    await answer('Не учитываем');
    return void (await editMsg(`<s>${esc(item.merchant ?? 'Покупка')} · ${fmtMoney(item.amount, account.currency)}</s>\nНе учитываем.`));
  }

  if (kind === 'k') {
    const cats = await visibleCategories(userId, item.accountId);
    const rows: InlineButton[][] = [];
    cats.forEach((c, i) => {
      if (i % 3 === 0) rows.push([]);
      rows.at(-1)!.push({ text: c.name, callback_data: `s:${item.id}:${i}` });
    });
    rows.push([{ text: '‹ Назад', callback_data: `b:${item.id}` }]);
    await answer();
    return void (await editMsg(inboxText(item, account, await catName(item.categoryId)) + '\n\nВыберите категорию:', { inline_keyboard: rows }));
  }

  if (kind === 'b') {
    const name = await catName(item.categoryId);
    await answer();
    return void (await editMsg(inboxText(item, account, name), inboxButtons(item, name)));
  }

  // c — подтвердить как есть, s — подтвердить с выбранной категорией
  let categoryId: string | undefined;
  if (kind === 's') {
    const cats = await visibleCategories(userId, item.accountId);
    categoryId = cats[Number(idx)]?.id;
    if (!categoryId) return void (await answer('Список категорий изменился, откройте ещё раз'));
  }
  const done = await confirmInbox(userId, item.id, { categoryId });
  void notifyFamily(done).catch(() => {});
  await answer('Записано');
  await editMsg(`✓ <b>${esc(await catName(done.categoryId))}</b> · ${fmtMoney(done.amount, account.currency)} · ${esc(item.merchant ?? '')}\nЗаписано в «${esc(account.name)}»`);
}

/* ---------- запуск: webhook в проде, long polling локально ---------- */

export async function startBot() {
  if (env.TELEGRAM_MODE === 'webhook') {
    await tg('setWebhook', {
      url: `${env.APP_URL}/api/telegram/webhook`,
      secret_token: env.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ['message', 'callback_query'],
    });
    console.log('telegram: webhook set');
    return;
  }
  await tg('deleteWebhook');
  console.log('telegram: long polling');
  let offset = 0;
  for (;;) {
    try {
      const updates = await tg<Update[]>('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] });
      for (const u of updates) {
        offset = u.update_id + 1;
        await handleUpdate(u);
      }
    } catch (err) {
      console.error('telegram polling error', err);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}
