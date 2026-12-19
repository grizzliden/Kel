import { vi } from 'vitest';
import { createFileStore } from '../server/store/fileStore.js';
import { setStore } from '../server/storeInstance.js';
import { resetRateLimits } from '../server/security.js';

// Вторник, 1 декабря 2026, 10:00 по Иерусалиму (08:00 UTC)
export const NOW = new Date('2026-12-01T08:00:00Z');

export function freshStore(userId = 'u1') {
  process.env.KEL_OFFLINE = '1';
  resetRateLimits();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  const f = createFileStore(null);
  setStore(f);
  return { f, s: f.forUser(userId) };
}
