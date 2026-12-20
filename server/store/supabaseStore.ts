// Хранилище в Supabase Postgres. Запросы пользователя идут с его JWT — работает RLS.
// Сервисный ключ используется только для cron и вебхуков (с явным фильтром по user_id).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types.js';
import { TABLE_DEFAULTS, type Query, type StoreFactory, type Table, type UserStore } from './types.js';

interface Cfg { url: string; anonKey: string; serviceKey?: string }

function applyQuery(qb: any, q: Query) {
  for (const f of q.filters ?? []) {
    if (f.op === 'isnull') qb = qb.is(f.field, null);
    else if (f.op === 'notnull') qb = qb.not(f.field, 'is', null);
    else qb = qb[f.op](f.field, f.value);
  }
  if (q.order) qb = qb.order(q.order.field, { ascending: q.order.asc ?? true });
  if (q.limit) qb = qb.limit(q.limit);
  return qb;
}

function makeUserStore(sb: SupabaseClient, userId: string): UserStore {
  const check = <T>(res: { data: T; error: any }) => {
    if (res.error) throw new Error(res.error.message);
    return res.data;
  };
  return {
    userId,
    async list<T>(table: Table, q: Query = {}) {
      return check(await applyQuery(sb.from(table).select('*').eq('user_id', userId), q)) as T[];
    },
    async get<T>(table: Table, id: string) {
      return check(await sb.from(table).select('*').eq('user_id', userId).eq('id', id).maybeSingle()) as T | null;
    },
    async insert<T>(table: Table, row: Record<string, any>) {
      return check(await sb.from(table).insert({ ...TABLE_DEFAULTS[table], ...row, user_id: userId }).select('*').single()) as T;
    },
    async update<T>(table: Table, id: string, patch: Record<string, any>) {
      const { id: _i, user_id: _u, created_at: _c, ...rest } = patch;
      return check(await sb.from(table).update({ ...rest, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('id', id).select('*').single()) as T;
    },
    async remove(table: Table, id: string) {
      check(await sb.from(table).delete().eq('user_id', userId).eq('id', id));
    },
    async getSettings() {
      const row = check(await sb.from('profiles').select('settings').eq('user_id', userId).maybeSingle()) as { settings: Partial<Settings> } | null;
      const s = row?.settings ?? {};
      return { ...DEFAULT_SETTINGS, ...s, calmark: { ...DEFAULT_SETTINGS.calmark, ...(s.calmark ?? {}) } };
    },
    async saveSettings(s: Settings) {
      check(await sb.from('profiles').upsert({ user_id: userId, settings: s }));
      return s;
    },
  };
}

export function createSupabaseStore(cfg: Cfg): StoreFactory {
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  const serviceClient = cfg.serviceKey ? createClient(cfg.url, cfg.serviceKey, opts) : null;
  const needService = () => {
    if (!serviceClient) throw new Error('SUPABASE_SERVICE_ROLE_KEY не задан — фоновые задачи и вебхуки недоступны');
    return serviceClient;
  };
  return {
    kind: 'supabase',
    forUser(userId, token) {
      const sb = createClient(cfg.url, cfg.anonKey, { ...opts, global: { headers: { Authorization: `Bearer ${token}` } } });
      return makeUserStore(sb, userId);
    },
    service: (userId) => makeUserStore(needService(), userId),
    async dueErrands(nowISO) {
      const { data, error } = await needService()
        .from('errands')
        .select('id,user_id')
        .lte('next_check_at', nowISO)
        .not('status', 'in', '(confirmed,done,failed,cancelled)');
      if (error) throw new Error(error.message);
      return data ?? [];
    },
    async dueReminders(nowISO) {
      const now = Date.parse(nowISO);
      const { data, error } = await needService()
        .from('events')
        .select('*')
        .is('reminded_at', null)
        .not('reminder_min', 'is', null)
        .eq('all_day', false)
        .neq('status', 'cancelled')
        .gt('start_at', new Date(now - 15 * 60000).toISOString())
        .lte('start_at', new Date(now + 8 * 86400000).toISOString());
      if (error) throw new Error(error.message);
      return (data ?? []).filter((e: any) => !e.recurrence && Date.parse(e.start_at) - e.reminder_min * 60000 <= now).map((e: any) => ({ user_id: e.user_id, id: e.id }));
    },
    async purgeOld(beforeISO) {
      const sb = needService();
      await sb.from('messages').delete().lt('created_at', beforeISO);
      await sb.from('attachments').delete().is('event_id', null).lt('created_at', beforeISO);
    },
    async pushUsers() {
      const { data, error } = await needService().from('push_subs').select('user_id');
      if (error) return [];
      return [...new Set((data ?? []).map((x: any) => x.user_id as string))];
    },
    async tokenOwner(hash) {
      const { data, error } = await needService().from('api_tokens').select('id,user_id,scope').eq('token_hash', hash).maybeSingle();
      if (error) return null;
      return data ?? null;
    },
    async recurringWithReminders() {
      const { data, error } = await needService().from('events').select('*')
        .not('recurrence', 'is', null).not('reminder_min', 'is', null).eq('all_day', false).neq('status', 'cancelled');
      if (error) return []; // миграция 0004 ещё не применена
      return data ?? [];
    },
    async getUserKeys(userId) {
      const { data, error } = await needService().from('user_ai_keys').select('anthropic_enc, openai_enc').eq('user_id', userId).maybeSingle();
      if (error) throw new Error(error.message);
      return data ?? null;
    },
    async setUserKeys(userId, patch) {
      const { error } = await needService().from('user_ai_keys').upsert({ user_id: userId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
      if (error) throw new Error(error.message);
    },
    async userEmail(userId) {
      const { data, error } = await needService().auth.admin.getUserById(userId);
      return error ? null : data.user?.email ?? null;
    },
    async getSecret(key) {
      const { data, error } = await needService().from('app_secrets').select('value').eq('key', key).maybeSingle();
      if (error) throw new Error(error.message);
      return data?.value ?? null;
    },
    async setSecretOnce(key, value) {
      const sb = needService();
      const { error } = await sb.from('app_secrets').upsert({ key, value }, { onConflict: 'key', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      const { data } = await sb.from('app_secrets').select('value').eq('key', key).single();
      return data!.value as string;
    },
    async errandOwner(id) {
      const { data } = await needService().from('errands').select('user_id').eq('id', id).maybeSingle();
      return data?.user_id ?? null;
    },
  };
}

export async function verifySupabaseToken(url: string, anonKey: string, token: string) {
  const sb = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  // Уровень входа (aal1 — пароль, aal2 — пароль + код). Токен уже проверен getUser, поэтому читаем его поле.
  let aal = 'aal1';
  try { aal = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).aal ?? 'aal1'; } catch { /* */ }
  const hasMfa = (data.user.factors ?? []).some((f: any) => f.status === 'verified');
  return { id: data.user.id, email: data.user.email ?? '', aal, hasMfa };
}
