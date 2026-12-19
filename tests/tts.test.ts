import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../server/app.js';
import { freshStore } from './helpers.js';

beforeEach(() => { delete process.env.SUPABASE_URL; process.env.APP_PASSWORD = 'p'; freshStore(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); delete process.env.OPENAI_API_KEY; });

async function h() {
  const { token } = await (await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) })).json();
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

describe('голос Кэла', () => {
  it('без ключа — 501, клиент берёт встроенный голос', async () => {
    delete process.env.OPENAI_API_KEY;
    expect((await app.request('/api/tts', { method: 'POST', headers: await h(), body: JSON.stringify({ text: 'Привет' }) })).status).toBe(501);
  });
  it('с ключом — mp3 от OpenAI с выбранным голосом и стилем', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const real = globalThis.fetch;
    let sent: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (String(url).includes('api.openai.com/v1/audio/speech')) { sent = JSON.parse(init.body); return new Response(new Uint8Array([0xff, 0xf3, 1, 2]), { status: 200 }); }
      return real(url, init);
    });
    const r = await app.request('/api/tts', { method: 'POST', headers: await h(), body: JSON.stringify({ text: 'Завтра врач', voice: 'coral' }) });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('audio/mpeg');
    expect(sent).toMatchObject({ model: 'gpt-4o-mini-tts', voice: 'coral', input: 'Завтра врач', response_format: 'mp3' });
    expect(sent.instructions).toMatch(/естественно/);
  });
});
