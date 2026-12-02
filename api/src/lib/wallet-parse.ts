/** Разбор сумм и уведомлений об оплате: без базы, чтобы проверять отдельно */

/* ---------- разбор суммы ---------- */

const CURRENCY_MARKS: [RegExp, string][] = [
  [/₸|kzt|тг/i, 'KZT'], [/₽|rub|руб/i, 'RUB'], [/\$|usd/i, 'USD'], [/€|eur/i, 'EUR'],
  [/£|gbp/i, 'GBP'], [/₺|try/i, 'TRY'], [/₾|gel/i, 'GEL'], [/aed/i, 'AED'], [/uzs|сум/i, 'UZS'], [/kgs|сом/i, 'KGS'],
];

/**
 * Сумма из Команд приходит строкой в формате локали телефона:
 * «1 200,00 ₸», «₸1,200.00», «1.200,50 €», «12,5 $», иногда числом. Возвращаем целые единицы и валюту.
 */
export function parseWalletAmount(input: unknown): { amount: number; currency: string | null; refund: boolean } | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input !== 0 ? { amount: Math.round(Math.abs(input)), currency: null, refund: input < 0 } : null;
  }
  if (typeof input !== 'string') return null;
  const currency = CURRENCY_MARKS.find(([re]) => re.test(input))?.[1] ?? null;
  // убираем всё, кроме цифр и разделителей; пробелы любых видов и апострофы — разделители тысяч
  let s = input.replace(/[\s  '’]/g, '').replace(/[^\d.,-]/g, '');
  // сумма со знаком минус — возврат на карту, а не покупка
  const refund = s.startsWith('-') || /^\s*[−-]/.test(input);
  s = s.replace(/^-/, '');
  if (!/\d/.test(s)) return null;
  // десятичный разделитель — последний [.,], после которого 1–2 цифры до конца строки
  const m = s.match(/[.,](\d{1,2})$/);
  const intPart = (m ? s.slice(0, m.index) : s).replace(/[.,]/g, '');
  const value = Number(`${intPart || '0'}.${m?.[1] ?? '0'}`);
  if (!Number.isFinite(value) || value <= 0) return null;
  return { amount: Math.round(value), currency, refund };
}

/* ---------- разбор уведомления Android (Google Wallet или банк) ---------- */

/** Валюта рядом с числом: «₸1 200,00», «1 200 ₸», «5 000,00 KZT», «$4.50» */
const CUR = String.raw`(?:₸|₽|\$|€|£|₺|₾|тг\.?|kzt|rub|руб\.?|usd|eur|gbp|try|gel|aed|uzs|kgs|сум|сом)`;
const NUM = String.raw`\d{1,3}(?:[   .,']\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const AMOUNT_RE = new RegExp(String.raw`([−-]\s?)?(?:(${CUR})\s?(${NUM})|(${NUM})\s?(${CUR}))(?![\p{L}\d])`, 'iu');
const NUM_RE = new RegExp(String.raw`(?<![\p{L}\d:•*])(${NUM})(?![\d:])`, 'u');

/** Карта: «Visa •••• 1234», «Mastercard ··4242», «*1234», «карта 1234» */
const CARD_RE = /((?:visa|mastercard|master card|mir|мир|maestro|amex|unionpay|карт[аойу]|card)?\s*(?:[•·*.]{1,6}|№)\s?\d{4})/iu;
/** Не покупка: деньги пришли, перевод, код, отказ */
const NOT_SPEND = /возврат|refund|пополнени|зачислен|поступлени|получен|перевод от|received|deposit|top.?up|отклонен|отказ|declined|недостаточно|verification code|(?<!\p{L})код(?!\p{L})/iu;
/** Хвост банковского сообщения: остаток и прочее */
const TAIL_RE = /(?:доступно|баланс|остаток|осталось|available|balance)[\s\S]*$/iu;
/** Заголовки, которые не являются магазином */
const APP_TITLE = /^(?:google\s*(?:wallet|pay)|g\s?pay|kaspi(?:\.kz)?|halyk|homebank|jusan|freedom|bcc|forte|сбер|тинькофф|т-банк|альфа|bank|банк|оплата|покупка|списание|payment|purchase|уведомление)(?!\p{L})/iu;
const SPEND_WORDS = /(?<!\p{L})(?:покупка|оплата|списание|платёж|платеж|purchase|payment|paid|spent|с картой|with|в|at|на сумму)(?!\p{L})/giu;

export type ParsedNotification = {
  amount: number; currency: string | null; refund: boolean; merchant: string | null; card: string | null; wallet: boolean;
};

/**
 * Уведомление, пересланное MacroDroid/Tasker. Google Wallet пишет магазин в заголовке и сумму в тексте:
 * «Magnum» / «₸1 200,00 с картой Visa •••• 1234». Банки — всё в тексте: «Покупка 5 000 ₸ MAGNUM. Доступно 50 000 ₸».
 * Без суммы возвращаем null: это не оплата (карта добавлена, реклама и т. п.).
 */
export function parseNotification(input: { title?: string | null; text?: string | null; app?: string | null }): ParsedNotification | null {
  const title = (input.title ?? '').trim();
  const text = (input.text ?? '').trim();
  const app = (input.app ?? '').trim();
  const wallet = /google|wallet|gpay|g pay/i.test(`${app} ${title}`) || /google|wallet/i.test(app);
  const full = `${title}\n${text}`;
  if (NOT_SPEND.test(full)) {
    // возврат на карту не пишем; но «Возврат» в названии магазина — редкость, поэтому просто пропускаем
    return { amount: 0, currency: null, refund: true, merchant: null, card: null, wallet };
  }

  const card = text.match(CARD_RE)?.[1]?.replace(/\s+/g, ' ').trim() ?? null;
  const body = text.replace(TAIL_RE, '').replace(CARD_RE, ' ');
  const src = AMOUNT_RE.test(body) ? body : `${body}\n${title}`.replace(CARD_RE, ' ');
  const m = src.match(AMOUNT_RE);
  let amountText: string | null = null;
  if (m) amountText = m[0];
  else {
    // без валюты берём первое число — только если это уведомление Google Wallet
    const n = wallet ? body.match(NUM_RE) : null;
    if (n) amountText = n[1]!;
  }
  if (!amountText) return null;
  const parsed = parseWalletAmount(amountText);
  if (!parsed) return null;

  let merchant: string | null = null;
  if (title && !APP_TITLE.test(title) && !AMOUNT_RE.test(title)) merchant = title;
  else {
    // магазин — то, что осталось в тексте вокруг суммы, без служебных слов
    const rest = body.replace(amountText, ' ').replace(SPEND_WORDS, ' ').replace(/\s+[·•|,;:–—-]\s+/g, ' ')
      .split(/[\n.;|]/).map((x) => x.replace(/^[\s,:·•–—-]+|[\s,:·•–—-]+$/g, '')).find((x) => /\p{L}{2,}/u.test(x));
    merchant = rest ? rest.slice(0, 120) : null;
  }
  return { ...parsed, merchant, card, wallet };
}
