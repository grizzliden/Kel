// Рецепты: типы, пересчёт порций, список покупок, простой разбор текста без ИИ.
export interface Ingredient { name: string; qty: number | null; unit: string | null; note?: string | null }
export interface Recipe {
  id: string;
  user_id: string;
  title: string;
  servings: number | null;
  time_min: number | null;
  ingredients: Ingredient[];
  steps: string[];
  tags: string[];
  notes: string | null;
  source_url: string | null;
  favorite: boolean;
  created_at: string;
  updated_at: string;
}
export type RecipeDraft = Pick<Recipe, 'title' | 'servings' | 'time_min' | 'ingredients' | 'steps' | 'tags' | 'notes' | 'source_url'>;

const fmtQty = (q: number) => {
  const r = Math.round(q * 100) / 100;
  const frac: Record<string, string> = { '0.25': '¼', '0.5': '½', '0.75': '¾' };
  const whole = Math.floor(r), rest = +(r - whole).toFixed(2);
  if (frac[String(rest)]) return whole ? `${whole}${frac[String(rest)]}` : frac[String(rest)];
  return String(r).replace('.', ',');
};

/** Строка ингредиента с учётом пересчёта порций. */
export function ingredientLine(i: Ingredient, factor = 1): string {
  const q = i.qty != null ? fmtQty(i.qty * factor) : '';
  const name = i.name.charAt(0).toUpperCase() + i.name.slice(1);
  return [name, [q, i.unit].filter(Boolean).join(' '), i.note ? `(${i.note})` : ''].filter(Boolean).join(' — ').replace(' — (', ' (');
}

export const scaleFactor = (r: Pick<Recipe, 'servings'>, servings?: number | null) =>
  r.servings && servings && servings > 0 ? servings / r.servings : 1;

const UNITS = ['г', 'гр', 'кг', 'мл', 'л', 'ст. л.', 'ст.л.', 'ч. л.', 'ч.л.', 'стакан', 'стакана', 'стаканов', 'шт', 'шт.', 'щепотка', 'зубчик', 'зубчика', 'зубчиков', 'пучок', 'банка', 'упаковка'];

/** Разбор строки ингредиента: «Помидоры — 2 шт», «200 г муки», «соль по вкусу». */
export function parseIngredient(line: string): Ingredient {
  const s = line.replace(/^[•\-–*]\s*/, '').replace(/^\d+[.)]\s+/, '').trim();
  const num = '(\\d+(?:[.,]\\d+)?|\\d+\\/\\d+|½|¼|¾)';
  const toNum = (x: string) => (x === '½' ? 0.5 : x === '¼' ? 0.25 : x === '¾' ? 0.75 : x.includes('/') ? +x.split('/')[0] / +x.split('/')[1] : parseFloat(x.replace(',', '.')));
  const unitRe = UNITS.map((u) => u.replace(/\./g, '\\.').replace(/ /g, '\\s?')).join('|');
  let m = s.match(new RegExp(`^(.+?)\\s*[—–:-]\\s*${num}\\s*(${unitRe})?\\.?\\s*$`, 'i'));
  if (m) return { name: m[1].trim(), qty: toNum(m[2]), unit: m[3] ?? null };
  m = s.match(new RegExp(`^${num}\\s*(${unitRe})?\\.?\\s+(.+)$`, 'i'));
  if (m) return { name: m[3].trim(), qty: toNum(m[1]), unit: m[2] ?? null };
  return { name: s, qty: null, unit: null };
}

/** Разбор рецепта из обычного текста (без ИИ): название, ингредиенты, шаги. */
export function parseRecipeText(text: string): RecipeDraft {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const title = (lines.shift() ?? 'Рецепт').replace(/^рецепт[:\s]*/i, '').slice(0, 200) || 'Рецепт';
  const ingredients: Ingredient[] = [];
  const steps: string[] = [];
  let mode: 'ing' | 'steps' | 'auto' = 'auto';
  let servings: number | null = null, time_min: number | null = null;
  for (const l of lines) {
    const low = l.toLowerCase();
    const sv = low.match(/(\d+)\s*(порц|person|serv)/); if (sv) { servings = +sv[1]; continue; }
    const tm = low.match(/^(?:время[:\s]*)?(\d+)\s*(мин|min)\S*\.?$/); if (tm && time_min == null && mode !== 'steps') { time_min = +tm[1]; continue; }
    if (/^(ингредиенты|продукты|нужно|ingredients|מצרכים)[:\s]*$/i.test(l)) { mode = 'ing'; continue; }
    if (/^(приготовление|способ приготовления|шаги|как готовить|instructions|method|אופן ההכנה|הוראות)[:\s]*$/i.test(l)) { mode = 'steps'; continue; }
    const looksIng = /^[•\-–*]/.test(l) || /\d+\s*(г|гр|кг|мл|л|шт|ст|ч\.)/i.test(l) || /по вкусу/i.test(l)
      || (/^(\d+([.,]\d+)?|½|¼|¾)\s+[а-яёa-z]/i.test(l) && l.split(/\s+/).length <= 5 && !/[.!]$/.test(l));
    if (mode === 'ing' || (mode === 'auto' && looksIng && l.length < 80)) ingredients.push(parseIngredient(l));
    else steps.push(l.replace(/^\d+[.)]\s*/, ''));
  }
  return { title, servings, time_min, ingredients, steps, tags: [], notes: null, source_url: null };
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/й/g, 'и');

/** Поиск: по названию, меткам и ингредиентам; «из курицы и риса» — рецепты, где есть все слова. */
export function searchRecipes<T extends Pick<Recipe, 'title' | 'tags' | 'ingredients'>>(list: T[], query: string): T[] {
  const words = norm(query).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !['что', 'приготовить', 'рецепт', 'рецепты', 'есть'].includes(w)).map((w) => w.slice(0, Math.max(3, w.length - 2)));
  if (!words.length) return list;
  return list
    .map((r) => {
      const hay = norm([r.title, ...r.tags, ...r.ingredients.map((i) => i.name)].join(' '));
      return { r, score: words.filter((w) => hay.includes(w)).length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.r);
}
