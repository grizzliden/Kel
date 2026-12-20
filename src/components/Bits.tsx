import type { CalendarEvent, Errand, IntegrationMode } from '../../shared/types';
import { areaOf, ERRAND_STATUS_LABEL } from '../../shared/types';
import { fmtRange, toLocalTime } from '../../shared/time';
import { useApp } from '../App';

export function ModeChip({ mode }: { mode: IntegrationMode | 'live' | 'test' }) {
  if (mode === 'live') return <span className="chip live">реальный</span>;
  if (mode === 'off') return <span className="chip">выключено</span>;
  return <span className="chip test">тест</span>;
}

const STATUS_CLASS: Record<Errand['status'], string> = {
  scheduled: 'info', working: 'info', searching: 'info', needs_confirmation: 'warn', needs_user_action: 'warn', submitted: 'info',
  slot_found: 'info', confirmed: 'ok', done: 'ok', no_answer: 'warn', failed: 'warn', cancelled: '',
};

export function StatusChip({ status }: { status: Errand['status'] }) {
  return <span className={`chip ${STATUS_CLASS[status]}`}>{ERRAND_STATUS_LABEL[status]}</span>;
}

export function EventRow({ ev, showDate }: { ev: CalendarEvent; showDate?: string }) {
  const { openEvent } = useApp();
  return (
    <div className={`lrow tap ${ev.status === 'pending' ? 'pending' : ''}`} onClick={() => openEvent(ev)} role="button">
      <div className="time">{ev.all_day ? 'день' : toLocalTime(ev.start_at)}</div>
      <div className="main">
        <div className="title">{areaOf(ev) === 'work' ? '💼 ' : ''}{ev.title}{ev.recurrence ? ' ↻' : ''}</div>
        <div className="meta">
          {showDate ? showDate + ' · ' : ''}{ev.all_day ? 'весь день' : fmtRange(ev.start_at, ev.end_at)}{ev.location ? ` · ${ev.location}` : ''}
          {ev.kind === 'shift' ? ' · смена' : ''}
        </div>
      </div>
    </div>
  );
}
