import { useEffect, useState } from 'react';
import type { CalendarEvent, Errand, Task } from '../../shared/types';
import { ERRAND_STATUS_LABEL } from '../../shared/types';
import { humanDate, todayISODate, toLocalDate, toLocalTime } from '../../shared/time';
import { useApp } from '../App';
import { Icon, type IconName } from '../components/Icon';
import { TaskRow } from '../components/TaskRow';
import { IconTile, LinkBtn, SectionHeader, TitleRow } from '../components/Ui';
import { Sheet } from '../components/Sheet';
import { api, apiSWR, cachedValue } from '../lib/api';
import { UpcomingBirthdays } from '../components/Birthdays';
import { ShiftAndPartner } from '../components/Partner';

interface Today {
  weather: null | { icon: string; tmin: number; tmax: number; text: string; rain: number };
  jewish: null | { holidays: string[]; candles: string | null; havdalah: string | null; closed: boolean; shortDay: boolean };
  text: string; events: CalendarEvent[]; dueToday: Task[]; waiting: Errand[]; attention: Errand[];
  travel: null | { depart_at: string; duration_min: number; buffer_min: number; computed_at: string; mode: 'live' | 'test' };
  nextWithPlace: CalendarEvent | null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Иконка и цвет поручения как в макете. */
export function errandLook(e: Errand): [IconName, string] {
  if (e.type === 'message') return ['MessageCircle', 'green'];
  if (e.type === 'call') return ['Phone', 'blue'];
  if (e.type === 'research') return ['SearchCheck', 'amber'];
  if (e.type === 'calmark_booking' || e.type === 'calmark_watch') return ['Scissors', 'peach'];
  if (/достав|delivery|משלוח|ikea/i.test(e.title)) return ['Package', 'peach'];
  return ['CalendarCheck', 'purple'];
}

export function TodayScreen() {
  const { version, settings, openEvent, goto } = useApp();
  const [d, setD] = useState<Today | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [along, setAlong] = useState<{ task: Task; event: CalendarEvent; reason: string }[]>([]);
  const [err, setErr] = useState('');
  const [alerts, setAlerts] = useState(false);
  const today = todayISODate();

  useEffect(() => {
    apiSWR<Today>('/today', setD).catch((e) => { if (!cachedValue('/today')) setErr(e.message); });
    apiSWR<{ tasks: Task[] }>('/tasks', (r) => setTasks(r.tasks.filter((t) => t.kind === 'task' && !t.done && (!t.due_at || toLocalDate(t.due_at) <= today)).slice(0, 4))).catch(() => {});
    apiSWR<{ suggestions: any[] }>(`/along?date=${today}`, (r) => setAlong(r.suggestions)).catch(() => {});
  }, [version, today]);

  const upcoming = d?.events.filter((e) => !e.all_day && Date.parse(e.end_at) > Date.now()) ?? [];
  const next = upcoming[0];
  const trip = d?.travel && d.nextWithPlace ? d.nextWithPlace : null;
  const attention = d?.attention ?? [];
  const working = (d?.waiting ?? []).filter((e) => !attention.some((a) => a.id === e.id));
  const info = [
    d?.weather ? `${d.weather.icon} ${d.weather.tmin}–${d.weather.tmax}°${d.weather.rain >= 40 ? `, дождь ${d.weather.rain}%` : ''}` : '',
    ...(d?.jewish?.holidays ?? []),
    d?.jewish?.candles ? `свечи ${d.jewish.candles}` : '',
    d?.jewish?.havdalah ? `исход ${d.jewish.havdalah}` : '',
  ].filter(Boolean).join(' · ');
  const mapsUrl = (place: string) => (/iPhone|iPad/.test(navigator.userAgent) ? `https://maps.apple.com/?daddr=${encodeURIComponent(place)}&dirflg=d` : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`);
  const initial = (settings.owner_name || 'К').trim().charAt(0).toUpperCase();

  return (
    <>
      <TitleRow title="Сегодня" sub={<button type="button" onClick={() => goto('calendar', today)}>{cap(humanDate(today))}</button>}>
        <div className="row user-actions">
          <button type="button" className="bell is-circ" aria-label="Уведомления" onClick={() => setAlerts(true)}><Icon name="Bell" size={23} />{(attention.length > 0 || !!d?.text) && <i />}</button>
          <button type="button" className="is-circ face-btn" aria-label="Профиль" onClick={() => goto('more')}><span className="portrait initials me" style={{ ['--size' as any]: '42px' }}><span>{initial}</span></span></button>
        </div>
      </TitleRow>
      {err && <p className="err">{err}</p>}

      <section className="trip">
        {trip && d?.travel ? (
          <>
            <button type="button" className="trip-caption" onClick={() => openEvent(trip)}>
              <span className="trip-label">Выезжать в</span>
              <time className="hero-time">{toLocalTime(d.travel.depart_at)}</time>
              <span className="trip-sub">{trip.title} <span>·</span> <time>{toLocalTime(trip.start_at)}</time></span>
              {d.travel.mode === 'test' && <span className="weather">в пути ~{d.travel.duration_min} мин (оценка)</span>}
            </button>
            {trip.location && <a className="route-btn" href={mapsUrl(trip.location)} target="_blank" rel="noopener noreferrer"><Icon name="Navigation" size={17} filled /> Маршрут</a>}
          </>
        ) : next ? (
          <>
            <button type="button" className="trip-caption" onClick={() => openEvent(next)}>
              <span className="trip-label">{Date.parse(next.start_at) <= Date.now() ? 'Сейчас' : 'Дальше в'}</span>
              <time className="hero-time">{toLocalTime(next.start_at)}</time>
              <span className="trip-sub">{next.title}</span>
              {info && <span className="weather">{info}</span>}
            </button>
            {next.location ? <a className="route-btn" href={mapsUrl(next.location)} target="_blank" rel="noopener noreferrer"><Icon name="Navigation" size={17} filled /> Маршрут</a>
              : <button type="button" className="route-btn" onClick={() => goto('calendar', today)}><Icon name="CalendarDays" size={17} /> День</button>}
          </>
        ) : (
          <>
            <div className="free-time"><h3>Утро без спешки</h3><p>Ближайших поездок нет</p>{info && <p className="weather">{info}</p>}</div>
            <button type="button" className="btn graphite" onClick={() => openEvent({ date: today })}><Icon name="Plus" size={19} />Добавить</button>
          </>
        )}
      </section>

      <ShiftAndPartner hasShiftToday={!!d?.events.some((e) => e.kind === 'shift')} />

      {attention.length ? (
        <>
          <SectionHeader label="Нужен ответ" count={attention.length} after={<LinkBtn label="Все" icon="ChevronRight" onClick={() => goto('errands')} />} />
          <div className="card rows request-card">
            {attention.map((e) => {
              const [icon, tone] = errandLook(e);
              return (
                <button key={e.id} type="button" className="action-row" onClick={() => goto(e.type === 'message' ? 'messages' : 'errands', e.id)}>
                  <IconTile icon={icon} tone={tone} />
                  <span className="row-copy"><b>{e.title}</b><span className="clamp2">{e.question ?? ERRAND_STATUS_LABEL[e.status]}</span></span>
                  <Icon name="ChevronRight" size={18} className="row-chevron" />
                </button>
              );
            })}
          </div>
        </>
      ) : d && (
        <div className="all-done card"><span className="done-sign"><Icon name="CheckCheck" size={22} /></span><span className="row-copy"><b>Все ответы даны</b><span>Решения сохранены в «Делах»</span></span></div>
      )}

      <SectionHeader label="Задачи" after={<LinkBtn label="Все" icon="ChevronRight" onClick={() => goto('tasks')} />} />
      <div className="card rows">
        {tasks.map((t) => <TaskRow key={t.id} t={t} />)}
        {!tasks.length && <p className="padding muted">На сегодня всё готово</p>}
      </div>

      {!!along.length && (
        <>
          <SectionHeader label="По пути" />
          <div className="card rows">
            {along.map((a, i) => (
              <div key={i} className="action-row"><IconTile icon="Route" tone="green" /><span className="row-copy"><b>{a.task.title}</b><span>{a.reason}</span></span></div>
            ))}
          </div>
        </>
      )}

      {!!working.length && (
        <>
          <SectionHeader label={`${settings.assistant_name} работает`} />
          <div className="card rows">
            {working.map((e) => {
              const [icon, tone] = errandLook(e);
              return (
                <button key={e.id} type="button" className="action-row" onClick={() => goto(e.type === 'message' ? 'messages' : 'errands', e.id)}>
                  <IconTile icon={icon} tone={tone} />
                  <span className="row-copy"><b>{e.title}</b><span>{ERRAND_STATUS_LABEL[e.status]}</span></span>
                  <Icon name="ChevronRight" size={18} className="row-chevron" />
                </button>
              );
            })}
          </div>
        </>
      )}

      <UpcomingBirthdays />

      {alerts && (
        <Sheet title="Уведомления" onClose={() => setAlerts(false)}>
          {d?.text ? <><p className="sheet-label">Утренняя сводка</p><p className="hint" style={{ whiteSpace: 'pre-wrap' }}>{d.text}</p></> : <p className="hint">Сводки пока нет.</p>}
          {!!attention.length && (
            <div className="card rows">
              {attention.map((e) => {
                const [icon, tone] = errandLook(e);
                return (
                  <button key={e.id} type="button" className="action-row" onClick={() => { setAlerts(false); goto(e.type === 'message' ? 'messages' : 'errands', e.id); }}>
                    <IconTile icon={icon} tone={tone} /><span className="row-copy"><b>{e.title}</b><span>{ERRAND_STATUS_LABEL[e.status]}</span></span>
                  </button>
                );
              })}
            </div>
          )}
          <button type="button" className="btn secondary-button wide" onClick={() => { setAlerts(false); goto('settings'); }}><Icon name="Settings" size={19} />Настроить уведомления</button>
        </Sheet>
      )}
    </>
  );
}
