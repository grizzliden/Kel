import { useEffect, useMemo, useState } from 'react';
import type { CalendarEvent } from '../../shared/types';
import { areaOf } from '../../shared/types';
import { addDays, dayBounds, dowSun, humanDate, monthGrid, MONTHS_NOM, todayISODate, toLocalDate, toLocalTime, weekStart, WEEKDAYS_SHORT } from '../../shared/time';
import { useApp } from '../App';
import { Icon, type IconName } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { Bidi, Empty, Filters, IconBtn, LinkBtn, TitleRow } from '../components/Ui';
import { api, apiSWR } from '../lib/api';
import { useAreaFilter, type AreaFilter } from '../lib/area';

type View = 'day' | 'week' | 'month';
type JDay = { holidays: string[]; candles: string | null; havdalah: string | null; closed: boolean };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Цвет и иконка события, как в макете: работа — синий, встречи — зелёный, запись — персиковый, партнёр — розовый. */
export function eventLook(e: CalendarEvent): [IconName, string] {
  const t = `${e.title} ${e.location ?? ''}`.toLowerCase();
  if ((e as any).kind === 'partner') return ['Heart', 'pink'];
  if (e.kind === 'shift') return ['BriefcaseBusiness', 'blue'];
  if (/барбер|стрижк|парикмах|гасан|миша/.test(t)) return ['Scissors', 'peach'];
  if (/созвон|zoom|meet|teams|видео/.test(t)) return ['Video', 'blue'];
  if (/обед|ужин|завтрак|кафе|ресторан|кофе/.test(t)) return ['Utensils', 'green'];
  if (/трениров|зал|спорт|бег|йога|плаван/.test(t)) return ['Dumbbell', 'purple'];
  if (/врач|клиник|стоматолог|зубн|анализ|больниц|קופת/.test(t)) return ['Hospital', 'danger'];
  if (/шаббат|свеч|праздник/.test(t)) return ['Sunset', 'amber'];
  if (/день рождения|др /.test(t) || e.id.startsWith('bday:')) return ['Cake', 'pink'];
  if (areaOf(e) === 'work') return ['BriefcaseBusiness', 'blue'];
  if (areaOf(e) === 'home') return ['House', 'amber'];
  if (e.kind === 'appointment') return ['CalendarCheck', 'peach'];
  return ['Calendar', 'purple'];
}

export function CalendarScreen({ initialDate }: { initialDate?: string }) {
  const { version, openEvent, settings } = useApp();
  const today = todayISODate();
  const [view, setView] = useState<View>(() => { try { return (localStorage.getItem('cal:view') as View) || 'week'; } catch { return 'week'; } });
  const [sel, setSel] = useState(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [af, setAf, matchArea] = useAreaFilter('calendar');
  const [partnerEvents, setPartnerEvents] = useState<CalendarEvent[]>([]);
  const [jdays, setJdays] = useState<Record<string, JDay>>({});
  const [picker, setPicker] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNowTick(Date.now()), 60000); return () => clearInterval(id); }, []);
  const pickView = (v: View) => { setView(v); try { localStorage.setItem('cal:view', v); } catch { /* */ } };

  const range = useMemo(() => {
    if (view === 'day') return [sel, sel];
    if (view === 'week') { const ws = weekStart(sel); return [ws, addDays(ws, 6)]; }
    const g = monthGrid(sel); return [g[0], g[41]];
  }, [view, sel]);

  useEffect(() => {
    const from = dayBounds(range[0]).from;
    const to = dayBounds(range[1]).to;
    apiSWR<{ events: CalendarEvent[] }>(`/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, (r) => setEvents(r.events)).catch(() => {});
    apiSWR<{ days: Record<string, JDay> }>(`/local?from=${range[0]}&to=${range[1]}`, (r) => setJdays(r.days ?? {})).catch(() => {});
    if (settings.partner) api<{ partner: { name: string; shifts: any[] } | null }>(`/partner/schedule?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .then((r) => setPartnerEvents((r.partner?.shifts ?? []).map((x) => ({ ...x, id: `p:${x.id}`, title: `${r.partner!.name}: смена`, kind: 'partner', all_day: false, location: null, recurrence: null } as any)))).catch(() => {});
  }, [range[0], range[1], version]);

  const byDay = useMemo(() => {
    const m = new Map<string, CalendarEvent[]>();
    for (const e of [...events.filter(matchArea), ...(af === 'work' || af === 'home' ? [] : partnerEvents)]) {
      const d = toLocalDate(e.start_at);
      m.set(d, [...(m.get(d) ?? []), e]);
    }
    for (const list of m.values()) list.sort((a, b) => a.start_at.localeCompare(b.start_at));
    return m;
  }, [events, af, partnerEvents]);

  const step = (n: number) => setSel(view === 'day' ? addDays(sel, n) : view === 'week' ? addDays(sel, 7 * n) : shiftMonth(sel, n));
  const [y, mo] = sel.split('-').map(Number);
  const modeName = { day: 'День', week: 'Неделя', month: 'Месяц' }[view];
  const dayEvents = byDay.get(sel) ?? [];
  const allDay = dayEvents.filter((e) => e.all_day);
  const timed = dayEvents.filter((e) => !e.all_day);
  const nowHM = toLocalTime(new Date(nowTick).toISOString());

  const cells = view === 'month'
    ? monthGrid(sel).filter((_, i, g) => g.slice(i - (i % 7), i - (i % 7) + 7).some((x) => x.slice(0, 7) === sel.slice(0, 7)))
    : Array.from({ length: 7 }, (_, i) => addDays(weekStart(sel), i));

  return (
    <>
      <TitleRow title="Календарь"><IconBtn name="Plus" label="Новое событие" cls="add-btn" size={26} onClick={() => openEvent({ date: sel })} /></TitleRow>
      <div className="calendar-nav between">
        <button type="button" className="month-selector" aria-label={`Вид календаря · ${modeName}`} onClick={() => setPicker(true)}>
          {MONTHS_NOM[mo - 1]} {y} <Icon name="ChevronDown" size={16} />
        </button>
        <div className="row g0">
          {sel !== today && <LinkBtn label="Сегодня" onClick={() => setSel(today)} />}
          <IconBtn name="ChevronLeft" label={`Назад · ${modeName}`} size={20} onClick={() => step(-1)} />
          <IconBtn name="ChevronRight" label={`Вперёд · ${modeName}`} size={20} onClick={() => step(1)} />
        </div>
      </div>

      {view === 'day' ? (
        <button type="button" className="day-title" onClick={() => setPicker(true)}>{cap(humanDate(sel))}</button>
      ) : (
        <div className="date-strip" aria-label="Выбор дня">
          {WEEKDAYS_SHORT.map((w, i) => <span key={w} className={`dow ${i === dowSun(sel) ? 'chosen' : ''}`}>{w}</span>)}
          {cells.map((d) => {
            const tones = [...new Set((byDay.get(d) ?? []).map((e) => eventLook(e)[1]))].slice(0, 3);
            const j = jdays[d];
            if ((j?.holidays.length || j?.candles) && tones.length < 3 && !tones.includes('amber')) tones.push('amber');
            return (
              <button key={d} type="button" className={`date-button ${view === 'month' && d.slice(0, 7) !== sel.slice(0, 7) ? 'outside' : ''}`}
                aria-pressed={sel === d} aria-current={d === today ? 'date' : undefined} aria-label={humanDate(d)} onClick={() => setSel(d)}>
                <span>{Number(d.slice(8))}</span>
                <span className="day-dots">{tones.map((t) => <i key={t} data-tone={t} />)}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="calendar-divider" />
      <DayNote j={jdays[sel]} />

      {!!allDay.length && (
        <div className="all-day-strip">
          {allDay.map((e) => {
            const [icon, tone] = eventLook(e);
            return (
              <button key={e.id} type="button" className="agenda-event" data-tone={tone} style={{ minHeight: 0 }} onClick={() => openEvent(e)}>
                <span className="agenda-tile"><span className="icon-tile" data-tone={tone}><Icon name={icon} size={21} /></span><span className="row-copy"><b>{e.title}</b><span>Весь день</span></span></span>
              </button>
            );
          })}
        </div>
      )}

      <div className="events-stack">
        {merge(timed, sel === today ? nowHM : null).map((item) => item === 'now'
          ? <div key="now" className="now-line" aria-label={`Сейчас ${nowHM}`}><time>{nowHM}</time><i /></div>
          : <EventCard key={item.id} e={item} />)}
        {!dayEvents.length && <Empty icon="CalendarCheck" title="Свободный день" action={{ label: 'Добавить событие', onClick: () => openEvent({ date: sel }) }} />}
      </div>

      {picker && (
        <Sheet title="Вид календаря" onClose={() => setPicker(false)}>
          <div className="card rows">
            {([['day', 'День', 'Calendar'], ['week', 'Неделя', 'CalendarDays'], ['month', 'Месяц', 'Grid3X3']] as const).map(([v, label, icon]) => (
              <button key={v} type="button" className="choice" aria-pressed={view === v} onClick={() => { pickView(v); setPicker(false); }}>
                <Icon name={icon} size={21} /><span className="grow">{label}</span>{view === v && <Icon name="Check" size={20} />}
              </button>
            ))}
          </div>
          <p className="sheet-label">Показывать</p>
          <Filters<AreaFilter> options={[['all', 'Все'], ['personal', 'Личное'], ['home', 'Дом'], ['work', 'Работа']]} value={af} onChange={setAf} />
          <form className="form-stack" onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('date') as HTMLInputElement).value; if (v) { setSel(v); setPicker(false); } }}>
            <label className="field"><span>Перейти к дате</span><input name="date" type="date" defaultValue={sel} required min="2000-01-01" max="2099-12-31" /></label>
            <button className="btn primary wide" type="submit"><Icon name="Check" size={18} />Открыть дату</button>
          </form>
        </Sheet>
      )}
    </>
  );
}

function merge(list: CalendarEvent[], now: string | null): (CalendarEvent | 'now')[] {
  if (!now) return list;
  const out: (CalendarEvent | 'now')[] = [];
  let placed = false;
  for (const e of list) {
    if (!placed && toLocalTime(e.start_at) > now) { out.push('now'); placed = true; }
    out.push(e);
  }
  if (!placed) out.push('now');
  return out;
}

function EventCard({ e }: { e: CalendarEvent }) {
  const { openEvent } = useApp();
  const [icon, tone] = eventLook(e);
  const sameDay = toLocalDate(e.end_at) === toLocalDate(e.start_at);
  return (
    <button type="button" className={`agenda-event ${e.status === 'pending' ? 'pending' : ''}`} data-tone={tone} onClick={() => openEvent(e)}>
      <span className="event-time"><time>{toLocalTime(e.start_at)}</time><time>{sameDay ? toLocalTime(e.end_at) : `→ ${toLocalTime(e.end_at)}`}</time></span>
      <span className="agenda-tile">
        <span className="icon-tile" data-tone={tone}><Icon name={icon} size={21} /></span>
        <span className="row-copy"><b><Bidi text={e.title} />{e.recurrence || e.series_id ? ' ↻' : ''}</b>{e.location && <span dir="auto">{e.location}</span>}</span>
      </span>
    </button>
  );
}

function shiftMonth(date: string, n: number) {
  const [y, m] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return t.toISOString().slice(0, 10);
}

function DayNote({ j }: { j?: JDay }) {
  if (!j || (!j.holidays.length && !j.candles && !j.havdalah && !j.closed)) return null;
  const parts = [...j.holidays, j.candles ? `свечи ${j.candles}` : '', j.havdalah ? `исход ${j.havdalah}` : ''].filter(Boolean);
  return <p className={`day-note ${j.closed ? 'closed' : ''}`}>{parts.join(' · ')}{j.closed ? (parts.length ? ' · ' : '') + 'большинство мест закрыто' : ''}</p>;
}
