// Машины: сроки техосмотра, страховки и ТО превращаются в повторяющиеся задачи.
import crypto from 'node:crypto';
import type { Settings, Task, Vehicle } from '../shared/types.js';
import { createTask, onTaskComplete } from './domain.js';
import { toLocalDate } from '../shared/time.js';
import { localToISO } from '../shared/time.js';
import type { UserStore } from './store/types.js';

const KINDS = [
  { key: 'test_due', title: (v: Vehicle) => `Техосмотр (טסט) ${v.name}`, rec: () => ({ freq: 'yearly' as const }) },
  { key: 'insurance_due', title: (v: Vehicle) => `Страховка ${v.name}`, rec: () => ({ freq: 'yearly' as const }) },
  { key: 'service_due', title: (v: Vehicle) => `ТО ${v.name}`, rec: (v: Vehicle) => ({ freq: 'monthly' as const, interval: v.service_every_months ?? 12 }) },
] as const;

export function newVehicle(name: string): Vehicle {
  return { id: crypto.randomUUID(), name, plate: '', test_due: null, insurance_due: null, service_due: null, service_every_months: 12, mileage: null, service_place: '', service_phone: '', notes: '' };
}

/** Создать/обновить/убрать задачи по срокам машин. Ищем открытую задачу по названию. */
export async function syncVehicleTasks(s: UserStore, settings: Settings, prev?: Settings) {
  const open = (await s.list<Task>('tasks', { filters: [{ field: 'done', op: 'eq', value: false }] }));
  const vehicles = settings.vehicles ?? [];
  for (const v of vehicles) {
    const old = prev?.vehicles?.find((x) => x.id === v.id);
    for (const k of KINDS) {
      const due = (v as any)[k.key] as string | null;
      const titles = [k.title(v), ...(old ? [k.title(old)] : [])];
      const existing = open.find((t) => titles.includes(t.title));
      const changed = !old || (old as any)[k.key] !== due || old.name !== v.name;
      const notes = [v.plate && `Номер: ${v.plate}`, v.service_place && `Сервис: ${v.service_place}`, v.service_phone && `Тел.: ${v.service_phone}`].filter(Boolean).join('\n') || null;
      if (!due) {
        if (existing && old && (old as any)[k.key]) await s.remove('tasks', existing.id);
        continue;
      }
      const due_at = localToISO(due, '23:59');
      if (existing) {
        if (changed && (existing.due_at !== due_at || existing.title !== k.title(v))) await s.update('tasks', existing.id, { due_at, title: k.title(v), notes });
      } else if (changed) {
        await createTask(s, { title: k.title(v), due_date: due, notes, recurrence: k.rec(v), source: 'assistant' });
      }
    }
  }
  // машину удалили — убрать её открытые задачи
  for (const old of prev?.vehicles ?? []) {
    if (vehicles.some((v) => v.id === old.id)) continue;
    for (const k of KINDS) {
      const t = open.find((x) => x.title === k.title(old));
      if (t) await s.remove('tasks', t.id);
    }
  }
}

export function describeVehicle(v: Vehicle): string {
  const d = (x: string | null) => (x ? x.split('-').reverse().join('.') : '—');
  return `${v.name}${v.plate ? ` (${v.plate})` : ''}: техосмотр ${d(v.test_due)}, страховка ${d(v.insurance_due)}, ТО ${d(v.service_due)}${v.mileage ? `, пробег ${v.mileage} км` : ''}${v.service_place ? `, сервис: ${v.service_place}${v.service_phone ? ` ${v.service_phone}` : ''}` : ''}`;
}

// Выполнили задачу по машине → в карточке сдвигается дата на следующий срок
onTaskComplete(async (s, done, next) => {
  if (!next?.due_at) return;
  const st = await s.getSettings();
  let touched = false;
  const vehicles = st.vehicles.map((v) => {
    for (const k of KINDS) {
      if (done.title === k.title(v)) { touched = true; return { ...v, [k.key]: toLocalDate(next.due_at!) }; }
    }
    return v;
  });
  if (touched) await s.saveSettings({ ...st, vehicles });
});
