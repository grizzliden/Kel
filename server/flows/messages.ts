// Сообщения в WhatsApp (вариант «полуавтомат»): Кэл пишет на иврите, напоминает вовремя,
// вы отправляете одним тапом из своего WhatsApp; ответ компании Кэл переводит и предлагает следующий.
import type { Errand } from '../../shared/types.js';
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
import { addDays, inDay, localToISO, onDay, toLocalDate, toLocalTime } from '../../shared/time.js';
import { createErrand, updateErrand } from '../domain.js';
import { jewishDays, placeFor, safe } from '../integrations/local.js';
import { toE164IL } from '../integrations/twilio.js';
import { notify } from '../push.js';
import type { UserStore } from '../store/types.js';

export interface MessageTurn { who: 'me' | 'them'; he: string; ru: string; at: string }

export function waLink(phone: string | null | undefined, text: string): string {
  const e164 = phone ? toE164IL(phone) ?? (/^\+?\d{10,15}$/.test(phone.replace(/[\s-]/g, '')) ? phone.replace(/[\s-]/g, '') : null) : null;
  const digits = e164 ? e164.replace(/\D/g, '') : '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Если день закрыт (шаббат/йом тов) — переносим на ближайший рабочий день в 10:00. */
async function openTime(s: UserStore, date: string, time: string) {
  const st = await s.getSettings();
  const days = await safe(jewishDays(date, addDays(date, 6), placeFor(st.city)), {} as Record<string, any>);
  let d = date, t = time, moved = false;
  while (days[d]?.closed) { d = addDays(d, 1); t = '10:00'; moved = true; }
  return { date: d, time: t, moved, why: moved ? (days[date]?.holidays?.[0] ?? 'шаббат') : null };
}

export interface PrepareInput {
  to_name: string; phone?: string | null; text_he: string; text_ru: string; purpose_ru?: string | null;
  send_date?: string | null; send_time?: string | null;
}

export async function prepareMessage(s: UserStore, p: PrepareInput) {
  const textHe = p.text_he.trim().slice(0, 2000);
  let sendAt: string | null = null, note = '';
  if (p.send_date) {
    const o = await openTime(s, p.send_date, p.send_time || '10:00');
    sendAt = localToISO(o.date, o.time);
    if (o.moved) note = ` ${cap(inDay(p.send_date))} ${o.why}, многие закрыты — перенёс ${onDay(o.date)}, ${o.time}.`;
  }
  const scheduled = !!sendAt && Date.parse(sendAt) > Date.now() + 60_000;
  const errand = await createErrand(s, {
    type: 'message', title: `WhatsApp: ${p.to_name}`.slice(0, 120), status: scheduled ? 'scheduled' : 'needs_user_action', mode: 'live',
    params: { to_name: p.to_name, phone: p.phone ?? null, purpose_ru: p.purpose_ru ?? null, send_at: sendAt },
    result: { thread: [], draft: { he: textHe, ru: p.text_ru.trim().slice(0, 2000) } },
    handoff_url: waLink(p.phone, textHe), next_check_at: scheduled ? sendAt : null,
    question: scheduled ? null : 'Откройте WhatsApp, проверьте текст и отправьте.',
    options: scheduled ? [] : [{ id: 'sent', label: 'Отправил ✓', payload: {} }],
  });
  const when = scheduled ? `${inDay(toLocalDate(sendAt!))} в ${toLocalTime(sendAt!)}` : 'сейчас';
  return { errand, message: `Подготовил сообщение для ${p.to_name} на иврите. Напомню ${when}.${note}` };
}

/** Время пришло → push «Пора написать». */
export async function messageDue(s: UserStore, e: Errand) {
  const u = await updateErrand(s, e.id, {
    status: 'needs_user_action', next_check_at: null, question: 'Пора отправить: откройте WhatsApp, проверьте текст и нажмите «Отправить».',
    options: [{ id: 'sent', label: 'Отправил ✓', payload: {} }],
  }, 'Время отправки');
  await notify(s.userId, { title: `Пора написать: ${e.params.to_name}`, body: e.result?.draft?.ru ?? '', url: `/?tab=errands&id=${e.id}`, tag: `msg-${e.id}` });
  return u;
}

export async function messageAction(s: UserStore, e: Errand, optionId: string) {
  if (optionId === 'cancel') return { errand: await updateErrand(s, e.id, { status: 'cancelled', options: [], question: null, next_check_at: null }, 'Отменено'), message: 'Отменил.' };
  if (optionId === 'send_now') return { errand: await messageDue(s, e), message: 'Готово — открывайте WhatsApp.' };
  if (optionId !== 'sent') throw new Error('Неизвестное действие');
  const d = e.result?.draft;
  const thread: MessageTurn[] = [...(e.result?.thread ?? []), ...(d ? [{ who: 'me' as const, he: d.he, ru: d.ru, at: new Date().toISOString() }] : [])];
  const u = await updateErrand(s, e.id, {
    status: 'submitted', options: [], result: { ...e.result, thread, draft: null },
    question: 'Когда ответят — вставьте ответ Кэлу (или пришлите скрин): переведу и подскажу, что ответить.',
  }, 'Отправлено');
  return { errand: u, message: 'Отметил как отправленное. Жду ответ.' };
}

export interface ReplyInput { errand_id: string; their_he: string; their_ru: string; summary_ru?: string | null; next_he?: string | null; next_ru?: string | null; done?: boolean }

/** Ответ компании: перевод в переписку, итог, следующий черновик или завершение. */
export async function messageReply(s: UserStore, r: ReplyInput) {
  const e = await s.get<Errand>('errands', r.errand_id);
  if (!e || e.type !== 'message') throw new Error('Переписка не найдена');
  const thread: MessageTurn[] = [...(e.result?.thread ?? []), { who: 'them', he: r.their_he.slice(0, 4000), ru: r.their_ru.slice(0, 4000), at: new Date().toISOString() }];
  const sources = [{ kind: 'whatsapp' as const, title: `WhatsApp: ${e.params.to_name}`, note: r.summary_ru ?? r.their_ru.slice(0, 200) }];
  if (r.next_he && !r.done) {
    const u = await updateErrand(s, e.id, {
      status: 'needs_user_action', result: { ...e.result, thread, draft: { he: r.next_he.slice(0, 2000), ru: (r.next_ru ?? '').slice(0, 2000) } },
      handoff_url: waLink(e.params.phone, r.next_he), summary: r.summary_ru ?? null, sources,
      question: 'Следующий ответ готов: откройте WhatsApp и отправьте.', options: [{ id: 'sent', label: 'Отправил ✓', payload: {} }],
    }, 'Пришёл ответ');
    return { errand: u };
  }
  const u = await updateErrand(s, e.id, { status: r.done ? 'done' : 'submitted', result: { ...e.result, thread }, summary: r.summary_ru ?? null, sources, question: null, options: [] }, r.done ? 'Переписка завершена' : 'Пришёл ответ');
  return { errand: u };
}

/** Строка для контекста Кэла: открытые переписки. */
export async function openMessagesContext(s: UserStore): Promise<string> {
  const list = (await s.list<Errand>('errands', { filters: [{ field: 'type', op: 'eq', value: 'message' }] }))
    .filter((e) => !['done', 'cancelled', 'failed'].includes(e.status));
  if (!list.length) return '';
  return `Открытые переписки WhatsApp: ${list.slice(0, 5).map((e) => `${e.params.to_name} (id ${e.id}, ${e.status})`).join('; ')}. Если пользователь вставил ответ компании — это для whatsapp_reply.\n`;
}

