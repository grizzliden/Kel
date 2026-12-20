import { useState } from 'react';
import { ageLabel, DEFAULT_REMIND, nextBirthday, parseBirthday, whenLabel, type Person } from '../../shared/birthdays';
import { todayISODate } from '../../shared/time';
import type { Settings } from '../../shared/types';
import { useApp } from '../App';
import { Icon } from './Icon';
import { api } from '../lib/api';

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const fmt = (b: string) => { const p = parseBirthday(b); return p ? `${p.day} ${MONTHS[p.month - 1]}${p.year ? ` ${p.year}` : ''}` : b; };
const REMIND_OPTS: [number[], string][] = [[[7, 1, 0], 'за неделю, накануне и в день'], [[1, 0], 'накануне и в день'], [[0], 'только в день'], [[14, 7, 1, 0], 'за 2 недели, неделю, накануне, в день']];

export function BirthdaysView() {
  const { settings, setSettings, toast } = useApp();
  const people = settings.people ?? [];
  const [edit, setEdit] = useState<Person | null>(null);
  const today = todayISODate();
  const list = people.map((p) => ({ p, h: nextBirthday(p, today) })).sort((a, b) => (a.h?.daysLeft ?? 999) - (b.h?.daysLeft ?? 999));

  async function save(next: Person[]) {
    try {
      const r = await api<{ settings: Settings }>('/settings', { method: 'PUT', body: JSON.stringify({ people: next }) });
      setSettings(r.settings);
      setEdit(null);
    } catch (e: any) { toast(e.message); }
  }

  return (
    <>
      {!edit && <div className="btns" style={{ marginBottom: 8 }}><button className="btn primary block" onClick={() => setEdit({ id: crypto.randomUUID(), name: '', relation: '', birthday: '', notes: '', remind_days: [...DEFAULT_REMIND] })}>+ Добавить день рождения</button></div>}
      {edit && <PersonForm person={edit} onCancel={() => setEdit(null)} onSave={(p) => save(people.some((x) => x.id === p.id) ? people.map((x) => (x.id === p.id ? p : x)) : [...people, p])}
        onDelete={people.some((x) => x.id === edit.id) ? () => confirm(`Удалить ${edit.name}?`) && save(people.filter((x) => x.id !== edit.id)) : undefined} />}
      <div className="box">
        {!list.length && <p className="none">Пока никого. Можно голосом: «У мамы день рождения 14 марта 1966».</p>}
        {list.map(({ p, h }) => (
          <div key={p.id} className="lrow tap" role="button" onClick={() => setEdit({ ...p })}>
            <div className="time" style={{ fontSize: 22 }}>🎂</div>
            <div className="main">
              <div className="title">{p.name}{p.relation ? <span className="sub"> · {p.relation}</span> : null}</div>
              <div className="meta">{fmt(p.birthday)}{h ? ` · ${whenLabel(h.daysLeft)}${h.age ? `, исполнится ${ageLabel(h.age)}` : ''}` : ''}</div>
              {p.notes && <div className="meta">💡 {p.notes}</div>}
            </div>
            {h && h.daysLeft <= 7 && <span className={`chip ${h.daysLeft <= 1 ? 'warn' : 'info'}`}>{whenLabel(h.daysLeft)}</span>}
          </div>
        ))}
      </div>
    </>
  );
}

function PersonForm({ person, onSave, onCancel, onDelete }: { person: Person; onSave: (p: Person) => void; onCancel: () => void; onDelete?: () => void }) {
  const parsed = parseBirthday(person.birthday);
  const [p, set] = useState(person);
  const [noYear, setNoYear] = useState(!!parsed && !parsed.year);
  const [date, setDate] = useState(parsed ? `${parsed.year ?? 2000}-${String(parsed.month).padStart(2, '0')}-${String(parsed.day).padStart(2, '0')}` : '');
  const { toast } = useApp();
  const submit = () => {
    if (!p.name.trim()) return toast('Как зовут?');
    if (!date) return toast('Укажите дату');
    onSave({ ...p, name: p.name.trim(), birthday: noYear ? `--${date.slice(5)}` : date });
  };
  return (
    <div className="box">
      <div className="grid2">
        <label className="field"><span>Имя</span><input value={p.name} placeholder="Мама" onChange={(e) => set({ ...p, name: e.target.value })} autoFocus /></label>
        <label className="field"><span>Кто</span><input value={p.relation} placeholder="мама, друг…" onChange={(e) => set({ ...p, relation: e.target.value })} /></label>
      </div>
      <label className="field"><span>Дата рождения</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="lrow"><span className="main">Год неизвестен</span><input type="checkbox" checked={noYear} onChange={(e) => setNoYear(e.target.checked)} style={{ width: 24, height: 24 }} /></label>
      <label className="field"><span>Напоминать</span>
        <select value={JSON.stringify(p.remind_days)} onChange={(e) => set({ ...p, remind_days: JSON.parse(e.target.value) })}>
          {REMIND_OPTS.map(([v, l]) => <option key={l} value={JSON.stringify(v)}>{l}</option>)}
        </select>
      </label>
      <label className="field"><span>Идеи подарков</span><textarea value={p.notes} onChange={(e) => set({ ...p, notes: e.target.value })} /></label>
      <div className="btns">
        <button className="btn primary" onClick={submit}>Сохранить</button>
        <button className="btn" onClick={onCancel}>Отмена</button>
        {onDelete && <button className="btn danger" onClick={onDelete}>Удалить</button>}
      </div>
    </div>
  );
}

/** «Скоро дни рождения» для экрана «Сегодня». */
export function UpcomingBirthdays() {
  const { settings, goto } = useApp();
  const today = todayISODate();
  const soon = (settings.people ?? []).map((p) => nextBirthday(p, today)).filter((h) => h && h.daysLeft <= 7).sort((a, b) => a!.daysLeft - b!.daysLeft);
  if (!soon.length) return null;
  return (
    <>
      <div className="list-title between"><h3>Скоро дни рождения</h3></div>
      <div className="card rows">
        {soon.map((h) => (
          <button key={h!.person.id} type="button" className="action-row" onClick={() => goto('birthdays')}>
            <span className="icon-tile" data-tone="peach"><Icon name="Cake" size={22} /></span>
            <span className="row-copy"><b>{h!.person.name}{h!.age ? `, ${ageLabel(h!.age)}` : ''}</b><span>{whenLabel(h!.daysLeft)}{h!.person.notes ? ` · ${h!.person.notes}` : ''}</span></span>
            <Icon name="ChevronRight" size={18} className="row-chevron" />
          </button>
        ))}
      </div>
    </>
  );
}
