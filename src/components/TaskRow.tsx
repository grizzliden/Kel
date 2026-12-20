import { useState } from 'react';
import { AREA_LABEL, areaOf, type Task } from '../../shared/types';
import { describeRecurrence } from '../../shared/recurrence';
import { toLocalDate, toLocalTime, untilDay } from '../../shared/time';
import { useApp } from '../App';
import { del, patch } from '../lib/api';
import { Icon } from './Icon';
import { Bidi } from './Ui';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Строка задачи как в дизайне: квадратный чекбокс, название, «время · список · n из m». */
export function TaskRow({ t, expandable = false, showDay = false }: { t: Task; expandable?: boolean; showDay?: boolean }) {
  const { refresh, toast } = useApp();
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState('');
  const update = async (body: Partial<Task>) => { try { await patch(`/tasks/${t.id}`, body); refresh(); } catch (e: any) { toast(e.message); } };
  const overdue = !t.done && t.due_at && Date.parse(t.due_at) < Date.now();
  const time = t.due_at && toLocalTime(t.due_at) !== '23:59' ? toLocalTime(t.due_at) : '';
  const done = t.checklist.filter((c) => c.done).length;
  const meta = [
    showDay && t.due_at ? cap(untilDay(toLocalDate(t.due_at))) + (time ? ` ${time}` : '') : time,
    AREA_LABEL[areaOf(t)],
    t.checklist.length ? `${done} из ${t.checklist.length}` : '',
    t.recurrence ? `↻ ${describeRecurrence(t.recurrence)}` : '',
    t.location ?? '',
  ].filter(Boolean);
  return (
    <div>
      <div className={`task-row ${t.done ? 'checked' : ''}`}>
        <button type="button" className="check-btn" aria-pressed={t.done} aria-label={(t.done ? 'Вернуть: ' : 'Выполнить: ') + t.title} onClick={() => update({ done: !t.done })}>
          <span>{t.done && <Icon name="Check" size={17} />}</span>
        </button>
        <button type="button" className="task-copy row-copy" onClick={() => expandable && setOpen(!open)} aria-expanded={expandable ? open : undefined}>
          <b><Bidi text={t.title} /></b>
          {!!meta.length && <span className={overdue ? 'overdue' : ''}>{meta.map((m, i) => <span key={i}>{i ? <i> · </i> : null}{m}</span>)}</span>}
        </button>
      </div>
      {open && (
        <div className="task-details">
          {t.notes && <p className="hint" style={{ whiteSpace: 'pre-wrap' }}>{t.notes}</p>}
          {!!t.checklist.length && (
            <div className="card rows sublist">
              {t.checklist.map((c, i) => (
                <button key={i} type="button" className="check-btn" aria-pressed={c.done} onClick={() => update({ checklist: t.checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })}>
                  <span>{c.done && <Icon name="Check" size={17} />}</span><b>{c.text}</b>
                </button>
              ))}
            </div>
          )}
          <form className="inline-add" onSubmit={(e) => { e.preventDefault(); const v = item.trim(); if (v) update({ checklist: [...t.checklist, { text: v, done: false }] }); setItem(''); }}>
            <input value={item} onChange={(e) => setItem(e.target.value)} placeholder="Пункт списка" aria-label="Новый пункт" />
            <button className="btn secondary-button" aria-label="Добавить пункт"><Icon name="Plus" size={18} /></button>
          </form>
          <div className="filters" role="group" aria-label="Список">
            {(['personal', 'home', 'work'] as const).map((a) => (
              <button key={a} type="button" aria-pressed={areaOf(t) === a} onClick={() => update({ area: a } as any)}>{AREA_LABEL[a]}</button>
            ))}
          </div>
          <button type="button" className="btn danger wide" onClick={async () => { if (confirm('Удалить задачу?')) { await del(`/tasks/${t.id}`); refresh(); toast('Удалено'); } }}><Icon name="Trash2" size={19} />Удалить задачу</button>
        </div>
      )}
    </div>
  );
}
