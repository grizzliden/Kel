// Рецепты: список, добавление (текст/ссылка/фото), карточка, порции, покупки, режим готовки.
import { useEffect, useRef, useState } from 'react';
import { ingredientLine, scaleFactor, type Recipe, type RecipeDraft } from '../../shared/recipes';
import { useApp } from '../App';
import { api, del, patch, post } from '../lib/api';
import { safeHref } from '../lib/safe';
import { imageToBase64 } from '../lib/voice';
import { Sheet } from './Sheet';

export function RecipesView() {
  const { version, refresh, toast } = useApp();
  const [list, setList] = useState<Recipe[]>([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Recipe | null>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => api<{ recipes: Recipe[] }>(`/recipes${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`).then((r) => setList(r.recipes)).catch((e) => toast(e.message)), 200);
    return () => clearTimeout(t);
  }, [q, version]);
  const sorted = [...list].sort((a, b) => Number(b.favorite) - Number(a.favorite));
  return (
    <>
      <div className="quickadd" style={{ marginBottom: 8 }}>
        <input className="input" placeholder="Поиск: курица, суп, быстро…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск рецептов" />
        <button className="btn primary" onClick={() => setAdding(true)}>+ Рецепт</button>
      </div>
      <div className="card">
        {!sorted.length && <p className="empty">{q ? 'Ничего не нашлось' : 'Рецептов пока нет. Можно надиктовать: «Запиши рецепт…», вставить текст, ссылку или скинуть фото.'}</p>}
        {sorted.map((r) => (
          <div key={r.id} className="row tap" role="button" onClick={() => setOpen(r)}>
            <div className="time" style={{ fontSize: 22 }}>{r.favorite ? '⭐' : '🍳'}</div>
            <div className="main">
              <div className="title">{r.title}</div>
              <div className="meta">{[r.time_min && `${r.time_min} мин`, r.servings && `${r.servings} порц.`, ...r.tags].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
        ))}
      </div>
      {adding && <AddRecipe onClose={() => setAdding(false)} onSaved={(r) => { setAdding(false); refresh(); setOpen(r); }} />}
      {open && <RecipeSheet recipe={open} onClose={() => setOpen(null)} onChanged={() => refresh()} />}
    </>
  );
}

export function AddRecipe({ onClose, onSaved, initial }: { onClose: () => void; onSaved: (r: Recipe) => void; initial?: RecipeDraft }) {
  const { toast } = useApp();
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<RecipeDraft | null>(initial ?? null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    try { setDraft((await post<{ draft: RecipeDraft }>('/recipes/import', body)).draft); } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  const fromText = () => {
    const t = text.trim();
    if (!t) return;
    if (/^https?:\/\/\S+$/i.test(t)) return run({ url: t });
    return run({ text: t });
  };
  const save = async () => {
    if (!draft) return;
    try { onSaved((await post<{ recipe: Recipe }>('/recipes', draft)).recipe); } catch (e: any) { toast(e.message); }
  };
  return (
    <Sheet title="Новый рецепт" onClose={onClose}>
      {!draft ? (
        <>
          <textarea className="input" rows={8} placeholder={'Вставьте текст рецепта или ссылку на сайт.\n\nНапример:\nШакшука\n4 яйца\n3 помидора\n…'} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="btns">
            <button className="btn primary" disabled={busy || !text.trim()} onClick={fromText}>{busy ? 'Разбираю…' : 'Разобрать'}</button>
            <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>📷 Фото или скриншот</button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const img = await imageToBase64(f); run({ image_base64: img.data, mime: img.mime }); } }} />
          </div>
        </>
      ) : (
        <>
          <label className="field"><span>Название</span><input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
          <div className="grid2">
            <label className="field"><span>Порций</span><input type="number" inputMode="numeric" value={draft.servings ?? ''} onChange={(e) => setDraft({ ...draft, servings: e.target.value ? Number(e.target.value) : null })} /></label>
            <label className="field"><span>Время, мин</span><input type="number" inputMode="numeric" value={draft.time_min ?? ''} onChange={(e) => setDraft({ ...draft, time_min: e.target.value ? Number(e.target.value) : null })} /></label>
          </div>
          <h2 className="section-title">Ингредиенты ({draft.ingredients.length})</h2>
          <ul className="checklist">{draft.ingredients.map((i, k) => <li key={k}>• {ingredientLine(i)}</li>)}</ul>
          <h2 className="section-title">Шаги ({draft.steps.length})</h2>
          <ol style={{ paddingLeft: 20 }}>{draft.steps.map((s, k) => <li key={k} style={{ marginBottom: 6 }}>{s}</li>)}</ol>
          <div className="btns">
            <button className="btn primary" onClick={save}>Сохранить</button>
            <button className="btn" onClick={() => setDraft(null)}>Заново</button>
          </div>
        </>
      )}
    </Sheet>
  );
}

function RecipeSheet({ recipe, onClose, onChanged }: { recipe: Recipe; onClose: () => void; onChanged: () => void }) {
  const { toast } = useApp();
  const [r, setR] = useState(recipe);
  const [servings, setServings] = useState<number | null>(recipe.servings);
  const [cooking, setCooking] = useState(false);
  const f = scaleFactor(r, servings);
  const toggleFav = async () => { const u = await patch<{ recipe: Recipe }>(`/recipes/${r.id}`, { favorite: !r.favorite }); setR(u.recipe); onChanged(); };
  if (cooking) return <CookingMode recipe={r} factor={f} onClose={() => setCooking(false)} />;
  return (
    <Sheet title={r.title} onClose={onClose}>
      <p className="sub" style={{ marginTop: 0 }}>{[r.time_min && `⏱ ${r.time_min} мин`, ...r.tags].filter(Boolean).join(' · ')}</p>
      {r.servings && (
        <div className="row" style={{ borderTop: 'none' }}>
          <span className="main">Порций</span>
          <button className="icon-btn" aria-label="Меньше" onClick={() => setServings(Math.max(1, (servings ?? 1) - 1))}>−</button>
          <b className="tnum" style={{ minWidth: 28, textAlign: 'center' }}>{servings}</b>
          <button className="icon-btn" aria-label="Больше" onClick={() => setServings((servings ?? 1) + 1)}>+</button>
        </div>
      )}
      <h2 className="section-title">Ингредиенты</h2>
      <ul className="checklist">{r.ingredients.map((i, k) => <li key={k}>• {ingredientLine(i, f)}</li>)}</ul>
      <h2 className="section-title">Приготовление</h2>
      <ol style={{ paddingLeft: 20 }}>{r.steps.map((s, k) => <li key={k} style={{ marginBottom: 8 }}>{s}</li>)}</ol>
      {r.notes && <p className="sub" style={{ whiteSpace: 'pre-wrap' }}>{r.notes}</p>}
      {safeHref(r.source_url) && <p><a href={safeHref(r.source_url)} target="_blank" rel="noopener noreferrer">Источник</a></p>}
      <div className="btns">
        <button className="btn primary" onClick={() => setCooking(true)}>👩‍🍳 Готовить</button>
        <button className="btn" onClick={async () => { try { toast((await post<{ message: string }>(`/recipes/${r.id}/shopping`, { servings })).message); onChanged(); } catch (e: any) { toast(e.message); } }}>🛒 В список покупок</button>
        <button className="btn" onClick={toggleFav}>{r.favorite ? '★ В избранном' : '☆ В избранное'}</button>
        <button className="btn danger" onClick={async () => { if (confirm('Удалить рецепт?')) { await del(`/recipes/${r.id}`); onChanged(); onClose(); } }}>Удалить</button>
      </div>
    </Sheet>
  );
}

/** Режим готовки: крупный шаг, экран не гаснет (Wake Lock, где поддерживается). */
function CookingMode({ recipe, factor, onClose }: { recipe: Recipe; factor: number; onClose: () => void }) {
  const [i, setI] = useState(-1); // -1 — ингредиенты
  useEffect(() => {
    let lock: any = null;
    (navigator as any).wakeLock?.request('screen').then((l: any) => { lock = l; }).catch(() => {});
    return () => { lock?.release?.().catch?.(() => {}); };
  }, []);
  const last = recipe.steps.length - 1;
  return (
    <Sheet title={recipe.title} onClose={onClose}>
      <div style={{ minHeight: '45dvh', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        {i < 0 ? (
          <>
            <h2 className="section-title">Подготовьте</h2>
            <ul className="checklist" style={{ fontSize: 20 }}>{recipe.ingredients.map((x, k) => <li key={k}>• {ingredientLine(x, factor)}</li>)}</ul>
          </>
        ) : (
          <>
            <div className="sub">Шаг {i + 1} из {recipe.steps.length}</div>
            <p style={{ fontSize: 26, lineHeight: 1.35, margin: '8px 0' }}>{recipe.steps[i]}</p>
          </>
        )}
      </div>
      <div className="btns">
        <button className="btn" disabled={i < 0} onClick={() => setI(i - 1)}>← Назад</button>
        {i < last ? <button className="btn primary" onClick={() => setI(i + 1)}>{i < 0 ? 'Начать' : 'Дальше →'}</button> : <button className="btn primary" onClick={onClose}>Готово 🎉</button>}
      </div>
    </Sheet>
  );
}
