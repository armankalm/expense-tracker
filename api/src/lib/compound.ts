/**
 * Калькулятор сложного процента по вкладу. Одинаковый файл в api/src/lib и web/src/lib — менять оба.
 *
 * Модель посуточная, как у банковских калькуляторов: проценты начисляются каждый день на остаток
 * (ставка / 365), а прибавляются к вкладу (капитализация) или выплачиваются в дни капитализации.
 * Капитализация и ежемесячные пополнения — в дни «годовщины» по месяцам от даты начала
 * (31-е в коротком месяце — последний день месяца). Еженедельное пополнение — каждые 7 дней.
 * Налог уменьшает начисленные проценты.
 */
export type Capitalization = 'daily' | 'monthly' | 'quarterly' | 'yearly';
export type ContributionFreq = 'weekly' | 'monthly' | 'none';

export type DepositParams = {
  /** Что уже лежит на вкладе */
  start: number;
  /** Пополнение за один раз */
  contribution: number;
  freq: ContributionFreq;
  /** % годовых */
  rate: number;
  capitalization: Capitalization;
  /** true — проценты прибавляются к вкладу; false — выплачиваются (простой процент), но считаются в итог */
  reinvest: boolean;
  /** % налога с вознаграждения */
  taxPct: number;
  /** Срок в днях */
  days: number;
  /** Дата начала, 'YYYY-MM-DD' */
  from: string;
};

export type DepositPoint = { date: string; contributed: number; interest: number; total: number };
export type DepositResult = { total: number; contributed: number; interest: number; series: DepositPoint[] };

const CAP_MONTHS: Record<Exclude<Capitalization, 'daily'>, number> = { monthly: 1, quarterly: 3, yearly: 12 };
const PER_YEAR: Record<Capitalization, number> = { daily: 365, monthly: 12, quarterly: 4, yearly: 1 };

const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Та же дата через m месяцев (31-е → последний день короткого месяца) */
export function addMonths(day: string, m: number): string {
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, mo - 1 + m + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, mo - 1 + m, Math.min(d, last)));
}

export const daysBetween = (from: string, to: string) => Math.round((ms(to) - ms(from)) / 864e5);

/** Ставка после налога, % */
export const netRate = (p: Pick<DepositParams, 'rate' | 'taxPct'>) => p.rate * (1 - Math.min(100, Math.max(0, p.taxPct)) / 100);

/** Эффективная годовая ставка с учётом капитализации и налога, % */
export function effectiveRate(p: Pick<DepositParams, 'rate' | 'taxPct' | 'capitalization' | 'reinvest'>) {
  const r = netRate(p) / 100;
  if (!p.reinvest) return r * 100;
  const n = PER_YEAR[p.capitalization];
  return ((1 + r / n) ** n - 1) * 100;
}

export function simulate(p: DepositParams, withSeries = false): DepositResult {
  const daily = netRate(p) / 100 / 365;
  const days = Math.max(0, Math.round(p.days));
  const start = ms(p.from);
  // дни «годовщин» по месяцам: капитализация и ежемесячные пополнения
  const monthDays = new Set<number>();
  for (let m = 1; ; m++) {
    const d = daysBetween(p.from, addMonths(p.from, m));
    if (d > days) break;
    monthDays.add(d);
  }
  const capStep = p.capitalization === 'daily' ? 0 : CAP_MONTHS[p.capitalization];
  const capDays = new Set<number>();
  if (capStep) for (let m = capStep; ; m += capStep) {
    const d = daysBetween(p.from, addMonths(p.from, m));
    if (d > days) break;
    capDays.add(d);
  }

  let balance = p.start;      // вклад (с капитализированными процентами)
  let pending = 0;            // начислено, ещё не капитализировано
  let paid = 0;               // выплачено (без реинвестирования)
  let contributed = p.start;
  const series: DepositPoint[] = [];
  const point = (d: number) => {
    const total = balance + pending + paid;
    series.push({ date: iso(start + d * 864e5), contributed, interest: total - contributed, total });
  };

  for (let d = 1; d <= days; d++) {
    pending += balance * daily;
    if (p.capitalization === 'daily' || capDays.has(d)) {
      if (p.reinvest) balance += pending; else paid += pending;
      pending = 0;
    }
    const contributes = p.freq === 'weekly' ? d % 7 === 0 : p.freq === 'monthly' ? monthDays.has(d) : false;
    if (contributes && p.contribution > 0) { balance += p.contribution; contributed += p.contribution; }
    if (withSeries && (monthDays.has(d) || d === days)) point(d);
  }
  const total = balance + pending + paid;
  return { total, contributed, interest: total - contributed, series };
}

/**
 * Сколько пополнять за раз, чтобы к концу срока было target. Итог линеен по сумме пополнения,
 * поэтому хватает двух прогонов. 0 — цель достигается и без пополнений; null — пополнений в сроке нет.
 */
export function requiredContribution(p: Omit<DepositParams, 'contribution'>, target: number): number | null {
  const f0 = simulate({ ...p, contribution: 0 }).total;
  if (f0 >= target) return 0;
  const f1 = simulate({ ...p, contribution: 1 }).total;
  if (f1 - f0 <= 0) return null;
  return Math.ceil((target - f0) / (f1 - f0));
}

/** Проценты за ближайший месяц на текущий остаток — подсказка, сколько отметить, когда банк начислит */
export function monthlyInterest(balance: number, p: Pick<DepositParams, 'rate' | 'taxPct' | 'capitalization' | 'reinvest'>) {
  const r = netRate(p) / 100;
  if (!p.reinvest) return Math.round((balance * r) / 12);
  const n = PER_YEAR[p.capitalization];
  return Math.round(balance * ((1 + r / n) ** (n / 12) - 1));
}
