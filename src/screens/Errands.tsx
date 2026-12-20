import { useEffect, useRef, useState } from 'react';
import type { CalendarEvent, Errand } from '../../shared/types';
import { ACTIVE_STATUSES, ATTENTION_STATUSES } from '../../shared/types';
import { fmtRange, relativeDay, toLocalDate, toLocalTime } from '../../shared/time';
import { useApp } from '../App';
import { ModeChip, StatusChip } from '../components/Bits';
import { api, post } from '../lib/api';
import { safeHref } from '../lib/safe';
import { Icon } from '../components/Icon';

export function ErrandsScreen({ focusId, only }: { focusId?: string; only: 'errands' | 'messages' }) {
  const { version, settings } = useApp();
  const [all, setAll] = useState<Errand[] | null>(null);
  useEffect(() => { api<{ errands: Errand[] }>('/errands').then((r) => setAll(r.errands)).catch(() => setAll([])); }, [version]);
  const items = (all ?? []).filter((e) => (only === 'messages') === (e.type === 'message'));
  const attention = items.filter((e) => ATTENTION_STATUSES.includes(e.status));
  const active = items.filter((e) => ACTIVE_STATUSES.includes(e.status) && !ATTENTION_STATUSES.includes(e.status));
  const done = items.filter((e) => !ACTIVE_STATUSES.includes(e.status));
  const head = (label: string, n?: number) => <div className="list-title between"><h3>{label}{n ? <span className="count">{n}</span> : null}</h3></div>;
  return (
    <>
      {all && !items.length && (
        <div className="empty">
          <span><Icon name={only === 'messages' ? 'MessageCircle' : 'CheckCheck'} size={32} /></span>
          <p>{only === 'messages' ? 'Сообщений пока нет' : 'Поручений пока нет'}</p>
          <span className="hint" style={{ background: 'none', width: 'auto', height: 'auto', display: 'block', color: 'var(--secondary)' }}>
            {only === 'messages' ? `Скажите ${settings.assistant_name}у: «Напиши в воскресенье в Тамярбу про фильтр от накипи»` : 'Скажите, например: «Запиши меня к Гасану на пятницу после 14:00»'}
          </span>
        </div>
      )}
      {!!attention.length && head('Нужен ответ', attention.length)}
      {attention.map((e) => <ErrandCard key={e.id} e={e} focus={e.id === focusId} />)}
      {!!active.length && head(only === 'messages' ? 'Запланировано' : 'В работе')}
      {active.map((e) => <ErrandCard key={e.id} e={e} focus={e.id === focusId} />)}
      {!!done.length && head(only === 'messages' ? 'Отправлено' : 'Решения')}
      {done.map((e) => <ErrandCard key={e.id} e={e} focus={e.id === focusId} />)}
    </>
  );
}

const TYPE_LABEL: Record<Errand['type'], string> = { calmark_booking: 'Calmark', calmark_watch: 'Поймай окошко', call: 'Звонок', research: 'Проверка', message: 'WhatsApp', generic: 'Поручение' };

function ErrandCard({ e, focus }: { e: Errand; focus: boolean }) {
  const { refresh, toast, goto, settings } = useApp();
  const [busy, setBusy] = useState(false);
  const [event, setEvent] = useState<CalendarEvent | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focus) void ref.current?.scrollIntoView({ block: 'center' }); }, [focus]);
  useEffect(() => { if (e.event_id) api(`/errands/${e.id}`).then((r) => setEvent(r.event)).catch(() => {}); }, [e.event_id, e.id]);

  async function reply(optionId: string) {
    let time: string | null = null;
    const opt = e.options.find((o) => o.id === optionId);
    if (optionId.startsWith('booked_') && !opt?.payload?.time && !e.result?.slot?.time) {
      const t = prompt('На какое время вы записались? Например, 14:30');
      if (!t) return;
      const m = t.trim().match(/^(\d{1,2})[:.]?(\d{2})?$/);
      if (!m) return toast('Не понял время. Пример: 14:30');
      time = `${m[1].padStart(2, '0')}:${m[2] ?? '00'}`;
    }
    setBusy(true);
    try { const r = await post<{ message: string }>(`/errands/${e.id}/reply`, { option_id: optionId, time }); toast(r.message); refresh(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  }
  const transcript: { who: string; text: string }[] = e.result?.transcript ?? [];
  const canCancel = ACTIVE_STATUSES.includes(e.status);

  return (
    <div ref={ref} className="box errand" style={focus ? { outline: '2px solid var(--accent)', outlineOffset: 2 } : undefined}>
      <div className="head">
        <div>
          <div className="sub" style={{ fontSize: 13 }}>{TYPE_LABEL[e.type]} · {relativeDay(toLocalDate(e.updated_at))} {toLocalTime(e.updated_at)}</div>
          <b>{e.title}</b>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
          <StatusChip status={e.status} />
          {e.mode === 'test' && <ModeChip mode="test" />}
        </div>
      </div>
      {e.type === 'message' && (
        <MessageThread e={e} />
      )}
      {e.result?.cheat && e.status === 'needs_user_action' ? (
        <div className="cheat">
          <div className="sub" style={{ fontSize: 13, marginBottom: 6 }}>На странице Calmark нажмите по порядку:</div>
          <ol>
            <li><b dir="rtl">{e.result.cheat.service_he}</b> <span className="sub">· {e.result.cheat.service_ru}, {e.result.cheat.duration_min} мин</span> → <b dir="rtl">המשך</b></li>
            <li><b>{e.result.cheat.master}</b>{e.result.cheat.price ? <span className="sub"> · {e.result.cheat.price} ₪</span> : null}</li>
            <li><b className="tnum">{e.result.cheat.day_num}</b> <span className="sub">(<span dir="rtl">יום {e.result.cheat.day_he}</span> · {relativeDay(e.result.cheat.date)})</span></li>
            <li>Время: {e.result.cheat.free.length
              ? <b className="tnum">{e.result.cheat.free.join(', ')}</b>
              : <span className="overdue">в календаре всё занято</span>} <span className="sub">— тут вы свободны</span></li>
          </ol>
        </div>
      ) : e.question && <p className={`q ${e.status === 'slot_found' ? 'found' : ''}`}>{e.question}</p>}
      {e.summary && <p className="sum">{e.summary}</p>}
      {(!!e.options.length || e.handoff_url) && (
        <div className="btns">
          {e.type !== 'message' && safeHref(e.handoff_url) && <a className={`btn ${e.status === 'needs_user_action' ? 'primary' : ''}`} href={safeHref(e.handoff_url)} target="_blank" rel="noopener noreferrer">Открыть Calmark</a>}
          {e.options.map((o, i) => <button key={o.id} className={`btn ${e.status !== 'needs_user_action' && i === 0 ? 'primary' : ''}`} disabled={busy} onClick={() => reply(o.id)}>{o.label}</button>)}
          {canCancel && <button className="btn danger" disabled={busy} onClick={() => reply('cancel')}>Отменить</button>}
        </div>
      )}
      {event && (
        <div className="lrow tap" onClick={() => goto('calendar', toLocalDate(event.start_at))} style={{ marginTop: 8 }}>
          <div className="main"><div className="title">📅 {event.title}</div><div className="meta">{relativeDay(toLocalDate(event.start_at))} {fmtRange(event.start_at, event.end_at)}{event.status === 'pending' ? ' · не подтверждено' : ''}</div></div>
        </div>
      )}
      {!!e.sources.length && (
        <ul className="sources">
          {e.sources.map((s, i) => (
            <li key={i}>
              {s.kind === 'phone' ? '📞 ' : s.kind === 'web' ? '🔗 ' : s.kind === 'calmark' ? '✂️ ' : '🖼 '}
              {safeHref(s.url) ? <a href={safeHref(s.url)} target="_blank" rel="noopener noreferrer">{s.title}</a> : <b>{s.title}</b>}
              {s.note && <div className="sub" style={{ fontSize: 13 }}>{s.kind === 'phone' ? 'Подтверждено по телефону: ' : ''}{s.note}</div>}
            </li>
          ))}
        </ul>
      )}
      {e.follow_up_at && <p className="sub" style={{ fontSize: 14 }}>Связаться снова: {relativeDay(toLocalDate(e.follow_up_at))} {toLocalTime(e.follow_up_at)}</p>}
      {!!transcript.length && (
        <details>
          <summary>Разговор ({transcript.length})</summary>
          <div className="call-log">
            {transcript.map((t, i) => <p key={i} className="he"><b>{t.who === 'agent' ? settings.assistant_name : 'Собеседник'}:</b> {t.text}</p>)}
          </div>
        </details>
      )}
      <details>
        <summary>Журнал</summary>
        <ul className="log">{e.log.map((l, i) => <li key={i}>{toLocalTime(l.at)} — {l.text}</li>)}</ul>
      </details>
    </div>
  );
}

function MessageThread({ e }: { e: Errand }) {
  const { toast } = useApp();
  const thread: { who: string; he: string; ru: string; at: string }[] = e.result?.thread ?? [];
  const draft: { he: string; ru: string } | null = e.result?.draft ?? null;
  return (
    <div style={{ marginTop: 8 }}>
      {e.status === 'scheduled' && e.next_check_at && <p className="sub">Напомню {relativeDay(toLocalDate(e.next_check_at))} в {toLocalTime(e.next_check_at)}</p>}
      {thread.map((m, i) => (
        <div key={i} className={`msg ${m.who === 'me' ? 'user' : 'assistant'}`} style={{ maxWidth: '100%', margin: '6px 0' }}>
          <div dir="rtl" style={{ textAlign: 'right' }}>{m.he}</div>
          <div className="sub" style={{ fontSize: 13, color: 'inherit', opacity: 0.8 }}>{m.ru}</div>
        </div>
      ))}
      {draft && (
        <div className="draft">
          <div className="sub" style={{ fontSize: 13 }}>Текст для отправки:</div>
          <p dir="rtl" style={{ textAlign: 'right', fontSize: 18, margin: '6px 0' }}>{draft.he}</p>
          <p className="sub" style={{ margin: 0 }}>{draft.ru}</p>
          <div className="btns">
            {safeHref(e.handoff_url) && <a className="btn primary" href={safeHref(e.handoff_url)} target="_blank" rel="noopener noreferrer">Открыть WhatsApp</a>}
            <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(draft.he); toast('Текст скопирован'); } catch { toast('Не удалось скопировать'); } }}>Скопировать</button>
            {e.status === 'scheduled' && <button className="btn" onClick={async () => { await post(`/errands/${e.id}/reply`, { option_id: 'send_now' }); toast('Готово'); }}>Отправить сейчас</button>}
          </div>
        </div>
      )}
    </div>
  );
}
