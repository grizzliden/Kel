import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localToISO } from '../shared/time.js';
import { createEvent } from '../server/domain.js';
import { acceptInvite, createInvite, markShift, partnerSchedule, unpair } from '../server/partner.js';
import type { UserStore } from '../server/store/types.js';
import { freshStore } from './helpers.js';

let den: UserStore, ana: UserStore;
const got: { to: string; title: string; body: string }[] = [];
beforeEach(async () => {
  const { f } = freshStore();
  den = f.forUser('den'); ana = f.forUser('ana');
  await den.saveSettings({ ...(await den.getSettings()), owner_name: 'Денис' });
  await ana.saveSettings({ ...(await ana.getSettings()), owner_name: 'Аня' });
  got.length = 0;
  const push = await import('../server/push.js');
  vi.spyOn(push, 'notify').mockImplementation(async (to, p) => { got.push({ to, title: p.title, body: p.body }); return 1; });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const day = (d: string) => [localToISO(d), localToISO(d, '23:59')] as const;

describe('пара', () => {
  it('приглашение по коду, взаимно, одноразово', async () => {
    const { code } = await createInvite(den);
    await expect(acceptInvite(den, code)).rejects.toThrow(/собственный/);
    expect(await acceptInvite(ana, code)).toEqual({ partner: 'Денис' });
    expect((await den.getSettings()).partner).toEqual({ user_id: 'ana', name: 'Аня' });
    await expect(acceptInvite(ana, code)).rejects.toThrow(/использован|уже в паре/);
    await expect(acceptInvite(ana, '000000')).rejects.toThrow(/не найден/);
  });

  it('видны только смены и только с разрешения; «закончила» приходит партнёру', async () => {
    const { code } = await createInvite(den);
    await acceptInvite(ana, code);
    await createEvent(ana, { title: 'Смена', date: '2026-12-01', start_time: '09:00', end_time: '17:00', kind: 'shift' });
    await createEvent(ana, { title: 'Врач (личное)', date: '2026-12-01', start_time: '18:00' });
    const r = await partnerSchedule(den, ...day('2026-12-01'));
    expect(r!.shifts).toHaveLength(1); // личное событие не видно
    expect(r!.name).toBe('Аня');

    expect(got.map((g) => g.title)).toEqual(['Пара создана']);
    got.length = 0;
    vi.setSystemTime(new Date(localToISO('2026-12-01', '17:42')));
    await markShift(ana, 'finished');
    expect(got).toEqual([{ to: 'den', title: '🏁 Аня закончил(а) работу', body: 'В 17:42. Можно ехать!' }]);
    expect((await partnerSchedule(den, ...day('2026-12-01')))!.shifts[0].end_at).toBe(localToISO('2026-12-01', '17:42'));

    // она выключила показ смен и отметок
    await ana.saveSettings({ ...(await ana.getSettings()), share_with_partner: { shifts: false, marks: false } });
    const hidden = await partnerSchedule(den, ...day('2026-12-01'));
    expect(hidden!.shifts).toHaveLength(0);
    expect(hidden!.last_mark).toBeNull();
    got.length = 0;
    await markShift(ana, 'started');
    expect(got).toHaveLength(0);

    await unpair(den);
    expect(await partnerSchedule(den, ...day('2026-12-01'))).toBeNull();
    expect((await ana.getSettings()).partner).toBeNull();
  });
});
