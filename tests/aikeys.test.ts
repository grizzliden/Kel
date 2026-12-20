import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../server/app.js';
import { aiKeysFor, decryptKey, encryptKey, forgetAiKeys, withUserAi } from '../server/aiKeys.js';
import { config } from '../server/config.js';
import { LOCAL_USER_ID } from '../server/auth.js';
import { freshStore } from './helpers.js';

const ANT = 'sk-ant-api03-' + 'a'.repeat(40);
const OAI = 'sk-proj-' + 'b'.repeat(40);

beforeEach(() => {
  delete process.env.SUPABASE_URL; process.env.APP_PASSWORD = 'p';
  process.env.ANTHROPIC_API_KEY = 'sk-ant-server-key'; process.env.OPENAI_API_KEY = 'sk-server-openai';
  freshStore(); forgetAiKeys();
});
afterEach(() => { delete process.env.AI_OWNER_EMAILS; delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENAI_API_KEY; forgetAiKeys(); });

async function login() {
  const { token } = await (await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) })).json();
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

describe('свои ключи ИИ', () => {
  it('шифрование: расшифровывается только целым, подмена — пусто', () => {
    const enc = encryptKey(ANT);
    expect(enc).not.toContain(ANT);
    expect(decryptKey(enc)).toBe(ANT);
    const parts = enc.split('.'); parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('A') ? 'BB' : 'AA');
    expect(decryptKey(parts.join('.'))).toBe('');
  });

  it('без AI_OWNER_EMAILS все на ключах сервера; с ним — чужой без своих ключей остаётся без ИИ', async () => {
    expect((await aiKeysFor(LOCAL_USER_ID)).source).toEqual({ anthropic: 'server', openai: 'server' });
    process.env.AI_OWNER_EMAILS = 'owner@example.com'; forgetAiKeys();
    const k = await aiKeysFor(LOCAL_USER_ID, 'girl@example.com');
    expect(k.source).toEqual({ anthropic: 'none', openai: 'none' });
    expect(await withUserAi(LOCAL_USER_ID, async () => config.anthropicKey, 'girl@example.com')).toBe('');
    forgetAiKeys();
    expect(await withUserAi(LOCAL_USER_ID, async () => config.anthropicKey, 'owner@example.com')).toBe('sk-ant-server-key');
  });

  it('свой ключ: проверка формата, хранится зашифрованным, наружу — только маска, запросы идут на нём', async () => {
    process.env.AI_OWNER_EMAILS = 'owner@example.com';
    const h = await login();
    expect((await app.request('/api/ai-keys', { method: 'PUT', headers: h, body: JSON.stringify({ anthropic: 'not-a-key' }) })).status).toBe(400);
    expect((await app.request('/api/ai-keys', { method: 'PUT', headers: h, body: JSON.stringify({ anthropic: ANT, openai: OAI }) })).status).toBe(200);
    const raw = await (await app.request('/api/ai-keys', { headers: h })).text();
    expect(raw).not.toContain(ANT); expect(raw).not.toContain(OAI);
    const st = JSON.parse(raw);
    expect(st.anthropic).toBe('sk-ant-…aaaa');
    expect(st.using).toEqual({ anthropic: 'own', openai: 'own' });
    expect((await (await app.request('/api/me', { headers: h })).json()).ai).toEqual({ anthropic: 'own', openai: 'own' });
    expect(await withUserAi(LOCAL_USER_ID, async () => [config.anthropicKey, config.openaiKey])).toEqual([ANT, OAI]);
    await app.request('/api/ai-keys', { method: 'PUT', headers: h, body: JSON.stringify({ openai: null }) });
    expect((await (await app.request('/api/ai-keys', { headers: h })).json()).using.openai).toBe('none');
  });
});
