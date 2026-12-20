// Клиент Claude. Ключ — только на сервере (ANTHROPIC_API_KEY).
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

// Клиент на каждый ключ (у пользователей могут быть свои ключи)
const clients = new Map<string, Anthropic>();
export function claude(): Anthropic {
  const key = config.anthropicKey;
  if (!key) throw new Error('Нет ключа Claude: добавьте свой в «Настройки → Ключи ИИ»');
  let c = clients.get(key);
  if (!c) { if (clients.size > 20) clients.clear(); c = new Anthropic({ apiKey: key }); clients.set(key, c); }
  return c;
}

export type BetaParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/**
 * Запрос к Messages API. Включены серверные фолбэки: если модель отклонит запрос
 * по политике безопасности, API сам повторит его на подходящей модели.
 */
// Серверные фолбэки при отказе поддерживают Opus 5.5, Sonnet 5.5 и Fable; у Haiku их нет.
const supportsFallbacks = (model: string) => /^claude-(opus-5|sonnet-5-5|fable)/.test(model);

export async function ask(params: Omit<BetaParams, 'model'> & { model?: string }) {
  const model = params.model ?? config.modelFor('hard');
  const extra = supportsFallbacks(model)
    ? { betas: ['server-side-fallback-2026-07-01', ...(params.betas ?? [])], fallbacks: 'default' }
    : params.betas?.length ? { betas: params.betas } : {};
  const res = await claude().beta.messages.create({ ...params, model, ...extra } as BetaParams);
  return res;
}

export function textOf(msg: Anthropic.Beta.Messages.BetaMessage): string {
  return msg.content.filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text').map((b) => b.text).join('').trim();
}

/** Ответ строго по JSON-схеме (structured outputs). */
export async function askJSON<T>(opts: { system: string; content: Anthropic.Beta.Messages.BetaContentBlockParam[] | string; schema: Record<string, any>; maxTokens?: number; model?: string }): Promise<T> {
  const res = await ask({
    model: opts.model,
    max_tokens: opts.maxTokens ?? 4000,
    system: opts.system,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: opts.schema } },
    messages: [{ role: 'user', content: opts.content }],
  } as any);
  if (res.stop_reason === 'refusal') throw new Error('Модель отказалась обрабатывать запрос');
  return JSON.parse(textOf(res)) as T;
}
