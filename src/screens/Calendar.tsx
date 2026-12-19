import { useEffect, useMemo, useState } from 'react';
import type { CalendarEvent } from '../../shared/types';
import { addDays, dayBounds, humanDate, monthGrid, MONTHS_NOM, relativeDay, todayISODate, toLocalDate, toLocalTime, weekStart, WEEKDAYS_SHORT } from '../../shared/time';
import { useApp } from '../App';
import { EventRow } from '../components/Bits';
import { IconLeft, IconPlus, IconRight } from '../components/Icons';
import { api } from '../lib/api';
import { AreaSeg, useAreaFilter } from '../lib/area';

type View = 'day' | 'week' | 'month';

export function CalendarScreen({ initialDate }: { initialDate?: string }) {
  const { version, openEvent, settings } = useApp();
  const today = todayISODate();
  const [view, setView] = useState<View>('day');
  const [sel, setSel] = useState(initialDate ?? today);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [af, setAf, matchArea] = useAreaFilter('calendar');
  const [partnerEvents, setPartnerEvents] = useState<CalendarEvent[]>([]);
  const [jdays, setJdays] = useState<Record<string, { holidays: string[]; candles: string | null; havdalah: string | null; closed: boolean }>>({});

  const range = useMemo(() => {
    if (view === 'day') return [sel, sel];
    if (view === 'week') { const ws = weekStart(sel); return [ws, addDays(ws, 6)]; }
    const g = monthGrid(sel); return [g[0], g[41]];
  }, [view, sel]);

  useEffect(() => {
    const from = dayBounds(range[0]).from;
    const to = dayBounds(range[1]).to;
    api<{ events: CalendarEvent[] }>(`/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`).then((r) => setEvents(r.events)).catch(() => {});
    api<{ days: typeof jdays }>(`/local?from=${range[0]}&to=${range[1]}`).then((r) => setJdays(r.days ?? {})).catch(() => {});
    if (settings.partner) api<{ partner: { name: string; shifts: any[] } | null }>(`/partner/schedule?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .then((r) => setPartnerEvents((r.partner?.shifts ?? []).map((x) => ({ ...x, title: `💞 ${r.partner!.name}: смена`, kind: 'partner', all_day: false, location: null, recurrence: null } as any)))).catch(() => {});
  }, [range[0], range[1], version]);

  const byDay = useMemo(() => {
    const m = new Map<string, CalendarEvent[]>();
    for (const e of [...events.filter(matchArea), ...(af === 'work' ? [] : partnerEvents)]) {
      // многодневные/ночные события показываем в день начала
      const d = toLocalDate(e.start_at);
      m.set(d, [...(m.get(d) ?? []), e]);
    }
    return m;
  }, [events, af, partnerEvents]);

  const step = (n: number) => setSel(view === 'day' ? addDays(sel, n) : view === 'week' ? addDays(sel, 7 * n) : shiftMonth(sel, n));
  const [y, mo] = sel.split('-').map(Number);
  const title = view === 'month' ? `${MONTHS_NOM[mo - 1]} ${y}` : view === 'week' ? `${humanDate(range[0], false)} – ${humanDate(range[1], false)}` : relativeDay(sel);

  return (
    <>
      <div className="topbar">
        <h1 style={{ textTransform: view === 'day' ? 'capitalize' : undefined, fontSize: view === 'week' ? 22 : 28 }}>{title}</h1>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="icon-btn" aria-label="Назад" onClick={() => step(-1)}><IconLeft /></button>
          <button className="icon-btn" aria-label="Вперёд" onClick={() => step(1)}><IconRight /></button>
          <button className="icon-btn" aria-label="Новое событие" onClick={() => openEvent({ date: sel })}><IconPlus /></button>
        </div>
      </div>
      <div className="seg">
        {(['day', 'week', 'month'] as View[]).map((v) => <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{{ day: 'День', week: 'Неделя', month: 'Месяц' }[v]}</button>)}
      </div>
      <AreaSeg value={af} onChange={setAf} />
      {sel !== today && <button className="chip" style={{ border: 'none', margin: '2px 0 6px' }} onClick={() => setSel(today)}>Сегодня</button>}

      {view === 'day' && <DayNote j={jdays[sel]} />}
      {view === 'day' && <DayView date={sel} events={byDay.get(sel) ?? []} onPick={setSel} />}
      {view === 'week' && (
        <div>
          {Array.from({ length: 7 }, (_, i) => addDays(range[0], i)).map((d) => (
            <div key={d} className="card" style={{ margin: '8px 0', padding: '10px 14px' }}>
              <h2 style={{ display: 'flex', justifyContent: 'space-between', color: d === today ? 'var(--accent)' : undefined }} onClick={() => { setSel(d); setView('day'); }} role="button">
                <span>{humanDate(d)}</span>{d === today && <span>сегодня</span>}
              </h2>
              <DayNote j={jdays[d]} compact />
              {(byDay.get(d) ?? []).map((e) => <EventRow key={e.id} ev={e} />)}
              {!(byDay.get(d) ?? []).length && <div className="sub">—</div>}
            </div>
          ))}
        </div>
      )}
      {view === 'month' && (
        <>
          <div className="month">
            {WEEKDAYS_SHORT.map((w) => <div key={w} className="wd">{w}</div>)}
            {monthGrid(sel).map((d) => {
              const evs = byDay.get(d) ?? [];
              return (
                <button key={d} className={`${d.slice(5, 7) !== sel.slice(5, 7) ? 'out' : ''} ${d === sel ? 'sel' : ''} ${d === today ? 'today' : ''}`} onClick={() => setSel(d)} aria-label={humanDate(d)}>
                  <span>{Number(d.slice(8))}</span>
                  <span className="dots">{evs.slice(0, 4).map((e) => <i key={e.id} className={e.kind === 'shift' ? 'shift' : ''} />)}{jdays[d]?.holidays.length || jdays[d]?.candles ? <i className="hol" /> : null}</span>
                </button>
              );
            })}
          </div>
          <div className="card">
            <h2>{humanDate(sel)}</h2>
            <DayNote j={jdays[sel]} compact />
            {(byDay.get(sel) ?? []).map((e) => <EventRow key={e.id} ev={e} />)}
            {!(byDay.get(sel) ?? []).length && <p className="empty">Нет событий</p>}
          </div>
        </>
      )}
    </>
  );
}

function shiftMonth(date: string, n: number) {
  const [y, m] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return t.toISOString().slice(0, 10);
}

function DayView({ date, events, onPick }: { date: string; events: CalendarEvent[]; onPick: (d: string) => void }) {
  const { openEvent } = useApp();
  const today = todayISODate();
  const ws = weekStart(date);
  const allDay = events.filter((e) => e.all_day);
  const timed = events.filter((e) => !e.all_day);
  const firstHour = Math.min(7, ...timed.map((e) => Number(toLocalTime(e.start_at).slice(0, 2))));
  const hours = Array.from({ length: 24 - firstHour }, (_, i) => firstHour + i);
  return (
    <>
      <div className="daystrip">
        {Array.from({ length: 7 }, (_, i) => addDays(ws, i)).map((d, i) => (
          <button key={d} className={`${d === date ? 'sel' : ''} ${d === today ? 'today' : ''}`} onClick={() => onPick(d)}>
            {WEEKDAYS_SHORT[i]}<b>{Number(d.slice(8))}</b>
          </button>
        ))}
      </div>
      {!!allDay.length && (
        <div className="allday">
          {allDay.map((e) => <button key={e.id} className={`ev ${e.kind}`} onClick={() => openEvent(e)}>{e.title}<small>весь день</small></button>)}
        </div>
      )}
      <div className="hours">
        {hours.map((h) => {
          const inHour = timed.filter((e) => Number(toLocalTime(e.start_at).slice(0, 2)) === h);
          return (
            <div key={h} className="hour">
              <span>{String(h).padStart(2, '0')}:00</span>
              <div onClick={(ev) => ev.target === ev.currentTarget && openEvent({ date, start_at: undefined, title: '' })}>
                {inHour.map((e) => (
                  <button key={e.id} className={`ev ${e.kind} ${e.area === 'work' ? 'work' : ''} ${e.status === 'pending' ? 'pending' : ''}`} onClick={() => openEvent(e)}>
                    <span className="title">{e.title}{e.recurrence ? ' ↻' : ''}</span>
                    <small className="tnum">{toLocalTime(e.start_at)}–{toLocalTime(e.end_at)}{e.location ? ` · ${e.location}` : ''}</small>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function DayNote({ j, compact }: { j?: { holidays: string[]; candles: string | null; havdalah: string | null; closed: boolean }; compact?: boolean }) {
  if (!j || (!j.holidays.length && !j.candles && !j.havdalah && !j.closed)) return null;
  const parts = [
    ...j.holidays,
    j.candles ? `🕯 свечи ${j.candles}` : '',
    j.havdalah ? `исход ${j.havdalah}` : '',
  ].filter(Boolean);
  return (
    <div className="sub" style={{ fontSize: compact ? 13 : 14, margin: compact ? '0 0 4px' : '0 0 8px', color: j.closed ? 'var(--warn)' : undefined }}>
      {parts.join(' · ')}{j.closed ? (parts.length ? ' · ' : '') + 'большинство мест закрыто' : ''}
    </div>
  );
}
