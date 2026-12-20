// Пара: приглашение, что показывать партнёру, кнопки «Начала/Закончила», карточка смены партнёра.
import { useEffect, useState } from 'react';
import { toLocalDate, toLocalTime, todayISODate, dayBounds } from '../../shared/time';
import type { Settings } from '../../shared/types';
import { useApp } from '../App';
import { api, post } from '../lib/api';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

interface PartnerData { name: string; shifts: { id: string; start_at: string; end_at: string }[]; last_mark: { type: 'started' | 'finished'; at: string } | null }

export function PartnerSettings() {
  const { settings, setSettings, toast } = useApp();
  const [code, setCode] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const reload = () => api<{ settings: Settings }>('/me').then((r) => setSettings(r.settings));
  const share = settings.share_with_partner ?? { shifts: true, marks: true };
  const setShare = async (patch: Partial<typeof share>) => {
    const r = await api<{ settings: Settings }>('/settings', { method: 'PUT', body: JSON.stringify({ share_with_partner: { ...share, ...patch } }) });
    setSettings(r.settings);
  };
  return (
    <div className="box">
      <h2>Пара</h2>
      {settings.partner ? (
        <>
          <p style={{ margin: '0 0 8px' }}>Вы в паре с <b>{settings.partner.name}</b>. Каждый видит только то, что другой разрешил.</p>
          <label className="lrow"><span className="main">Показывать мои смены</span><input type="checkbox" checked={share.shifts} onChange={(e) => setShare({ shifts: e.target.checked })} style={{ width: 24, height: 24 }} /></label>
          <label className="lrow"><span className="main">Сообщать «начал(а) / закончил(а)»</span><input type="checkbox" checked={share.marks} onChange={(e) => setShare({ marks: e.target.checked })} style={{ width: 24, height: 24 }} /></label>
          <button className="btn danger" onClick={async () => { if (confirm('Разорвать пару? Смены перестанут быть видны обоим.')) { await post('/partner/unpair', {}); await reload(); } }}>Разорвать пару</button>
        </>
      ) : (
        <>
          <p className="sub" style={{ margin: '0 0 8px' }}>Пригласите партнёра со своим Кэлом: вы будете видеть смены друг друга и получать «закончила работу».</p>
          {code ? (
            <p>Код для партнёра: <b className="tnum" style={{ fontSize: 26, letterSpacing: 3 }}>{code}</b><br /><span className="sub">Действует 24 часа, один раз.</span></p>
          ) : (
            <button className="btn primary" onClick={async () => { try { setCode((await post<{ code: string }>('/partner/invite', {})).code); } catch (e: any) { toast(e.message); } }}>Пригласить</button>
          )}
          <div className="quickadd" style={{ marginTop: 10 }}>
            <input className="input" inputMode="numeric" maxLength={6} placeholder="Ввести код партнёра" value={input} onChange={(e) => setInput(e.target.value.replace(/\D/g, ''))} />
            <button className="btn" disabled={input.length !== 6} onClick={async () => { try { const r = await post<{ partner: string }>('/partner/accept', { code: input }); toast(`Готово: вы в паре с ${r.partner}`); await reload(); } catch (e: any) { toast(e.message); } }}>OK</button>
          </div>
        </>
      )}
    </div>
  );
}

/** На «Сегодня»: строка партнёра как в дизайне и мои кнопки смены. */
export function ShiftAndPartner({ hasShiftToday }: { hasShiftToday: boolean }) {
  const { settings, toast, refresh, version } = useApp();
  const [p, setP] = useState<PartnerData | null>(null);
  const [open, setOpen] = useState(false);
  const today = todayISODate();
  useEffect(() => {
    if (!settings.partner) return;
    const { from, to } = dayBounds(today);
    api<{ partner: PartnerData | null }>(`/partner/schedule?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`).then((r) => setP(r.partner)).catch(() => {});
  }, [settings.partner?.user_id, version]);
  const mark = async (type: 'started' | 'finished') => {
    try { const r = await post<{ at: string; notified: boolean }>('/shift/mark', { type }); toast(`${type === 'finished' ? 'Конец' : 'Начало'} смены в ${toLocalTime(r.at)}${r.notified ? ' · партнёру отправлено' : ''}`); refresh(); }
    catch (e: any) { toast(e.message); }
  };
  const myMark = settings.last_shift_mark && toLocalDate(settings.last_shift_mark.at) === today ? settings.last_shift_mark : null;
  const pm = p?.last_mark && toLocalDate(p.last_mark.at) === today ? p.last_mark : null;
  const shift = p?.shifts[0];
  const working = !!shift && Date.parse(shift.start_at) <= Date.now() && Date.parse(shift.end_at) > Date.now() && pm?.type !== 'finished';
  const initial = (p?.name || settings.partner?.name || '?').trim().charAt(0).toUpperCase();
  return (
    <>
      {settings.partner && p && (
        <button type="button" className="card person-row row" onClick={() => setOpen(true)}>
          <span className="portrait initials" style={{ ['--size' as any]: '46px' }}><span>{initial}</span>{working && <i aria-hidden="true" />}</span>
          <span className="row-copy">
            <b>{p.name}{working ? ' на смене' : pm?.type === 'finished' ? ' закончил(а)' : shift ? ': смена сегодня' : ': без смены'}</b>
            <span>
              {shift ? <><time>{toLocalTime(shift.start_at)} – {toLocalTime(shift.end_at)}</time>{pm ? <><span className="dot-sep">·</span>{pm.type === 'finished' ? `закончил(а) в ${toLocalTime(pm.at)}` : `начал(а) в ${toLocalTime(pm.at)}`}</> : null}</> : 'Сегодня свободный день'}
            </span>
          </span>
          <Icon name="ChevronRight" size={19} className="row-chevron" />
        </button>
      )}
      {hasShiftToday && (
        <div className="card padding" style={{ marginTop: 12 }}>
          <div className="between" style={{ marginBottom: 10 }}><b>Моя смена</b>{myMark && <span className="hint smalltext">{myMark.type === 'finished' ? 'закончил(а)' : 'начал(а)'} в {toLocalTime(myMark.at)}</span>}</div>
          <div className="row g8">
            <button type="button" className="btn secondary-button grow" onClick={() => mark('started')}>Начал(а)</button>
            <button type="button" className="btn primary grow" onClick={() => mark('finished')}>Закончил(а)</button>
          </div>
        </div>
      )}
      {open && p && (
        <Sheet title={p.name} onClose={() => setOpen(false)}>
          <div className="person-row partner-info row">
            <span className="portrait initials" style={{ ['--size' as any]: '58px' }}><span>{initial}</span>{working && <i aria-hidden="true" />}</span>
            <span className="row-copy"><b>{working ? 'Сейчас на смене' : shift ? 'Смена сегодня' : 'Сегодня без смены'}</b><span>{pm ? (pm.type === 'finished' ? `Закончил(а) в ${toLocalTime(pm.at)} — можно ехать` : `Начал(а) в ${toLocalTime(pm.at)}`) : 'Отметок пока нет'}</span></span>
          </div>
          {shift && (
            <div className="shift-times">
              <div className="between"><span>Начало</span><span>Конец</span></div>
              <div className="between num"><b>{toLocalTime(shift.start_at)}</b><b>{toLocalTime(shift.end_at)}</b></div>
              <div><i style={{ width: `${Math.max(3, Math.min(100, ((Date.now() - Date.parse(shift.start_at)) / (Date.parse(shift.end_at) - Date.parse(shift.start_at))) * 100))}%` }} /></div>
            </div>
          )}
          {p.shifts.length > 1 && <p className="hint">Ещё {p.shifts.length - 1} смен(ы) сегодня</p>}
        </Sheet>
      )}
    </>
  );
}
