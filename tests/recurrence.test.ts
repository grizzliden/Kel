import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEvent, Task } from '../shared/types.js';
import { describeRecurrence, nextDue, occurrences, toRRule } from '../shared/recurrence.js';
import { localToISO, toLocalDate, toLocalTime } from '../shared/time.js';
import { handleMessage } from '../server/assistant/index.js';
import { completeTask, createEvent, createTask, deleteEvent, listEvents, updateEvent } from '../server/domain.js';
import { sendReminders } from '../server/reminders.js';
import type { UserStore } from '../server/store/types.js';
import { freshStore } from './helpers.js';

let s: UserStore;
beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; ({ s } = freshStore()); });
afterEach(() => vi.useRealTimers());

describe('развёртка повторов', () => {
  it('по вторникам и четвергам в 19:00, через переход на летнее время', () => {
    const start = localToISO('2027-03-02', '19:00'); // вт
    const occ = occurrences(start, localToISO('2027-03-02', '20:00'), { freq: 'weekly', byweekday: [2, 4] }, localToISO('2027-03-20', '00:00'), localToISO('2027-04-05', '00:00'));
    expect(occ.map((o) => o.date)).toEqual(['2027-03-23', '2027-03-25', '2027-03-30', '2027-04-01']);
    expect(occ.every((o) => toLocalTime(o.start) === '19:00')).toBe(true); // и до, и после 26 марта
  });
  it('каждый месяц 31-го → в коротких месяцах последний день; until и exdates', () => {
    const start = localToISO('2027-01-31', '10:00');
    const occ = occurrences(start, localToISO('2027-01-31', '11:00'), { freq: 'monthly', until: '2027-04-30' }, start, localToISO('2027-12-31', '00:00'), ['2027-03-31']);
    expect(occ.map((o) => o.date)).toEqual(['2027-01-31', '2027-02-28', '2027-04-30']);
  });
  it('описание и RRULE', () => {
    expect(describeRecurrence({ freq: 'weekly', byweekday: [2] })).toBe('по вторникам');
    expect(describeRecurrence({ freq: 'monthly' }, localToISO('2027-01-10', '09:00'))).toBe('каждый месяц 10-го');
    expect(toRRule({ freq: 'weekly', byweekday: [2, 4] }, localToISO('2027-03-02', '19:00'))).toBe('FREQ=WEEKLY;BYDAY=TU,TH');
  });
  it('следующий срок задачи', () => {
    expect(toLocalDate(nextDue(localToISO('2026-12-10', '23:59'), { freq: 'monthly' })!)).toBe('2027-01-10');
    expect(toLocalDate(nextDue(localToISO('2026-12-01', '23:59'), { freq: 'weekly', byweekday: [2, 4] })!)).toBe('2026-12-03');
  });
});

describe('серии в календаре', () => {
  it('показывается в каждом дне; «только этот день» и «вся серия»', async () => {
    const { event } = await createEvent(s, { title: 'Спортзал', date: '2026-12-01', start_time: '19:00', recurrence: { freq: 'weekly', byweekday: [2] } });
    const week = (from: string, to: string) => listEvents(s, localToISO(from), localToISO(to));
    expect((await week('2026-12-01', '2026-12-30')).map((e) => toLocalDate(e.start_at))).toEqual(['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29']);

    // перенести только 8-е на 20:00
    await updateEvent(s, `${event.id}__2026-12-08`, { start_time: '20:00' }, 'one');
    const d8 = (await week('2026-12-08', '2026-12-09'));
    expect(d8).toHaveLength(1);
    expect(toLocalTime(d8[0].start_at)).toBe('20:00');
    expect(d8[0].series_id).toBeUndefined(); // стал отдельным событием

    // вся серия на 18:30
    await updateEvent(s, `${event.id}__2026-12-15`, { start_time: '18:30' }, 'all');
    expect(toLocalTime((await week('2026-12-22', '2026-12-23'))[0].start_at)).toBe('18:30');

    // пропустить 22-е, затем удалить всю серию
    await deleteEvent(s, `${event.id}__2026-12-22`, 'one');
    expect(await week('2026-12-22', '2026-12-23')).toHaveLength(0);
    await deleteEvent(s, `${event.id}__2026-12-29`, 'all');
    expect((await week('2026-12-01', '2026-12-31')).map((e) => e.title)).toEqual(['Спортзал']); // осталось отдельное 8-е
  });

  it('напоминание о повторе приходит для ближайшего дня и один раз', async () => {
    vi.setSystemTime(new Date(localToISO('2026-12-08', '18:35')));
    await createEvent(s, { title: 'Спортзал', date: '2026-12-01', start_time: '19:00', reminder_min: 30, recurrence: { freq: 'weekly', byweekday: [2] } });
    expect(await sendReminders(new Date().toISOString())).toBe(1);
    expect(await sendReminders(new Date().toISOString())).toBe(0);
    vi.setSystemTime(new Date(localToISO('2026-12-15', '18:35')));
    expect(await sendReminders(new Date().toISOString())).toBe(1); // следующая неделя — снова
  });
});

describe('повторяющиеся задачи', () => {
  it('после выполнения появляется следующая', async () => {
    const t = await createTask(s, { title: 'Оплатить арнону', due_date: '2026-12-10', recurrence: { freq: 'monthly' }, checklist: ['найти квитанцию'] });
    const { next } = await completeTask(s, t.id);
    expect(next).toBeTruthy();
    expect(toLocalDate(next!.due_at!)).toBe('2027-01-10');
    expect(next!.checklist[0].done).toBe(false);
    const open = (await s.list<Task>('tasks', {})).filter((x) => !x.done);
    expect(open).toHaveLength(1);
  });
});

describe('фразы с повтором (локальный разбор)', () => {
  it('«по вторникам и четвергам в 19 спортзал»', async () => {
    await handleMessage(s, 'По вторникам и четвергам в 19 спортзал');
    const [ev] = await s.list<CalendarEvent>('events', {});
    expect(ev.title).toBe('Спортзал');
    expect(ev.recurrence).toEqual({ freq: 'weekly', byweekday: [2, 4] });
    expect(toLocalTime(ev.start_at)).toBe('19:00');
  });
  it('«каждый месяц 10-го оплатить арнону»', async () => {
    const r = await handleMessage(s, 'Каждый месяц 10-го оплатить арнону');
    const [t] = await s.list<Task>('tasks', {});
    expect(t.title).toBe('Оплатить арнону');
    expect(t.recurrence).toEqual({ freq: 'monthly' });
    expect(toLocalDate(t.due_at!)).toBe('2026-12-10');
    expect(r.reply).toMatch(/каждый месяц 10-го/);
  });
  it('«каждую пятницу в 8 утра рынок»', async () => {
    await handleMessage(s, 'Каждую пятницу в 8 утра рынок');
    const [ev] = await s.list<CalendarEvent>('events', {});
    expect(ev.title).toBe('Рынок');
    expect(toLocalDate(ev.start_at)).toBe('2026-12-04');
    expect(toLocalTime(ev.start_at)).toBe('08:00');
  });
});
