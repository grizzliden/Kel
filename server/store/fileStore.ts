// Локальное хранилище для разработки и тестов: JSON-файл (или только память).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types.js';
import { matches, TABLE_DEFAULTS, type Query, type StoreFactory, type Table, type UserStore, type UserKeysRow } from './types.js';

interface DB {
  events: any[]; tasks: any[]; errands: any[]; messages: any[]; attachments: any[]; push_subs: any[]; api_tokens: any[]; recipes: any[]; wishes: any[]; userKeys?: Record<string, UserKeysRow>;
  profiles: Record<string, Settings>;
  secrets: Record<string, string>;
}

const empty = (): DB => ({ events: [], tasks: [], errands: [], messages: [], attachments: [], push_subs: [], api_tokens: [], recipes: [], wishes: [], profiles: {}, secrets: {} });

export function createFileStore(file: string | null): StoreFactory {
  let db: DB = empty();
  if (file && fs.existsSync(file)) {
    try { db = { ...empty(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { db = empty(); }
  }
  let timer: NodeJS.Timeout | null = null;
  const persist = () => {
    if (!file) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(db));
      fs.renameSync(file + '.tmp', file);
    }, 50);
  };

  const userStore = (userId: string): UserStore => ({
    userId,
    async list<T>(table: Table, q: Query = {}) {
      let rows = db[table].filter((r) => r.user_id === userId);
      for (const f of q.filters ?? []) rows = rows.filter((r) => matches(r, f));
      if (q.order) {
        const { field, asc = true } = q.order;
        rows = [...rows].sort((a, b) => ((a[field] ?? '') < (b[field] ?? '') ? -1 : (a[field] ?? '') > (b[field] ?? '') ? 1 : 0) * (asc ? 1 : -1));
      }
      if (q.limit) rows = rows.slice(0, q.limit);
      return structuredClone(rows) as T[];
    },
    async get<T>(table: Table, id: string) {
      const r = db[table].find((x) => x.id === id && x.user_id === userId);
      return r ? (structuredClone(r) as T) : null;
    },
    async insert<T>(table: Table, row: Record<string, any>) {
      const ts = new Date().toISOString();
      const rec = { ...TABLE_DEFAULTS[table], ...row, id: row.id ?? crypto.randomUUID(), user_id: userId, created_at: ts, updated_at: ts };
      db[table].push(rec);
      persist();
      return structuredClone(rec) as T;
    },
    async update<T>(table: Table, id: string, patch: Record<string, any>) {
      const r = db[table].find((x) => x.id === id && x.user_id === userId);
      if (!r) throw new Error('Запись не найдена');
      const { id: _i, user_id: _u, created_at: _c, ...rest } = patch;
      Object.assign(r, rest, { updated_at: new Date().toISOString() });
      persist();
      return structuredClone(r) as T;
    },
    async remove(table: Table, id: string) {
      db[table] = db[table].filter((x) => !(x.id === id && x.user_id === userId));
      persist();
    },
    async getSettings() {
      const s = db.profiles[userId];
      return { ...DEFAULT_SETTINGS, ...s, calmark: { ...DEFAULT_SETTINGS.calmark, ...(s?.calmark ?? {}) } };
    },
    async saveSettings(s: Settings) {
      db.profiles[userId] = s;
      persist();
      return s;
    },
  });

  return {
    kind: file ? 'file' : 'memory',
    forUser: (userId) => userStore(userId),
    service: (userId) => userStore(userId),
    async dueErrands(nowISO) {
      return db.errands
        .filter((e) => e.next_check_at && e.next_check_at <= nowISO && !['confirmed', 'done', 'failed', 'cancelled'].includes(e.status))
        .map((e) => ({ user_id: e.user_id, id: e.id }));
    },
    async errandOwner(id) {
      return db.errands.find((e) => e.id === id)?.user_id ?? null;
    },
    async dueReminders(nowISO) {
      const now = Date.parse(nowISO);
      return db.events
        .filter((e) => e.reminder_min != null && !e.reminded_at && e.status !== 'cancelled' && !e.all_day && !e.recurrence)
        .filter((e) => { const st = Date.parse(e.start_at); return st > now - 15 * 60000 && st - e.reminder_min * 60000 <= now; })
        .map((e) => ({ user_id: e.user_id, id: e.id }));
    },
    async purgeOld(beforeISO) {
      db.messages = db.messages.filter((m) => m.created_at >= beforeISO);
      db.attachments = db.attachments.filter((a) => a.event_id || a.created_at >= beforeISO);
      persist();
    },
    async pushUsers() {
      return [...new Set(db.push_subs.map((x) => x.user_id as string))];
    },
    async tokenOwner(hash) {
      const t = db.api_tokens.find((x) => x.token_hash === hash);
      return t ? { id: t.id, user_id: t.user_id, scope: t.scope } : null;
    },
    async recurringWithReminders() {
      return db.events.filter((e) => e.recurrence && e.reminder_min != null && e.status !== 'cancelled' && !e.all_day).map((e) => structuredClone(e));
    },
    async getSecret(key) {
      return db.secrets[key] ?? null;
    },
    async getUserKeys(userId) {
      return db.userKeys?.[userId] ?? null;
    },
    async setUserKeys(userId, patch) {
      db.userKeys ??= {};
      db.userKeys[userId] = { ...{ anthropic_enc: null, openai_enc: null }, ...db.userKeys[userId], ...patch } as UserKeysRow;
      persist();
    },
    async userEmail() {
      return null; // локальный режим — один пользователь
    },
    async setSecretOnce(key, value) {
      db.secrets[key] ??= value;
      persist();
      return db.secrets[key];
    },
  };
}
