// Разбор скриншотов (WhatsApp, подтверждения на иврите): дата, время, адрес, сумма, срок.
import { now } from '../../shared/time.js';
import { askJSON } from '../ai.js';
import { config } from '../config.js';

export interface Extracted {
  kind: 'appointment' | 'deadline' | 'payment' | 'bill' | 'letter' | 'schedule' | 'recipe' | 'wish' | 'info';
  sender: string | null;
  action_ru: string | null;
  action_required: boolean;
  payment_ref: string | null;
  translation_ru: string | null;
  shifts: { date: string; start: string; end: string }[] | null;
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
  required: ['kind', 'shifts', 'sender', 'action_ru', 'action_required', 'payment_ref', 'translation_ru', 'title_ru', 'date', 'time', 'end_time', 'address', 'amount', 'currency', 'deadline', 'summary_ru', 'original_language'],
  properties: {
    kind: { type: 'string', enum: ['appointment', 'deadline', 'payment', 'bill', 'letter', 'schedule', 'recipe', 'wish', 'info'] },
    shifts: n({ type: 'array', items: { type: 'object', additionalProperties: false, required: ['date', 'start', 'end'], properties: { date: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' } } } }),
    sender: n({ type: 'string' }), action_ru: n({ type: 'string' }), action_required: { type: 'boolean' },
    payment_ref: n({ type: 'string' }), translation_ru: n({ type: 'string' }),
    title_ru: { type: 'string' }, date: n({ type: 'string' }), time: n({ type: 'string' }), end_time: n({ type: 'string' }),
    address: n({ type: 'string' }), amount: n({ type: 'number' }), currency: n({ type: 'string' }), deadline: n({ type: 'string' }),
    summary_ru: { type: 'string' }, original_language: { type: 'string' },
  },
};

export async function extractFromImage(base64: string, mime: string): Promise<Extracted> {
  const media = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } }
    : { type: 'image', source: { type: 'base64', media_type: mime as any, data: base64 } };
  if (!config.anthropicKey) throw new Error('Для разбора скриншотов нужен ключ Claude («Настройки → Ключи ИИ»). Скрин можно прикрепить к записи вручную.');
  return askJSON<Extracted>({
    system: `Ты помогаешь русскоязычному жителю Израиля понять документ: скриншот WhatsApp, подтверждение записи, письмо (ирия/муниципалитет, Битуах Леуми, налоговая, банк, больничная касса) или счёт (электричество, вода, арнона, газ, связь, штраф). Извлеки ключевые данные.
sender — кто прислал (по-русски, с оригинальным названием в скобках). action_ru — что конкретно от человека хотят, одним-двумя предложениями («Оплатить 412 ₪ до 15.01 через сайт ирии или в банке»); null, если ничего не нужно. action_required — нужно ли что-то сделать. payment_ref — номер счёта/плательщика/штрафа для оплаты, если есть. translation_ru — краткий пересказ всего документа по-русски (3–8 предложений) для писем и счетов, иначе null. deadline — срок оплаты/ответа.\nЕсли это график работы/смен (таблица, приложение для смен, сообщение «твои смены на неделю») — kind=schedule и перечисли смены владельца телефона в shifts (дата, начало, конец; ночная смена может закончиться на следующий день — end всё равно HH:mm). Иначе shifts=null. Если на картинке рецепт блюда — kind=recipe. Если это фильм, сериал, ресторан/кафе, место или музыка, которые человек, видимо, хочет посмотреть/посетить/послушать (постер, карточка в приложении, пост, Shazam) — kind=wish.
Важно: не выдумывай; если сумма или дата не видны — null. Сегодня ${now().toISODate()}, часовой пояс Asia/Jerusalem. Даты в формате YYYY-MM-DD, время HH:mm (24 ч). Израильские даты пишутся день/месяц. Если год не указан — ближайшая будущая дата. Заголовок и итог — по-русски, адрес оставь как в оригинале.`,
    content: [
      media as any,
      { type: 'text', text: 'Что это за документ и что от меня хотят?' },
    ],
    schema: SCHEMA,
    model: config.modelFor('medium'),
  });
}
