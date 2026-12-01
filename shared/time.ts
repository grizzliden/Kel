// Время и даты. Всё хранится в UTC (ISO), показывается в Asia/Jerusalem.
// Неделя начинается в воскресенье, время — 24-часовой формат.
import { DateTime } from 'luxon';

export const TZ = 'Asia/Jerusalem';

export function now(): DateTime {
  return DateTime.now().setZone(TZ);
}

export function fromISO(iso: string): DateTime {
  return DateTime.fromISO(iso, { zone: 'utc' }).setZone(TZ);
}

/** Локальная дата (YYYY-MM-DD) + время (HH:mm) в Иерусалиме → ISO UTC. */
export function localToISO(date: string, time = '00:00'): string {
  const dt = DateTime.fromISO(`${date}T${time}`, { zone: TZ });
  if (!dt.isValid) throw new Error(`Некорректная дата/время: ${date} ${time}`);
  return dt.toUTC().toISO()!;
}

export function toLocalDate(iso: string): string {
  return fromISO(iso).toISODate()!;
}

export function toLocalTime(iso: string): string {
  return fromISO(iso).toFormat('HH:mm');
}

export function todayISODate(ref: DateTime = now()): string {
  return ref.setZone(TZ).toISODate()!;
}

/** Начало и конец локального дня в UTC ISO. */
export function dayBounds(date: string): { from: string; to: string } {
  const start = DateTime.fromISO(date, { zone: TZ }).startOf('day');
  return { from: start.toUTC().toISO()!, to: start.plus({ days: 1 }).toUTC().toISO()! };
}

/** Воскресенье недели, в которую входит дата. */
export function weekStart(date: string): string {
  const d = DateTime.fromISO(date, { zone: TZ });
  return d.minus({ days: d.weekday % 7 }).toISODate()!; // luxon: пн=1 … вс=7
}

export function addDays(date: string, n: number): string {
  return DateTime.fromISO(date, { zone: TZ }).plus({ days: n }).toISODate()!;
}

/** Сетка месяца: 6 недель, начиная с воскресенья. */
export function monthGrid(date: string): string[] {
  const first = DateTime.fromISO(date, { zone: TZ }).startOf('month').toISODate()!;
  const start = weekStart(first);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export const WEEKDAYS_SHORT = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
export const WEEKDAYS_FULL = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

/** Индекс дня недели с воскресенья: 0 = вс. */
export function dowSun(date: string): number {
  return DateTime.fromISO(date, { zone: TZ }).weekday % 7;
}

/** «четверг, 3 декабря» */
export function humanDate(date: string, withWeekday = true): string {
  const d = DateTime.fromISO(date, { zone: TZ });
  const base = `${d.day} ${MONTHS_GEN[d.month - 1]}`;
  return withWeekday ? `${WEEKDAYS_FULL[d.weekday % 7]}, ${base}` : base;
}

/** «сегодня», «завтра», иначе «чт, 3 декабря». */
export function relativeDay(date: string, ref: DateTime = now()): string {
  const today = todayISODate(ref);
  if (date === today) return 'сегодня';
  if (date === addDays(today, 1)) return 'завтра';
  if (date === addDays(today, -1)) return 'вчера';
  return humanDate(date);
}

export function fmtRange(startISO: string, endISO?: string | null): string {
  const s = toLocalTime(startISO);
  return endISO ? `${s}–${toLocalTime(endISO)}` : s;
}

export function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function hhmm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export interface Interval { start: string; end: string } // ISO UTC

/** Свободные окна внутри [from,to] с учётом занятых интервалов. */
export function freeWindows(busy: Interval[], from: string, to: string, minMinutes = 15): Interval[] {
  const sorted = busy
    .map((b) => ({ s: Date.parse(b.start), e: Date.parse(b.end) }))
    .filter((b) => b.e > Date.parse(from) && b.s < Date.parse(to))
    .sort((a, b) => a.s - b.s);
  const out: Interval[] = [];
  let cursor = Date.parse(from);
  const end = Date.parse(to);
  for (const b of sorted) {
    if (b.s > cursor && (b.s - cursor) / 60000 >= minMinutes) {
      out.push({ start: new Date(cursor).toISOString(), end: new Date(Math.min(b.s, end)).toISOString() });
    }
    cursor = Math.max(cursor, b.e);
  }
  if (end > cursor && (end - cursor) / 60000 >= minMinutes) {
    out.push({ start: new Date(cursor).toISOString(), end: new Date(end).toISOString() });
  }
  return out;
}

export function overlaps(a: Interval, b: Interval): boolean {
  return Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);
}

const WEEKDAYS_ACC = ['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу'];

function dayParts(date: string) {
  const d = DateTime.fromISO(date, { zone: TZ });
  return { acc: WEEKDAYS_ACC[d.weekday % 7], dm: `${d.day} ${MONTHS_GEN[d.month - 1]}`, dow: d.weekday % 7 };
}

/** «сегодня», «завтра», «в четверг, 3 декабря», «во вторник, 8 декабря». */
export function inDay(date: string, ref: DateTime = now()): string {
  const today = todayISODate(ref);
  if (date === today) return 'сегодня';
  if (date === addDays(today, 1)) return 'завтра';
  const p = dayParts(date);
  return `${p.dow === 2 ? 'во' : 'в'} ${p.acc}, ${p.dm}`;
}

/** «на сегодня», «на завтра», «на пятницу, 4 декабря». */
export function onDay(date: string, ref: DateTime = now()): string {
  const today = todayISODate(ref);
  if (date === today) return 'на сегодня';
  if (date === addDays(today, 1)) return 'на завтра';
  const p = dayParts(date);
  return `на ${p.acc}, ${p.dm}`;
}

/** Срок: «до конца дня», «до завтра», «до 4 декабря (пт)». */
export function untilDay(date: string, ref: DateTime = now()): string {
  const today = todayISODate(ref);
  if (date === today) return 'до конца дня';
  if (date === addDays(today, 1)) return 'до завтра';
  return `до ${dayParts(date).dm} (${WEEKDAYS_SHORT[dowSun(date)].toLowerCase()})`;
}
