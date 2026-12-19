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

export async function loadConfig(): Promise<AppConfig> {
  const r = await fetch('/api/config');
  if (!r.ok) throw new Error('Сервер недоступен');
  const cfg = (await r.json()) as AppConfig;
  if (cfg.authMode === 'supabase' && cfg.supabaseUrl && cfg.supabaseAnonKey) {
    const { createClient } = await import('@supabase/supabase-js');
    supabase = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  }
  return cfg;
}

export function setUnauthorizedHandler(fn: () => void) { onUnauthorized = fn; }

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
  if (r.status === 401) { onUnauthorized(); throw new Error('Нужен вход'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? `Ошибка ${r.status}`), { status: r.status, body: j });
  return j as T;
}

export const post = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const patch = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });
