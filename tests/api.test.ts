// HTTP API: вход, изоляция данных, CRUD, помощник, защита вебхуков.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../server/app.js';
import { freshStore } from './helpers.js';

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.ANTHROPIC_API_KEY;
  process.env.APP_PASSWORD = 'secret-pass';
  process.env.CALMARK_MODE = 'test';
  freshStore();
});
afterEach(() => vi.useRealTimers());

const req = (path: string, init: RequestInit & { token?: string } = {}) =>
  app.request(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...(init.headers ?? {}) },
  });

async function login() {
  const r = await req('/auth/login', { method: 'POST', body: JSON.stringify({ password: 'secret-pass' }) });
  return (await r.json()).token as string;
}

describe('API', () => {
  it('без входа — 401, с неверным паролем — 401', async () => {
    expect((await req('/events?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z')).status).toBe(401);
    expect((await req('/auth/login', { method: 'POST', body: JSON.stringify({ password: 'x' }) })).status).toBe(401);
    expect((await req('/me', { token: 'forged.token' })).status).toBe(401);
  });

  it('конфиг показывает режимы интеграций', async () => {
    const j = await (await req('/config')).json();
    expect(j.authMode).toBe('local');
    const calls = j.integrations.find((i: any) => i.key === 'calls');
    expect(calls.mode).toBe('test');
  });

  it('создание, перенос и удаление события вручную', async () => {
    const token = await login();
    const c = await (await req('/events', { method: 'POST', token, body: JSON.stringify({ title: 'Врач', date: '2026-12-03', start_time: '09:30', location: 'Rishon' }) })).json();
    expect(c.event.title).toBe('Врач');
    const u = await (await req(`/events/${c.event.id}`, { method: 'PATCH', token, body: JSON.stringify({ date: '2026-12-06', start_time: '11:00' }) })).json();
    expect(u.event.start_at).toBe('2026-12-06T09:00:00.000Z');
    const list = await (await req('/events?from=2026-12-06T00:00:00Z&to=2026-12-07T00:00:00Z', { token })).json();
    expect(list.events).toHaveLength(1);
    await req(`/events/${c.event.id}`, { method: 'DELETE', token });
    const list2 = await (await req('/events?from=2026-12-06T00:00:00Z&to=2026-12-07T00:00:00Z', { token })).json();
    expect(list2.events).toHaveLength(0);
  });

  it('валидация входных данных', async () => {
    const token = await login();
    const r = await req('/events', { method: 'POST', token, body: JSON.stringify({ title: '', date: 'завтра' }) });
    expect(r.status).toBe(400);
  });

  it('команда помощнику через API создаёт событие', async () => {
    const token = await login();
    const r = await (await req('/assistant', { method: 'POST', token, body: JSON.stringify({ text: 'Завтра в 15:00 встреча с бухгалтером' }) })).json();
    expect(r.actions[0].type).toBe('event_created');
    const t = await (await req('/today?date=2026-12-02', { token })).json();
    expect(t.events[0].title).toBe('Встреча с бухгалтером');
  });

  it('вебхук Twilio без подписи отклоняется', async () => {
    const r = await app.request('/api/twilio/turn?e=abc', { method: 'POST', body: new URLSearchParams({ SpeechResult: 'hi' }) });
    expect(r.status).toBe(403);
  });

  it('cron без секрета отклоняется', async () => {
    expect((await req('/cron/tick', { method: 'POST' })).status).toBe(403);
  });
});
