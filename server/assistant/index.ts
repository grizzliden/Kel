// Вход помощника: история разговора + выбор движка (Claude или локальные правила).
import type { AssistantReply, ChatMessage } from '../../shared/types.js';
import { config } from '../config.js';
import type { UserStore } from '../store/types.js';
import { runClaude } from './claude.js';
import { runLocal } from './local.js';

const HISTORY_WINDOW_MS = 6 * 3600 * 1000; // контекст разговора — последние 6 часов

export async function recentHistory(s: UserStore, limit = 16): Promise<ChatMessage[]> {
  const since = new Date(Date.now() - HISTORY_WINDOW_MS).toISOString();
  const rows = await s.list<ChatMessage>('messages', { filters: [{ field: 'created_at', op: 'gte', value: since }], order: { field: 'created_at', asc: false }, limit });
  return rows.reverse();
}

export async function handleMessage(s: UserStore, text: string): Promise<AssistantReply> {
  const clean = text.trim().slice(0, 4000);
  if (!clean) return { reply: 'Не расслышал. Повторите, пожалуйста.', actions: [], engine: 'local' };
  const history = await recentHistory(s);
  await s.insert('messages', { role: 'user', content: clean, meta: {} });

  let out: AssistantReply;
  if (config.anthropicKey) {
    try {
      const r = await runClaude(s, clean, history);
      out = { ...r, engine: 'claude' };
    } catch (e: any) {
      console.error('Claude error:', e.message);
      if (e.actions?.length) {
        out = { reply: `Часть сделал, но ИИ прервался: ${e.message}. Проверьте результат.`, actions: e.actions, engine: 'claude' };
        await s.insert('messages', { role: 'assistant', content: out.reply, meta: { engine: 'claude', actions: out.actions } });
        return out;
      }
      const r = await runLocal(s, clean, history);
      out = { reply: `${r.reply} (ИИ недоступен: ответил локальный разбор)`, actions: r.actions, engine: 'local', pending: !!r.pending };
      await s.insert('messages', { role: 'assistant', content: out.reply, meta: { engine: 'local', actions: out.actions, pending: r.pending } });
      return out;
    }
  } else {
    const r = await runLocal(s, clean, history);
    out = { reply: r.reply, actions: r.actions, engine: 'local', pending: !!r.pending };
    await s.insert('messages', { role: 'assistant', content: out.reply, meta: { engine: 'local', actions: out.actions, pending: r.pending } });
    return out;
  }
  await s.insert('messages', { role: 'assistant', content: out.reply, meta: { engine: out.engine, actions: out.actions } });
  return out;
}
