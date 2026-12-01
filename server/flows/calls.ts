// Поручение «позвони»: голосовой агент говорит на иврите в заданных пределах, итог — по-русски.
import type { Errand } from '../../shared/types.js';
import { humanDate, localToISO, minutesOfDay, now } from '../../shared/time.js';
import { askJSON } from '../ai.js';
import { config } from '../config.js';
import { createErrand, createEvent, isFree, updateErrand } from '../domain.js';
import { notify } from '../push.js';
import { startCall, toE164IL } from '../integrations/twilio.js';
import type { UserStore } from '../store/types.js';

export interface CallRequest {
  business: string;
  phone?: string | null;
  goal: string; // что нужно (по-русски)
  date?: string | null; // желаемая дата записи
  after?: string | null;
  before?: string | null;
  max_price?: number | null;
  details?: string | null; // модель машины, размер и т. п.
  address?: string | null;
  exact_time?: string | null; // конкретное время, на которое вы уже согласились
  simulate?: 'answer' | 'no_answer' | 'other_time'; // только для тестового режима
}

export interface Turn { who: 'agent' | 'them'; text: string; at: string }

export interface CallOutcome {
  status: 'confirmed' | 'offer_needs_user' | 'info' | 'no_agreement';
  summary_ru: string;
  appointment: { date: string; time: string; duration_min: number | null; address: string | null } | null;
  offer: { date: string | null; time: string | null; price: number | null; note_ru: string } | null;
  price: number | null;
  facts_ru: string[];
  follow_up: { date: string; reason_ru: string } | null;
}

interface AgentStep { say_he: string; end_call: boolean; outcome: CallOutcome | null }

const nullable = (t: object) => ({ anyOf: [t, { type: 'null' }] });
const OUTCOME_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['status', 'summary_ru', 'appointment', 'offer', 'price', 'facts_ru', 'follow_up'],
  properties: {
    status: { type: 'string', enum: ['confirmed', 'offer_needs_user', 'info', 'no_agreement'] },
    summary_ru: { type: 'string' },
    appointment: nullable({ type: 'object', additionalProperties: false, required: ['date', 'time', 'duration_min', 'address'], properties: { date: { type: 'string' }, time: { type: 'string' }, duration_min: nullable({ type: 'integer' }), address: nullable({ type: 'string' }) } }),
    offer: nullable({ type: 'object', additionalProperties: false, required: ['date', 'time', 'price', 'note_ru'], properties: { date: nullable({ type: 'string' }), time: nullable({ type: 'string' }), price: nullable({ type: 'number' }), note_ru: { type: 'string' } } }),
    price: nullable({ type: 'number' }),
    facts_ru: { type: 'array', items: { type: 'string' } },
    follow_up: nullable({ type: 'object', additionalProperties: false, required: ['date', 'reason_ru'], properties: { date: { type: 'string' }, reason_ru: { type: 'string' } } }),
  },
};
const STEP_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['say_he', 'end_call', 'outcome'],
  properties: { say_he: { type: 'string' }, end_call: { type: 'boolean' }, outcome: nullable(OUTCOME_SCHEMA) },
};

function agentSystem(p: CallRequest, ownerName: string) {
  return `You are a polite phone assistant calling an Israeli business on behalf of your client, ${ownerName}. Speak natural, short spoken Hebrew (one or two sentences per turn). Never claim to be human if asked — say you are an automated assistant calling for ${ownerName}.
Today is ${now().toISODate()} (Asia/Jerusalem). Weeks start on Sunday. Use 24-hour times.
Business: ${p.business}${p.address ? `, ${p.address}` : ''}.
Task (client's words, Russian): ${p.goal}
${p.details ? `Details: ${p.details}\n` : ''}Limits you may accept WITHOUT asking the client: ${p.date ? `date ${p.date}` : 'any date'}${p.after ? `, start not earlier than ${p.after}` : ''}${p.before ? `, finish by ${p.before}` : ''}${p.max_price ? `, price up to ${p.max_price} ILS` : ''}${p.exact_time ? `. The client already agreed to exactly ${p.exact_time} — confirm that time` : ''}.
Rules:
- Agree to an appointment only if it fits the limits. If they offer another time or a higher price, do NOT accept: say you will check with the client and call back, end politely, and report status "offer_needs_user" with the offer.
- Ask for any details needed (address, price, what to bring, opening hours, stock in a specific branch) and repeat back the agreed date and time before ending.
- Do not give out personal data beyond the client's first name unless they insist on a phone number — then say the client will confirm by phone.
- End the call (end_call=true) once the goal is achieved, impossible, or after about 10 exchanges. When ending, fill "outcome" with a Russian summary; dates as YYYY-MM-DD, times HH:mm. Otherwise outcome=null.`;
}

export async function agentStep(p: CallRequest, transcript: Turn[], ownerName: string): Promise<AgentStep> {
  const convo = transcript.length
    ? transcript.map((t) => `${t.who === 'agent' ? 'YOU' : 'BUSINESS'}: ${t.text}`).join('\n')
    : '(The business just answered the phone. Greet them and state the request.)';
  return askJSON<AgentStep>({ system: agentSystem(p, ownerName), content: `Call so far:\n${convo}\n\nReturn your next utterance.`, schema: STEP_SCHEMA, maxTokens: 3000 });
}

// ---- Тестовая симуляция собеседника ----

async function simulatedBusinessReply(p: CallRequest, transcript: Turn[]): Promise<string> {
  if (config.anthropicKey) {
    const r = await askJSON<{ reply_he: string }>({
      system: `You role-play a busy receptionist at "${p.business}" in Israel, answering in short spoken Hebrew. You have openings on ${p.date ?? 'the requested day'} at ${p.simulate === 'other_time' ? 'only 08:00' : (p.after ? addMin(p.after, 30) : '10:00')}. Price for the service: ${p.simulate === 'other_time' ? 'higher than usual' : 'standard'}. Be realistic and brief.`,
      content: transcript.map((t) => `${t.who === 'agent' ? 'CALLER' : 'YOU'}: ${t.text}`).join('\n') + '\nYour reply:',
      schema: { type: 'object', additionalProperties: false, required: ['reply_he'], properties: { reply_he: { type: 'string' } } },
    });
    return r.reply_he;
  }
  return '';
}

function addMin(t: string, m: number) {
  const x = minutesOfDay(t) + m;
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
}

/** Полностью скриптовая симуляция (без ИИ-ключа): детерминированный результат для проверки цепочки. */
function scriptedCall(p: CallRequest): { transcript: Turn[]; outcome: CallOutcome } {
  const at = new Date().toISOString();
  const date = p.date ?? now().plus({ days: 1 }).toISODate()!;
  const time = p.exact_time ?? (p.simulate === 'other_time' ? '08:00' : p.after ? addMin(p.after, 30) : '10:00');
  const transcript: Turn[] = [
    { who: 'them', text: `${p.business}, שלום`, at },
    { who: 'agent', text: `שלום, אני עוזר אוטומטי ומתקשר בשם לקוח. ${p.goal}`, at },
    { who: 'them', text: `יש לנו מקום ב-${time}`, at },
  ];
  if (p.simulate === 'other_time') {
    transcript.push({ who: 'agent', text: 'אבדוק עם הלקוח ואחזור אליכם. תודה!', at });
    return { transcript, outcome: { status: 'offer_needs_user', summary_ru: `Свободно только ${humanDate(date)} в ${time} — это вне ваших условий.`, appointment: null, offer: { date, time, price: null, note_ru: `Предлагают ${time}` }, price: null, facts_ru: [`Есть время ${time}`], follow_up: null } };
  }
  transcript.push({ who: 'agent', text: `מצוין, אז ${date} בשעה ${time}. תודה!`, at });
  return {
    transcript,
    outcome: { status: 'confirmed', summary_ru: `Записали на ${humanDate(date)} в ${time}.`, appointment: { date, time, duration_min: 60, address: p.address ?? null }, offer: null, price: null, facts_ru: [`Подтвердили запись на ${time}`], follow_up: null },
  };
}

// ---- Поручение ----

export async function requestCall(s: UserStore, p: CallRequest) {
  const live = config.callsLive;
  const e164 = p.phone ? toE164IL(p.phone) : null;
  const errand = await createErrand(s, {
    type: 'call', title: `Звонок: ${p.business}`, status: 'working', mode: live ? 'live' : 'test',
    params: { ...p, phone_e164: e164 }, result: { transcript: [] },
  });
  if (live) {
    if (!e164) {
      const e = await updateErrand(s, errand.id, { status: 'needs_confirmation', question: `Нужен номер телефона «${p.business}» (обычный, не короткий *номер). Пришлите его помощнику.` });
      return { errand: e, message: e.question! };
    }
    try {
      const sid = await startCall(errand.id, e164);
      const e = await updateErrand(s, errand.id, { result: { transcript: [], call_sid: sid } }, `Звоню на ${e164}`);
      return { errand: e, message: `Звоню в «${p.business}». Итог появится в «Поручениях».` };
    } catch (err: any) {
      const e = await updateErrand(s, errand.id, { status: 'failed', summary: err.message }, `Ошибка звонка: ${err.message}`);
      return { errand: e, message: `Не получилось позвонить: ${err.message}` };
    }
  }
  // Тестовый режим: звонок симулируется сразу.
  const e = await runSimulatedCall(s, errand);
  return { errand: e, message: `[Тестовый звонок] ${e.summary ?? ''}`.trim() };
}

async function runSimulatedCall(s: UserStore, errand: Errand) {
  const p = errand.params as CallRequest;
  if (p.simulate === 'no_answer') return markNoAnswer(s, errand);
  if (!config.anthropicKey) {
    const { transcript, outcome } = scriptedCall(p);
    await s.update('errands', errand.id, { result: { ...errand.result, transcript } });
    return finalizeCall(s, errand.id, outcome);
  }
  const settings = await s.getSettings();
  const transcript: Turn[] = [{ who: 'them', text: `${p.business}, שלום`, at: new Date().toISOString() }];
  for (let i = 0; i < 8; i++) {
    const step = await agentStep(p, transcript, settings.owner_name);
    transcript.push({ who: 'agent', text: step.say_he, at: new Date().toISOString() });
    if (step.end_call && step.outcome) {
      await s.update('errands', errand.id, { result: { ...errand.result, transcript } });
      return finalizeCall(s, errand.id, step.outcome);
    }
    transcript.push({ who: 'them', text: await simulatedBusinessReply(p, transcript), at: new Date().toISOString() });
  }
  await s.update('errands', errand.id, { result: { ...errand.result, transcript } });
  return finalizeCall(s, errand.id, { status: 'no_agreement', summary_ru: 'Разговор не дошёл до результата.', appointment: null, offer: null, price: null, facts_ru: [], follow_up: null });
}

export async function markNoAnswer(s: UserStore, errand: Errand) {
  void notify(s.userId, { title: 'Не дозвонился', body: errand.title, url: `/?tab=errands&id=${errand.id}`, tag: `call-${errand.id}` });
  return updateErrand(s, errand.id, {
    status: 'no_answer', summary: 'Не ответили',
    follow_up_at: new Date(Date.now() + 2 * 3600000).toISOString(),
    options: [{ id: 'retry', label: 'Позвонить ещё раз', payload: {} }],
  }, 'Не дозвонился');
}

/** Итог звонка → поручение + календарь. Встреча добавляется, только если подтверждена и в пределах условий. */
export async function finalizeCall(s: UserStore, errandId: string, o: CallOutcome) {
  const errand = (await s.get<Errand>('errands', errandId))!;
  void notify(s.userId, { title: errand.title, body: o.summary_ru, url: `/?tab=errands&id=${errandId}`, tag: `call-${errandId}` });
  const p = errand.params as CallRequest;
  const sources = [{ kind: 'phone' as const, title: `Звонок в «${p.business}»${errand.mode === 'test' ? ' (тест)' : ''}`, note: o.facts_ru.join('; ') || o.summary_ru }];
  const follow_up_at = o.follow_up ? localToISO(o.follow_up.date, '10:00') : null;
  const base = { result: { ...errand.result, outcome: o }, sources, follow_up_at, summary: o.summary_ru };

  if (o.status === 'confirmed' && o.appointment) {
    const a = o.appointment;
    const withinPrice = !p.max_price || !o.price || o.price <= p.max_price;
    const withinTime = (!p.date || a.date === p.date) && (p.exact_time ? a.time === p.exact_time : !p.after || minutesOfDay(a.time) >= minutesOfDay(p.after));
    if (!withinPrice || !withinTime) {
      return updateErrand(s, errandId, { ...base, status: 'needs_confirmation', question: `Договорились вне ваших условий: ${humanDate(a.date)} ${a.time}${o.price ? `, ${o.price} ₪` : ''}. Оставить?`, options: [{ id: 'accept', label: 'Оставить и добавить в календарь', payload: a }, { id: 'cancel', label: 'Не подходит', payload: {} }] }, 'Нужно ваше решение');
    }
    const start = localToISO(a.date, a.time);
    const free = await isFree(s, start, new Date(Date.parse(start) + (a.duration_min ?? 60) * 60000).toISOString());
    const { event } = await createEvent(s, {
      title: p.business, date: a.date, start_time: a.time, duration_min: a.duration_min ?? 60,
      location: a.address ?? p.address ?? null, kind: 'appointment', source: 'call', errand_id: errandId,
      notes: `${o.summary_ru}${errand.mode === 'test' ? ' (ТЕСТОВЫЙ звонок)' : ''}`,
    });
    return updateErrand(s, errandId, { ...base, status: 'confirmed', event_id: event.id, question: free.free ? null : `Внимание: пересекается с «${free.conflicts[0].title}»` }, 'Запись подтверждена по телефону');
  }
  if (o.status === 'offer_needs_user') {
    const opts = [
      { id: 'accept_offer', label: `Согласиться${o.offer?.time ? ` на ${o.offer.time}` : ''} — перезвонить и подтвердить`, payload: o.offer ?? {} },
      { id: 'cancel', label: 'Не подходит', payload: {} },
    ];
    return updateErrand(s, errandId, { ...base, status: 'needs_confirmation', question: o.offer?.note_ru ?? o.summary_ru, options: opts }, 'Предложили другой вариант');
  }
  return updateErrand(s, errandId, { ...base, status: o.status === 'info' ? 'done' : 'failed' }, o.status === 'info' ? 'Информация получена' : 'Договориться не удалось');
}

export async function callAction(s: UserStore, errand: Errand, optionId: string) {
  const p = errand.params as CallRequest;
  if (optionId === 'cancel') return { errand: await updateErrand(s, errand.id, { status: 'cancelled', options: [], question: null }, 'Отменено вами'), message: 'Хорошо, отменил.' };
  if (optionId === 'retry') {
    await updateErrand(s, errand.id, { status: 'cancelled', options: [] }, 'Повторный звонок');
    return requestCall(s, p);
  }
  if (optionId === 'accept') {
    const a = errand.options.find((o) => o.id === 'accept')!.payload;
    const { event } = await createEvent(s, { title: p.business, date: a.date, start_time: a.time, duration_min: a.duration_min ?? 60, location: a.address ?? null, kind: 'appointment', source: 'call', errand_id: errand.id });
    return { errand: await updateErrand(s, errand.id, { status: 'confirmed', event_id: event.id, options: [], question: null }, 'Вы подтвердили вариант'), message: 'Добавил в календарь.' };
  }
  if (optionId === 'accept_offer') {
    const offer = errand.options.find((o) => o.id === 'accept_offer')!.payload;
    await updateErrand(s, errand.id, { status: 'done', options: [], question: null }, 'Вы согласились — перезваниваю');
    return requestCall(s, { ...p, goal: `${p.goal}. Клиент согласен на предложенный вариант: ${offer.date ?? ''} ${offer.time ?? ''}${offer.price ? `, ${offer.price} ₪` : ''}. Подтвердите запись.`, date: offer.date ?? p.date, after: null, exact_time: offer.time ?? null, max_price: offer.price ?? p.max_price, simulate: p.simulate === 'other_time' ? 'answer' : p.simulate });
  }
  throw new Error('Неизвестное действие');
}
