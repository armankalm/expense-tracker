import { getPrefs } from './prefs';
import type { Account, Category } from './types';

/**
 * Тема «Имперская Казна» меняет и слова: названия разделов, стандартных категорий и геральдические цвета
 * (как в мокапе mockup/warhammer40k). Данные на сервере не меняются — только то, что видно на экране.
 */
const on = () => getPrefs().theme === 'imperium';

const TEXT = {
  home: ['Главная', 'Святилище'],
  inbox: ['Входящие', 'Донесения'],
  stats: ['Отчёт', 'Анналы'],
  accounts: ['Счета', 'Казна'],
  reminders: ['Напоминания', 'Литании'],
  spent: ['Потрачено в', 'Десятина ·'],
  quick: ['Напишите: «кофе 1200» и Enter', 'Изреките: «рекаф 1200» и Enter'],
  app: ['Общий кошелёк', 'Имперская Казна'],
} as const;

export const tt = (key: keyof typeof TEXT) => TEXT[key][on() ? 1 : 0];

/** Стандартные категории: имя по умолчанию → имя в теме */
const CAT_NAMES: Record<string, [string, string]> = {
  groc: ['Продукты', 'Провиант'],
  cafe: ['Кафе', 'Рекаф'],
  home: ['Дом', 'Обитель'],
  health: ['Здоровье', 'Апотекарий'],
  kids: ['Дети', 'Схола'],
  clothes: ['Одежда', 'Облачение'],
  other: ['Другое', 'Прочее'],
};

/** Палитра категорий → геральдические цвета */
const COLOR: Record<string, string> = {
  '#22C55E': '#8DB255', '#F59E0B': '#D9A441', '#3B82F6': '#7E9CB8', '#A855F7': '#9A78C2', '#EF4444': '#C8342A',
  '#EC4899': '#C97BA0', '#14B8A6': '#4FA394', '#F97316': '#D2742A', '#06B6D4': '#5FA8B8', '#64748B': '#8A7F6E',
};
const heraldic = (c: string) => COLOR[c.toUpperCase()] ?? c;

export function themeCategory(c: Category): Category {
  if (!on()) return c;
  const names = c.slug ? CAT_NAMES[c.slug] : undefined;
  return {
    ...c,
    name: names && c.name === names[0] ? names[1] : c.name,
    color: heraldic(c.color),
    // быстрая строка понимает и «рекаф 1200»
    keywords: c.slug === 'cafe' ? [...c.keywords, 'рекаф'] : c.keywords,
  };
}

/** Синий счёт по умолчанию становится багряным знаменем, остальные — геральдическими */
export function themeAccount(a: Account): Account {
  if (!on()) return a;
  return { ...a, color: a.color.toUpperCase() === '#3B82F6' ? '#B3261E' : heraldic(a.color) };
}
