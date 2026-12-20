import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEvent, Task } from '../shared/types.js';
import { areaOf } from '../shared/types.js';
import { handleMessage } from '../server/assistant/index.js';
import { isHome, isWork } from '../server/assistant/local.js';
import { createEvent } from '../server/domain.js';
import type { UserStore } from '../server/store/types.js';
import { freshStore } from './helpers.js';

let s: UserStore;
beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; ({ s } = freshStore()); });
afterEach(() => vi.useRealTimers());

describe('личное и работа', () => {
  it('определение по словам', () => {
    expect(isWork('По работе: отправить отчёт до четверга')).toBe(true);
    expect(isWork('Завтра в 10 совещание с клиентом')).toBe(true);
    expect(isWork('В четверг после работы заехать в аптеку')).toBe(false);
    expect(isWork('Забрать машину')).toBe(false);
  });
  it('голосом: рабочее и личное разложены', async () => {
    await handleMessage(s, 'По работе отправить отчёт до четверга, завтра в 18 забрать посылку');
    const tasks = await s.list<Task>('tasks', {});
    const evs = await s.list<CalendarEvent>('events', {});
    expect(tasks.find((t) => t.title === 'Отправить отчёт')?.area).toBe('work');
    expect(areaOf(evs.find((e) => e.title === 'Забрать посылку')!)).toBe('personal');
  });
  it('смена — всегда работа', async () => {
    const { event } = await createEvent(s, { title: 'Смена', date: '2026-12-03', start_time: '08:00', end_time: '16:00', kind: 'shift' });
    expect(areaOf(event)).toBe('work');
  });
  it('дом: слова и сохранение', async () => {
    expect(isHome('Полить цветы завтра в 9')).toBe(true);
    expect(isHome('Оплатить ארנונה до пятницы')).toBe(true);
    expect(isHome('Вызвать мастера по кондиционеру')).toBe(true);
    expect(isHome('Забрать машину')).toBe(false);
    await handleMessage(s, 'Завтра полить цветы');
    const tasks = await s.list<Task>('tasks', {});
    expect(areaOf(tasks.find((t) => /полить цветы/i.test(t.title))!)).toBe('home');
  });
});
