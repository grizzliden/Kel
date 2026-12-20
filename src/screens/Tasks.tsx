import { useEffect, useState } from 'react';
import type { Area, Errand, Task } from '../../shared/types';
import { relativeDay, todayISODate, toLocalDate } from '../../shared/time';
import { useApp } from '../App';
import { Icon } from '../components/Icon';
import { TaskRow } from '../components/TaskRow';
import { Empty, Filters, IconBtn, SectionHeader, Segments, TitleRow } from '../components/Ui';
import { api, apiSWR, post } from '../lib/api';
import { useAreaFilter, type AreaFilter } from '../lib/area';
import { ErrandsScreen } from './Errands';

type Sub = 'tasks' | 'errands' | 'messages';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «Дела»: задачи, поручения и сообщения. initial: "errands:<id>" или "messages:<id>" из уведомлений. */
export function TasksScreen({ initial }: { initial?: string }) {
  const { version, openAssistant } = useApp();
  const [kind, focus] = (initial ?? '').split(':');
  const [sub, setSub] = useState<Sub>(kind === 'errands' || kind === 'messages' ? kind : 'tasks');
  // уведомление про сообщение могло прийти как «errands» — переключаемся сами
  useEffect(() => {
    if (kind === 'errands' && focus) api<{ errands: Errand[] }>('/errands').then((r) => { if (r.errands.find((e) => e.id === focus)?.type === 'message') setSub('messages'); }).catch(() => {});
  }, [kind, focus, version]);

  return (
    <div className="tasks-view">
      <TitleRow title="Дела">
        {sub === 'tasks'
          ? <IconBtn name="Plus" label="Новая задача" cls="add-btn" size={26} onClick={() => document.getElementById('quick-task')?.focus()} />
          : <IconBtn name="Mic" label="Сказать Кэлу" cls="add-btn" size={22} onClick={() => openAssistant({ voice: true })} />}
      </TitleRow>
      <Segments<Sub> label="Раздел дел" options={[['tasks', 'Задачи'], ['errands', 'Поручения'], ['messages', 'Сообщения']]} value={sub} onChange={setSub} />
      {sub === 'tasks' && <TaskList />}
      {sub !== 'tasks' && <ErrandsScreen only={sub} focusId={focus || undefined} />}
    </div>
  );
}

function TaskList() {
  const { version, refresh, toast } = useApp();
  const [items, setItems] = useState<Task[] | null>(null);
  const [af, setAf, matchArea] = useAreaFilter('tasks');
  const [reveal, setReveal] = useState(false);
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const [rep, setRep] = useState('');
  const [area, setArea] = useState<Area>('personal');
  useEffect(() => { if (af !== 'all') setArea(af); }, [af]);
  useEffect(() => { apiSWR<{ tasks: Task[] }>('/tasks?all=1', (r) => setItems(r.tasks)).catch(() => setItems([])); }, [version]);

  const today = todayISODate();
  const list = (items ?? []).filter((t) => t.kind === 'task').filter(matchArea);
  const pending = list.filter((t) => !t.done).sort((a, b) => (a.due_at ?? '9').localeCompare(b.due_at ?? '9'));
  const done = list.filter((t) => t.done).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 30);
  // группы по дню: просрочено и сегодня → «Сегодня»
  const groups = new Map<string, Task[]>();
  for (const t of pending) {
    const d = t.due_at ? toLocalDate(t.due_at) : '';
    const key = !d ? 'none' : d <= today ? today : d;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const label = (k: string) => (k === 'none' ? 'Без срока' : cap(relativeDay(k)));

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!lines.length) return;
    try {
      await post('/tasks', { title: lines[0], kind: 'task', due_date: due || (rep ? today : null), checklist: lines.slice(1), recurrence: rep ? { freq: rep } : null, area });
      setText(''); setDue(''); setRep(''); refresh();
    } catch (x: any) { toast(x.message); }
  }

  return (
    <>
      <Filters<AreaFilter> options={[['all', 'Все'], ['personal', 'Личное'], ['home', 'Дом'], ['work', 'Работа']]} value={af} onChange={setAf} />
      <form className="card quick-task" onSubmit={add}>
        <textarea id="quick-task" rows={text.includes('\n') ? 3 : 1} placeholder="Новая задача" value={text} onChange={(e) => setText(e.target.value)} aria-label="Новая задача" />
        {text.trim() && (
          <div className="opts">
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Срок" />
            <select value={rep} onChange={(e) => setRep(e.target.value)} aria-label="Повтор">
              <option value="">Без повтора</option><option value="weekly">Каждую неделю</option><option value="monthly">Каждый месяц</option><option value="yearly">Каждый год</option>
            </select>
            <select value={area} onChange={(e) => setArea(e.target.value as Area)} aria-label="Список">
              <option value="personal">Личное</option><option value="home">Дом</option><option value="work">Работа</option>
            </select>
            <button className="btn primary"><Icon name="Plus" size={18} />Добавить</button>
          </div>
        )}
      </form>
      {[...groups.entries()].sort(([a], [b]) => (a === 'none' ? 1 : b === 'none' ? -1 : a.localeCompare(b))).map(([k, ts]) => (
        <div key={k}>
          <SectionHeader label={label(k)} />
          <div className="card rows">{ts.map((t) => <TaskRow key={t.id} t={t} expandable showDay={k === today && !!t.due_at && toLocalDate(t.due_at) < today} />)}</div>
        </div>
      ))}
      {items && !pending.length && <Empty icon="CheckCheck" title="Задач пока нет" action={{ label: 'Добавить', onClick: () => document.getElementById('quick-task')?.focus() }} />}
      {!!done.length && (
        <>
          <button type="button" className="done-toggle" aria-expanded={reveal} onClick={() => setReveal(!reveal)}>
            <Icon name={reveal ? 'ChevronDown' : 'ChevronRight'} size={18} /> Готово · {done.length}
          </button>
          {reveal && <div className="card rows">{done.map((t) => <TaskRow key={t.id} t={t} expandable />)}</div>}
        </>
      )}
    </>
  );
}
