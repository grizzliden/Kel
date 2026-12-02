import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { birthdaysInRange, nextBirthday, type Person } from '../shared/birthdays.js';
import { localToISO } from '../shared/time.js';
import { handleMessage } from '../server/assistant/index.js';
import { findBirthday, nominative } from '../server/assistant/ruParse.js';
import { listEvents } from '../server/domain.js';
import type { UserStore } from '../server/store/types.js';
import { freshStore } from './helpers.js';

const P = (name: string, birthday: string, remind_days = [7, 1, 0]): Person => ({ id: name, name, relation: '', birthday, notes: '', remind_days });
let s: UserStore;
beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; ({ s } = freshStore()); });
afterEach(() => vi.useRealTimers());

describe('даты рождения', () => {
  it('ближайший, возраст, без года, 29 февраля', () => {
    expect(nextBirthday(P('Мама', '1966-03-14'), '2026-12-02')).toMatchObject({ date: '2027-03-14', age: 61 });
    expect(nextBirthday(P('Саша', '--12-02'), '2026-12-02')).toMatchObject({ date: '2026-12-02', age: null, daysLeft: 0 });
    expect(nextBirthday(P('Лёва', '2000-02-29'), '2027-01-01')!.date).toBe('2027-02-28');
    expect(birthdaysInRange([P('A', '--12-05'), P('B', '--12-03')], '2026-12-01', '2026-12-31').map((h) => h.person.name)).toEqual(['B', 'A']);
  });
  it('разбор фраз', () => {
    expect(nominative('мамы')).toBe('Мама');
    expect(nominative('Саши')).toBe('Саша');
    expect(nominative('Олега')).toBe('Олег');
    expect(nominative('Андрея')).toBe('Андрей');
    expect(findBirthday('У мамы день рождения 14 марта 1966')).toEqual({ name: 'Мама', date: '1966-03-14' });
    expect(findBirthday('день рождения Саши 3.05')).toEqual({ name: 'Саша', date: '--05-03' });
  });
});

describe('в приложении', () => {
  it('голосом: запомнить, спросить, увидеть в календаре', async () => {
    const r = await handleMessage(s, 'У мамы день рождения 5 декабря 1966');
    expect(r.reply).toMatch(/Запомнил: Мама, день рождения 05\.12 — через 4 дня, исполнится 60/);
    expect((await handleMessage(s, 'Когда день рождения у мамы?')).reply).toMatch(/Мама: 05\.12, через 4 дня \(60\)/);
    const evs = await listEvents(s, localToISO('2026-12-05'), localToISO('2026-12-06'));
    expect(evs.map((e) => e.title)).toContain('🎂 Мама — 60 лет');
  });

  it('напоминания: за неделю и в сам день, без повторов', async () => {
    const got: string[] = [];
    const server = http.createServer((req, res) => { res.writeHead(201).end(); });
    // notify шлёт только при наличии подписки — подменим её
    const push = await import('../server/push.js');
    const spy = vi.spyOn(push, 'notify').mockImplementation(async (_u, p) => { got.push(p.title + ' | ' + p.body); return 1; });
    await s.insert('push_subs', { endpoint: 'https://x', keys: {}, device: 't' });
    await s.saveSettings({ ...(await s.getSettings()), briefing_push: false, people: [{ ...P('Мама', '1966-12-08'), notes: 'наушники' }] });
    const { sendBriefings } = await import('../server/flows/morning.js');
    vi.setSystemTime(new Date('2026-12-01T05:40:00Z')); // 07:40, за 7 дней
    await sendBriefings(new Date().toISOString());
    await sendBriefings(new Date().toISOString());
    vi.setSystemTime(new Date('2026-12-08T05:40:00Z'));
    await sendBriefings(new Date().toISOString());
    expect(got).toEqual([
      '🎂 Через 7 дней день рождения | Мама исполняется 60 лет — время подумать о подарке. Идеи: наушники',
      '🎂 Сегодня день рождения: Мама | Мама исполняется 60 лет. Не забудьте поздравить!',
    ]);
    spy.mockRestore();
    server.close();
  });
});
