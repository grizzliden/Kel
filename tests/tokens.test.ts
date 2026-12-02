import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../server/app.js';
import { freshStore } from './helpers.js';

beforeEach(() => { delete process.env.SUPABASE_URL; delete process.env.ANTHROPIC_API_KEY; process.env.APP_PASSWORD = 'p'; freshStore(); });
afterEach(() => vi.useRealTimers());

async function login() {
  const r = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) });
  const { token } = await r.json();
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

describe('Siri и календарь iPhone', () => {
  it('ключ Siri: команда голосом → событие, ответ простым текстом', async () => {
    const h = await login();
    const { token, siri_url } = await (await app.request('/api/tokens', { method: 'POST', headers: h, body: JSON.stringify({ scope: 'assistant' }) })).json();
    expect(siri_url).toMatch(/\/api\/siri$/);
    const r = await app.request('/api/siri', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Завтра в 10 врач' }) });
    expect(r.headers.get('content-type')).toMatch(/text\/plain/);
    expect(await r.text()).toMatch(/Записал: «Врач» завтра в 10:00/);
    // чужой/старый ключ не подходит; ключ Siri не открывает остальное API
    expect((await app.request('/api/siri', { method: 'POST', headers: { Authorization: 'Bearer kel_siri_xxx' }, body: 'привет' })).status).toBe(401);
    expect((await app.request('/api/me', { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
    // новый ключ отзывает старый
    await app.request('/api/tokens', { method: 'POST', headers: h, body: JSON.stringify({ scope: 'assistant' }) });
    expect((await app.request('/api/siri', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: 'привет' })).status).toBe(401);
  });

  it('лента календаря: события, повторы с исключениями, напоминания, сроки задач', async () => {
    const h = await login();
    await app.request('/api/events', { method: 'POST', headers: h, body: JSON.stringify({ title: 'Врач; кабинет 3, этаж 2', date: '2026-12-03', start_time: '09:30', location: 'Ришон', reminder_min: 30 }) });
    const ser = await (await app.request('/api/events', { method: 'POST', headers: h, body: JSON.stringify({ title: 'Спортзал', date: '2026-12-01', start_time: '19:00', recurrence: { freq: 'weekly', byweekday: [2] } }) })).json();
    await app.request(`/api/events/${ser.event.id}__2026-12-08?scope=one`, { method: 'DELETE', headers: h });
    await app.request('/api/tasks', { method: 'POST', headers: h, body: JSON.stringify({ title: 'Оплатить арнону', due_date: '2026-12-10' }) });
    const { ical_url, token } = await (await app.request('/api/tokens', { method: 'POST', headers: h, body: JSON.stringify({ scope: 'ical' }) })).json();
    const path = new URL(ical_url).pathname;
    const r = await app.request(path);
    expect(r.headers.get('content-type')).toMatch(/text\/calendar/);
    const ics = await r.text();
    expect(ics).toContain('SUMMARY:Врач\\; кабинет 3\\, этаж 2');
    expect(ics).toContain('DTSTART;TZID=Asia/Jerusalem:20261203T093000');
    expect(ics).toContain('TRIGGER:-PT30M');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=TU');
    expect(ics).toContain('EXDATE;TZID=Asia/Jerusalem:20261208T190000');
    expect(ics).toContain('SUMMARY:☐ Оплатить арнону');
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    // ключ календаря не открывает Siri
    expect((await app.request('/api/siri', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: 'привет' })).status).toBe(401);
    expect((await app.request('/api/ical/kel_cal_wrong.ics')).status).toBe(404);
  });
});

describe('письма и счета', () => {
  it('счёт → задача «Оплатить» со сроком, суммой и номером', async () => {
    const h = await login();
    const { getStore } = await import('../server/storeInstance.js');
    const { LOCAL_USER_ID } = await import('../server/auth.js');
    const att = await getStore().forUser(LOCAL_USER_ID).insert<any>('attachments', {
      mime: 'application/pdf', data_base64: 'JVBERi0=',
      extracted: {
        kind: 'bill', title_ru: 'Арнона, 1-й квартал', sender: 'Ирия Ришон-ле-Циона (עיריית ראשון לציון)',
        action_ru: 'Оплатить 1240 ₪ до 15.01 на сайте ирии', action_required: true, payment_ref: '12345678',
        translation_ru: 'Счёт за арнону…', date: null, time: null, end_time: null, address: null,
        amount: 1240, currency: '₪', deadline: '2027-01-15', summary_ru: 'Счёт за арнону', original_language: 'he',
      },
    });
    const r = await (await app.request(`/api/screenshots/${att.id}/apply`, { method: 'POST', headers: h, body: JSON.stringify({ as: 'task' }) })).json();
    expect(r.task.title).toBe('Оплатить: Арнона, 1-й квартал — 1240 ₪');
    expect(r.task.notes).toContain('Номер для оплаты: 12345678');
    expect(r.task.notes).toContain('От: Ирия');
    expect(r.task.due_at.slice(0, 10)).toBe('2027-01-15');
  });
});
