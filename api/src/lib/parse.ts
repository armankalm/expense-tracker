export type ParsedExpense = { amount: number; text: string };

/**
 * Разбирает быструю строку: «кофе 1200», «такси 2 500», «1.5к продукты», «обед 2700₸».
 * Возвращает null, если суммы нет.
 */
export function parseQuickLine(input: string): ParsedExpense | null {
  const s = input.trim().toLowerCase().replace(/ /g, ' ');
  // число с пробелами-разделителями тысяч, дробной частью и суффиксом «к»/«k»
  const m = s.match(/(\d{1,3}(?:[ ]\d{3})+|\d+)(?:[.,](\d+))?\s*(к|k|тыс\.?)?(?=\s|₸|тг|$)/u);
  if (!m) return null;
  let amount = Number(`${m[1]!.replace(/ /g, '')}.${m[2] ?? '0'}`);
  if (m[3]) amount *= 1000;
  amount = Math.round(amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const text = (s.slice(0, m.index) + ' ' + s.slice(m.index! + m[0].length))
    .replace(/₸|тг\.?/g, '').replace(/\s+/g, ' ').trim();
  return { amount, text };
}

type Cat = { id: string; slug: string | null; name: string; keywords: string[] };

/** Подбирает категорию по словам; своя категория с совпадением названия выигрывает */
export function guessCategory<C extends Cat>(text: string, cats: C[]): C | undefined {
  if (!text) return undefined;
  const words = text.split(/[\s,.;]+/).filter(Boolean);
  const byName = cats.find((c) => words.some((w) => c.name.toLowerCase().startsWith(w) && w.length >= 3));
  if (byName) return byName;
  return cats.find((c) => c.keywords.some((k) => words.some((w) => w.startsWith(k))));
}

export const fmtMoney = (n: number, currency = 'KZT') =>
  `${Math.round(n).toLocaleString('ru-RU')} ${currency === 'KZT' ? '₸' : currency === 'RUB' ? '₽' : currency}`;
