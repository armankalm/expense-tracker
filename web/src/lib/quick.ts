import type { Category } from './types';

/**
 * Разбор быстрой строки и диктовки: «кофе 1200», «такси 2 500», «1.5к продукты», «обед 2700₸».
 * Та же логика, что в боте (api/src/lib/parse.ts).
 */
export function parseQuickLine(input: string): { amount: number; text: string } | null {
  const s = input.trim().toLowerCase().replace(/ /g, ' ');
  const m = s.match(/(\d{1,3}(?:[ ]\d{3})+|\d+)(?:[.,](\d+))?\s*(к|k|тыс\.?|тысяч[аи]?)?(?=\s|₸|тг|тенге|руб|$)/u);
  if (!m) return null;
  let amount = Number(`${m[1]!.replace(/ /g, '')}.${m[2] ?? '0'}`);
  if (m[3]) amount *= 1000;
  amount = Math.round(amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const text = (s.slice(0, m.index) + ' ' + s.slice(m.index! + m[0].length))
    .replace(/₸|тг\.?|тенге|рублей|руб\.?/g, '').replace(/\s+/g, ' ').trim();
  return { amount, text };
}

export function guessCategory(text: string, cats: Category[]): Category | undefined {
  if (!text) return undefined;
  const words = text.split(/[\s,.;]+/).filter(Boolean);
  const byName = cats.find((c) => words.some((w) => w.length >= 3 && c.name.toLowerCase().startsWith(w)));
  if (byName) return byName;
  return cats.find((c) => c.keywords.some((k) => words.some((w) => w.startsWith(k))));
}

/**
 * Сумма из QR фискального чека. И казахстанские (ОФД), и российские чеки кладут сумму в параметр s=:
 * «…?i=123&f=456&s=1500.00&t=20261202T1200», «t=20261202T1200&s=1500.00&fn=…».
 */
export function parseReceiptQr(raw: string): { amount: number; at: Date | null } | null {
  const qs = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
  const params = new URLSearchParams(qs.replace(/;/g, '&'));
  const s = params.get('s') ?? params.get('sum');
  if (!s) return null;
  const amount = Math.round(Number(s.replace(',', '.')));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const t = params.get('t')?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
  const at = t ? new Date(+t[1]!, +t[2]! - 1, +t[3]!, +t[4]!, +t[5]!) : null;
  return { amount, at };
}
