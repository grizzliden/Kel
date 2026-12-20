// Локальный режим помощника (без ИИ): правила для основных команд. Явно помечается в интерфейсе.
import type { AssistantAction, ChatMessage, Errand } from '../../shared/types.js';
import { inDay, localToISO, onDay, relativeDay, todayISODate, toLocalTime, untilDay } from '../../shared/time.js';
import { describeEvent, eventsOnDay, findEvents, freeTime, shiftEnd } from '../domain.js';
import type { UserStore } from '../store/types.js';
import { cleanTitle, findBirthday, findDate, findRecurrence, findTime, nominative, norm, splitItems } from './ruParse.js';
import { describeRecurrence } from '../../shared/recurrence.js';
import { runTool } from './tools.js';

interface PendingItem { title: string; date: string; kind: 'event' }
export interface Pending { type: 'need_time'; items: PendingItem[] }

export interface LocalResult { reply: string; actions: AssistantAction[]; pending?: Pending }

const listJoin = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} и ${xs[xs.length - 1]}`);

export async function runLocal(s: UserStore, text: string, history: ChatMessage[], today = todayISODate()): Promise<LocalResult> {
  const t = norm(text).trim();
  const actions: AssistantAction[] = [];
  const tool = async (name: string, input: any) => {
    const r = await runTool(s, name, input);
    actions.push(...r.actions);
    if (r.isError) throw new Error(r.content.replace(/^Ошибка: /, ''));
    return JSON.parse(r.content);
  };

  // Ответ на уточняющий вопрос («во сколько заканчиваешь?»)
  const lastBot = [...history].reverse().find((m) => m.role === 'assistant');
  const pending = lastBot?.meta?.pending as Pending | undefined;
  if (pending?.type === 'need_time') {
    const th = findTime(/^\d/.test(t) ? `в ${t}` : t);
    const tm = th.time ?? th.after;
    if (tm) {
      const done: string[] = [];
      for (const it of pending.items) {
        await tool('create_event', { title: it.title, date: it.date, start_time: tm });
        done.push(`«${it.title}» ${inDay(it.date)} в ${tm}`);
      }
      return { reply: `Записал: ${listJoin(done)}.`, actions };
    }
  }

  // WhatsApp — нужен ИИ (текст на иврите)
  if (/(напиши|написать|отправь)\s+.*(whatsapp|вотсап|ватсап)/.test(t)) {
    return { reply: 'Чтобы написать сообщение на иврите, нужен ИИ (ключ Anthropic). Сейчас он недоступен.', actions };
  }

  // «Хочу»
  let wm = t.match(/^(?:хочу\s+(?:посмотреть|сходить в|сходить|послушать|поехать в|съездить в)|добавь\s+в\s+хочу)\s+(?:фильм|сериал|ресторан|кафе|песню)?\s*[«"]?(.+?)[»"]?$/);
  if (wm) {
    const cat = /посмотреть/.test(t) ? (/сериал/.test(t) ? 'series' : 'movie') : /ресторан|кафе|сходить/.test(t) ? 'restaurant' : /послушать|песн/.test(t) ? 'music' : 'place';
    const at = t.indexOf(wm[1]);
    const title = (at >= 0 ? text.trim().slice(at, at + wm[1].length) : wm[1]).replace(/[«»"]/g, '').trim();
    const r = await tool('save_wish', { category: cat, title });
    return { reply: r.saved ? `Добавил в «Хочу»: ${r.saved}.` : `Уже есть в «Хочу»: ${r.already}.`, actions };
  }
  if (/что\s+посмотреть/.test(t)) {
    const r = await tool('find_wishes', { category: 'movie' });
    return { reply: r.wishes.length ? `Из вашего списка: ${r.wishes.slice(0, 3).map((w: any) => w.title + (w.duration_min ? ` (${w.duration_min} мин)` : '')).join(', ')}.` : 'В «Хочу» пока нет фильмов и сериалов.', actions };
  }

  // Рецепты
  if (/^(запиши|сохрани|добавь)\s+рецепт/.test(t)) {
    const body = text.replace(/^\s*(запиши|сохрани|добавь)\s+рецепт[:\s]*/i, '');
    const r = await tool('save_recipe', { text: body.replace(/[:,;]\s*/g, '\n') });
    return { reply: `Сохранил рецепт «${r.saved}»: ${r.ingredients} ингредиентов, ${r.steps} шагов.`, actions };
  }
  if (/что\s+приготовить|рецепт[ыа]?\s+(с|из)|найди\s+рецепт/.test(t)) {
    const r = await tool('find_recipes', { query: t });
    return { reply: r.recipes.length ? `Нашёл: ${r.recipes.slice(0, 5).map((x: any) => x.title + (x.time_min ? ` (${x.time_min} мин)` : '')).join(', ')}.` : 'В ваших рецептах такого нет.', actions };
  }

  // Смены и пара
  if (/^(я\s+)?(закончил|закончила|освободил|освободилась|ушл[аи]? с работы|вышл[аи]? с работы)/.test(t) || /^(я\s+)?(начал|начала)\s+(смену|работу)/.test(t)) {
    const started = /начал/.test(t);
    const r = await tool('shift_mark', { status: started ? 'started' : 'finished' });
    return { reply: `Отметил: ${started ? 'начало' : 'конец'} смены в ${r.at}.${r.partner_notified ? ' Партнёру отправил.' : ''}`, actions };
  }
  if (/когда\s+(она|он|[а-я]+)\s+(заканчивает|освобождается|закончит|работает)|могу\s+(приехать|забрать)/.test(t)) {
    const d = findDate(t, today)?.date ?? today;
    const r = await tool('partner_schedule', { date_from: d, date_to: d });
    if (r.error) return { reply: r.error, actions };
    const sh = r.shifts[0];
    const mark = r.last_mark?.type === 'finished' && r.last_mark.at.startsWith(d) ? ` Уже закончил(а) в ${r.last_mark.at.slice(11)}.` : '';
    return { reply: sh ? `${r.partner} ${relativeDay(d)} работает ${sh.start}–${sh.end}.${mark}` : `У ${r.partner} ${relativeDay(d)} смены нет.${mark}`, actions };
  }

  // Дни рождения
  const bd = findBirthday(text);
  if (bd) {
    const r = await tool('birthday', { action: 'save', name: bd.name, date: bd.date });
    return { reply: `Запомнил: ${bd.name}, день рождения ${r.next.slice(8)}.${r.next.slice(5, 7)} — ${r.when}${r.turns ? `, исполнится ${r.turns}` : ''}. Напомню за неделю, накануне и в сам день.`, actions };
  }
  const askBd = t.match(/когда\s+(?:у\s+)?(?:день\s+рождени[яе]|др)\s+(?:у\s+)?([а-яa-z-]+)/);
  if (askBd || /ближайшие\s+дни\s+рождени/.test(t)) {
    const r = await tool('birthday', { action: 'list', name: askBd ? nominative(askBd[1]) : undefined });
    if (!r.birthdays.length) return { reply: askBd ? `Не знаю день рождения ${askBd[1]}. Скажите: «у ${askBd[1]} день рождения 14 марта».` : 'Дней рождения в списке нет.', actions };
    return { reply: r.birthdays.map((b: any) => `${b.name}: ${b.date.slice(8)}.${b.date.slice(5, 7)}, ${b.when}${b.turns ? ` (${b.turns})` : ''}`).join('; ') + '.', actions };
  }

  // «Что мне сказали в сервисе про запчасть?»
  if (/что (мне )?(сказали|ответили)|что (там )?(с|по) поручени|чем закончил/.test(t)) {
    const q = t.replace(/что (мне )?(сказали|ответили)|в|про|по|\?/g, ' ');
    const r = await tool('find_errands', { query: q });
    const e = r.errands[0];
    if (!e) return { reply: 'Не нашёл такого поручения.', actions };
    return { reply: `${e.title} (${e.status}): ${(e.summary ?? 'итога пока нет').replace(/[.\s]+$/, '')}.`, actions };
  }

  // Запись к барберу
  if (/запиши меня|записаться|к барберу|на стрижку|постричься/.test(t) && !/^позвони/.test(t)) {
    const [main, ...rest] = t.split(/если\s+(?:вс[её]\s+)?занят\S*/);
    const d = findDate(main, today);
    if (!d) return { reply: 'На какой день записать?', actions };
    const tm = findTime(main);
    const alt = rest.length ? findDate(rest.join(' '), d.date) : null; // запасной день — после основной даты
    const master = /миш/.test(t) ? 'Misha' : /гасан/.test(t) ? 'Gasan' : undefined;
    const r = await tool('book_barber', { date: d.date, after: tm.after ?? tm.time ?? null, before: tm.before ?? null, master, alt_date: alt?.date ?? null });
    let reply = r.message as string;
    if (r.status === 'no_slots' && r.errand?.options?.length) reply += ` Варианты: ${r.errand.options.slice(0, 3).map((o: any) => o.label).join('; ')}.`;
    return { reply, actions };
  }

  // «Поймай окошко»
  if (/поймай окошко|лови окно|следи за окн/.test(t)) {
    const d = findDate(t, today);
    if (!d) return { reply: 'На какой день ловить окошко?', actions };
    const tm = findTime(t);
    await tool('watch_barber', { date: d.date, after: tm.after ?? tm.time ?? null, before: tm.before ?? null });
    return { reply: `Слежу за окошками ${inDay(d.date)}. Сообщу, когда освободится время — это ещё не будет записью.`, actions };
  }

  // «Позвони в …»
  let m = text.trim().match(/^позвони(?:те)?\s+(?:в|во|на)?\s*(.+?)\s+(?:и|чтобы)\s+(.+)$/i);
  if (m) {
    const d = findDate(m[2], today);
    const tm = findTime(m[2]);
    const r = await tool('call_business', { business: m[1], goal: text, date: d?.date ?? null, after: tm.after ?? tm.time ?? null, before: tm.before ?? null });
    return { reply: r.message, actions };
  }

  // «Узнай / проверь …»
  if (/^(узнай|проверь|выясни|найди|поищи)/.test(t)) {
    const r = await tool('web_research', { question: text });
    return { reply: r.answer, actions };
  }

  // «Перенеси … на …»
  m = t.match(/^(?:перенеси|передвинь|сдвинь|перемести)\s+(.+?)\s+(на|в|во)\s+(.+)$/);
  if (m) {
    const evs = await findEvents(s, m[1]);
    if (!evs.length) return { reply: `Не нашёл событие «${m[1]}».`, actions };
    const ev = evs[0];
    const target = `${m[2]} ${m[3]}`;
    const d = findDate(target, today);
    const tm = findTime(target);
    if (!d && !tm.time) return { reply: 'На какой день или время перенести?', actions };
    const r = await tool('update_event', { event_id: ev.id, date: d?.date, start_time: tm.time });
    const c = r.conflicts?.length ? ` Пересекается с «${r.conflicts[0].title}».` : '';
    return { reply: `Перенёс «${ev.title}» ${onDay(r.updated.date)}${r.updated.start ? ` в ${r.updated.start}` : ''}.${c}`, actions };
  }

  // «Удали/отмени …»
  m = t.match(/^(?:удали|отмени)\s+(?:событие\s+)?(.+)$/);
  if (m) {
    const evs = await findEvents(s, m[1]);
    if (!evs.length) return { reply: `Не нашёл «${m[1]}».`, actions };
    await tool('delete_event', { event_id: evs[0].id });
    return { reply: `Удалил: ${describeEvent(evs[0])}.`, actions };
  }

  // «Что у меня завтра? Есть ли свободное время после четырёх?»
  if (/что у меня|какие (у меня )?планы|расписани|что сегодня|что завтра|свободн/.test(t)) {
    const d = findDate(t, today)?.date ?? today;
    const evs = await eventsOnDay(s, d);
    const parts: string[] = [];
    parts.push(evs.length ? `${relativeDay(d)[0].toUpperCase() + relativeDay(d).slice(1)}: ${evs.map((e) => `${e.all_day ? '' : toLocalTime(e.start_at) + ' '}${e.title}`).join(', ')}.` : `${relativeDay(d)[0].toUpperCase() + relativeDay(d).slice(1)} событий нет.`);
    if (/свободн/.test(t)) {
      const tm = findTime(t);
      const free = await freeTime(s, d, tm.after ?? tm.time ?? '08:00', tm.before ?? '22:00', 30);
      parts.push(free.length ? `Свободно: ${free.map((w) => `${w.start}–${w.end}`).join(', ')}.` : 'Свободного времени нет.');
    }
    const errands = (await s.list<Errand>('errands', {})).filter((e) => ['needs_confirmation', 'needs_user_action', 'slot_found'].includes(e.status));
    if (errands.length && d === today) parts.push(`Ждут вашего ответа: ${errands.length}.`);
    return { reply: parts.join(' '), actions };
  }

  // Иначе — список дел: события, задачи, заметки.
  const items = splitItems(text);
  const done: string[] = [];
  const needTime: PendingItem[] = [];
  for (const raw of items) {
    const it = norm(raw);
    if (/^(заметка|запомни|запиши что|на заметку)/.test(it)) {
      const body = raw.replace(/^(заметка|запомни|запиши что|на заметку)[:,]?\s*/i, '');
      await tool('create_note', { text: body });
      done.push(`заметка «${body}»`);
      continue;
    }
    const area = isWork(raw) ? 'work' : isHome(raw) ? 'home' : undefined;
    const rh = findRecurrence(raw, today);
    const d = findDate(raw, today);
    const tm = findTime(raw);
    const title = cleanTitle(raw, [...(rh?.match ?? []), d?.match ?? '', ...tm.match]);
    if (!title) continue;
    if (rh) {
      const date = rh.date ?? d?.date ?? today;
      const when = describeRecurrence(rh.rec, localToISO(date, tm.time ?? tm.after ?? '12:00'));
      if (tm.time || tm.after) {
        await tool('create_event', { title, date, start_time: tm.time ?? tm.after, end_time: tm.before ?? null, recurrence: rh.rec, area });
        done.push(`«${title}» ${when} в ${tm.time ?? tm.after}`);
      } else {
        await tool('create_task', { title, due_date: date, recurrence: rh.rec, area });
        done.push(`задача «${title}» ${when}, ближайший срок ${untilDay(date).replace(/^до /, '')}`);
      }
      continue;
    }
    if (d && d.deadline) {
      await tool('create_task', { title, due_date: d.date, area });
      done.push(`задача «${title}» ${untilDay(d.date)}`);
    } else if (tm.afterWork) {
      const date = d?.date ?? today;
      const end = await shiftEnd(s, date);
      if (end) {
        await tool('create_event', { title, date, start_time: end, area });
        done.push(`«${title}» ${inDay(date)} в ${end} (после смены)`);
      } else needTime.push({ title, date, kind: 'event' });
    } else if (tm.time || tm.after) {
      const date = d?.date ?? today;
      await tool('create_event', { title, date, start_time: tm.time ?? tm.after, end_time: tm.before ?? null, area });
      done.push(`«${title}» ${inDay(date)} в ${tm.time ?? tm.after}`);
    } else {
      await tool('create_task', { title, due_date: d?.date ?? null, area });
      done.push(`задача «${title}»${d ? ` ${onDay(d.date)}` : ''}`);
    }
  }
  if (needTime.length) {
    const reply = `${done.length ? `Записал: ${listJoin(done)}. ` : ''}Во сколько вы заканчиваете работу ${inDay(needTime[0].date)}? Смены в календаре нет.`;
    return { reply, actions, pending: { type: 'need_time', items: needTime } };
  }
  if (!done.length) return { reply: 'Не понял. Скажите, например: «В четверг в 18:00 забрать машину».', actions };
  return { reply: `Записал: ${listJoin(done)}.`, actions };
}


/** Рабочее дело? «После работы» — личное время, не работа. */
/** Домашние дела: покупки в дом, уборка, ремонт, счета за квартиру. */
export function isHome(text: string): boolean {
  const t = norm(text);
  return /по\s+дому|для\s+дома|домой\s+купить|уборк|убрать|пропылесос|помыть\s+(пол|посуд|окн)|стирк|постират|ремонт|починить|сантехник|электрик|мастер[ау]?\b|кондиционер|бойлер|арнон|ארנונה|ваад|за\s+(свет|воду|газ|электричеств)|счёт\s+за\s+(свет|воду|газ)|счет\s+за\s+(свет|воду|газ)|цвет[ыа]\b|полить|растени|фильтр|мусор/.test(t);
}

export function isWork(text: string): boolean {
  const t = norm(text).replace(/после\s+работы/g, '');
  return /по\s+работе|на\s+работ|рабоч|смен[аеуы]|офис|клиент|заказчик|отч[её]т|совещани|планерк|созвон|коллег|начальник|шеф[ау]?\b|дедлайн|проект/.test(t);
}
