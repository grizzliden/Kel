// Напоминания о событиях (разовых и повторяющихся) — вызываются из tick раз в минуту.
import type { CalendarEvent } from '../shared/types.js';
import { nextOccurrence } from '../shared/recurrence.js';
import { toLocalDate, toLocalTime } from '../shared/time.js';
import { notify } from './push.js';
import { getStore } from './storeInstance.js';

function body(startISO: string, location: string | null) {
  const mins = Math.round((Date.parse(startISO) - Date.now()) / 60000);
  const when = mins <= 1 ? 'сейчас' : mins < 60 ? `через ${mins} мин (${toLocalTime(startISO)})` : `в ${toLocalTime(startISO)}`;
  return `${when}${location ? ` · ${location}` : ''}`;
}

export async function sendReminders(nowISO: string): Promise<number> {
  const store = getStore();
  let n = 0;
  for (const d of await store.dueReminders(nowISO)) {
    const s = store.service(d.user_id);
    const ev = await s.get<CalendarEvent>('events', d.id);
    if (!ev || (ev as any).reminded_at) continue;
    await s.update('events', ev.id, { reminded_at: nowISO });
    await notify(d.user_id, { title: ev.title, body: body(ev.start_at, ev.location), url: `/?tab=calendar&date=${toLocalDate(ev.start_at)}`, tag: `ev-${ev.id}` });
    n++;
  }
  const now = Date.parse(nowISO);
  for (const ev of await store.recurringWithReminders()) {
    const occ = nextOccurrence(ev.start_at, ev.end_at, ev.recurrence, new Date(now - 15 * 60000).toISOString(), ev.exdates ?? []);
    if (!occ || Date.parse(occ.start) - ev.reminder_min * 60000 > now || ev.reminded_occ === occ.start) continue;
    await store.service(ev.user_id).update('events', ev.id, { reminded_occ: occ.start });
    await notify(ev.user_id, { title: ev.title, body: body(occ.start, ev.location), url: `/?tab=calendar&date=${occ.date}`, tag: `ev-${ev.id}-${occ.date}` });
    n++;
  }
  return n;
}
