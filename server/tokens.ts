// Личные ключи: для Siri («Команды») и для подписки на календарь. Хранится только хэш.
import crypto from 'node:crypto';
import { getStore } from './storeInstance.js';
import type { UserStore } from './store/types.js';

export type TokenScope = 'assistant' | 'ical';

export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

export async function issueToken(s: UserStore, scope: TokenScope) {
  // один действующий ключ на назначение: старый отзываем
  for (const t of await s.list<any>('api_tokens', { filters: [{ field: 'scope', op: 'eq', value: scope }] })) await s.remove('api_tokens', t.id);
  const token = `kel_${scope === 'ical' ? 'cal' : 'siri'}_${crypto.randomBytes(24).toString('base64url')}`;
  await s.insert('api_tokens', { scope, token_hash: hashToken(token), prefix: token.slice(0, 12) });
  return token;
}

/** Проверить ключ нужного назначения; вернуть хранилище владельца. */
export async function storeForToken(token: string | undefined, scope: TokenScope): Promise<UserStore | null> {
  if (!token || !token.startsWith('kel_')) return null;
  const owner = await getStore().tokenOwner(hashToken(token));
  if (!owner || owner.scope !== scope) return null;
  const s = getStore().service(owner.user_id);
  s.update('api_tokens', owner.id, { last_used_at: new Date().toISOString() }).catch(() => {});
  return s;
}
