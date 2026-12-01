import { describe, expect, it } from 'vitest';
import { classify } from '../server/assistant/router.js';
import type { ChatMessage } from '../shared/types.js';

describe('выбор модели по сложности', () => {
  it('простые команды → easy', () => {
    expect(classify('Завтра в 15:00 встреча с бухгалтером')).toBe('easy');
    expect(classify('Что у меня завтра?')).toBe('easy');
    expect(classify('Перенеси стоматолога на пятницу')).toBe('easy');
  });
  it('поручения → hard', () => {
    expect(classify('Позвони в сервис Fiat в Ришоне и запиши Ducato на воскресенье после 16:00')).toBe('hard');
    expect(classify('Запиши меня к Гасану на пятницу после 14:00. Если всё занято, покажи воскресенье')).toBe('hard');
    expect(classify('Узнай, где в центре можно померить эти Nike в моём размере')).toBe('hard');
    expect(classify('Что мне сказали в сервисе про запчасть?')).toBe('hard');
  });
  it('прочее → medium', () => {
    expect(classify('Придумай, как лучше распланировать мою неделю, чтобы успевать в спортзал')).toBe('medium');
  });
  it('ответ на уточнение идёт не ниже предыдущего уровня', () => {
    const h: ChatMessage[] = [{ id: '1', user_id: 'u', role: 'assistant', content: 'На какое время записать?', meta: { tier: 'hard' }, created_at: new Date().toISOString() }];
    expect(classify('в 18', h)).toBe('hard');
  });
});
