import { zValidator } from '@hono/zod-validator';
import type { ValidationTargets } from 'hono';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type { ZodType } from 'zod';

/** zValidator, который отдаёт клиенту {error: "<понятный текст>"} вместо дампа zod */
export const validate = <T extends keyof ValidationTargets, S extends ZodType>(target: T, schema: S) =>
  zValidator(target, schema, (r, c) => {
    if (!r.success) return c.json({ error: r.error.issues[0]?.message ?? 'Неверные данные' }, 400);
  });

/**
 * Простой лимит запросов по IP в памяти процесса (одного инстанса API достаточно).
 * IP берём из X-Forwarded-For: снаружи API доступен только через Caddy, который его выставляет.
 */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return createMiddleware(async (c, next) => {
    const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) throw new HTTPException(429, { message: 'Слишком много запросов, попробуйте позже' });
    recent.push(now);
    hits.set(ip, recent);
    if (hits.size > 10_000) hits.clear();
    await next();
  });
}
