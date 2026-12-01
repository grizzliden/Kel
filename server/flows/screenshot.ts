// Разбор скриншотов (WhatsApp, подтверждения на иврите): дата, время, адрес, сумма, срок.
import { now } from '../../shared/time.js';
import { askJSON } from '../ai.js';
import { config } from '../config.js';

export interface Extracted {
  kind: 'appointment' | 'deadline' | 'payment' | 'info';
  title_ru: string;
  date: string | null;
  time: string | null;
  end_time: string | null;
  address: string | null;
  amount: number | null;
  currency: string | null;
  deadline: string | null;
  summary_ru: string;
  original_language: string;
}

const n = (t: object) => ({ anyOf: [t, { type: 'null' }] });
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['kind', 'title_ru', 'date', 'time', 'end_time', 'address', 'amount', 'currency', 'deadline', 'summary_ru', 'original_language'],
  properties: {
    kind: { type: 'string', enum: ['appointment', 'deadline', 'payment', 'info'] },
    title_ru: { type: 'string' }, date: n({ type: 'string' }), time: n({ type: 'string' }), end_time: n({ type: 'string' }),
    address: n({ type: 'string' }), amount: n({ type: 'number' }), currency: n({ type: 'string' }), deadline: n({ type: 'string' }),
    summary_ru: { type: 'string' }, original_language: { type: 'string' },
  },
};

export async function extractFromImage(base64: string, mime: string): Promise<Extracted> {
  if (!config.anthropicKey) throw new Error('Разбор скриншотов требует ANTHROPIC_API_KEY. Скрин можно прикрепить к записи вручную.');
  return askJSON<Extracted>({
    system: `Извлеки из скриншота (часто на иврите, из WhatsApp или подтверждения записи) ключевые данные. Сегодня ${now().toISODate()}, часовой пояс Asia/Jerusalem. Даты в формате YYYY-MM-DD, время HH:mm (24 ч). Израильские даты пишутся день/месяц. Если год не указан — ближайшая будущая дата. Заголовок и итог — по-русски, адрес оставь как в оригинале.`,
    content: [
      { type: 'image', source: { type: 'base64', media_type: mime as any, data: base64 } },
      { type: 'text', text: 'Что здесь за запись/срок/сумма?' },
    ],
    schema: SCHEMA,
    model: config.modelFor('medium'),
  });
}
