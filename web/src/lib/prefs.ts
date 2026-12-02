import { useSyncExternalStore } from 'react';

/** Настройки этого устройства: оформление и что показывать на главной. Хранятся в localStorage. */
export type Theme = 'default' | 'imperium';
export type Prefs = {
  theme: Theme;
  /** Рулетка «Купить шоколадку?» на главном экране */
  chocolate: boolean;
};

const KEY = 'prefs';
const DEFAULTS: Prefs = { theme: 'default', chocolate: false };

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) };
  } catch {
    return DEFAULTS;
  }
}

let current = load();
const listeners = new Set<() => void>();

export const getPrefs = () => current;

export function setPrefs(patch: Partial<Prefs>) {
  current = { ...current, ...patch };
  localStorage.setItem(KEY, JSON.stringify(current));
  if (patch.theme) void applyTheme(current.theme);
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const usePrefs = () => useSyncExternalStore(subscribe, getPrefs);

/* ---------- оформление ---------- */

const THEME_COLOR: Record<Theme, string> = { default: '#0B1220', imperium: '#0B0907' };
let imperiumLoaded: Promise<unknown> | null = null;

/**
 * Включает тему атрибутом на <html>. Стили, шрифты и иконки темы грузятся отдельным файлом
 * только при первом включении, поэтому обычное оформление ничего лишнего не скачивает.
 */
export async function applyTheme(theme: Theme) {
  if (theme === 'imperium') {
    imperiumLoaded ??= import('../themes/imperium');
    await imperiumLoaded;
  }
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
  // новый объект — чтобы React перерисовал иконки и подписи после загрузки темы
  current = { ...current };
  listeners.forEach((l) => l());
}

/** Вызывается до первого рендера: тема из прошлого запуска */
export const initTheme = () => applyTheme(current.theme);
