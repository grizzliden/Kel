import { useEffect, useState } from 'react';
import { areaOf, type Task } from '../../shared/types';
import { AreaSeg, useAreaFilter } from '../lib/area';
import { BirthdaysView } from '../components/Birthdays';
import { RecipesView } from '../components/Recipes';
import { describeRecurrence } from '../../shared/recurrence';
import { toLocalDate, toLocalTime, untilDay } from '../../shared/time';
import { useApp } from '../App';
import { IconCheck } from '../components/Icons';
import { api, del, patch, post } from '../lib/api';

export function TasksScreen({ initial }: { initial?: string }) {
  const { version, refresh, toast } = useApp();
  const [kind, setKind] = useState<'task' | 'note' | 'done' | 'birthdays' | 'recipes'>(initial === 'birthdays' ? 'birthdays' : initial === 'recipes' ? 'recipes' : 'task');
  const [items, setItems] = useState<Task[]>([]);
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const [rep, setRep] = useState('');
  const [af, setAf, matchArea] = useAreaFilter('tasks');
  const [work, setWork] = useState(af === 'work');
  useEffect(() => { if (af !== 'all') setWork(af === 'work'); }, [af]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => { api<{ tasks: Task[] }>('/tasks?all=1').then((r) => setItems(r.tasks)).catch(() => {}); }, [version]);

  const shown = items
    .filter((t) => (kind === 'done' ? t.done : !t.done && t.kind === kind))
    .filter(matchArea)
    .sort((a, b) => kind === 'task' ? (a.due_at ?? '9').localeCompare(b.due_at ?? '9') : b.created_at.localeCompare(a.created_at));

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    // несколько строк → первая — название, остальные — чек-лист
    await post('/tasks', { title: lines[0], kind: kind === 'note' ? 'note' : 'task', due_date: due || (rep ? new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }) : null), checklist: lines.slice(1), recurrence: rep ? { freq: rep } : null, area: work ? 'work' : 'personal' });
    setText(''); setDue(''); setRep(''); refresh();
  }
  const update = async (t: Task, body: Partial<Task>) => { await patch(`/tasks/${t.id}`, body); refresh(); };

  return (
    <>
      <div className="topbar"><h1>Задачи и заметки</h1></div>
      <div className="seg">
        <button className={kind === 'task' ? 'on' : ''} onClick={() => setKind('task')}>Задачи</button>
        <button className={kind === 'note' ? 'on' : ''} onClick={() => setKind('note')}>Заметки</button>
        <button className={kind === 'done' ? 'on' : ''} onClick={() => setKind('done')}>Готово</button>
        <button className={kind === 'birthdays' ? 'on' : ''} onClick={() => setKind('birthdays')} aria-label="Дни рождения">🎂</button>
        <button className={kind === 'recipes' ? 'on' : ''} onClick={() => setKind('recipes')} aria-label="Рецепты">🍳</button>
      </div>
      {kind === 'birthdays' && <BirthdaysView />}
      {kind === 'recipes' && <RecipesView />}
      {kind !== 'birthdays' && kind !== 'recipes' && <AreaSeg value={af} onChange={setAf} />}
      {kind !== 'done' && kind !== 'birthdays' && kind !== 'recipes' && (
        <form className="card" onSubmit={add}>
          <textarea className="input" rows={kind === 'note' ? 3 : 1} placeholder={kind === 'task' ? 'Быстрая задача (новая строка — пункт чек-листа)' : 'Заметка'} value={text} onChange={(e) => setText(e.target.value)} aria-label="Текст" />
          <div className="quickadd wrap" style={{ marginTop: 8 }}>
            {kind === 'task' && <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Срок" />}
            {kind === 'task' && (
              <select className="input" style={{ flex: '1 1 140px' }} value={rep} onChange={(e) => setRep(e.target.value)} aria-label="Повтор">
                <option value="">Без повтора</option><option value="weekly">Каждую неделю</option><option value="monthly">Каждый месяц</option><option value="yearly">Каждый год</option>
              </select>
            )}
            <button type="button" className={`btn ${work ? 'primary' : ''}`} aria-pressed={work} onClick={() => setWork(!work)} title="Рабочее">💼</button>
            <button className="btn primary">Добавить</button>
          </div>
        </form>
      )}
      {kind !== 'birthdays' && kind !== 'recipes' && (
      <div className="card">
        {!shown.length && <p className="empty">{kind === 'note' ? 'Заметок нет' : kind === 'done' ? 'Пока пусто' : 'Задач нет'}</p>}
        {shown.map((t) => {
          const overdue = !t.done && t.due_at && Date.parse(t.due_at) < Date.now();
          const doneCount = t.checklist.filter((c) => c.done).length;
          return (
            <div key={t.id} className="row" style={{ alignItems: 'flex-start' }}>
              {t.kind === 'task' && (
                <button className={`check ${t.done ? 'on' : ''}`} style={{ marginTop: 10 }} aria-label={t.done ? 'Вернуть' : 'Выполнено'} onClick={() => update(t, { done: !t.done })}>{t.done && <IconCheck />}</button>
              )}
              <div className="main" onClick={() => setOpen(open === t.id ? null : t.id)} role="button" style={{ paddingTop: 10 }}>
                <div className="title" style={{ whiteSpace: 'pre-wrap', textDecoration: t.done ? 'line-through' : undefined }}>{areaOf(t) === 'work' ? '💼 ' : ''}{t.title}</div>
                <div className={`meta ${overdue ? 'overdue' : ''}`}>
                  {t.due_at && `${untilDay(toLocalDate(t.due_at))}${toLocalTime(t.due_at) !== '23:59' ? ' ' + toLocalTime(t.due_at) : ''}`}
                  {t.checklist.length ? `${t.due_at ? ' · ' : ''}${doneCount}/${t.checklist.length}` : ''}
                  {t.location ? ` · ${t.location}` : ''}
                  {t.recurrence ? ` · ↻ ${describeRecurrence(t.recurrence)}` : ''}
                  {t.source !== 'manual' ? ' · от помощника' : ''}
                </div>
                {open === t.id && (
                  <div onClick={(e) => e.stopPropagation()}>
                    {t.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{t.notes}</p>}
                    <ul className="checklist">
                      {t.checklist.map((c, i) => (
                        <li key={i}>
                          <button className={`check ${c.done ? 'on' : ''}`} aria-label="Пункт" onClick={() => update(t, { checklist: t.checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })}>{c.done && <IconCheck />}</button>
                          <span style={{ textDecoration: c.done ? 'line-through' : undefined }}>{c.text}</span>
                        </li>
                      ))}
                    </ul>
                    <form onSubmit={(e) => {
                      e.preventDefault();
                      const v = (e.currentTarget.elements.namedItem('item') as HTMLInputElement).value.trim();
                      if (v) update(t, { checklist: [...t.checklist, { text: v, done: false }] });
                      e.currentTarget.reset();
                    }} className="quickadd">
                      <input name="item" className="input" placeholder="Пункт чек-листа" />
                      <button className="btn">+</button>
                    </form>
                    <div className="btns">
                      <button className="btn" onClick={() => update(t, { area: areaOf(t) === 'work' ? 'personal' : 'work' } as any)}>{areaOf(t) === 'work' ? 'Сделать личным' : 'Перенести в работу 💼'}</button>
                      <button className="btn danger" onClick={async () => { if (confirm('Удалить?')) { await del(`/tasks/${t.id}`); refresh(); toast('Удалено'); } }}>Удалить</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}
    </>
  );
}
