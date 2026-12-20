import type { SupabaseClient } from '@supabase/supabase-js';
import type { IntegrationStatus } from '../../shared/types';

export interface AppConfig {
  authMode: 'supabase' | 'local';
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  serverStt: boolean;
  serverTts: boolean;
  integrations: IntegrationStatus[];
}

const TOKEN_KEY = 'pm_token';
let supabase: SupabaseClient | null = null;
let onUnauthorized: () => void = () => {};

const safeLS = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* */ } },
};

const CFG_KEY = 'kel:cfg';
async function fetchConfig(): Promise<AppConfig> {
  const r = await fetch('/api/config');
  if (!r.ok) throw new Error('Сервер недоступен');
  const cfg = (await r.json()) as AppConfig;
  safeLS.set(CFG_KEY, JSON.stringify(cfg));
  return cfg;
}

/** Настройки сервера: при повторном запуске — сразу из памяти телефона, а свежие подтягиваются в фоне. */
export async function loadConfig(): Promise<AppConfig> {
  let cfg: AppConfig | null = null;
  try { cfg = JSON.parse(safeLS.get(CFG_KEY) ?? 'null'); } catch { /* */ }
  if (cfg) void fetchConfig().catch(() => {});
  else cfg = await fetchConfig();
  if (cfg.authMode === 'supabase' && cfg.supabaseUrl && cfg.supabaseAnonKey) {
    const { createClient } = await import('@supabase/supabase-js');
    supabase = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  }
  return cfg;
}

export function setUnauthorizedHandler(fn: () => void) { onUnauthorized = fn; }
let onMfa: () => void = () => {};
export function setMfaHandler(fn: () => void) { onMfa = fn; }

// ---------- Двухфакторный вход (Supabase MFA, TOTP) ----------
export const mfaSupported = () => !!supabase;

/** Нужен ли код для этой сессии (фактор есть, а вход пока только по паролю). */
export async function mfaNeeded(): Promise<boolean> {
  if (!supabase) return false;
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return data?.currentLevel === 'aal1' && data?.nextLevel === 'aal2';
}
export async function mfaFactors() {
  if (!supabase) return [];
  const { data } = await supabase.auth.mfa.listFactors();
  return (data?.totp ?? []).filter((f) => f.status === 'verified');
}
export async function mfaEnroll() {
  const { data, error } = await supabase!.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Кэл ${new Date().toISOString().slice(0, 10)}` });
  if (error) throw new Error(error.message);
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}
export async function mfaVerify(code: string, factorId?: string) {
  const id = factorId ?? (await mfaFactors())[0]?.id;
  if (!id) throw new Error('Второй фактор не подключён');
  const { error } = await supabase!.auth.mfa.challengeAndVerify({ factorId: id, code: code.trim() });
  if (error) throw new Error(/invalid|incorrect/i.test(error.message) ? 'Неверный код' : error.message);
}
export async function mfaUnenroll(factorId: string) {
  const { error } = await supabase!.auth.mfa.unenroll({ factorId });
  if (error) throw new Error(error.message);
}

async function token(): Promise<string | null> {
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }
  return safeLS.get(TOKEN_KEY);
}

export async function isSignedIn() { return !!(await token()); }

export async function authHeader(): Promise<Record<string, string>> {
  const t = await token();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export async function signIn(emailOrPassword: { email?: string; password: string }) {
  if (supabase) {
    const { error } = await supabase.auth.signInWithPassword({ email: emailOrPassword.email ?? '', password: emailOrPassword.password });
    if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Неверный email или пароль' : error.message);
    // проверка, что email в списке разрешённых
    if (await mfaNeeded()) return; // дальше — экран кода
    try { await api('/me'); } catch (e) { await supabase.auth.signOut(); throw new Error('Этот аккаунт не допущен к приложению'); }
    return;
  }
  const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: emailOrPassword.password }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? 'Ошибка входа');
  safeLS.set(TOKEN_KEY, j.token);
}

export async function signOut() {
  if (supabase) await supabase.auth.signOut();
  safeLS.del(TOKEN_KEY);
  clearCache();
  onUnauthorized();
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const t = await token();
  const isForm = init.body instanceof FormData;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  const r = await fetch(`/api${path}`, {
    signal: ctrl.signal,
    ...init,
    headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(init.headers ?? {}) },
  }).catch((e) => {
    throw new Error(e.name === 'AbortError' ? 'Сервер не ответил за 90 секунд' : 'Нет связи с сервером');
  }).finally(() => clearTimeout(timer));
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.mfa_required) { onMfa(); throw new Error('Нужен код подтверждения'); }
  if (r.status === 401) { clearCache(); onUnauthorized(); throw new Error('Нужен вход'); }
  if (!r.ok) throw Object.assign(new Error(j.error ?? `Ошибка ${r.status}`), { status: r.status, body: j });
  return j as T;
}

export const post = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const patch = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

// ---------- Быстрый показ: сначала то, что было в прошлый раз, затем свежее ----------
const CACHE_PREFIX = 'kel:c:';
const memo = new Map<string, unknown>();
const loadedFromServer = new Set<string>();

export function cachedValue<T>(path: string): T | undefined {
  if (memo.has(path)) return memo.get(path) as T;
  try {
    const raw = safeLS.get(CACHE_PREFIX + path);
    if (raw) { const v = JSON.parse(raw) as T; memo.set(path, v); return v; }
  } catch { /* */ }
  return undefined;
}

/**
 * GET с мгновенным показом: onData вызывается сразу с сохранённым ответом (если есть),
 * потом — со свежим с сервера. Данные лежат только на этом телефоне и стираются при выходе.
 */
export async function apiSWR<T>(path: string, onData: (d: T) => void): Promise<T> {
  // Сохранённое показываем только при первом открытии: после изменений ждём свежее, без «мигания» старым
  const old = loadedFromServer.has(path) ? undefined : cachedValue<T>(path);
  if (old !== undefined) onData(old);
  const fresh = await api<T>(path);
  loadedFromServer.add(path);
  memo.set(path, fresh);
  try { safeLS.set(CACHE_PREFIX + path, JSON.stringify(fresh)); } catch { /* */ }
  onData(fresh);
  return fresh;
}

export function clearCache() {
  memo.clear();
  loadedFromServer.clear();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(CACHE_PREFIX)) localStorage.removeItem(k);
    }
  } catch { /* */ }
}
