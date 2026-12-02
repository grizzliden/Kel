// Утренняя сводка: планы дня, задачи со сроком, время выезда, поручения в ожидании.
import type { Errand } from '../../shared/types.js';
import { ACTIVE_STATUSES, ATTENTION_STATUSES } from '../../shared/types.js';
import { dayBounds, humanDate, todayISODate, toLocalTime } from '../../shared/time.js';
import { eventsOnDay, openTasks } from '../domain.js';
import type { UserStore } from '../store/types.js';
import { departure } from './travel.js';
import { describeJewishDay, describeWeather, outlook } from '../integrations/local.js';

export async function briefing(s: UserStore, date = todayISODate()) {
  const events = await eventsOnDay(s, date);
  const { to } = dayBounds(date);
  const tasks = (await openTasks(s)).filter((t) => t.kind === 'task');
  const dueToday = tasks.filter((t) => t.due_at && t.due_at < to);
  const errands = await s.list<Errand>('errands', { order: { field: 'updated_at', asc: false }, limit: 50 });
  const waiting = errands.filter((e) => ACTIVE_STATUSES.includes(e.status));
  const attention = waiting.filter((e) => ATTENTION_STATUSES.includes(e.status));
  const nextWithPlace = events.find((e) => e.location && !e.all_day && Date.parse(e.start_at) > Date.now());
  const travel = nextWithPlace ? await departure(s, nextWithPlace) : null;

  const settings = await s.getSettings();
  const ol = await outlook(settings.city, date, 1).catch(() => ({ jewish: {} as Record<string, any>, weather: [] as any[], text: '' }));
  const wx = ol.weather.find((w: any) => w.date === date);
  const jd = (ol.jewish as Record<string, any>)[date];
  const lines: string[] = [];
  if (wx || jd) lines.push([describeWeather(wx), describeJewishDay(jd)].filter(Boolean).join(' · '));
  lines.push(events.length ? `${humanDate(date)}: ${events.length} ${plural(events.length, 'событие', 'события', 'событий')}.` : `${humanDate(date)}: событий нет.`);
  for (const e of events) lines.push(`• ${e.all_day ? 'весь день' : toLocalTime(e.start_at)} — ${e.title}${e.status === 'pending' ? ' (не подтверждено)' : ''}`);
  if (travel && nextWithPlace) lines.push(`Выезжать на «${nextWithPlace.title}» в ${toLocalTime(travel.depart_at)} (в пути ~${travel.duration_min} мин + ${travel.buffer_min} на парковку${travel.mode === 'test' ? ', оценка' : ''}).`);
  if (dueToday.length) lines.push(`Сроки сегодня: ${dueToday.map((t) => t.title).join(', ')}.`);
  if (attention.length) lines.push(`Нужен ваш ответ: ${attention.map((e) => e.title).join('; ')}.`);
  else if (waiting.length) lines.push(`В работе: ${waiting.map((e) => e.title).join('; ')}.`);
  return { date, weather: wx ?? null, jewish: jd ?? null, events, dueToday, waiting, attention, travel, nextWithPlace: nextWithPlace ?? null, text: lines.join('\n') };
}

export function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
