import { afterEach, describe, expect, it, vi } from 'vitest';
import { authenticate, clearAuthCache } from '../server/auth.js';

afterEach(() => { vi.restoreAllMocks(); clearAuthCache(); delete process.env.SUPABASE_URL; delete process.env.SUPABASE_ANON_KEY; delete process.env.ALLOWED_EMAILS; });

async function withUser(u: { email: string; aal: string; hasMfa: boolean }) {
  process.env.SUPABASE_URL = 'https://x.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.ALLOWED_EMAILS = 'me@example.com';
  const sb = await import('../server/store/supabaseStore.js');
  vi.spyOn(sb, 'verifySupabaseToken').mockResolvedValue({ id: 'u1', ...u });
  return authenticate('Bearer t');
}

describe('двухфакторный вход', () => {
  it('без второго фактора — обычный вход', async () => {
    expect(await withUser({ email: 'me@example.com', aal: 'aal1', hasMfa: false })).toEqual({ id: 'u1', token: 't', email: 'me@example.com' });
  });
  it('фактор подключён, но вход только по паролю — нужен код', async () => {
    expect(await withUser({ email: 'me@example.com', aal: 'aal1', hasMfa: true })).toMatchObject({ mfaRequired: true });
  });
  it('пароль + код — пускаем', async () => {
    expect(await withUser({ email: 'me@example.com', aal: 'aal2', hasMfa: true })).toEqual({ id: 'u1', token: 't', email: 'me@example.com' });
  });
  it('чужой email не пускаем даже с кодом', async () => {
    expect(await withUser({ email: 'other@example.com', aal: 'aal2', hasMfa: true })).toBeNull();
  });
  it('проверенный вход помним минуту — без лишнего похода в Supabase', async () => {
    process.env.SUPABASE_URL = 'https://x.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon';
    process.env.ALLOWED_EMAILS = 'me@example.com';
    const sb = await import('../server/store/supabaseStore.js');
    const spy = vi.spyOn(sb, 'verifySupabaseToken').mockResolvedValue({ id: 'u1', email: 'me@example.com', aal: 'aal1', hasMfa: false });
    await authenticate('Bearer same');
    await authenticate('Bearer same');
    expect(spy).toHaveBeenCalledTimes(1);
    await authenticate('Bearer other');
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
