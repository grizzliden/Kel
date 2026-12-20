// Лента iCalendar для подписки в «Календаре» iPhone (только чтение).
import { DateTime } from 'luxon';
import type { CalendarEvent, Task } from '../shared/types.js';
import { isRecurrence, toRRule } from '../shared/recurrence.js';
import { TZ } from '../shared/time.js';
import { parseBirthday } from '../shared/birthdays.js';
import type { UserStore } from './store/types.js';

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const loc = (iso: string) => DateTime.fromISO(iso, { zone: 'utc' }).setZone(TZ);
const fmtLocal = (iso: string) => loc(iso).toFormat("yyyyMMdd'T'HHmmss");
const fmtUtc = (iso: string) => DateTime.fromISO(iso, { zone: 'utc' }).toFormat("yyyyMMdd'T'HHmmss'Z'");

/** Перенос длинных строк по 75 байт (RFC 5545). */
function fold(line: string): string {
  const bytes = Buffer.from(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (out.length ? 74 : 75)) { out.push(cur); cur = ''; }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function vevent(e: CalendarEvent, host: string): string[] {
  const L = [`BEGIN:VEVENT`, `UID:${e.id}@${host}`, `DTSTAMP:${fmtUtc(e.updated_at ?? e.created_at)}`, `SUMMARY:${esc(e.title + (e.status === 'pending' ? ' (не подтверждено)' : ''))}`];
  if (e.all_day) {
    L.push(`DTSTART;VALUE=DATE:${loc(e.start_at).toFormat('yyyyMMdd')}`, `DTEND;VALUE=DATE:${loc(e.end_at).toFormat('yyyyMMdd')}`);
  } else {
    L.push(`DTSTART;TZID=${TZ}:${fmtLocal(e.start_at)}`, `DTEND;TZID=${TZ}:${fmtLocal(e.end_at)}`);
  }
  if (isRecurrence(e.recurrence)) {
    L.push(`RRULE:${toRRule(e.recurrence, e.start_at)}`);
    const t = loc(e.start_at).toFormat("'T'HHmmss");
    for (const d of e.exdates ?? []) L.push(e.all_day ? `EXDATE;VALUE=DATE:${d.replace(/-/g, '')}` : `EXDATE;TZID=${TZ}:${d.replace(/-/g, '')}${t}`);
  }
  if (e.location) L.push(`LOCATION:${esc(e.location)}`);
  L.push(`CATEGORIES:${e.kind === 'shift' || e.area === 'work' ? 'Работа' : e.area === 'home' ? 'Дом' : 'Личное'}`);
  if (e.notes) L.push(`DESCRIPTION:${esc(e.notes)}`);
  if (e.status === 'pending') L.push('STATUS:TENTATIVE');
  if (e.reminder_min != null && !e.all_day) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, `TRIGGER:-PT${e.reminder_min}M`, 'END:VALARM');
  L.push('END:VEVENT');
  return L;
}

export async function buildIcal(s: UserStore, host: string, name: string): Promise<string> {
  const from = new Date(Date.now() - 60 * 86400000).toISOString();
  const all = await s.list<CalendarEvent>('events', { filters: [{ field: 'end_at', op: 'gt', value: from }] });
  let series: CalendarEvent[] = [];
  try { series = await s.list<CalendarEvent>('events', { filters: [{ field: 'recurrence', op: 'notnull', value: null }] }); } catch { /* до миграции 0004 */ }
  const byId = new Map<string, CalendarEvent>();
  for (const e of [...all, ...series]) if (e.status !== 'cancelled') byId.set(e.id, e);
  const settings_people = (await s.getSettings()).people ?? [];
  const tasks = (await s.list<Task>('tasks', { filters: [{ field: 'done', op: 'eq', value: false }] })).filter((t) => t.due_at && t.kind === 'task');

  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kel//RU', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`, `X-WR-TIMEZONE:${TZ}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT15M', 'X-PUBLISHED-TTL:PT15M'];
  for (const e of byId.values()) lines.push(...vevent(e, host));
  for (const t of tasks) {
    const d = loc(t.due_at!);
    lines.push('BEGIN:VEVENT', `UID:task-${t.id}@${host}`, `DTSTAMP:${fmtUtc(t.updated_at)}`, `SUMMARY:${esc('☐ ' + t.title)}`,
      `DTSTART;VALUE=DATE:${d.toFormat('yyyyMMdd')}`, `DTEND;VALUE=DATE:${d.plus({ days: 1 }).toFormat('yyyyMMdd')}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  for (const p of settings_people) {
    const b = parseBirthday(p.birthday);
    if (!b) continue;
    const y = new Date().getFullYear();
    const start = `${y}${String(b.month).padStart(2, '0')}${String(b.day).padStart(2, '0')}`;
    lines.push('BEGIN:VEVENT', `UID:bday-${p.id}@${host}`, `DTSTAMP:${fmtUtc(new Date().toISOString())}`,
      `SUMMARY:${esc(`🎂 ${p.name}${b.year ? ` (${b.year})` : ''}`)}`, `DTSTART;VALUE=DATE:${start}`, 'RRULE:FREQ=YEARLY',
      'TRANSP:TRANSPARENT', 'CATEGORIES:Личное', ...(p.notes ? [`DESCRIPTION:${esc(p.notes)}`] : []), 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
