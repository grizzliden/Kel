// Вход помощника: история разговора + выбор движка (Claude или локальные правила).
import type { AssistantReply, ChatMessage } from '../../shared/types.js';
import { config } from '../config.js';
import type { UserStore } from '../store/types.js';
import { runClaude } from './claude.js';
import { classify } from './router.js';
import { runLocal } from './local.js';

const HISTORY_WINDOW_MS = 6 * 3600 * 1000; // контекст разговора — последние 6 часов

export async function recentHistory(s: UserStore, limit = 16): Promise<ChatMessage[]> {
  const since = new Date(Date.now() - HISTORY_WINDOW_MS).toISOString();
  const rows = await s.list<ChatMessage>('messages', { filters: [{ field: 'created_at', op: 'gte', value: since }], order: { field: 'created_at', asc: false }, limit });
  return rows.reverse();
}

/** Причина ошибки Claude — коротко и по-русски, без секретов. */
export function explainAiError(e: any): string {
  const status = e?.status ?? e?.cause?.status ?? Number(String(e?.message ?? '').match(/^(\d{3})\b/)?.[1] ?? 0);
  const raw = String(e?.message ?? '');
  const msg = String(e?.error?.error?.message ?? raw.match(/"message":"([^"]+)"/)?.[1] ?? raw).slice(0, 160);
  if (status === 401) return 'ключ Claude не принят — проверьте его в «Настройки → Ключи ИИ» (начинается на sk-ant-, скопирован целиком)';
  if (status === 403) return 'у ключа нет доступа к API';
  if (/credit balance|billing|purchase credits/i.test(msg)) return 'на счёте Anthropic нет средств — пополните Billing в console.anthropic.com';
  if (status === 404) return `модель недоступна для вашего ключа: ${msg}`;
  if (status === 429) return 'превышен лимит запросов, попробуйте через минуту';
  if (status === 529 || status >= 500) return 'сервис Anthropic перегружен, попробуйте позже';
  if (status === 400) return `запрос отклонён: ${msg}`;
  return msg || 'неизвестная ошибка';
}

export async function handleMessage(s: UserStore, text: string): Promise<AssistantReply> {
  const clean = text.trim().slice(0, 4000);
  if (!clean) return { reply: 'Не расслышал. Повторите, пожалуйста.', actions: [], engine: 'local' };
  const history = await recentHistory(s);
  // Сохраняем реплику параллельно с работой ИИ (порядок сохраняется: ответ пишется после неё)
  const userSaved = s.insert('messages', { role: 'user', content: clean, meta: {} });
  userSaved.catch(() => {}); // ошибка всплывёт в save()
  const save = async (row: Record<string, any>) => { await userSaved; await s.insert('messages', row); };

  let out: AssistantReply;
  if (config.anthropicKey) {
    const tier = classify(clean, history);
    try {
      let r;
      try {
        r = await runClaude(s, clean, history, tier);
      } catch (e: any) {
        // Дешёвая модель упала до каких-либо действий — повторяем на самой сильной
        if (tier === 'hard' || e.actions?.length) throw e;
        console.error(`Claude (${tier}) error, escalating:`, e.message);
        r = await runClaude(s, clean, history, 'hard');
      }
      out = { reply: r.reply, actions: r.actions, engine: 'claude', model: r.model };
      await save({ role: 'assistant', content: out.reply, meta: { engine: 'claude', actions: out.actions, tier, model: r.model } });
      return out;
    } catch (e: any) {
      console.error('Claude error:', e.message);
      if (e.actions?.length) {
        out = { reply: `Часть сделал, но ИИ прервался: ${e.message}. Проверьте результат.`, actions: e.actions, engine: 'claude' };
        await save({ role: 'assistant', content: out.reply, meta: { engine: 'claude', actions: out.actions } });
        return out;
      }
      const r = await runLocal(s, clean, history);
      out = { reply: `${r.reply}\n\n⚠️ ИИ недоступен (${explainAiError(e)}) — ответил локальный разбор.`, actions: r.actions, engine: 'local', pending: !!r.pending };
      await save({ role: 'assistant', content: out.reply, meta: { engine: 'local', actions: out.actions, pending: r.pending } });
      return out;
    }
  } else {
    const r = await runLocal(s, clean, history);
    out = { reply: r.reply, actions: r.actions, engine: 'local', pending: !!r.pending };
    await save({ role: 'assistant', content: out.reply, meta: { engine: 'local', actions: out.actions, pending: r.pending } });
    return out;
  }
}
