import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../server/app.js';
import { publicError, safeEqual } from '../server/security.js';
import { getStore } from '../server/storeInstance.js';
import { LOCAL_USER_ID } from '../server/auth.js';
import { safeHref } from '../src/lib/safe.js';
import { freshStore } from './helpers.js';

beforeEach(() => { delete process.env.SUPABASE_URL; delete process.env.ANTHROPIC_API_KEY; process.env.APP_PASSWORD = 'p'; freshStore(); });
afterEach(() => vi.useRealTimers());
async function h() {
  const { token } = await (await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) })).json();
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

describe('безопасность', () => {
  it('заголовки безопасности и no-store', async () => {
    const r = await app.request('/api/config');
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('strict-transport-security')).toMatch(/max-age=63072000/);
    expect(r.headers.get('content-security-policy')).toMatch(/frame-ancestors 'none'/);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
  it('внутренние ошибки не утекают', () => {
    expect(publicError(new Error('relation "events" does not exist'))).toBe('Ошибка сервера. Попробуйте ещё раз.');
    expect(publicError(new Error('Событие не найдено'))).toBe('Событие не найдено');
  });
  it('сравнение секретов и ссылки', () => {
    expect(safeEqual('Bearer a', 'Bearer a')).toBe(true);
    expect(safeEqual('Bearer a', 'Bearer b')).toBe(false);
    expect(safeEqual(undefined, 'x')).toBe(false);
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('https://calmark.io/p/x')).toBe('https://calmark.io/p/x');
  });
  it('лимит частоты на помощника', async () => {
    const hh = await h();
    let last = 200;
    for (let i = 0; i < 32; i++) last = (await app.request('/api/assistant', { method: 'POST', headers: hh, body: JSON.stringify({ text: 'что у меня сегодня' }) })).status;
    expect(last).toBe(429);
  });
  it('слишком большой запрос отклоняется', async () => {
    const hh = await h();
    const r = await app.request('/api/assistant', { method: 'POST', headers: { ...hh, 'content-length': String(300 * 1024) }, body: JSON.stringify({ text: 'x'.repeat(300 * 1024) }) });
    expect(r.status).toBe(413);
  });
  it('скриншот без события: картинка не хранится; старое удаляется', async () => {
    const hh = await h();
    const r = await (await app.request('/api/screenshots', { method: 'POST', headers: hh, body: JSON.stringify({ image_base64: 'aGVsbG8=', mime: 'image/png' }) })).json();
    const s = getStore().forUser(LOCAL_USER_ID);
    expect((await s.get<any>('attachments', r.attachment_id)).data_base64).toBe('');
    await s.insert('messages', { role: 'user', content: 'старое' });
    await getStore().purgeOld(new Date(Date.now() + 1000).toISOString());
    expect(await s.list('messages')).toHaveLength(0);
    expect(await s.list('attachments')).toHaveLength(0);
  });
  it('ключ Siri не даёт доступа к остальному API, чужой код пары не работает', async () => {
    expect((await app.request('/api/events?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z', { headers: { Authorization: 'Bearer kel_siri_abc' } })).status).toBe(401);
    const hh = await h();
    expect((await app.request('/api/partner/accept', { method: 'POST', headers: hh, body: JSON.stringify({ code: '123456' }) })).status).toBe(400);
  });
});
