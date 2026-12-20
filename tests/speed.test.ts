import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleMessage } from '../server/assistant/index.js';
import type { UserStore } from '../server/store/types.js';
import { splitFirst } from '../src/lib/voice.js';
import { freshStore } from './helpers.js';

let s: UserStore;
beforeEach(() => { process.env.ANTHROPIC_API_KEY = 'test'; ({ s } = freshStore()); });
afterEach(() => { delete process.env.ANTHROPIC_API_KEY; vi.restoreAllMocks(); });

const toolTurn = (text: string, name: string, input: any) => ({
  stop_reason: 'tool_use',
  content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id: 'tu1', name, input }],
});
const endTurn = (text: string) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });

describe('скорость ответа', () => {
  it('простая запись с готовым подтверждением — один вызов модели', async () => {
    const ai = await import('../server/ai.js');
    const spy = vi.spyOn(ai, 'ask').mockResolvedValueOnce(toolTurn('Добавил задачу «полить цветы» на завтра.', 'create_task', { title: 'Полить цветы' }) as any);
    const r = await handleMessage(s, 'Завтра полить цветы');
    expect(r.reply).toBe('Добавил задачу «полить цветы» на завтра.');
    expect(r.actions[0].type).toBe('task_created');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('«Сейчас добавлю…» или поиск — модель вызывается снова и даёт итог', async () => {
    const ai = await import('../server/ai.js');
    const spy = vi.spyOn(ai, 'ask')
      .mockResolvedValueOnce(toolTurn('Сейчас добавлю.', 'create_task', { title: 'Купить хлеб' }) as any)
      .mockResolvedValueOnce(endTurn('Записал: купить хлеб.') as any);
    expect((await handleMessage(s, 'Купить хлеб')).reply).toBe('Записал: купить хлеб.');
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockReset();
    spy.mockResolvedValueOnce(toolTurn('Нашёл.', 'list_tasks', {}) as any).mockResolvedValueOnce(endTurn('Открыта одна задача.') as any);
    expect((await handleMessage(s, 'Какие у меня задачи?')).reply).toBe('Открыта одна задача.');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('первая фраза озвучки отделяется, короткие ответы — целиком', () => {
    expect(splitFirst('Записал стрижку на пятницу в 18:00. Напомню за полчаса, а если Гасан занят — предложу другой день.'))
      .toEqual(['Записал стрижку на пятницу в 18:00.', 'Напомню за полчаса, а если Гасан занят — предложу другой день.']);
    expect(splitFirst('Готово. Записал.')).toEqual(['Готово. Записал.', '']);
    expect(splitFirst('Записал стрижку на пятницу в 18:00.')).toEqual(['Записал стрижку на пятницу в 18:00.', '']);
  });
});
