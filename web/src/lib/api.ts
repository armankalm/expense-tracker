export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Сеть недоступна (а не ответ сервера с ошибкой) */
export const isOffline = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status >= 502;

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

export async function api<T>(path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
  const qs = init.query ? `?${new URLSearchParams(init.query)}` : '';
  let res: Response;
  try {
    res = await fetch(`/api${path}${qs}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: init.body ? { 'content-type': 'application/json' } : undefined,
      body: init.body ? JSON.stringify(init.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Нет сети');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) onUnauthorized?.();
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Ошибка ${res.status}`);
  return data as T;
}
