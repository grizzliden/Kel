// Утренняя сводка уведомлением и обзор недели по воскресеньям.
import crypto from 'node:crypto';
import type { Task } from '../../shared/types.js';
import { addDays, dayBounds, dowSun, minutesOfDay, now, todayISODate, toLocalDate, toLocalTime, WEEKDAYS_SHORT } from '../../shared/time.js';
import { listEvents, openTasks } from '../domain.js';
import { describeWeather, jewishDays, placeFor, safe } from '../integrations/local.js';
import { notify } from '../push.js';
import { getStore } from '../storeInstance.js';
import type { UserStore } from '../store/types.js';
import { briefing } from './briefing.js';

/** Короткий текст для уведомления (iOS показывает ~4 строки). */
export async function morningText(s: UserStore, date = todayISODate()) {
  const b = await briefing(s, date);
  const parts: string[] = [];
  if (b.weather) parts.push(describeWeather(b.weather as any));
  const j = b.jewish as any;
  if (j?.holidays?.length) parts.push(j.holidays.join(', '));
  if (j?.candles) parts.push(`свечи ${j.candles}`);
  const ev = b.events.filter((e) => !e.all_day);
  parts.push(ev.length ? ev.slice(0, 4).map((e) => `${toLocalTime(e.start_at)} ${e.title}`).join(', ') + (ev.length > 4 ? ` и ещё ${ev.length - 4}` : '') : 'Встреч нет');
  if (b.travel && b.nextWithPlace) parts.push(`выезд в ${toLocalTime(b.travel.depart_at)}`);
  if (b.dueToday.length) parts.push(`сроки: ${b.dueToday.slice(0, 3).map((t) => t.title).join(', ')}`);
  const soonTo = dayBounds(addDays(date, 7)).to;
  const soon = (await openTasks(s)).filter((t) => t.kind === 'task' && t.due_at && t.due_at >= dayBounds(date).to && t.due_at < soonTo);
  if (soon.length) parts.push(`скоро: ${soon.slice(0, 2).map((t) => `${t.title} (${toLocalDate(t.due_at!).slice(8)}.${toLocalDate(t.due_at!).slice(5, 7)})`).join(', ')}`);
  if (b.attention.length) parts.push(`ждут ответа: ${b.attention.length}`);
  return parts.join(' · ');
}

export async function weekText(s: UserStore, from = todayISODate()) {
  const to = addDays(from, 6);
  const events = await listEvents(s, dayBounds(from).from, dayBounds(to).to);
  const settings = await s.getSettings();
  const jd = await safe(jewishDays(from, to, placeFor(settings.city)), {} as Record<string, any>);
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const n = events.filter((e) => toLocalDate(e.start_at) === d).length;
    const hol = jd[d]?.holidays?.length ? ` (${jd[d].holidays[0]})` : '';
    if (n || hol) days.push(`${WEEKDAYS_SHORT[dowSun(d)].toLowerCase()} ${n}${hol}`);
  }
  const due = (await openTasks(s)).filter((t: Task) => t.kind === 'task' && t.due_at && t.due_at < dayBounds(to).to);
  return `${events.length ? `Событий: ${events.length} — ${days.join(', ')}` : 'Свободная неделя'}${due.length ? ` · сроки: ${due.slice(0, 4).map((t) => t.title).join(', ')}${due.length > 4 ? '…' : ''}` : ''}`;
}

/** Раз в день, в выбранное время (в течение 3 часов после него). Дубли исключены отметкой в базе. */
export async function sendBriefings(nowISO: string): Promise<number> {
  const store = getStore();
  const today = todayISODate();
  const nowMin = minutesOfDay(now().toFormat('HH:mm'));
  let sent = 0;
  for (const uid of await store.pushUsers()) {
    const s = store.service(uid);
    const st = await s.getSettings();
    if (!st.briefing_push) continue;
    const at = minutesOfDay(st.briefing_time || '07:30');
    if (nowMin < at || nowMin > at + 180) continue;
    const mark = `${nowISO}#${crypto.randomUUID()}`;
    const claim = await store.setSecretOnce(`brief:${uid}:${today}`, mark);
    if (claim !== mark) continue; // уже отправляли сегодня
    await notify(uid, { title: 'План на сегодня', body: await morningText(s, today), url: '/?tab=today', tag: `brief-${today}` });
    sent++;
    if (st.weekly_review && dowSun(today) === 0) {
      await notify(uid, { title: 'Неделя', body: await weekText(s, today), url: '/?tab=calendar', tag: `week-${today}` });
      sent++;
    }
  }
  return sent;
}
