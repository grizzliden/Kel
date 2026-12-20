import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../server/app.js';
import { freshStore } from './helpers.js';

beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; delete process.env.SUPABASE_URL; process.env.APP_PASSWORD = 'p'; freshStore(); });

describe('фото профиля', () => {
  it('сохраняется только картинка, настройки его не стирают, можно убрать', async () => {
    const { token } = await (await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) })).json();
    const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const put = (avatar: unknown) => app.request('/api/me/avatar', { method: 'PUT', headers: h, body: JSON.stringify({ avatar }) });
    const img = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    expect((await put(img)).status).toBe(200);
    expect((await put('data:text/html;base64,PHNjcmlwdD4=')).status).not.toBe(200);
    expect((await put('javascript:alert(1)')).status).not.toBe(200);
    expect((await put('data:image/jpeg;base64,' + 'A'.repeat(130_000))).status).not.toBe(200);
    await app.request('/api/settings', { method: 'PUT', headers: h, body: JSON.stringify({ owner_name: 'Денис', avatar: null }) });
    expect((await (await app.request('/api/me', { headers: h })).json()).settings.avatar).toBe(img);
    await put(null);
    expect((await (await app.request('/api/me', { headers: h })).json()).settings.avatar).toBeNull();
  });
});
