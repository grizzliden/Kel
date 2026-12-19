// Пара: приглашение, что показывать партнёру, кнопки «Начала/Закончила», карточка смены партнёра.
import { useEffect, useState } from 'react';
import { toLocalDate, toLocalTime, todayISODate, dayBounds } from '../../shared/time';
import type { Settings } from '../../shared/types';
import { useApp } from '../App';
import { api, post } from '../lib/api';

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
    <div className="card">
      <h2>Пара</h2>
      {settings.partner ? (
        <>
          <p style={{ margin: '0 0 8px' }}>Вы в паре с <b>{settings.partner.name}</b>. Каждый видит только то, что другой разрешил.</p>
          <label className="row"><span className="main">Показывать мои смены</span><input type="checkbox" checked={share.shifts} onChange={(e) => setShare({ shifts: e.target.checked })} style={{ width: 24, height: 24 }} /></label>
          <label className="row"><span className="main">Сообщать «начал(а) / закончил(а)»</span><input type="checkbox" checked={share.marks} onChange={(e) => setShare({ marks: e.target.checked })} style={{ width: 24, height: 24 }} /></label>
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

/** На «Сегодня»: мои кнопки смены и смена партнёра. */
export function ShiftAndPartner({ hasShiftToday }: { hasShiftToday: boolean }) {
  const { settings, toast, refresh, version } = useApp();
  const [p, setP] = useState<PartnerData | null>(null);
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
  if (!hasShiftToday && !settings.partner) return null;
  return (
    <div className="card">
      {(hasShiftToday || settings.partner) && (
        <>
          <h2>Моя смена{myMark ? ` · ${myMark.type === 'finished' ? 'закончил(а)' : 'начал(а)'} в ${toLocalTime(myMark.at)}` : ''}</h2>
          <div className="btns" style={{ marginTop: 0 }}>
            <button className="btn" onClick={() => mark('started')}>🟢 Начал(а)</button>
            <button className="btn primary" onClick={() => mark('finished')}>🏁 Закончил(а)</button>
          </div>
        </>
      )}
      {settings.partner && p && (
        <div className="row" style={{ marginTop: 8 }}>
          <div className="time" style={{ fontSize: 22 }}>💞</div>
          <div className="main">
            <div className="title">{p.name}{p.shifts[0] ? `: смена ${toLocalTime(p.shifts[0].start_at)}–${toLocalTime(p.shifts[0].end_at)}` : ': сегодня без смены'}</div>
            {pm && <div className="meta">{pm.type === 'finished' ? `закончил(а) в ${toLocalTime(pm.at)} — можно ехать` : `начал(а) в ${toLocalTime(pm.at)}`}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
