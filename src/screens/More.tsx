import { useEffect, useState } from 'react';
import type { Task } from '../../shared/types';
import { relativeDay, toLocalDate } from '../../shared/time';
import { useApp } from '../App';
import { Icon } from '../components/Icon';
import { PartnerSettings } from '../components/Partner';
import { Sheet } from '../components/Sheet';
import { Empty, IconBtn, PlainRow, SectionHeader, Segments, SubHead, TitleRow } from '../components/Ui';
import { api, del, patch, post } from '../lib/api';
import { pushState, type PushState } from '../lib/push';
import { ACCENTS, loadLook, saveLook, type Look, type ThemeMode, type TextSize } from '../lib/theme';

const COLLECTIONS = [
  ['wishes', 'Хочу', 'pink', 'var(--art-wish)'],
  ['recipes', 'Рецепты', 'green', 'var(--art-recipes)'],
  ['birthdays', 'Дни рождения', 'peach', 'var(--art-dates)'],
  ['notes', 'Заметки', 'blue', 'var(--art-notes)'],
] as const;

export function useLook() {
  const [look, setLook] = useState<Look>(loadLook);
  useEffect(() => {
    const on = (e: Event) => setLook((e as CustomEvent<Look>).detail);
    window.addEventListener('kel:look', on);
    return () => window.removeEventListener('kel:look', on);
  }, []);
  return look;
}

export function MoreScreen() {
  const { settings, goto } = useApp();
  const look = useLook();
  const [push, setPush] = useState<PushState | null>(null);
  const [pair, setPair] = useState(false);
  useEffect(() => { pushState().then(setPush).catch(() => setPush('unsupported')); }, []);
  const initial = (settings.owner_name || 'К').trim().charAt(0).toUpperCase();
  return (
    <div className="more-view">
      <TitleRow title="Ещё"><IconBtn name="Settings" label="Настройки" cls="soft-btn" size={23} onClick={() => goto('settings')} /></TitleRow>
      <button type="button" className="card profile-row row" onClick={() => goto('settings')}>
        <span className="portrait initials me" style={{ ['--size' as any]: '54px' }}><span>{initial}</span></span>
        <span className="row-copy"><b>{settings.owner_name || 'Без имени'}</b><span>Мой профиль</span></span>
        <Icon name="ChevronRight" size={20} className="row-chevron" />
      </button>
      <SectionHeader label="Коллекции" />
      <div className="collection-grid">
        {COLLECTIONS.map(([id, label, tone, art]) => (
          <button key={id} type="button" className="collection" data-tone={tone} onClick={() => goto(id)}>
            <span>{label}</span>
            <span className="collection-art" style={{ ['--picture' as any]: art }} aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="card rows more-rows">
        <PlainRow title="Пара" icon="UsersRound" end={settings.partner?.name ?? 'Пригласить'} onClick={() => setPair(true)} />
        <PlainRow title="Уведомления" icon="Bell" end={push === 'on' ? 'Вкл.' : push === 'unsupported' ? 'Недоступно' : 'Выкл.'} onClick={() => goto('settings')} />
        <PlainRow title="Оформление" icon="Palette" end={ACCENTS.find((a) => a.key === look.accent)?.name} onClick={() => goto('look')} />
      </div>
      {pair && <Sheet title="Пара" onClose={() => setPair(false)}><PartnerSettings /></Sheet>}
    </div>
  );
}

/** Оформление: тема, акцент из семи палитр дизайна, размер текста. */
export function LookScreen({ onBack }: { onBack: () => void }) {
  const look = useLook();
  const set = (p: Partial<Look>) => saveLook({ ...look, ...p });
  return (
    <>
      <SubHead title="Оформление" onBack={onBack} />
      <div className="form-stack" style={{ gap: 22, paddingTop: 8 }}>
        <div className="between"><b>Тема</b>
          <div className="theme-picker" role="group" aria-label="Тема">
            {([['light', 'Sun', 'Светлая'], ['auto', 'Monitor', 'Как в системе'], ['dark', 'Moon', 'Тёмная']] as [ThemeMode, 'Sun' | 'Monitor' | 'Moon', string][]).map(([k, icon, label]) => (
              <button key={k} type="button" className="is-circ" aria-pressed={look.theme === k} aria-label={label} title={label} onClick={() => set({ theme: k })}><Icon name={icon} size={20} /></button>
            ))}
          </div>
        </div>
        <div className="stack g8">
          <div className="between"><b>Акцент</b><span className="hint">{ACCENTS.find((a) => a.key === look.accent)?.name}</span></div>
          <div className="swatches panel-swatches" role="group" aria-label="Цвет акцента">
            {ACCENTS.map((a) => (
              <button key={a.key} type="button" className="swatch" aria-pressed={look.accent === a.key} aria-label={a.name} title={a.name} style={{ ['--sample' as any]: a.swatch }} onClick={() => set({ accent: a.key })}><span /></button>
            ))}
          </div>
        </div>
        <div className="stack g8">
          <span className="weight">Размер текста</span>
          <Segments<TextSize> label="Размер текста" options={[['100', '100%'], ['125', '112%'], ['150', '125%']]} value={look.size} onChange={(v) => set({ size: v })} />
        </div>
        <p className="hint smalltext">Оформление запоминается на этом телефоне.</p>
      </div>
    </>
  );
}

/** Заметки: короткие записи без срока. */
export function NotesScreen({ onBack }: { onBack: () => void }) {
  const { version, refresh, toast } = useApp();
  const [notes, setNotes] = useState<Task[] | null>(null);
  const [edit, setEdit] = useState<Task | 'new' | null>(null);
  const [text, setText] = useState('');
  useEffect(() => { api<{ tasks: Task[] }>('/tasks?all=1').then((r) => setNotes(r.tasks.filter((t) => t.kind === 'note' && !t.done).sort((a, b) => b.updated_at.localeCompare(a.updated_at)))).catch(() => setNotes([])); }, [version]);
  const open = (n: Task | 'new') => { setEdit(n); setText(n === 'new' ? '' : [n.title, n.notes].filter(Boolean).join('\n')); };
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const [title, ...rest] = text.trim().split('\n');
    if (!title) return;
    try {
      if (edit === 'new') await post('/tasks', { title, kind: 'note', notes: rest.join('\n') || null });
      else if (edit) await patch(`/tasks/${edit.id}`, { title, notes: rest.join('\n') || null });
      setEdit(null); refresh();
    } catch (x: any) { toast(x.message); }
  }
  return (
    <>
      <SubHead title="Заметки" onBack={onBack}><IconBtn name="Plus" label="Новая заметка" cls="add-btn" size={24} onClick={() => open('new')} /></SubHead>
      <div className="stack g8" style={{ paddingTop: 8 }}>
        {notes?.map((n) => (
          <button key={n.id} type="button" className="note-entry" onClick={() => open(n)}>
            <Icon name="StickyNote" size={20} />
            <span className="grow" dir="auto">{n.title}{n.notes ? `\n${n.notes}` : ''}<br /><small className="muted">{relativeDay(toLocalDate(n.updated_at))}</small></span>
            <Icon name="Pencil" size={16} className="row-chevron" />
          </button>
        ))}
      </div>
      {notes && !notes.length && <Empty icon="NotebookPen" title="Заметок пока нет" hint="Скажите Кэлу: «Запомни, код от подъезда 4512»" action={{ label: 'Создать заметку', onClick: () => open('new') }} />}
      {edit && (
        <Sheet title={edit === 'new' ? 'Новая заметка' : 'Заметка'} onClose={() => setEdit(null)}>
          <form className="form-stack" onSubmit={save}>
            <label className="field"><span>Текст</span><textarea rows={5} maxLength={4000} dir="auto" required value={text} onChange={(e) => setText(e.target.value)} placeholder="Напишите здесь" autoFocus /></label>
            <button className="btn primary wide" type="submit"><Icon name="Check" size={18} />Сохранить</button>
            {edit !== 'new' && <button type="button" className="btn danger wide" onClick={async () => { await del(`/tasks/${edit.id}`); setEdit(null); refresh(); }}><Icon name="Trash2" size={19} />Удалить</button>}
          </form>
        </Sheet>
      )}
    </>
  );
}
