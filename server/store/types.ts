import type { Settings } from '../../shared/types.js';

export type Table = 'events' | 'tasks' | 'errands' | 'messages' | 'attachments' | 'push_subs' | 'api_tokens' | 'recipes' | 'wishes';

export type Op = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'isnull' | 'notnull';
export interface Filter { field: string; op: Op; value: any }
export interface Query {
  filters?: Filter[];
  order?: { field: string; asc?: boolean };
  limit?: number;
}

/** Хранилище, привязанное к одному пользователю. */
export interface UserStore {
  readonly userId: string;
  list<T>(table: Table, q?: Query): Promise<T[]>;
  get<T>(table: Table, id: string): Promise<T | null>;
  insert<T>(table: Table, row: Record<string, any>): Promise<T>;
  update<T>(table: Table, id: string, patch: Record<string, any>): Promise<T>;
  remove(table: Table, id: string): Promise<void>;
  getSettings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<Settings>;
}

export interface UserKeysRow { anthropic_enc: string | null; openai_enc: string | null }

export interface StoreFactory {
  readonly kind: 'supabase' | 'file' | 'memory';
  /** Запросы от имени пользователя (в Supabase — с его JWT, работает RLS). */
  forUser(userId: string, accessToken?: string): UserStore;
  /** Серверные задачи (cron, вебхуки Twilio): сервисный доступ, фильтр по user_id обязателен. */
  service(userId: string): UserStore;
  /** Поручения, которым пора выполнить проверку (для всех пользователей). */
  dueErrands(nowISO: string): Promise<{ user_id: string; id: string }[]>;
  /** События, по которым пора отправить напоминание (для всех пользователей). */
  dueReminders(nowISO: string): Promise<{ user_id: string; id: string }[]>;
  /** Все серии повторов с напоминанием (для всех пользователей). До миграции 0004 — пусто. */
  recurringWithReminders(): Promise<any[]>;
  /** Удалить старую историю чата и вложения без события (старше даты). */
  purgeOld(beforeISO: string): Promise<void>;
  /** Пользователи, у которых включены push-уведомления. */
  pushUsers(): Promise<string[]>;
  /** Владелец личного ключа (Siri / календарь) по хэшу. */
  tokenOwner(hash: string): Promise<{ id: string; user_id: string; scope: string } | null>;
  /** Служебные секреты сервера (VAPID). */
  getSecret(key: string): Promise<string | null>;
  /** Сохранить секрет, если его ещё нет; возвращает итоговое значение. */
  setSecretOnce(key: string, value: string): Promise<string>;
  /** Зашифрованные ключи ИИ пользователя (только сервер). */
  getUserKeys(userId: string): Promise<UserKeysRow | null>;
  setUserKeys(userId: string, patch: Partial<UserKeysRow>): Promise<void>;
  /** Email пользователя (для фоновых задач: чьими ключами платить). */
  userEmail(userId: string): Promise<string | null>;
  /** Поиск поручения по id без пользователя — только для вебхуков с проверенной подписью. */
  errandOwner(errandId: string): Promise<string | null>;
}

export const TABLE_DEFAULTS: Record<Table, Record<string, any>> = {
  push_subs: { device: null },
  api_tokens: { last_used_at: null },
  wishes: { subtitle: null, details: {}, status: 'want', my_rating: null, notes: null, source: 'manual' },
  recipes: { servings: null, time_min: null, ingredients: [], steps: [], tags: [], notes: null, source_url: null, favorite: false },
  events: { all_day: false, location: null, kind: 'event', status: 'confirmed', reminder_min: 30, notes: null, source: 'manual', errand_id: null, attachment_ids: [] },
  tasks: { kind: 'task', notes: null, due_at: null, done: false, checklist: [], location: null, source: 'manual' },
  errands: { mode: 'test', params: {}, result: {}, summary: null, sources: [], event_id: null, question: null, options: [], handoff_url: null, next_check_at: null, follow_up_at: null, log: [] },
  messages: { meta: {} },
  attachments: { event_id: null, extracted: null },
};

export function matches(row: Record<string, any>, f: Filter): boolean {
  const v = row[f.field];
  switch (f.op) {
    case 'eq': return v === f.value;
    case 'neq': return v !== f.value;
    case 'gt': return v != null && v > f.value;
    case 'gte': return v != null && v >= f.value;
    case 'lt': return v != null && v < f.value;
    case 'lte': return v != null && v <= f.value;
    case 'in': return (f.value as any[]).includes(v);
    case 'isnull': return v == null;
    case 'notnull': return v != null;
  }
}
