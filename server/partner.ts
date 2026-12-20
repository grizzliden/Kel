// Пара: два пользователя Кэла видят смены друг друга (только с согласия каждого).
import crypto from 'node:crypto';
import type { CalendarEvent, Settings } from '../shared/types.js';
import { DEFAULT_SETTINGS } from '../shared/types.js';
import { dayBounds, toLocalDate, toLocalTime, todayISODate } from '../shared/time.js';
import { createEvent, listEvents } from './domain.js';
import { notify } from './push.js';
import { getStore } from './storeInstance.js';
import type { UserStore } from './store/types.js';

const INVITE_TTL = 24 * 3600 * 1000;

export async function createInvite(s: UserStore) {
  const st = await s.getSettings();
  if (st.partner) throw new Error(`Вы уже в паре с ${st.partner.name}`);
  for (let i = 0; i < 5; i++) {
    const code = String(crypto.randomInt(100000, 1000000));
    const val = JSON.stringify({ uid: s.userId, name: st.owner_name || 'Партнёр', exp: Date.now() + INVITE_TTL, n: crypto.randomUUID() });
    if ((await getStore().setSecretOnce(`pair:${code}`, val)) === val) return { code, expires_at: new Date(Date.now() + INVITE_TTL).toISOString() };
  }
  throw new Error('Не удалось создать код, попробуйте ещё раз');
}

export async function acceptInvite(s: UserStore, code: string) {
  const store = getStore();
  const raw = await store.getSecret(`pair:${code.trim()}`);
  if (!raw) throw new Error('Код не найден');
  const inv = JSON.parse(raw) as { uid: string; name: string; exp: number };
  if (inv.exp < Date.now()) throw new Error('Код устарел — попросите новый');
  if (inv.uid === s.userId) throw new Error('Это ваш собственный код');
  const mark = crypto.randomUUID();
  if ((await store.setSecretOnce(`pair-used:${code.trim()}`, mark)) !== mark) throw new Error('Код уже использован');
  const me = await s.getSettings();
  if (me.partner) throw new Error(`Вы уже в паре с ${me.partner.name}`);
  const other = store.service(inv.uid);
  const os = await other.getSettings();
  if (os.partner) throw new Error('Пригласивший уже в паре');
  await s.saveSettings({ ...me, partner: { user_id: inv.uid, name: inv.name } });
  await other.saveSettings({ ...os, partner: { user_id: s.userId, name: me.owner_name || 'Партнёр' } });
  void notify(inv.uid, { title: 'Пара создана', body: `${me.owner_name || 'Партнёр'} принял(а) приглашение`, url: '/?tab=settings', tag: 'pair' });
  return { partner: inv.name };
}

export async function unpair(s: UserStore) {
  const me = await s.getSettings();
  if (!me.partner) return;
  const other = getStore().service(me.partner.user_id);
  const os = await other.getSettings();
  await s.saveSettings({ ...me, partner: null });
  if (os.partner?.user_id === s.userId) await other.saveSettings({ ...os, partner: null });
}

/** Хранилище партнёра — только если пара взаимная. */
async function partnerOf(s: UserStore): Promise<{ ps: UserStore; me: Settings; pst: Settings } | null> {
  const me = await s.getSettings();
  if (!me.partner) return null;
  const ps = getStore().service(me.partner.user_id);
  const pst = await ps.getSettings();
  if (pst.partner?.user_id !== s.userId) return null;
  return { ps, me, pst };
}

export interface PartnerShift { id: string; title: string; start_at: string; end_at: string; status: string }

export async function partnerSchedule(s: UserStore, from: string, to: string) {
  const p = await partnerOf(s);
  if (!p) return null;
  const share = { ...DEFAULT_SETTINGS.share_with_partner, ...(p.pst.share_with_partner ?? {}) };
  const shifts: PartnerShift[] = share.shifts
    ? (await listEvents(p.ps, from, to)).filter((e) => e.kind === 'shift').map((e) => ({ id: `p:${e.id}`, title: e.title, start_at: e.start_at, end_at: e.end_at, status: e.status }))
    : [];
  return { name: p.me.partner!.name, avatar: p.pst.avatar ?? null, shifts, last_mark: share.marks ? p.pst.last_shift_mark : null, shares: share };
}

/** «Начала / закончила работу»: отметка, правка сегодняшней смены, уведомление партнёру. */
export async function markShift(s: UserStore, type: 'started' | 'finished') {
  const now = new Date();
  const today = todayISODate();
  const st = await s.getSettings();
  const shift = (await listEvents(s, dayBounds(today).from, dayBounds(today).to)).find((e) => e.kind === 'shift' && !e.series_id);
  let event: CalendarEvent | null = shift ?? null;
  if (type === 'finished' && shift && Date.parse(shift.start_at) < now.getTime()) {
    event = await s.update<CalendarEvent>('events', shift.id, { end_at: now.toISOString() });
  } else if (type === 'started' && !shift) {
    event = (await createEvent(s, { title: 'Смена', date: today, start_time: toLocalTime(now.toISOString()), duration_min: 480, kind: 'shift', area: 'work', reminder_min: null, source: 'assistant' })).event;
  }
  await s.saveSettings({ ...st, last_shift_mark: { type, at: now.toISOString() } });
  const share = { ...DEFAULT_SETTINGS.share_with_partner, ...(st.share_with_partner ?? {}) };
  let notified = false;
  const p = await partnerOf(s);
  if (p && share.marks) {
    const who = st.owner_name || 'Партнёр';
    const until = type === 'started' && event ? ` до ${toLocalTime(event.end_at)}` : '';
    await notify(p.me.partner!.user_id, {
      title: type === 'finished' ? `🏁 ${who} закончил(а) работу` : `🟢 ${who} начал(а) смену`,
      body: type === 'finished' ? `В ${toLocalTime(now.toISOString())}. Можно ехать!` : `В ${toLocalTime(now.toISOString())}${until}`,
      url: '/?tab=today', tag: `shift-${s.userId}`,
    });
    notified = true;
  }
  return { event, notified, at: now.toISOString() };
}

/** Строка для контекста Кэла: смены партнёра сегодня и завтра. */
export async function partnerContext(s: UserStore): Promise<string> {
  try {
    const today = todayISODate();
    const r = await partnerSchedule(s, dayBounds(today).from, dayBounds(toLocalDate(new Date(Date.now() + 2 * 86400000).toISOString())).to);
    if (!r) return '';
    const shifts = r.shifts.map((x) => `${toLocalDate(x.start_at)} ${toLocalTime(x.start_at)}–${toLocalTime(x.end_at)}`).join('; ') || 'смен нет';
    const mark = r.last_mark && toLocalDate(r.last_mark.at) === today ? ` Сегодня в ${toLocalTime(r.last_mark.at)} отметка: ${r.last_mark.type === 'finished' ? 'закончил(а)' : 'начал(а)'}.` : '';
    return `Партнёр: ${r.name}. Смены: ${shifts}.${mark}\n`;
  } catch { return ''; }
}

