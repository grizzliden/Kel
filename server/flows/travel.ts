// «Когда выезжать?» и «Что могу сделать по пути?»
import type { CalendarEvent, Task } from '../../shared/types.js';
import { toLocalDate, toLocalTime } from '../../shared/time.js';
import { config } from '../config.js';
import { eventsOnDay, openTasks } from '../domain.js';
import type { UserStore } from '../store/types.js';

export interface TravelEstimate {
  origin: string; destination: string;
  duration_min: number; buffer_min: number;
  depart_at: string; // ISO
  computed_at: string; // когда рассчитано время в пути
  mode: 'live' | 'test';
  note: string;
}

async function googleDuration(origin: string, destination: string, arriveISO: string): Promise<number> {
  const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': config.googleMapsKey, 'X-Goog-FieldMask': 'routes.duration' },
    body: JSON.stringify({
      origin: { address: origin }, destination: { address: destination },
      travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE_OPTIMAL',
      departureTime: new Date(Math.max(Date.now() + 60000, Date.parse(arriveISO) - 45 * 60000)).toISOString(),
      languageCode: 'ru', regionCode: 'IL',
    }),
  });
  const j: any = await res.json();
  if (!res.ok || !j.routes?.[0]) throw new Error(j.error?.message ?? 'Маршрут не найден');
  return Math.ceil(parseInt(j.routes[0].duration, 10) / 60);
}

export async function departure(s: UserStore, ev: CalendarEvent, origin?: string | null): Promise<TravelEstimate | null> {
  if (!ev.location || ev.all_day) return null;
  const settings = await s.getSettings();
  // Откуда: предыдущее событие с адресом в этот день, иначе дом.
  const day = await eventsOnDay(s, toLocalDate(ev.start_at));
  const prev = day.filter((e) => e.end_at <= ev.start_at && e.location && e.id !== ev.id).sort((a, b) => b.end_at.localeCompare(a.end_at))[0];
  const from = origin || prev?.location || settings.home_address;
  if (!from) return null;
  const buffer = settings.parking_buffer_min;
  let duration = 30;
  let mode: 'live' | 'test' = 'test';
  let note = 'Оценка без карт: 30 минут (тестовый режим)';
  if (config.googleMapsKey) {
    try {
      duration = await googleDuration(from, ev.location, ev.start_at);
      mode = 'live';
      note = 'Google Maps, с учётом пробок';
    } catch (e: any) {
      note = `Карты недоступны (${e.message}); оценка 30 минут`;
    }
  }
  const depart = new Date(Date.parse(ev.start_at) - (duration + buffer) * 60000).toISOString();
  return { origin: from, destination: ev.location, duration_min: duration, buffer_min: buffer, depart_at: depart, computed_at: new Date().toISOString(), mode, note };
}

const cityWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length > 3);

/** Какие задачи с адресом можно совместить с поездками этого дня. */
export async function alongTheWay(s: UserStore, date: string) {
  const events = (await eventsOnDay(s, date)).filter((e) => e.location && !e.all_day);
  const tasks = (await openTasks(s)).filter((t) => t.location && t.kind === 'task');
  const out: { task: Task; event: CalendarEvent; reason: string }[] = [];
  for (const t of tasks) {
    const tw = new Set(cityWords(t.location!));
    for (const e of events) {
      const common = cityWords(e.location!).filter((w) => tw.has(w));
      if (common.length) {
        out.push({ task: t, event: e, reason: `рядом с «${e.title}» (${toLocalTime(e.start_at)}): ${common.join(', ')}` });
        break;
      }
    }
  }
  return { suggestions: out, mode: 'heuristic' as const, note: 'Совпадение по городу/улице в адресах. Для точного расчёта объездов нужен ключ карт.' };
}
