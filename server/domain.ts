// Доменные операции: используются и REST-маршрутами, и инструментами помощника.
import type { Area, CalendarEvent, Errand, ErrandStatus, Task } from '../shared/types.js';
import { dayBounds, freeWindows, localToISO, toLocalDate, toLocalTime, fmtRange, inDay, type Interval } from '../shared/time.js';
import type { UserStore } from './store/types.js';
import { describeRecurrence, isRecurrence, nextDue, occurrences, type Recurrence } from '../shared/recurrence.js';
import { birthdaysInRange, birthdayTitle, type Person } from '../shared/birthdays.js';

/** Дни рождения как события «на весь день» (только для просмотра; id `bday:<человек>:<дата>`). */
export function birthdayEvents(people: Person[], fromISO: string, toISO: string, userId: string): CalendarEvent[] {
  if (!people.length) return [];
  const from = toLocalDate(fromISO);
  const to = toLocalDate(new Date(Date.parse(toISO) - 1).toISOString());
  return birthdaysInRange(people, from, to).map((h) => {
    const { from: s, to: e } = dayBounds(h.date);
    return {
      id: `bday:${h.person.id}:${h.date}`, user_id: userId, title: birthdayTitle(h), start_at: s, end_at: e, all_day: true,
      location: null, kind: 'event', status: 'confirmed', reminder_min: null, notes: h.person.notes || null, source: 'manual',
      errand_id: null, attachment_ids: [], area: 'personal', created_at: s, updated_at: s,
    } as CalendarEvent;
  });
}

export async function listEvents(s: UserStore, from: string, to: string): Promise<CalendarEvent[]> {
  const rows = await s.list<CalendarEvent>('events', {
    filters: [
      { field: 'start_at', op: 'lt', value: to },
      { field: 'end_at', op: 'gt', value: from },
    ],
    order: { field: 'start_at', asc: true },
  });
  const single = rows.filter((e) => e.status !== 'cancelled' && !isRecurrence(e.recurrence));
  const instances = (await recurringSeries(s, to)).flatMap((e) => expandSeries(e, from, to));
  const bdays = birthdayEvents((await s.getSettings()).people ?? [], from, to, s.userId);
  return [...single, ...instances, ...bdays].sort((a, b) => a.start_at.localeCompare(b.start_at));
}

/** Серии повторяющихся событий, начавшиеся до `to`. До применения миграции 0004 — пусто. */
export async function recurringSeries(s: UserStore, to?: string): Promise<CalendarEvent[]> {
  try {
    const rows = await s.list<CalendarEvent>('events', {
      filters: [{ field: 'recurrence', op: 'notnull', value: null }, ...(to ? [{ field: 'start_at', op: 'lt' as const, value: to }] : [])],
    });
    return rows.filter((e) => e.status !== 'cancelled' && isRecurrence(e.recurrence));
  } catch {
    return [];
  }
}

/** Отдельные повторы серии: id вида `<серия>__<YYYY-MM-DD>`. */
export function expandSeries(e: CalendarEvent, from: string, to: string): CalendarEvent[] {
  return occurrences(e.start_at, e.end_at, e.recurrence!, from, to, e.exdates ?? []).map((o) => ({
    ...e, id: `${e.id}__${o.date}`, series_id: e.id, occurrence_date: o.date, start_at: o.start, end_at: o.end,
  }));
}

export const splitOccurrenceId = (id: string) => {
  const [seriesId, date] = id.split('__');
  return { seriesId, date: date ?? null };
};

export async function eventsOnDay(s: UserStore, date: string) {
  const { from, to } = dayBounds(date);
  return listEvents(s, from, to);
}

export interface EventInput {
  title: string;
  date: string; // YYYY-MM-DD (Иерусалим)
  start_time?: string | null; // HH:mm
  end_time?: string | null;
  duration_min?: number | null;
  location?: string | null;
  kind?: CalendarEvent['kind'];
  area?: Area | null;
  status?: CalendarEvent['status'];
  reminder_min?: number | null;
  notes?: string | null;
  source?: CalendarEvent['source'];
  errand_id?: string | null;
  recurrence?: Recurrence | null;
}

export function eventTimes(input: Pick<EventInput, 'date' | 'start_time' | 'end_time' | 'duration_min'>, defaultMin = 60) {
  if (!input.start_time) {
    const { from, to } = dayBounds(input.date);
    return { start_at: from, end_at: to, all_day: true };
  }
  const start_at = localToISO(input.date, input.start_time);
  let end_at: string;
  if (input.end_time) {
    end_at = localToISO(input.date, input.end_time);
    if (end_at <= start_at) end_at = new Date(Date.parse(end_at) + 86400000).toISOString(); // смена через полночь
  } else {
    end_at = new Date(Date.parse(start_at) + (input.duration_min ?? defaultMin) * 60000).toISOString();
  }
  return { start_at, end_at, all_day: false };
}

export async function createEvent(s: UserStore, input: EventInput) {
  const settings = await s.getSettings();
  const t = eventTimes(input, settings.default_event_min);
  const conflicts = t.all_day ? [] : (await listEvents(s, t.start_at, t.end_at)).filter((e) => !e.all_day);
  const ev = await s.insert<CalendarEvent>('events', {
    title: input.title.trim(),
    ...t,
    location: input.location ?? null,
    kind: input.kind ?? 'event',
    ...(input.area === 'work' || input.area === 'home' ? { area: input.area } : {}), // «личное» не пишем — совместимо со старыми базами
    status: input.status ?? 'confirmed',
    reminder_min: input.reminder_min ?? (t.all_day ? null : 30),
    notes: input.notes ?? null,
    source: input.source ?? 'manual',
    errand_id: input.errand_id ?? null,
    ...(isRecurrence(input.recurrence) ? { recurrence: input.recurrence, exdates: [] } : {}),
  });
  return { event: ev, conflicts };
}

export interface EventPatch {
  title?: string;
  date?: string;
  start_time?: string | null;
  end_time?: string | null;
  duration_min?: number | null;
  location?: string | null;
  status?: CalendarEvent['status'];
  reminder_min?: number | null;
  notes?: string | null;
  recurrence?: Recurrence | null; // null — убрать повтор
  area?: Area | null;
}

export type Scope = 'one' | 'all';

/**
 * Перенос/изменение. Если меняется только дата — время и длительность сохраняются.
 * Для повтора (id `серия__дата`): scope 'one' — меняется только этот день (исключение + отдельное событие),
 * 'all' — вся серия.
 */
export async function updateEvent(s: UserStore, id: string, p: EventPatch, scope: Scope = 'one') {
  if (id.startsWith('bday:')) throw new Error('Это день рождения — он меняется в списке «Дни рождения»');
  const { seriesId, date: occDate } = splitOccurrenceId(id);
  if (occDate) {
    const series = await s.get<CalendarEvent>('events', seriesId);
    if (!series) throw new Error('Событие не найдено');
    if (scope === 'one') {
      // вынести этот день из серии и создать отдельное событие с изменениями
      const occ = expandSeries(series, dayBounds(occDate).from, dayBounds(occDate).to)[0];
      if (!occ) throw new Error('Такого повтора нет');
      await s.update('events', seriesId, { exdates: [...(series.exdates ?? []), occDate] });
      const durationMin = Math.round((Date.parse(occ.end_at) - Date.parse(occ.start_at)) / 60000);
      const { event, conflicts } = await createEvent(s, {
        title: p.title ?? series.title, date: p.date ?? occDate,
        start_time: p.start_time === undefined ? (series.all_day ? null : toLocalTime(occ.start_at)) : p.start_time,
        end_time: p.end_time ?? null, duration_min: p.duration_min ?? durationMin,
        location: p.location === undefined ? series.location : p.location, kind: series.kind, area: series.area, status: p.status ?? series.status,
        reminder_min: p.reminder_min === undefined ? series.reminder_min : p.reminder_min, notes: p.notes === undefined ? series.notes : p.notes,
        source: series.source,
      });
      return { event, conflicts };
    }
    id = seriesId; // вся серия: время меняется, дата старта серии сохраняется
    if (p.date && p.date !== toLocalDate(series.start_at)) p = { ...p, date: undefined };
  }
  const ev = await s.get<CalendarEvent>('events', id);
  if (!ev) throw new Error('Событие не найдено');
  const patch: Record<string, any> = {};
  for (const k of ['title', 'location', 'status', 'reminder_min', 'notes'] as const) if (p[k] !== undefined) patch[k] = p[k];
  if (p.area !== undefined && (p.area === 'work' || p.area === 'home' || (ev as any).area)) patch.area = p.area === 'work' || p.area === 'home' ? p.area : 'personal';
  if (p.recurrence !== undefined) patch.recurrence = isRecurrence(p.recurrence) ? p.recurrence : null;
  if (p.reminder_min !== undefined && (ev as any).reminded_at) patch.reminded_at = null;
  if (p.date || p.start_time !== undefined || p.end_time !== undefined || p.duration_min) {
    const date = p.date ?? toLocalDate(ev.start_at);
    const durationMin = p.duration_min ?? Math.round((Date.parse(ev.end_at) - Date.parse(ev.start_at)) / 60000);
    const startTime = p.start_time === undefined ? (ev.all_day ? null : toLocalTime(ev.start_at)) : p.start_time;
    Object.assign(patch, eventTimes({ date, start_time: startTime, end_time: p.end_time ?? null, duration_min: durationMin }));
    if ((ev as any).reminded_at) patch.reminded_at = null; // перенесли — напомнить заново
    if ((ev as any).reminded_occ) patch.reminded_occ = null;
  }
  const updated = await s.update<CalendarEvent>('events', id, patch);
  const conflicts = updated.all_day ? [] : (await listEvents(s, updated.start_at, updated.end_at)).filter((e) => e.id !== id && e.series_id !== id && !e.all_day);
  return { event: updated, conflicts };
}

/** Удаление. Для повтора: 'one' — пропустить этот день, 'all' — удалить всю серию. */
export async function deleteEvent(s: UserStore, id: string, scope: Scope = 'one') {
  if (id.startsWith('bday:')) throw new Error('Это день рождения — он удаляется в списке «Дни рождения»');
  const { seriesId, date } = splitOccurrenceId(id);
  if (date && scope === 'one') {
    const series = await s.get<CalendarEvent>('events', seriesId);
    if (!series) throw new Error('Событие не найдено');
    await s.update('events', seriesId, { exdates: [...(series.exdates ?? []), date] });
    return;
  }
  await s.remove('events', seriesId);
}

/** Получить событие или отдельный повтор по id. */
export async function getEvent(s: UserStore, id: string): Promise<CalendarEvent | null> {
  const { seriesId, date } = splitOccurrenceId(id);
  const ev = await s.get<CalendarEvent>('events', seriesId);
  if (!ev || !date || !isRecurrence(ev.recurrence)) return ev;
  return expandSeries(ev, dayBounds(date).from, dayBounds(date).to)[0] ?? null;
}

const norm = (x: string) => x.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Нечёткий поиск событий по названию (для «перенеси стрижку на…»). */
export async function findEvents(s: UserStore, query: string, from?: string, to?: string) {
  const f = from ?? new Date(Date.now() - 7 * 86400000).toISOString();
  const t = to ?? new Date(Date.now() + 90 * 86400000).toISOString();
  const all = await listEvents(s, f, t);
  const words = norm(query).split(' ').filter((w) => w.length > 2).map((w) => w.slice(0, Math.max(3, w.length - 2)));
  if (!words.length) return [];
  return all
    .map((e) => ({ e, score: words.filter((w) => norm(e.title + ' ' + (e.location ?? '')).includes(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.e.start_at.localeCompare(b.e.start_at))
    .map((x) => x.e);
}

/** Конец рабочей смены в этот день (по событиям kind=shift). */
export async function shiftEnd(s: UserStore, date: string): Promise<string | null> {
  const shifts = (await eventsOnDay(s, date)).filter((e) => e.kind === 'shift');
  if (!shifts.length) return null;
  const last = shifts.sort((a, b) => b.end_at.localeCompare(a.end_at))[0];
  return toLocalTime(last.end_at);
}

export async function freeTime(s: UserStore, date: string, after = '08:00', before = '22:00', minMinutes = 30) {
  const from = localToISO(date, after);
  const to = localToISO(date, before);
  const busy: Interval[] = (await listEvents(s, from, to)).filter((e) => !e.all_day).map((e) => ({ start: e.start_at, end: e.end_at }));
  return freeWindows(busy, from, to, minMinutes).map((w) => ({ start: toLocalTime(w.start), end: toLocalTime(w.end) }));
}

export async function isFree(s: UserStore, startISO: string, endISO: string) {
  const ev = (await listEvents(s, startISO, endISO)).filter((e) => !e.all_day);
  return { free: ev.length === 0, conflicts: ev };
}

export function describeEvent(e: CalendarEvent): string {
  const when = e.all_day ? `${inDay(toLocalDate(e.start_at))}, весь день` : `${inDay(toLocalDate(e.start_at))}, ${fmtRange(e.start_at, e.end_at)}`;
  return `${e.title} — ${when}${e.recurrence ? ` (${describeRecurrence(e.recurrence, e.start_at)})` : ''}${e.location ? `, ${e.location}` : ''}${e.status === 'pending' ? ' (не подтверждено)' : ''}`;
}

// ---- Задачи и заметки ----

export interface TaskInput {
  title: string;
  kind?: 'task' | 'note';
  due_date?: string | null; // YYYY-MM-DD
  due_time?: string | null;
  notes?: string | null;
  checklist?: string[];
  location?: string | null;
  source?: Task['source'];
  recurrence?: Recurrence | null;
  area?: Area | null;
}

export async function createTask(s: UserStore, input: TaskInput) {
  const due_at = input.due_date ? localToISO(input.due_date, input.due_time ?? '23:59') : null;
  return s.insert<Task>('tasks', {
    title: input.title.trim(),
    kind: input.kind ?? 'task',
    ...(input.area === 'work' || input.area === 'home' ? { area: input.area } : {}),
    due_at,
    notes: input.notes ?? null,
    checklist: (input.checklist ?? []).map((text) => ({ text, done: false })),
    location: input.location ?? null,
    source: input.source ?? 'manual',
    ...(isRecurrence(input.recurrence) ? { recurrence: input.recurrence } : {}),
  });
}

type TaskHook = (s: UserStore, done: Task, next: Task | null) => Promise<void>;
const taskHooks: TaskHook[] = [];
/** Подписка на выполнение задач (например, машина сдвигает срок техосмотра). */
export function onTaskComplete(fn: TaskHook) { taskHooks.push(fn); }

/** Отметить задачу. У повторяющейся задачи сразу появляется следующая — со следующим сроком. */
export async function completeTask(s: UserStore, id: string, done = true) {
  const t = await s.update<Task>('tasks', id, { done });
  let next: Task | null = null;
  if (done && isRecurrence(t.recurrence)) {
    const due = nextDue(t.due_at ?? new Date().toISOString(), t.recurrence);
    if (due) {
      next = await s.insert<Task>('tasks', {
        title: t.title, kind: t.kind, notes: t.notes, location: t.location, source: t.source, recurrence: t.recurrence,
        due_at: due, checklist: t.checklist.map((c) => ({ ...c, done: false })),
      });
    }
  }
  if (done) for (const h of taskHooks) await h(s, t, next).catch(() => {});
  return { task: t, next };
}

export async function openTasks(s: UserStore) {
  const rows = await s.list<Task>('tasks', { filters: [{ field: 'done', op: 'eq', value: false }] });
  return rows.sort((a, b) => (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999') || a.created_at.localeCompare(b.created_at));
}

// ---- Поручения ----

export async function createErrand(s: UserStore, e: Partial<Errand> & { type: Errand['type']; title: string; status: ErrandStatus }) {
  return s.insert<Errand>('errands', { ...e, log: [{ at: new Date().toISOString(), text: 'Поручение создано' }, ...(e.log ?? [])] });
}

export async function updateErrand(s: UserStore, id: string, patch: Partial<Errand>, logText?: string) {
  const cur = await s.get<Errand>('errands', id);
  if (!cur) throw new Error('Поручение не найдено');
  const log = logText ? [...cur.log, { at: new Date().toISOString(), text: logText }] : cur.log;
  return s.update<Errand>('errands', id, { ...patch, log });
}
