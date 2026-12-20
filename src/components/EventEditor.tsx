import { useEffect, useState } from 'react';
import type { CalendarEvent } from '../../shared/types';
import { describeRecurrence, type Recurrence } from '../../shared/recurrence';
import { dowSun } from '../../shared/time';
import { todayISODate, toLocalDate, toLocalTime } from '../../shared/time';
import { useApp } from '../App';
import { api, del, patch, post } from '../lib/api';
import { imageToBase64 } from '../lib/voice';
import { Sheet } from './Sheet';

const REMINDERS = [
  [null, 'Без напоминания'], [0, 'В момент начала'], [10, 'За 10 минут'], [30, 'За 30 минут'], [60, 'За час'], [120, 'За 2 часа'], [1440, 'За день'],
] as const;

export function EventEditor({ initial, onClose }: { initial: Partial<CalendarEvent> & { date?: string }; onClose: () => void }) {
  const { refresh, toast } = useApp();
  const isNew = !initial.id;
  const [title, setTitle] = useState(initial.title ?? '');
  const [date, setDate] = useState(initial.start_at ? toLocalDate(initial.start_at) : initial.date ?? todayISODate());
  const [allDay, setAllDay] = useState(initial.all_day ?? false);
  const [start, setStart] = useState(initial.start_at && !initial.all_day ? toLocalTime(initial.start_at) : '10:00');
  const [end, setEnd] = useState(initial.end_at && !initial.all_day ? toLocalTime(initial.end_at) : '11:00');
  const [location, setLocation] = useState(initial.location ?? '');
  const [reminder, setReminder] = useState<number | null>(initial.reminder_min === undefined ? 30 : initial.reminder_min);
  const [kind, setKind] = useState<CalendarEvent['kind']>(initial.kind ?? 'event');
  const [area, setArea] = useState<'personal' | 'home' | 'work'>(initial.area === 'work' || initial.area === 'home' ? initial.area : 'personal');
  const [notes, setNotes] = useState(initial.notes ?? '');
  const [repeat, setRepeat] = useState<string>(recToKey(initial.recurrence));
  const [until, setUntil] = useState(initial.recurrence?.until ?? '');
  customRec = initial.recurrence ?? null;
  const isOccurrence = !!initial.series_id;
  const isSeries = !!initial.recurrence;
  const [busy, setBusy] = useState(false);
  const [travel, setTravel] = useState<any>(null);
  const [images, setImages] = useState<{ id: string; src: string }[]>([]);

  useEffect(() => {
    if (initial.id && initial.location) api(`/travel/${initial.id}`).then((r) => setTravel(r.travel)).catch(() => {});
    (initial.attachment_ids ?? []).forEach((id) =>
      api(`/attachments/${id}`).then((a) => setImages((x) => [...x, { id, src: `data:${a.mime};base64,${a.data_base64}` }])).catch(() => {}),
    );
  }, [initial.id]);

  async function save() {
    if (!title.trim()) return toast('Введите название');
    setBusy(true);
    const recurrence = keyToRec(repeat, date, until || null);
    const body: Record<string, any> = {
      title: title.trim(), date, start_time: allDay ? null : start, end_time: allDay ? null : end,
      location: location.trim() || null, reminder_min: reminder, kind, notes: notes.trim() || null,
      ...(area !== 'personal' || initial.area ? { area } : {}),
    };
    let scope = 'one';
    if (isOccurrence) {
      scope = confirm('Изменить все повторы?\n\nОК — все повторы\nОтмена — только этот день') ? 'all' : 'one';
      if (scope === 'all') body.recurrence = recurrence;
    } else if (isNew || repeat !== recToKey(initial.recurrence) || (until || '') !== (initial.recurrence?.until ?? '')) {
      body.recurrence = recurrence;
    }
    try {
      const r = isNew ? await post('/events', body) : await patch(`/events/${initial.id}?scope=${scope}`, body);
      if (r.conflicts?.length) toast(`Пересекается с «${r.conflicts[0].title}»`);
      refresh(); onClose();
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }
  async function remove() {
    if (!initial.id) return;
    let scope = 'one';
    if (isOccurrence) {
      const ans = prompt('Удалить повторяющееся событие:\n1 — только этот день\n2 — все повторы', '1');
      if (ans === null) return;
      scope = ans.trim() === '2' ? 'all' : 'one';
    } else if (!confirm('Удалить событие?')) return;
    await del(`/events/${initial.id}?scope=${scope}`);
    refresh(); onClose();
  }
  async function attach(f?: File) {
    if (!f || !initial.id) return;
    const img = await imageToBase64(f);
    const r = await post('/screenshots', { image_base64: img.data, mime: img.mime, event_id: initial.id });
    setImages((x) => [...x, { id: r.attachment_id, src: `data:image/jpeg;base64,${img.data}` }]);
    refresh();
  }

  return (
    <Sheet title={isNew ? 'Новое событие' : 'Событие'} onClose={onClose}>
      {initial.status === 'pending' && <p className="chip warn">Не подтверждено</p>}
      <label className="field"><span>Название</span><input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={isNew} /></label>
      {kind !== 'shift' && (
        <div className="seg">
          <button className={area === 'personal' ? 'on' : ''} onClick={() => setArea('personal')}>Личное</button>
          <button className={area === 'home' ? 'on' : ''} onClick={() => setArea('home')}>Дом</button>
          <button className={area === 'work' ? 'on' : ''} onClick={() => setArea('work')}>Работа</button>
        </div>
      )}
      <label className="field"><span>Дата</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <div className="seg">
        <button className={!allDay ? 'on' : ''} onClick={() => setAllDay(false)}>Со временем</button>
        <button className={allDay ? 'on' : ''} onClick={() => setAllDay(true)}>Весь день</button>
      </div>
      {!allDay && (
        <div className="grid2">
          <label className="field"><span>Начало</span><input type="time" step={300} value={start} onChange={(e) => {
            const [h, m] = e.target.value.split(':').map(Number);
            const [sh, sm] = start.split(':').map(Number);
            const [eh, em] = end.split(':').map(Number);
            const dur = eh * 60 + em - (sh * 60 + sm);
            setStart(e.target.value);
            if (dur > 0) { const x = h * 60 + m + dur; setEnd(`${String(Math.floor(x / 60) % 24).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`); }
          }} /></label>
          <label className="field"><span>Конец</span><input type="time" step={300} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
      )}
      {(
        <div className="grid2">
          <label className="field"><span>Повтор{isOccurrence ? ' (для всей серии)' : ''}</span>
            <select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
              <option value="">Не повторять</option>
              <option value="daily">Каждый день</option>
              <option value="weekly">Каждую неделю ({['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][dowSun(date)]})</option>
              <option value="weekly2">Каждые 2 недели</option>
              <option value="monthly">Каждый месяц ({Number(date.slice(8))}-го)</option>
              <option value="yearly">Каждый год</option>
              {repeat === 'custom' && <option value="custom">{initial.recurrence ? describeRecurrence(initial.recurrence, initial.start_at) : 'Свой'}</option>}
            </select>
          </label>
          {repeat && <label className="field"><span>До (необязательно)</span><input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></label>}
        </div>
      )}
      <label className="field"><span>Адрес</span><input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Улица, город" /></label>
      {travel && (
        <p className="sub">🚗 Выезжать в <b className="tnum">{toLocalTime(travel.depart_at)}</b> · в пути ~{travel.duration_min} мин + {travel.buffer_min} на парковку · рассчитано в {toLocalTime(travel.computed_at)}{travel.mode === 'test' ? ' (оценка, тест)' : ''}</p>
      )}
      <div className="grid2">
        <label className="field"><span>Напоминание</span>
          <select value={reminder ?? ''} onChange={(e) => setReminder(e.target.value === '' ? null : Number(e.target.value))}>
            {REMINDERS.map(([v, l]) => <option key={String(v)} value={v ?? ''}>{l}</option>)}
          </select>
        </label>
        <label className="field"><span>Тип</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as any)}>
            <option value="event">Событие</option><option value="shift">Рабочая смена</option><option value="appointment">Запись/визит</option>
          </select>
        </label>
      </div>
      <label className="field"><span>Заметки</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      {!isNew && (
        <div className="field">
          <span className="sub">Вложения</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            {images.map((i) => <img key={i.id} src={i.src} alt="Скриншот" style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 10 }} onClick={() => window.open(i.src)} />)}
            <label className="btn">+ Скрин<input type="file" accept="image/*" hidden onChange={(e) => attach(e.target.files?.[0])} /></label>
          </div>
        </div>
      )}
      <div className="btns">
        <button className="btn primary" onClick={save} disabled={busy}>{isNew ? 'Добавить' : 'Сохранить'}</button>
        {!isNew && <button className="btn danger" onClick={remove}>Удалить</button>}
      </div>
    </Sheet>
  );
}

/** Повтор ↔ значение в списке. Сложные повторы (несколько дней недели) показываются как «custom». */
function recToKey(r?: Recurrence | null): string {
  if (!r) return '';
  const i = r.interval ?? 1;
  if (r.freq === 'weekly' && (r.byweekday?.length ?? 0) > 1) return 'custom';
  if (r.freq === 'weekly') return i === 2 ? 'weekly2' : i === 1 ? 'weekly' : 'custom';
  return i === 1 ? r.freq : 'custom';
}

let customRec: Recurrence | null = null;
function keyToRec(key: string, date: string, until: string | null): Recurrence | null {
  if (!key) return null;
  if (key === 'custom') return customRec ? { ...customRec, until } : null;
  if (key === 'weekly2') return { freq: 'weekly', interval: 2, byweekday: [dowSun(date)], until };
  if (key === 'weekly') return { freq: 'weekly', byweekday: [dowSun(date)], until };
  return { freq: key as Recurrence['freq'], until };
}
