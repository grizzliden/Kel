// Выбор модели под сложность команды — по правилам, без лишнего вызова ИИ.
//  easy   — короткая команда про календарь/задачи/расписание;
//  hard   — звонки, поиск, Calmark, поручения, длинные многошаговые просьбы;
//  medium — всё остальное.
import type { ChatMessage } from '../../shared/types.js';

export type Tier = 'easy' | 'medium' | 'hard';

const HARD = /напиши\s+в\s+(?:вотсап|ватсап|whatsapp)|позвон|звонок|набери|узнай|выясни|найди|проверь|поищи|сравни|договорись|запиши меня|записаться|запиши к|барбер|стрижк|постричь|calmark|окошк|что мне сказали|что ответили|наличи|в наличии|сколько стоит|цен[аеуы]\b|скидк|часы работы|по пути|когда выезжать|если .*то|если .*занят/i;
const EASY = /сегодня|завтра|послезавтра|понедельн|вторн|сред[уаы]|четверг|пятниц|суббот|воскрес|\d{1,2}[:.]\d{2}|\bв \d{1,2}\b|утром|днём|днем|вечером|что у меня|расписан|свободн|напомни|заметк|задач|перенеси|передвинь|удали|отмени|купить|оплатить|забрать/i;

export function classify(text: string, history: ChatMessage[] = []): Tier {
  const t = text.trim();
  // Ответ на уточняющий вопрос — продолжаем той же (или более сильной) моделью
  const lastBot = [...history].reverse().find((m) => m.role === 'assistant');
  const prevTier = lastBot?.meta?.tier as Tier | undefined;
  const isFollowUp = !!lastBot && /\?\s*$/.test(lastBot.content) && Date.now() - Date.parse(lastBot.created_at) < 15 * 60000;

  let tier: Tier;
  const items = t.split(/[,;.\n]|\sещ[её]\s|\sи ещ[её]\s|\sпотом\s/).filter((x) => x.trim().length > 2).length;
  if (HARD.test(t) || t.length > 220 || items >= 5) tier = 'hard';
  else if (t.length <= 120 && EASY.test(t) && items <= 3) tier = 'easy';
  else tier = 'medium';

  if (isFollowUp && prevTier) tier = maxTier(tier, prevTier === 'easy' ? 'medium' : prevTier);
  return tier;
}

const ORDER: Tier[] = ['easy', 'medium', 'hard'];
export const maxTier = (a: Tier, b: Tier): Tier => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);
