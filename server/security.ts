// Безопасность API: заголовки, лимиты запросов, безопасные ошибки, сравнение секретов.
import crypto from 'node:crypto';

/** Сравнение секретов за постоянное время. */
export function safeEqual(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  const x = crypto.createHash('sha256').update(a).digest();
  const y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
}

/**
 * Ограничение частоты (скользящее окно, в памяти экземпляра).
 * На serverless это «лучшее усилие»: защищает от случайных циклов и перебора; жёсткий потолок
 * расходов задаётся лимитами в консолях Anthropic и OpenAI.
 */
const hits = new Map<string, number[]>();
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) { hits.set(key, arr); return false; }
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return true;
}
export const resetRateLimits = () => hits.clear();

/** Пользователю — только наши понятные сообщения (по-русски); внутренние детали — в лог. */
export function publicError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /[а-яё]/i.test(msg) && msg.length < 300 ? msg : 'Ошибка сервера. Попробуйте ещё раз.';
}

/** Лимиты по маршрутам: [запросов, окно мс]. */
export const LIMITS: Record<string, [number, number]> = {
  '/api/assistant': [30, 60_000],
  '/api/siri': [20, 60_000],
  '/api/stt': [30, 60_000],
  '/api/tts': [40, 60_000],
  '/api/screenshots': [30, 60_000],
  '/api/recipes/import': [20, 60_000],
  '/api/wishes/ingest': [60, 600_000],
  '/api/wishes/screenshot': [60, 600_000],
  '/api/wishes/scan': [200, 600_000],
  '/api/partner/accept': [5, 3_600_000],
  '/api/partner/invite': [10, 3_600_000],
  '/api/tokens': [20, 3_600_000],
  '/api/ai-keys': [60, 3_600_000],
  '/api/push/test': [10, 60_000],
  '/api/ical': [60, 60_000],
};
export function limitFor(path: string): [number, number] | null {
  for (const [p, l] of Object.entries(LIMITS)) if (path === p || path.startsWith(p + '/')) return l;
  return null;
}
