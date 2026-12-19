import { useEffect, useState } from 'react';
import type { CalendarEvent, Errand, Task } from '../../shared/types';
import { humanDate, now, todayISODate, toLocalDate, toLocalTime, untilDay } from '../../shared/time';
import { useApp } from '../App';
import { EventRow, StatusChip } from '../components/Bits';
import { IconGear, IconPlus } from '../components/Icons';
import { api, patch } from '../lib/api';
import { UpcomingBirthdays } from '../components/Birthdays';
import { ShiftAndPartner } from '../components/Partner';

interface Today {
  weather: null | { icon: string; tmin: number; tmax: number; text: string; rain: number };
  jewish: null | { holidays: string[]; candles: string | null; havdalah: string | null; closed: boolean; shortDay: boolean };
  text: string; events: CalendarEvent[]; dueToday: Task[]; waiting: Errand[]; attention: Errand[];
  travel: null | { depart_at: string; duration_min: number; buffer_min: number; computed_at: string; mode: 'live' | 'test' };
  nextWithPlace: CalendarEvent | null;
}

export function TodayScreen() {
  const { version, settings, openAssistant, openEvent, goto, refresh } = useApp();
  const [d, setD] = useState<Today | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [along, setAlong] = useState<{ task: Task; event: CalendarEvent; reason: string }[]>([]);
  const [err, setErr] = useState('');
  const today = todayISODate();

  useEffect(() => {
    api<Today>('/today').then(setD).catch((e) => setErr(e.message));
    api<{ tasks: Task[] }>('/tasks').then((r) => setTasks(r.tasks.filter((t) => t.kind === 'task').slice(0, 6))).catch(() => {});
    api<{ suggestions: any[] }>(`/along?date=${today}`).then((r) => setAlong(r.suggestions)).catch(() => {});
  }, [version, today]);

  const upcoming = d?.events.filter((e) => !e.all_day && Date.parse(e.end_at) > Date.now()) ?? [];
  const next = upcoming[0];
  const hour = now().hour;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>Сегодня</h1>
          <div className="sub">{humanDate(today)}</div>
          {(d?.weather || d?.jewish) && (
            <div className="sub" style={{ fontSize: 14 }}>
              {d.weather && <span>{d.weather.icon} {d.weather.tmin}–{d.weather.tmax}°{d.weather.rain >= 40 ? ` · дождь ${d.weather.rain}%` : ''}</span>}
              {d.jewish?.holidays.length ? <span> · {d.jewish.holidays.join(', ')}</span> : null}
              {d.jewish?.candles && <span> · 🕯 {d.jewish.candles}</span>}
              {d.jewish?.havdalah && <span> · исход {d.jewish.havdalah}</span>}
            </div>
          )}
        </div>
        <button className="icon-btn" aria-label="Настройки" onClick={() => goto('settings')}><IconGear /></button>
      </div>
      {err && <p className="err">{err}</p>}

      {next ? (
        <div className="card hero" role="button" onClick={() => openEvent(next)}>
          <div className="sub">{Date.parse(next.start_at) <= Date.now() ? 'Сейчас' : `Ближайшее · в ${toLocalTime(next.start_at)}`}</div>
          <h3>{next.title}</h3>
          {next.location && <div className="sub">{next.location}</div>}
          {d?.travel && d.nextWithPlace?.id === next.id && (
            <div style={{ marginTop: 8 }}>
              🚗 Выезжать в <b className="tnum">{toLocalTime(d.travel.depart_at)}</b>
              <div className="sub" style={{ fontSize: 13 }}>в пути ~{d.travel.duration_min} мин + {d.travel.buffer_min} на парковку · рассчитано в {toLocalTime(d.travel.computed_at)}{d.travel.mode === 'test' ? ' · оценка (тест)' : ''}</div>
            </div>
          )}
        </div>
      ) : (
        <div className="card hero">
          <div className="sub">На сегодня больше ничего</div>
          <h3>Свободно</h3>
        </div>
      )}

      {hour < 12 && d?.text && (
        <div className="card">
          <h2>Утренняя сводка</h2>
          <div style={{ whiteSpace: 'pre-wrap' }}>{d.text}</div>
        </div>
      )}

      {!!d?.attention.length && (
        <div className="card">
          <h2>Нужен ваш ответ</h2>
          {d.attention.map((e) => (
            <div key={e.id} className="row tap" onClick={() => goto('errands', e.id)}>
              <div className="main"><div className="title">{e.title}</div><div className="meta">{e.question?.slice(0, 90)}</div></div>
              <StatusChip status={e.status} />
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h2 style={{ display: 'flex', justifyContent: 'space-between' }}>Расписание<button className="chip" style={{ border: 'none' }} onClick={() => openEvent({ date: today })}><IconPlus /> событие</button></h2>
        {d && !d.events.length && <p className="empty">Событий нет</p>}
        {d?.events.map((e) => <EventRow key={e.id} ev={e} />)}
      </div>

      <ShiftAndPartner hasShiftToday={!!d?.events.some((e) => e.kind === 'shift')} />
      <UpcomingBirthdays />

      {!!tasks.length && (
        <div className="card">
          <h2>Задачи</h2>
          {tasks.map((t) => {
            const overdue = t.due_at && Date.parse(t.due_at) < Date.now();
            return (
              <div key={t.id} className="row">
                <button className="check" aria-label="Выполнено" onClick={async () => { await patch(`/tasks/${t.id}`, { done: true }); refresh(); }} />
                <div className="main">
                  <div className="title">{t.area === 'work' ? '💼 ' : ''}{t.title}</div>
                  {t.due_at && <div className={`meta ${overdue ? 'overdue' : ''}`}>{untilDay(toLocalDate(t.due_at))}{toLocalTime(t.due_at) !== '23:59' ? ` ${toLocalTime(t.due_at)}` : ''}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!!along.length && (
        <div className="card">
          <h2>Можно сделать по пути</h2>
          {along.map((a, i) => <div key={i} className="row"><div className="main"><div className="title">{a.task.title}</div><div className="meta">{a.reason}</div></div></div>)}
        </div>
      )}

      {!!d?.waiting.filter((e) => !d.attention.includes(e)).length && (
        <div className="card">
          <h2>{settings.assistant_name} работает</h2>
          {d.waiting.filter((e) => !d.attention.some((a) => a.id === e.id)).map((e) => (
            <div key={e.id} className="row tap" onClick={() => goto('errands', e.id)}>
              <div className="main"><div className="title">{e.title}</div></div><StatusChip status={e.status} />
            </div>
          ))}
        </div>
      )}

      <button className="btn block" style={{ marginTop: 8 }} onClick={() => openAssistant()}>Написать помощнику</button>
    </>
  );
}
