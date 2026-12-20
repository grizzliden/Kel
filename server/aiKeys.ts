// Свои ключи ИИ у каждого пользователя: кто платит за Claude и OpenAI.
// Ключи хранятся зашифрованными (AES-256-GCM, секрет KEYS_SECRET на сервере), клиенту не отдаются.
// Для запроса выбирается: свой ключ → ключ сервера (только владельцам из AI_OWNER_EMAILS) → нет ИИ.
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

export interface AiKeys { anthropic: string; openai: string; source: { anthropic: KeySource; openai: KeySource } }
export type KeySource = 'own' | 'server' | 'none';

const als = new AsyncLocalStorage<AiKeys>();
export const currentAi = () => als.getStore();

const env = (k: string) => (process.env[k] ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
// Без статического импорта: config.ts импортирует этот модуль
const store = async () => (await import('./storeInstance.js')).getStore();

function secretKey(): Buffer | null {
  const s = env('KEYS_SECRET') || (env('NODE_ENV') === 'production' ? '' : 'dev-only-keys-secret');
  return s ? crypto.createHash('sha256').update(s).digest() : null;
}
export const canStoreKeys = () => !!secretKey();

export function encryptKey(plain: string): string {
  const k = secretKey();
  if (!k) throw new Error('На сервере не задан KEYS_SECRET — хранить ключи нельзя');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptKey(blob: string | null | undefined): string {
  if (!blob) return '';
  const k = secretKey();
  const [v, iv, tag, data] = blob.split('.');
  if (!k || v !== 'v1' || !iv || !tag || !data) return '';
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
  } catch { return ''; } // сменили KEYS_SECRET — ключ придётся ввести заново
}

/** Владельцы ключей сервера. Пусто — ключами сервера пользуются все (как раньше). */
const ownerEmails = () => env('AI_OWNER_EMAILS').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);

// Кэш на минуту: свои ключи и «владелец ли» (ключи сервера берутся из окружения каждый раз)
const cache = new Map<string, { until: number; own: { anthropic: string; openai: string }; isOwner: boolean | null }>();
export const forgetAiKeys = (userId?: string) => (userId ? cache.delete(userId) : cache.clear());

export async function aiKeysFor(userId: string, email?: string | null): Promise<AiKeys> {
  let hit = cache.get(userId);
  if (!hit || hit.until < Date.now()) {
    const row = await (await store()).getUserKeys(userId).catch(() => null);
    hit = { until: Date.now() + 60_000, own: { anthropic: decryptKey(row?.anthropic_enc), openai: decryptKey(row?.openai_enc) }, isOwner: null };
    if (cache.size > 200) cache.clear();
    cache.set(userId, hit);
  }
  const owners = ownerEmails();
  let isOwner = !owners.length;
  if (!isOwner) {
    if (email) isOwner = owners.includes(email.toLowerCase());
    else {
      // Фоновые задачи (Siri, звонки, cron): email узнаём у Supabase и помним минуту
      if (hit.isOwner === null) {
        const mail = ((await (await store()).userEmail(userId).catch(() => null)) ?? '').toLowerCase();
        hit.isOwner = !!mail && owners.includes(mail);
      }
      isOwner = hit.isOwner;
    }
  }
  const pick = (mine: string, server: string): [string, KeySource] =>
    mine ? [mine, 'own'] : isOwner && server ? [server, 'server'] : ['', 'none'];
  const [a, as] = pick(hit.own.anthropic, env('ANTHROPIC_API_KEY'));
  const [o, os] = pick(hit.own.openai, env('OPENAI_API_KEY'));
  return { anthropic: a, openai: o, source: { anthropic: as, openai: os } };
}

/** Выполнить работу пользователя на его ключах (запрос, Siri, звонок, фоновая задача). */
export async function withUserAi<T>(userId: string, fn: () => Promise<T>, email?: string | null): Promise<T> {
  const keys = await aiKeysFor(userId, email);
  return als.run(keys, fn);
}

export const maskKey = (k: string) => (k ? `${k.slice(0, 7)}…${k.slice(-4)}` : null);

/** Проверка ключа бесплатным запросом списка моделей. */
export async function checkKey(kind: 'anthropic' | 'openai', key: string): Promise<string | null> {
  if (kind === 'anthropic' && !/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) return 'Ключ Claude начинается на sk-ant- — скопируйте его целиком';
  if (kind === 'openai' && !/^sk-[A-Za-z0-9_-]{20,}$/.test(key)) return 'Ключ OpenAI начинается на sk- — скопируйте его целиком';
  if (env('KEL_OFFLINE') || env('VITEST')) return null;
  const r = await fetch(kind === 'anthropic' ? 'https://api.anthropic.com/v1/models?limit=1' : 'https://api.openai.com/v1/models', {
    headers: kind === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { Authorization: `Bearer ${key}` },
  }).catch(() => null);
  if (!r) return 'Не удалось проверить ключ — нет связи. Попробуйте ещё раз';
  if (r.status === 401 || r.status === 403) return kind === 'anthropic' ? 'Claude не принял ключ' : 'OpenAI не принял ключ';
  return null;
}
