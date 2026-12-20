import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../shared/types.js';
import { ingredientLine, parseIngredient, parseRecipeText, searchRecipes, type Recipe } from '../shared/recipes.js';
import { app } from '../server/app.js';
import { handleMessage } from '../server/assistant/index.js';
import { recipeToShopping, saveRecipe } from '../server/flows/recipes.js';
import type { UserStore } from '../server/store/types.js';
import { freshStore } from './helpers.js';

let s: UserStore;
beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; delete process.env.SUPABASE_URL; process.env.APP_PASSWORD = 'p'; ({ s } = freshStore()); });
afterEach(() => vi.useRealTimers());

const TEXT = `Шакшука
2 порции
25 минут
Ингредиенты:
- Яйца — 4 шт
- 3 помидора
- 1 луковица
- 200 г болгарского перца
- соль по вкусу
Приготовление:
1. Обжарить лук и перец.
2. Добавить помидоры, тушить 10 минут.
3. Вбить яйца и готовить под крышкой.`;

describe('рецепты: разбор и пересчёт', () => {
  it('разбор текста', () => {
    const d = parseRecipeText(TEXT);
    expect(d.title).toBe('Шакшука');
    expect(d.servings).toBe(2);
    expect(d.time_min).toBe(25);
    expect(d.ingredients).toHaveLength(5);
    expect(d.ingredients[0]).toMatchObject({ name: 'Яйца', qty: 4, unit: 'шт' });
    expect(d.ingredients[3]).toMatchObject({ name: 'болгарского перца', qty: 200, unit: 'г' });
    expect(d.steps).toEqual(['Обжарить лук и перец.', 'Добавить помидоры, тушить 10 минут.', 'Вбить яйца и готовить под крышкой.']);
  });
  it('пересчёт порций и дроби', () => {
    expect(ingredientLine({ name: 'мука', qty: 1.5, unit: 'стакана' }, 1)).toBe('Мука — 1½ стакана');
    expect(ingredientLine({ name: 'Яйца', qty: 4, unit: 'шт' }, 1.5)).toBe('Яйца — 6 шт');
    expect(parseIngredient('½ ч. л. соли')).toMatchObject({ qty: 0.5, unit: 'ч. л.', name: 'соли' });
  });
  it('поиск по ингредиентам', () => {
    const list = [{ title: 'Плов', tags: ['рис'], ingredients: [{ name: 'курица', qty: null, unit: null }, { name: 'рис', qty: null, unit: null }] }, { title: 'Шакшука', tags: [], ingredients: [{ name: 'яйца', qty: null, unit: null }] }] as Pick<Recipe, 'title' | 'tags' | 'ingredients'>[];
    expect(searchRecipes(list, 'что приготовить из курицы и риса').map((r) => r.title)).toEqual(['Плов']);
  });
});

describe('рецепты в приложении', () => {
  it('список покупок с пересчётом, без «соль по вкусу»', async () => {
    const r = await saveRecipe(s, parseRecipeText(TEXT));
    const { task, count } = await recipeToShopping(s, r.id, 3);
    expect(task.title).toBe('Купить для: Шакшука (3 порц.)');
    expect(count).toBe(4);
    expect(task.checklist[0].text).toBe('Яйца — 6 шт');
  });
  it('голосом: запиши рецепт и найди', async () => {
    const r1 = await handleMessage(s, 'Запиши рецепт омлет: 3 яйца, 100 мл молока, взбить и жарить 5 минут');
    expect(r1.reply).toMatch(/Сохранил рецепт «омлет»/i);
    const r2 = await handleMessage(s, 'Что приготовить из яиц?');
    expect(r2.reply).toMatch(/омлет/i);
  });
  it('API: импорт текста без ИИ, сохранение, покупки, удаление', async () => {
    const { token } = await (await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'p' }) })).json();
    const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const { draft } = await (await app.request('/api/recipes/import', { method: 'POST', headers: h, body: JSON.stringify({ text: TEXT }) })).json();
    expect(draft.title).toBe('Шакшука');
    const { recipe } = await (await app.request('/api/recipes', { method: 'POST', headers: h, body: JSON.stringify(draft) })).json();
    const shop = await (await app.request(`/api/recipes/${recipe.id}/shopping`, { method: 'POST', headers: h, body: '{}' })).json();
    expect(shop.message).toBe('Список покупок: 4 поз.');
    expect((await (await app.request('/api/recipes?q=помидор', { headers: h })).json()).recipes).toHaveLength(1);
    // без ИИ ссылку не разобрать — понятная ошибка, без похода нашего сервера по ссылке
    const bad = await app.request('/api/recipes/import', { method: 'POST', headers: h, body: JSON.stringify({ url: 'https://example.com/r' }) });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/нужен ключ Claude/);
    await app.request(`/api/recipes/${recipe.id}`, { method: 'DELETE', headers: h });
    expect((await (await app.request('/api/recipes', { headers: h })).json()).recipes).toHaveLength(0);
    expect((await s.list<Task>('tasks')).length).toBe(0); // другой пользователь (u1) не видит чужого
  });
});
