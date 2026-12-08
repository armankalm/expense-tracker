import { plural } from './format';
import type { Capitalization } from './compound';
import type { Goal } from './types';

export const MILESTONES = [25, 50, 75, 100] as const;

export const goalPct = (g: Pick<Goal, 'saved' | 'target'>) => (g.target > 0 ? Math.min(100, (g.saved / g.target) * 100) : 0);
export const goalLeft = (g: Pick<Goal, 'saved' | 'target'>) => Math.max(0, g.target - g.saved);
export const isAchieved = (g: Goal) => !!g.achievedAt || g.saved >= g.target;

/** Ближайшая ещё не пройденная веха */
export const nextMilestone = (g: Pick<Goal, 'saved' | 'target'>) => MILESTONES.find((m) => goalPct(g) < m) ?? 100;

export const MILESTONE_TITLE: Record<number, string> = { 25: 'Четверть пути', 50: 'Полпути', 75: 'Три четверти', 100: 'Цель достигнута' };

/** Шаблоны: снимают «чистый лист». «52 недели» — готовый челлендж без отдельного раздела. */
export const GOAL_TEMPLATES = [
  { key: 'trip', label: 'Поездка', name: 'Поездка', icon: 'plane', color: '#22D3EE', target: 450_000, hint: 'отпуск, билеты, отель' },
  { key: 'cushion', label: 'Подушка', name: 'Подушка безопасности', icon: 'shield', color: '#10B981', target: 600_000, hint: '3 месяца ваших трат' },
  { key: 'tech', label: 'Техника', name: 'Новый ноутбук', icon: 'laptop', color: '#A78BFA', target: 380_000, hint: 'телефон, ноутбук' },
  { key: 'gift', label: 'Подарок', name: 'Подарки', icon: 'gift', color: '#FBBF24', target: 80_000, hint: 'праздники, дни рождения' },
  // 52 недели: 100 ₸ в первую неделю, +100 каждую следующую — 137 800 ₸ за год
  { key: 'weeks52', label: '52 недели', name: 'Челлендж «52 недели»', icon: 'calendar', color: '#60A5FA', target: 137_800, hint: 'от 100 ₸ в неделю, растёт каждую неделю' },
] as const;

export const GOAL_ICONS = ['target', 'plane', 'shield', 'laptop', 'gift', 'home', 'car', 'heart', 'calendar', 'coins'];
export const GOAL_COLORS = ['#22D3EE', '#10B981', '#A78BFA', '#FBBF24', '#60A5FA', '#F472B6', '#F97316', '#34D399'];

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** '2027-05-01' → «1 мая» (год — если не текущий) */
export function deadlineLabel(day: string) {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS_GEN[m - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ''}`;
}

/** Местная дата 'YYYY-MM-DD' через n месяцев от сегодня */
export function monthsFromNow(n: number) {
  const d = new Date();
  d.setMonth(d.getMonth() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function weeksUntil(day: string) {
  const ms = new Date(`${day}T00:00:00`).getTime() - new Date().setHours(0, 0, 0, 0);
  return Math.max(1, Math.ceil(ms / 864e5 / 7));
}

/** «≈ 6 недель» до следующей вехи по текущему плану в неделю */
export function weeksLabel(n: number) {
  return `${n} ${plural(n, 'неделя', 'недели', 'недель')}`;
}

export const CAP_LABEL: Record<Capitalization, string> = { daily: 'ежедневно', monthly: 'ежемесячно', quarterly: 'ежеквартально', yearly: 'раз в год' };
/** Короткие подписи для переключателя «Капитализация процентов» — длинные рвутся на узком экране */
export const CAP_SHORT: Record<Capitalization, string> = { daily: 'День', monthly: 'Месяц', quarterly: 'Квартал', yearly: 'Год' };

/** «14,5%» */
export const pctLabel = (v: number) => `${v.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`;

/** «Депозит 14,5% · капитализация ежемесячно» или «… · проценты выплачиваются» */
export const depositLabel = (g: Pick<Goal, 'rate' | 'capitalization' | 'reinvest'>) =>
  g.rate ? `Депозит ${pctLabel(g.rate)} · ${g.reinvest ? `капитализация ${CAP_LABEL[g.capitalization]}` : 'проценты выплачиваются'}` : '';

/** «14,5» / «14.5» → 14.5; пусто → null */
export const parseRate = (s: string) => {
  const v = Number(s.replace(',', '.').replace(/[^\d.]/g, ''));
  return s.trim() && Number.isFinite(v) ? Math.min(100, v) : null;
};
