import { api, ApiError, isOffline } from './api';
import type { Expense } from './types';

/**
 * Офлайн-очередь трат. Трата сначала кладётся в localStorage, потом отправляется.
 * id создаёт клиент, поэтому повторная отправка после обрыва связи не создаёт дубль.
 */
export type NewExpense = Pick<Expense, 'id' | 'accountId' | 'categoryId' | 'amount' | 'note' | 'paidBy' | 'spentAt'> & { source?: 'manual' | 'qr' };

const KEY = 'pending-expenses';
const listeners = new Set<() => void>();

export const pending = (): NewExpense[] => JSON.parse(localStorage.getItem(KEY) ?? '[]');
const save = (list: NewExpense[]) => {
  localStorage.setItem(KEY, JSON.stringify(list));
  listeners.forEach((fn) => fn());
};
export const onQueueChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

async function send(e: NewExpense) {
  await api('/expenses', { body: { ...e, note: e.note || null } });
  save(pending().filter((p) => p.id !== e.id));
}

/** Возвращает true, если ушло на сервер сразу, false — если осталось в очереди */
export async function enqueue(e: NewExpense): Promise<boolean> {
  save([...pending(), e]);
  try {
    await send(e);
    return true;
  } catch (err) {
    if (isOffline(err)) return false;
    save(pending().filter((p) => p.id !== e.id));
    throw err;
  }
}

export const dequeue = (id: string) => save(pending().filter((p) => p.id !== id));

let flushing = false;
export async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    for (const e of pending()) {
      try {
        await send(e);
      } catch (err) {
        if (isOffline(err)) break;
        // Сервер отверг (счёт удалён, нет доступа): дальше пытаться бессмысленно
        if (err instanceof ApiError && err.status !== 401) dequeue(e.id);
        else break;
      }
    }
  } finally {
    flushing = false;
  }
}

window.addEventListener('online', () => void flush());
