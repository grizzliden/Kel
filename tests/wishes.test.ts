import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickTonight, sameWish, wishLinks, type Wish } from '../shared/wishes.js';
import { app } from '../server/app.js';
import { handleMessage } from '../server/assistant/index.js';
import { getStore } from '../server/storeInstance.js';
import { LOCAL_USER_ID } from '../server/auth.js';
import type { UserStore } from '../server/store/types.js';
import { freshStore } from './helpers.js';

let s: UserStore;
beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; delete process.env.SUPABASE_URL; process.env.APP_PASSWORD = 'p'; ({ s } = freshStore()); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const W = (p: Partial<Wish>): Wish => ({ id: 'x', user_id: 'u', category: 'movie', title: 'T', subtitle: null, details: {}, status: 'want', my_rating: null, notes: null, source: 'manual', created_at: '2026-12-01', updated_at: '2026-12-01', ...p });

describe('«Хочу»', () => {
  it('дубли, ссылки, «что посмотреть»', () => {
    expect(sameWish({ category: 'movie', title: 'Дюна: Часть 2' }, { category: 'movie', title: 'дюна часть 2' })).toBe(true);
    expect(wishLinks(W({ category: 'music', title: 'Bohemian Rhapsody', details: { artist: 'Queen' } })).map((l) => l.label)).toEqual(['Spotify', 'Apple Music', 'YouTube']);
    expect(wishLinks(W({ category: 'restaurant', title: 'Shila', details: { city: 'Тель-Авив' } }))[0].url).toContain('google.com/maps/search');
    const list = [W({ id: '1', title: 'Длинный', details: { duration_min: 170 } }), W({ id: '2', title: 'Короткий', details: { duration_min: 88 } }), W({ id: '3', category: 'restaurant', title: 'R' }), W({ id: '4', title: 'Было', status: 'done' })];
    expect(pickTonight(list, { maxMinutes: 90 }).map((w) => w.title)).toEqual(['Короткий']);
    expect(pickTonight(list).map((w) => w.title)).toEqual(['Длинный', 'Короткий']);
  });

  it('голосом: «хочу посмотреть …», без дублей; «что посмотреть»', async () => {
    expect((await handleMessage(s, 'Хочу посмотреть фильм «Дюна 2»')).reply).toBe('Добавил в «Хочу»: Дюна 2.');
    expect((await handleMessage(s, 'хочу посмотреть Дюна 2')).reply).toBe('Уже есть в «Хочу»: Дюна 2.');
    expect((await handleMessage(s, 'Что посмотреть вечером?')).reply).toMatch(/Дюна 2/);
  });

  it('скриншот из «Команд»: нерелевантное отбрасывается и ничего не хранится; релевантное — карточка', async () => {
    const { token } = await (await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) })).json();
    const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const { token: siri } = await (await app.request('/api/tokens', { method: 'POST', headers: h, body: JSON.stringify({ scope: 'assistant' }) })).json();
    process.env.ANTHROPIC_API_KEY = 'test';
    const ai = await import('../server/ai.js');
    const answers = [
      { relevant: false, category: 'other', title: '', subtitle: null, details: {} },
      { relevant: true, category: 'restaurant', title: 'Shila', subtitle: 'Тель-Авив', details: { cuisine: 'морская кухня', city: 'Тель-Авив', link: 'javascript:alert(1)' } },
    ];
    vi.spyOn(ai, 'askJSON').mockImplementation(async () => answers.shift() as any);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const r1 = await app.request('/api/wishes/ingest', { method: 'POST', headers: { Authorization: `Bearer ${siri}`, 'Content-Type': 'image/png' }, body: png });
    expect(await r1.text()).toBe('—');
    const r2 = await app.request('/api/wishes/ingest', { method: 'POST', headers: { Authorization: `Bearer ${siri}`, 'Content-Type': 'image/png' }, body: png });
    expect(await r2.text()).toBe('✓ 🍽 Shila');
    const all = await getStore().forUser(LOCAL_USER_ID).list<Wish>('wishes');
    expect(all).toHaveLength(1);
    expect(all[0].details.link).toBeNull(); // небезопасная ссылка отброшена
    expect(await getStore().forUser(LOCAL_USER_ID).list('attachments')).toHaveLength(0); // картинки не хранятся
    expect((await app.request('/api/wishes/ingest', { method: 'POST', headers: { Authorization: 'Bearer kel_siri_bad', 'Content-Type': 'image/png' }, body: png })).status).toBe(401);
  });

  it('вся галерея: курсор от новых к старым, уже разобранное не идёт в ИИ, суточный лимит', async () => {
    const { token } = await (await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) })).json();
    const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const { token: siri } = await (await app.request('/api/tokens', { method: 'POST', headers: h, body: JSON.stringify({ scope: 'assistant' }) })).json();
    process.env.ANTHROPIC_API_KEY = 'test';
    process.env.WISH_SCAN_PER_DAY = '3';
    const ai = await import('../server/ai.js');
    const spy = vi.spyOn(ai, 'askJSON').mockImplementation(async () => ({ relevant: true, category: 'movie', title: `Фильм ${spy.mock.calls.length}`, subtitle: null, details: {} }) as any);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const A = { Authorization: `Bearer ${siri}` };
    const first = new Date(await (await app.request('/api/wishes/scan', { headers: A })).text());
    expect(first.getTime()).toBeGreaterThan(Date.now()); // первый раз — вся галерея
    const send = async (at: string) => (await app.request('/api/wishes/scan', { method: 'POST', headers: { ...A, 'Content-Type': 'image/png', 'X-Taken-At': at }, body: png })).text();
    expect(await send('2026-12-10T10:00:00+02:00')).toBe('✓ 🎬 Фильм 1');
    expect(await send('2025-03-01T09:00:00+02:00')).toBe('✓ 🎬 Фильм 2');
    expect(await (await app.request('/api/wishes/scan', { headers: A })).text()).toBe('2025-03-01T07:00:00.000Z');
    expect(await send('2026-12-10T10:00:00+02:00')).toBe('Уже разобран'); // повтор — без ИИ
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await send('2024-01-01T09:00:00+02:00')).toBe('✓ 🎬 Фильм 3');
    expect(await send('2023-01-01T09:00:00+02:00')).toMatch(/^На сегодня хватит: 3/);
    expect(spy).toHaveBeenCalledTimes(3);
    const st = await (await app.request('/api/wishes/scan-status', { headers: h })).json();
    expect(st.scan).toMatchObject({ seen: 3, saved: 3, today: 3 });
    // настройки из приложения не сбрасывают курсор
    await app.request('/api/settings', { method: 'PUT', headers: h, body: JSON.stringify({ owner_name: 'Денис' }) });
    expect((await (await app.request('/api/wishes/scan-status', { headers: h })).json()).scan.seen).toBe(3);
    await app.request('/api/wishes/scan-reset', { method: 'POST', headers: h });
    expect((await (await app.request('/api/wishes/scan-status', { headers: h })).json()).scan).toBeNull();
    delete process.env.WISH_SCAN_PER_DAY;
  });
});
