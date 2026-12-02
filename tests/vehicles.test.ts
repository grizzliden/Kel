import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../shared/types.js';
import { toLocalDate } from '../shared/time.js';
import { runTool } from '../server/assistant/tools.js';
import { completeTask } from '../server/domain.js';
import type { UserStore } from '../server/store/types.js';
import { syncVehicleTasks, newVehicle } from '../server/vehicles.js';
import { freshStore } from './helpers.js';

let s: UserStore;
beforeEach(() => ({ s } = freshStore()));
afterEach(() => vi.useRealTimers());
const open = async () => (await s.list<Task>('tasks', {})).filter((t) => !t.done);

describe('машины', () => {
  it('сроки → повторяющиеся задачи; перенос срока обновляет задачу; удаление убирает', async () => {
    const st = await s.getSettings();
    const v = { ...newVehicle('Ducato'), test_due: '2027-03-15', insurance_due: '2027-01-31', service_place: 'Fiat Ришон' };
    const saved = await s.saveSettings({ ...st, vehicles: [v] });
    await syncVehicleTasks(s, saved, st);
    let t = await open();
    expect(t.map((x) => x.title).sort()).toEqual(['Страховка Ducato', 'Техосмотр (טסט) Ducato']);
    expect(t.find((x) => x.title.startsWith('Техосмотр'))!.recurrence).toEqual({ freq: 'yearly' });

    const v2 = { ...v, test_due: '2027-03-20' };
    const saved2 = await s.saveSettings({ ...saved, vehicles: [v2] });
    await syncVehicleTasks(s, saved2, saved);
    t = await open();
    expect(t).toHaveLength(2);
    expect(toLocalDate(t.find((x) => x.title.startsWith('Техосмотр'))!.due_at!)).toBe('2027-03-20');

    // прошёл техосмотр → следующий через год, без дублей при следующей синхронизации
    await completeTask(s, t.find((x) => x.title.startsWith('Техосмотр'))!.id);
    await syncVehicleTasks(s, saved2, saved2);
    expect((await open()).filter((x) => x.title.startsWith('Техосмотр')).map((x) => toLocalDate(x.due_at!))).toEqual(['2028-03-20']);

    const saved3 = await s.saveSettings({ ...saved2, vehicles: [] });
    await syncVehicleTasks(s, saved3, saved2);
    expect(await open()).toHaveLength(0);
  });

  it('Кэл обновляет карточку голосом', async () => {
    const r = await runTool(s, 'vehicle', { name: 'Ducato', test_due: '2027-03-15', mileage: 84000 });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(r.content).vehicle).toMatch(/Ducato: техосмотр 15.03.2027.*пробег 84000 км/);
    expect((await open()).map((x) => x.title)).toEqual(['Техосмотр (טסט) Ducato']);
    const show = JSON.parse((await runTool(s, 'vehicle', {})).content);
    expect(show.vehicles[0]).toMatch(/^Ducato/);
  });
});
