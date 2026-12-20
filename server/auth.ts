// Личный вход. Два режима:
//  - Supabase Auth (продакшен): JWT пользователя + белый список email (ALLOWED_EMAILS);
//  - локальный (разработка): один пароль APP_PASSWORD → подписанный токен.
import crypto from 'node:crypto';
import { config } from './config.js';
import { verifySupabaseToken } from './store/supabaseStore.js';

export const LOCAL_USER_ID = '00000000-0000-4000-8000-000000000001';
let devSecret: string | null = null;

function secret() {
  if (config.sessionSecret) return config.sessionSecret;
  if (config.production) throw new Error('SESSION_SECRET обязателен в продакшене');
  devSecret ??= crypto.randomBytes(32).toString('hex');
  return devSecret;
}

const b64 = (s: string) => Buffer.from(s).toString('base64url');

export function issueLocalToken(days = 30) {
  const payload = b64(JSON.stringify({ uid: LOCAL_USER_ID, exp: Date.now() + days * 86400000 }));
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyLocalToken(token: string) {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return data.exp > Date.now() ? { id: data.uid as string } : null;
}

// Простая защита от перебора пароля
const attempts = new Map<string, { n: number; until: number }>();
export function checkPassword(password: string, ip: string): { ok: boolean; error?: string } {
  const a = attempts.get(ip);
  if (a && a.until > Date.now()) return { ok: false, error: 'Слишком много попыток. Подождите минуту.' };
  const expected = config.appPassword || (config.production ? '' : 'dev');
  const ok = !!expected && password.length === expected.length && crypto.timingSafeEqual(Buffer.from(password), Buffer.from(expected));
  if (!ok) {
    const n = (a?.n ?? 0) + 1;
    attempts.set(ip, { n, until: n >= 5 ? Date.now() + 60000 : 0 });
    return { ok: false, error: 'Неверный пароль' };
  }
  attempts.delete(ip);
  return { ok: true };
}

// Проверенные токены Supabase — на минуту в памяти, чтобы не ходить в Supabase Auth на каждый запрос.
// Ключ — хэш токена (сам токен не храним), срок — не дольше exp токена.
const verified = new Map<string, { until: number; user: Awaited<ReturnType<typeof verifySupabaseToken>> }>();
const AUTH_CACHE_MS = 60_000;
export const clearAuthCache = () => verified.clear();
async function cachedSupabaseUser(token: string) {
  const key = crypto.createHash('sha256').update(token).digest('base64url');
  const hit = verified.get(key);
  if (hit && hit.until > Date.now()) return hit.user;
  const user = await verifySupabaseToken(config.supabaseUrl, config.supabaseAnonKey, token);
  if (user) {
    let exp = Infinity;
    try { exp = Number(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp) * 1000 || Infinity; } catch { /* */ }
    if (verified.size > 500) verified.clear();
    verified.set(key, { until: Math.min(Date.now() + AUTH_CACHE_MS, exp), user });
  }
  return user;
}

export async function authenticate(authHeader: string | undefined): Promise<{ id: string; token: string; email?: string | null; mfaRequired?: boolean } | null> {
  const token = authHeader?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  if (config.useSupabase) {
    const user = await cachedSupabaseUser(token);
    if (!user) return null;
    const allowed = config.allowedEmails;
    if (!allowed.length || !allowed.includes(user.email.toLowerCase())) return null; // закрытое приложение
    // Подключён второй фактор — без кода (aal2) данные не отдаём
    if (user.hasMfa && user.aal !== 'aal2') return { id: user.id, token, mfaRequired: true };
    return { id: user.id, token, email: user.email };
  }
  const u = verifyLocalToken(token);
  return u ? { id: u.id, token } : null;
}
