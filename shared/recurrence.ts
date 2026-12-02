// Повторяющиеся события и задачи. Время повторов считается в Asia/Jerusalem,
// поэтому переход на летнее/зимнее время не сдвигает «каждый вторник в 19:00».
import { DateTime } from 'luxon';
import { TZ, WEEKDAYS_SHORT } from './time.js';

export type Freq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Recurrence {
  freq: Freq;
  interval?: number | null; // каждые N (по умолчанию 1)
  byweekday?: number[] | null; // для weekly: 0=вс … 6=сб
  until?: string | null; // YYYY-MM-DD включительно
  count?: number | null;
}

export interface Occurrence { start: string; end: string; date: string } // ISO UTC + локальная дата

const local = (iso: string) => DateTime.fromISO(iso, { zone: 'utc' }).setZone(TZ);
const dow = (d: DateTime) => d.weekday % 7;

/** Повторы серии, попадающие в [fromISO, toISO). */
export function occurrences(
  seriesStart: string,
  seriesEnd: string,
  rec: Recurrence,
  fromISO: string,
  toISO: string,
  exdates: string[] = [],
  limit = 2000,
): Occurrence[] {
  const start = local(seriesStart);
  const durMs = Date.parse(seriesEnd) - Date.parse(seriesStart);
  const interval = Math.max(1, rec.interval ?? 1);
  const from = Date.parse(fromISO);
  const to = Date.parse(toISO);
  const untilMs = rec.until ? DateTime.fromISO(rec.until, { zone: TZ }).endOf('day').toMillis() : Infinity;
  const out: Occurrence[] = [];
  let n = 0; // порядковый номер (для count)

  const push = (d: DateTime) => {
    const s = d.toMillis();
    if (s > untilMs) return false;
    n++;
    if (rec.count && n > rec.count) return false;
    const e = s + durMs;
    const date = d.toISODate()!;
    if (e > from && s < to && !exdates.includes(date)) {
      out.push({ start: new Date(s).toISOString(), end: new Date(e).toISOString(), date });
    }
    return true;
  };

  const timeOf = { hour: start.hour, minute: start.minute, second: 0, millisecond: 0 };

  if (rec.freq === 'weekly') {
    const days = [...new Set(rec.byweekday?.length ? rec.byweekday : [dow(start)])].sort();
    const week0 = start.startOf('day').minus({ days: dow(start) }); // воскресенье недели старта
    // перепрыгнуть к нужному месту, если нет ограничения count
    let w = 0;
    if (!rec.count) {
      const weeksAhead = Math.floor((from - week0.toMillis()) / (7 * 86400000 * interval)) - 1;
      if (weeksAhead > 0) w = weeksAhead;
    }
    for (let guard = 0; guard < limit; guard++, w++) {
      const wk = week0.plus({ weeks: w * interval });
      if (wk.toMillis() > to + 7 * 86400000) break;
      for (const d of days) {
        const occ = wk.plus({ days: d }).set(timeOf);
        if (occ < start) continue;
        if (occ.toMillis() >= to) return out;
        if (!push(occ)) return out;
      }
    }
    return out;
  }

  let k = 0;
  if (rec.freq === 'daily' && !rec.count) {
    const ahead = Math.floor((from - start.toMillis()) / (86400000 * interval)) - 1;
    if (ahead > 0) k = ahead;
  }
  for (let guard = 0; guard < limit; guard++, k++) {
    const step = k * interval;
    const occ =
      rec.freq === 'daily' ? start.plus({ days: step }).set(timeOf)
        : rec.freq === 'monthly' ? start.plus({ months: step }).set(timeOf)
          : start.plus({ years: step }).set(timeOf);
    if (occ.toMillis() >= to) break;
    if (!push(occ)) break;
  }
  return out;
}

/** Ближайший повтор, который начинается после afterISO. */
export function nextOccurrence(seriesStart: string, seriesEnd: string, rec: Recurrence, afterISO: string, exdates: string[] = []) {
  const after = Date.parse(afterISO);
  const horizon = new Date(after + 400 * 86400000).toISOString();
  return occurrences(seriesStart, seriesEnd, rec, afterISO, horizon, exdates).find((o) => Date.parse(o.start) >= after) ?? null;
}

/** Следующая дата срока для повторяющейся задачи (после завершения текущей). */
export function nextDue(dueISO: string, rec: Recurrence): string | null {
  const d = local(dueISO);
  const i = Math.max(1, rec.interval ?? 1);
  let next: DateTime;
  if (rec.freq === 'daily') next = d.plus({ days: i });
  else if (rec.freq === 'weekly') {
    const days = rec.byweekday?.length ? [...rec.byweekday].sort() : [dow(d)];
    const later = days.find((x) => x > dow(d));
    next = later !== undefined ? d.plus({ days: later - dow(d) }) : d.plus({ days: 7 * i - dow(d) + days[0] });
  } else if (rec.freq === 'monthly') next = d.plus({ months: i });
  else next = d.plus({ years: i });
  if (rec.until && next.toISODate()! > rec.until) return null;
  return next.toUTC().toISO()!;
}

const DAY_DAT = ['воскресеньям', 'понедельникам', 'вторникам', 'средам', 'четвергам', 'пятницам', 'субботам'];

/** «каждый день», «каждую неделю по вт, чт», «каждый месяц 10-го», «каждые 2 недели». */
export function describeRecurrence(rec: Recurrence, startISO?: string): string {
  const i = rec.interval ?? 1;
  let s: string;
  if (rec.freq === 'daily') s = i === 1 ? 'каждый день' : `каждые ${i} дн.`;
  else if (rec.freq === 'weekly') {
    const days = rec.byweekday?.length ? rec.byweekday : startISO ? [dow(local(startISO))] : [];
    const by = days.length === 1 ? `по ${DAY_DAT[days[0]]}` : days.length ? `по ${days.map((d) => WEEKDAYS_SHORT[d].toLowerCase()).join(', ')}` : '';
    s = i === 1 ? `каждую неделю ${by}`.trim() : `каждые ${i} недели ${by}`.trim();
    if (days.length === 1 && i === 1) s = `по ${DAY_DAT[days[0]]}`;
  } else if (rec.freq === 'monthly') s = i === 1 ? `каждый месяц${startISO ? ` ${local(startISO).day}-го` : ''}` : `раз в ${i} мес.`;
  else s = i === 1 ? 'каждый год' : `раз в ${i} года`;
  if (rec.until) s += ` до ${DateTime.fromISO(rec.until).toFormat('dd.MM.yyyy')}`;
  return s;
}

const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** RRULE для iCalendar. */
export function toRRule(rec: Recurrence, startISO: string): string {
  const parts = [`FREQ=${rec.freq.toUpperCase()}`];
  if ((rec.interval ?? 1) > 1) parts.push(`INTERVAL=${rec.interval}`);
  if (rec.freq === 'weekly') {
    const days = rec.byweekday?.length ? rec.byweekday : [dow(local(startISO))];
    parts.push(`BYDAY=${days.map((d) => ICS_DAYS[d]).join(',')}`);
  }
  if (rec.until) parts.push(`UNTIL=${DateTime.fromISO(rec.until, { zone: TZ }).endOf('day').toUTC().toFormat("yyyyMMdd'T'HHmmss'Z'")}`);
  else if (rec.count) parts.push(`COUNT=${rec.count}`);
  return parts.join(';');
}

export function isRecurrence(x: any): x is Recurrence {
  return !!x && typeof x === 'object' && ['daily', 'weekly', 'monthly', 'yearly'].includes(x.freq);
}
