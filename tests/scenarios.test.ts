// Сценарии из задания — в локальном (тестовом) режиме, без внешних сервисов.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEvent, Errand, Task } from '../shared/types.js';
import { toLocalDate, toLocalTime } from '../shared/time.js';
import { handleMessage } from '../server/assistant/index.js';
import { errandAction } from '../server/assistant/tools.js';
import { createEvent } from '../server/domain.js';
import { checkWatch } from '../server/flows/calmark.js';
import type { UserStore } from '../server/store/types.js';
import { freshStore } from './helpers.js';

let s: UserStore;
beforeEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  process.env.CALMARK_MODE = 'test';
  ({ s } = freshStore());
});
afterEach(() => vi.useRealTimers());

const events = () => s.list<CalendarEvent>('events', {});
const tasks = () => s.list<Task>('tasks', {});
const errands = () => s.list<Errand>('errands', {});

describe('ежедневник голосом/текстом', () => {
  it('одно голосовое → событие + задача со сроком + задача', async () => {
    const r = await handleMessage(s, 'В четверг вечером забрать машину, до пятницы оплатить счёт, ещё нужно позвонить в сервис');
    expect(r.engine).toBe('local');
    const ev = await events();
    expect(ev).toHaveLength(1);
    expect(ev[0].title).toBe('Забрать машину');
    expect(toLocalDate(ev[0].start_at)).toBe('2026-12-03');
    expect(toLocalTime(ev[0].start_at)).toBe('19:00');
    const ts = await tasks();
    expect(ts.map((t) => t.title).sort()).toEqual(['Оплатить счёт', 'Позвонить в сервис']);
    const bill = ts.find((t) => t.title === 'Оплатить счёт')!;
    expect(toLocalDate(bill.due_at!)).toBe('2026-12-04');
  });

  it('перенос события командой', async () => {
    await handleMessage(s, 'Завтра в 10:00 стоматолог');
    const r = await handleMessage(s, 'Перенеси стоматолога на пятницу в 12:30');
    expect(r.reply).toContain('Перенёс');
    const [ev] = await events();
    expect(toLocalDate(ev.start_at)).toBe('2026-12-04');
    expect(toLocalTime(ev.start_at)).toBe('12:30');
    expect(toLocalTime(ev.end_at)).toBe('13:30'); // длительность сохранилась
  });

  it('«что у меня завтра и есть ли свободное время после четырёх»', async () => {
    await createEvent(s, { title: 'Встреча', date: '2026-12-02', start_time: '17:00', duration_min: 60 });
    const r = await handleMessage(s, 'Что у меня завтра и есть ли свободное время после четырёх?');
    expect(r.reply).toContain('17:00 Встреча');
    expect(r.reply).toContain('16:00–17:00');
    expect(r.reply).toContain('18:00–22:00');
  });

  it('«после работы» — берёт конец смены из календаря', async () => {
    await createEvent(s, { title: 'Смена', date: '2026-12-03', start_time: '08:00', end_time: '17:30', kind: 'shift' });
    await handleMessage(s, 'В четверг после работы заехать в аптеку');
    const ev = (await events()).find((e) => e.title === 'Заехать в аптеку')!;
    expect(toLocalTime(ev.start_at)).toBe('17:30');
  });

  it('«после работы» без смены — спрашивает и запоминает контекст', async () => {
    const r1 = await handleMessage(s, 'В четверг после работы заехать в аптеку');
    expect(r1.pending).toBe(true);
    expect(r1.reply).toMatch(/Во сколько вы заканчиваете/);
    expect(await events()).toHaveLength(0);
    const r2 = await handleMessage(s, 'в 18');
    expect(r2.reply).toContain('18:00');
    const [ev] = await events();
    expect(toLocalDate(ev.start_at)).toBe('2026-12-03');
  });
});

describe('Calmark (тестовый режим)', () => {
  it('запись к Gasan: слот → сверка с календарём → событие', async () => {
    // занимаем 12:00–13:00 в воскресенье, чтобы проверить сверку
    await createEvent(s, { title: 'Занят', date: '2026-12-06', start_time: '10:00', end_time: '16:00' });
    const r = await handleMessage(s, 'Запиши меня к Гасану на воскресенье');
    expect(r.reply).toMatch(/\[Тест\] Записал к Gasan/);
    const cut = (await events()).find((e) => e.source === 'calmark')!;
    expect(cut.title).toBe('Стрижка — Gasan');
    expect(toLocalTime(cut.start_at) >= '16:00').toBe(true); // не пересекается с занятостью
    expect(cut.notes).toContain('ТЕСТ');
    const [e] = await errands();
    expect(e.status).toBe('confirmed');
    expect(e.event_id).toBe(cut.id);
  });

  it('повтор запроса не создаёт вторую запись', async () => {
    await handleMessage(s, 'Запиши меня к Гасану на воскресенье после 12:00');
    const r = await handleMessage(s, 'Запиши меня к Гасану на воскресенье после 12:00');
    expect(r.reply).toMatch(/уже записаны/);
    expect((await events()).filter((e) => e.source === 'calmark')).toHaveLength(1);
  });

  it('пятница после 14:00 занята → варианты на воскресенье, запись только после выбора', async () => {
    const r = await handleMessage(s, 'Запиши меня к Гасану на пятницу после 14:00. Если всё занято, покажи воскресенье');
    expect(r.reply).toMatch(/Варианты/);
    expect((await events()).length).toBe(0);
    const [e] = await errands();
    expect(e.status).toBe('needs_confirmation');
    const sunday = e.options.filter((o) => o.id.startsWith('slot:2026-12-06'));
    expect(sunday.length).toBeGreaterThan(0);
    expect(e.options.some((o) => o.id === 'watch')).toBe(true);
    const res = await errandAction(s, e, sunday[0].id);
    expect(res.errand.status).toBe('confirmed');
    expect((await events())[0].source).toBe('calmark');
  });

  it('«Поймай окошко»: освободившееся окно ≠ подтверждённая запись', async () => {
    await handleMessage(s, 'Поймай окошко в среду после 18:00');
    let [w] = await errands();
    expect(w.status).toBe('searching');
    w = await checkWatch(s, w);
    expect(w.status).toBe('slot_found');
    expect(w.question).toMatch(/ещё не запись/);
    expect(await events()).toHaveLength(0);
    const r = await errandAction(s, w, w.options[0].id);
    expect(r.errand.status).toBe('confirmed');
    expect(r.errand.type).toBe('calmark_booking');
  });

  it('режим handoff: финальный шаг — у пользователя', async () => {
    process.env.CALMARK_MODE = 'handoff';
    await handleMessage(s, 'Запиши меня к Гасану на воскресенье');
    const [e] = await errands();
    expect(e.status).toBe('needs_user_action');
    expect(e.handoff_url).toBe('https://calmark.io/p/sXfrs');
    expect(e.mode).toBe('live');
    process.env.CALMARK_MODE = 'test';
  });
});

describe('звонки (тестовый режим)', () => {
  it('позвонить в сервис и записать Ducato — итог и событие', async () => {
    const r = await handleMessage(s, 'Позвони в сервис Fiat в Ришоне и запиши Ducato на воскресенье после 16:00');
    expect(r.reply).toMatch(/Тестовый звонок/);
    const [e] = await errands();
    expect(e.type).toBe('call');
    expect(e.mode).toBe('test');
    expect(e.status).toBe('confirmed');
    expect(e.result.transcript.length).toBeGreaterThan(2);
    const ev = (await events()).find((x) => x.id === e.event_id)!;
    expect(toLocalDate(ev.start_at)).toBe('2026-12-06');
    expect(toLocalTime(ev.start_at)).toBe('16:30');
    expect(e.sources[0].kind).toBe('phone');
  });

  it('другое время → нужно подтверждение, без записи в календарь', async () => {
    const { requestCall } = await import('../server/flows/calls.js');
    const r = await requestCall(s, { business: 'Сервис', goal: 'Записать машину', date: '2026-12-06', after: '16:00', simulate: 'other_time' });
    expect(r.errand.status).toBe('needs_confirmation');
    expect(await events()).toHaveLength(0);
    const ok = await errandAction(s, r.errand, 'accept_offer');
    expect(ok.errand.status).toBe('confirmed');
    const [ev] = await events();
    expect(toLocalTime(ev.start_at)).toBe('08:00');
  });

  it('не ответили → статус «Не дозвонился»', async () => {
    const { requestCall } = await import('../server/flows/calls.js');
    const r = await requestCall(s, { business: 'Сервис', goal: 'Узнать про запчасть', simulate: 'no_answer' });
    expect(r.errand.status).toBe('no_answer');
  });

  it('«что мне сказали в сервисе» — пересказ итога', async () => {
    await handleMessage(s, 'Позвони в сервис Fiat в Ришоне и запиши Ducato на воскресенье после 16:00');
    const r = await handleMessage(s, 'Что мне сказали в сервисе?');
    expect(r.reply).toMatch(/Звонок: сервис Fiat/);
    expect(r.reply).toMatch(/Записали/);
  });
});

describe('Calmark handoff: время выбрано на сайте', () => {
  it('«Я записался» с указанным временем → событие в календаре', async () => {
    process.env.CALMARK_MODE = 'handoff';
    await handleMessage(s, 'Запиши меня к Гасану на воскресенье после 12:00');
    const [e] = await errands();
    expect(e.status).toBe('needs_user_action');
    const r = await errandAction(s, e, 'booked_confirmed', { time: '12:30' });
    expect(r.errand.status).toBe('confirmed');
    const [ev] = await events();
    expect(toLocalTime(ev.start_at)).toBe('12:30');
    expect(ev.source).toBe('calmark');
    process.env.CALMARK_MODE = 'test';
  });
});

describe('запасной день считается от основной даты', () => {
  it('суббота: «на пятницу, если занято — воскресенье» → воскресенье после пятницы', async () => {
    vi.setSystemTime(new Date('2026-12-19T08:00:00Z')); // суббота
    await handleMessage(s, 'Запиши меня к Гасану на пятницу после 14:00. Если всё занято, покажи воскресенье');
    const [e] = await errands();
    expect(e.params.alt_date).toBe('2026-12-27');
  });
});
