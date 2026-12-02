// Напоминания и отправка push: локальный HTTP-сервер изображает push-сервис.
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEvent } from '../shared/types.js';
import { app, tick } from '../server/app.js';
import { createEvent, updateEvent } from '../server/domain.js';
import { getStore } from '../server/storeInstance.js';
import { freshStore } from './helpers.js';

let received: { headers: http.IncomingHttpHeaders; bytes: number }[] = [];
let server: https.Server;
let endpoint = '';

beforeAll(async () => {
  // web-push шлёт только по HTTPS — поднимаем локальный HTTPS с самоподписанным сертификатом
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
  execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${dir}/k.pem -out ${dir}/c.pem -days 1 -subj /CN=127.0.0.1`, { stdio: 'ignore' });
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  server = https.createServer({ key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) }, (req, res) => {
    let n = 0;
    req.on('data', (c) => (n += c.length));
    req.on('end', () => { received.push({ headers: req.headers, bytes: n }); res.writeHead(201).end(); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  endpoint = `https://127.0.0.1:${(server.address() as any).port}/push/abc`;
});
afterAll(() => server.close());
beforeEach(() => { received = []; delete process.env.SUPABASE_URL; process.env.APP_PASSWORD = 'p'; });
afterEach(() => vi.useRealTimers());

function fakeSubKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
}

describe('push-напоминания', () => {
  it('напоминает один раз, после переноса — снова', async () => {
    const { s } = freshStore('u-push');
    vi.useRealTimers(); // реальные сетевые вызовы
    const now = Date.now();
    await s.insert('push_subs', { endpoint, keys: fakeSubKeys(), device: 'test' });
    await s.saveSettings({ ...(await s.getSettings()), briefing_push: false });
    const start = new Date(now + 20 * 60000);
    const hhmm = start.toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
    const date = start.toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
    const { event } = await createEvent(s, { title: 'Стоматолог', date, start_time: hhmm, reminder_min: 30 });
    // событие через 60 мин с напоминанием за 30 — ещё рано
    await createEvent(s, { title: 'Позже', date: new Date(now + 3 * 3600000).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }), start_time: new Date(now + 3 * 3600000).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }), reminder_min: 30 });

    await tick();
    expect(received).toHaveLength(1);
    expect(received[0].headers['content-encoding']).toBe('aes128gcm');
    expect(String(received[0].headers.authorization)).toMatch(/^vapid t=/);
    expect((await s.get<any>('events', event.id))?.reminded_at).toBeTruthy();

    await tick();
    expect(received).toHaveLength(1); // повторно не шлёт

    await updateEvent(s, event.id, { start_time: hhmm, duration_min: 45 });
    expect((await s.get<CalendarEvent & { reminded_at: string | null }>('events', event.id))?.reminded_at).toBeNull();
  });

  it('ключ VAPID создаётся один раз и отдаётся через API', async () => {
    freshStore('u-key');
    vi.useRealTimers();
    const login = await (await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) })).json();
    const h = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };
    const k1 = await (await app.request('/api/push/key', { headers: h })).json();
    const k2 = await (await app.request('/api/push/key', { headers: h })).json();
    expect(k1.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect(k2.publicKey).toBe(k1.publicKey);
    const r = await app.request('/api/push/subscribe', { method: 'POST', headers: h, body: JSON.stringify({ endpoint, keys: fakeSubKeys() }) });
    expect(r.status).toBe(200);
    const t = await (await app.request('/api/push/test', { method: 'POST', headers: h, body: '{}' })).json();
    expect(t.delivered).toBe(1);
    expect(getStore().kind).toBe('memory');
  });
});

describe('утренняя сводка', () => {
  it('приходит один раз в выбранное время, по воскресеньям — ещё обзор недели', async () => {
    const { sendBriefings } = await import('../server/flows/morning.js');
    const { s } = freshStore('u-brief');
    vi.setSystemTime(new Date('2026-12-06T05:35:00Z')); // вс 07:35 по Израилю
    await s.insert('push_subs', { endpoint, keys: fakeSubKeys(), device: 't' });
    await createEvent(s, { title: 'Врач', date: '2026-12-06', start_time: '10:00' });
    vi.useRealTimers(); vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true }); vi.setSystemTime(new Date('2026-12-06T05:35:00Z'));
    received = [];
    expect(await sendBriefings(new Date().toISOString())).toBe(2);
    expect(await sendBriefings(new Date().toISOString())).toBe(0);
    vi.setSystemTime(new Date('2026-12-07T04:00:00Z')); // пн 06:00 — ещё рано
    expect(await sendBriefings(new Date().toISOString())).toBe(0);
    const { morningText } = await import('../server/flows/morning.js');
    vi.setSystemTime(new Date('2026-12-06T05:35:00Z'));
    expect(await morningText(s, '2026-12-06')).toContain('10:00 Врач');
  });
});
