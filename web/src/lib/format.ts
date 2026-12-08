const SYMBOLS: Record<string, string> = { KZT: '₸', RUB: '₽', USD: '$', EUR: '€' };
/** Неразрывный пробел между суммой и валютой: «₸» не переносится на отдельную строку */
const NBSP = String.fromCharCode(160);

export const money = (n: number, currency = 'KZT') =>
  `${Math.round(n).toLocaleString('ru-RU')}${NBSP}${SYMBOLS[currency] ?? currency}`;

export const num = (n: number) => Math.round(n).toLocaleString('ru-RU');

export const currencySymbol = (c: string) => SYMBOLS[c] ?? c;

export const monthRange = (month: Date) => {
  const from = new Date(month.getFullYear(), month.getMonth(), 1);
  const to = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  return { from: from.toISOString(), to: to.toISOString() };
};

export const monthName = (d: Date, form: 'nom' | 'prep' = 'nom') => {
  const nom = d.toLocaleString('ru-RU', { month: 'long' });
  if (form === 'nom') return nom[0]!.toUpperCase() + nom.slice(1);
  // «в декабре», «в марте», «в мае»
  const prep: Record<string, string> = {
    январь: 'январе', февраль: 'феврале', март: 'марте', апрель: 'апреле', май: 'мае', июнь: 'июне',
    июль: 'июле', август: 'августе', сентябрь: 'сентябре', октябрь: 'октябре', ноябрь: 'ноябре', декабрь: 'декабре',
  };
  return prep[nom] ?? nom;
};

export const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 864e5);
  if (d.toDateString() === today.toDateString()) return 'Сегодня';
  if (d.toDateString() === yesterday.toDateString()) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'short' });
};

export const time = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

export const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};

export const tint = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

export const SOURCE_LABEL: Record<string, string> = {
  manual: 'вручную', telegram: 'Telegram', applepay: 'Apple Pay', bank_push: 'push банка', qr: 'QR чека', googlepay: 'Google Pay',
};
