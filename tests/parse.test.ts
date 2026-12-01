import { describe, expect, it } from 'vitest';
import { cleanTitle, findDate, findTime, splitItems } from '../server/assistant/ruParse.js';
import { monthGrid, weekStart, localToISO, toLocalTime, freeWindows } from '../shared/time.js';

const TODAY = '2026-12-01'; // вторник

describe('даты', () => {
  it('дни недели — ближайшие', () => {
    expect(findDate('в четверг вечером', TODAY)?.date).toBe('2026-12-03');
    expect(findDate('на пятницу после 14:00', TODAY)?.date).toBe('2026-12-04');
    expect(findDate('покажи воскресенье', TODAY)?.date).toBe('2026-12-06');
    expect(findDate('во вторник', TODAY)?.date).toBe('2026-12-01');
  });
  it('срок «до пятницы»', () => {
    const d = findDate('до пятницы оплатить счёт', TODAY)!;
    expect(d).toMatchObject({ date: '2026-12-04', deadline: true });
  });
  it('завтра, послезавтра, числа', () => {
    expect(findDate('что у меня завтра', TODAY)?.date).toBe('2026-12-02');
    expect(findDate('послезавтра в 10', TODAY)?.date).toBe('2026-12-03');
    expect(findDate('15 декабря', TODAY)?.date).toBe('2026-12-15');
    expect(findDate('на 05.01', TODAY)?.date).toBe('2027-01-05');
  });
});

describe('время', () => {
  it('расплывчатое и точное', () => {
    expect(findTime('вечером забрать машину').time).toBe('19:00');
    expect(findTime('в 14:30').time).toBe('14:30');
    expect(findTime('в 9 утра').time).toBe('09:00');
    expect(findTime('в 5').time).toBe('17:00');
  });
  it('диапазоны', () => {
    expect(findTime('после четырёх').after).toBe('16:00');
    expect(findTime('после 16:00').after).toBe('16:00');
    expect(findTime('с 10 до 12').before).toBe('12:00');
    expect(findTime('после работы').afterWork).toBe(true);
  });
  it('день недели не путается с часом', () => {
    expect(findTime('на пятницу').time).toBeUndefined();
    expect(findTime('в четверг').time).toBeUndefined();
  });
});

describe('разбиение фразы', () => {
  it('три дела из одного голосового', () => {
    const items = splitItems('В четверг вечером забрать машину, до пятницы оплатить счёт, ещё нужно позвонить в сервис');
    expect(items).toHaveLength(3);
    expect(cleanTitle(items[2], [])).toBe('Позвонить в сервис');
  });
});

describe('календарь', () => {
  it('неделя с воскресенья, 24 ч', () => {
    expect(weekStart('2026-12-03')).toBe('2026-11-29');
    expect(monthGrid('2026-12-15')[0]).toBe('2026-11-29');
    expect(toLocalTime(localToISO('2026-12-03', '19:00'))).toBe('19:00');
    expect(localToISO('2026-07-01', '12:00')).toBe('2026-07-01T09:00:00.000Z'); // летнее время UTC+3
    expect(localToISO('2026-12-01', '12:00')).toBe('2026-12-01T10:00:00.000Z'); // зимнее UTC+2
  });
  it('свободные окна', () => {
    const w = freeWindows([{ start: '2026-12-01T10:00:00Z', end: '2026-12-01T11:00:00Z' }], '2026-12-01T09:00:00Z', '2026-12-01T13:00:00Z');
    expect(w).toEqual([
      { start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T10:00:00.000Z' },
      { start: '2026-12-01T11:00:00.000Z', end: '2026-12-01T13:00:00.000Z' },
    ]);
  });
});

describe('«часа» после числа', () => {
  it('в два часа дня', () => {
    const tm = findTime('Забрать машину в два часа дня завтра');
    expect(tm.time).toBe('14:00');
    expect(cleanTitle('Забрать машину в два часа дня завтра', ['завтра', ...tm.match])).toBe('Забрать машину');
  });
  it('в 9 часов утра, после пяти часов вечера', () => {
    expect(findTime('в 9 часов утра').time).toBe('09:00');
    expect(findTime('после пяти часов вечера').after).toBe('17:00');
  });
});

import { explainAiError } from '../server/assistant/index.js';
describe('понятные ошибки ИИ', () => {
  it('401 из текста ошибки', () => {
    const e = new Error('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}');
    expect(explainAiError(e)).toMatch(/ключ ANTHROPIC_API_KEY не принят/);
  });
});
