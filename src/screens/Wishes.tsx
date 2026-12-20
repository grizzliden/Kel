// «Хочу»: фильмы, сериалы, рестораны, места, музыка — из скриншотов, голосом или вручную.
import { useEffect, useRef, useState } from 'react';
import { CATEGORY_LABEL, pickTonight, wishLinks, type Wish, type WishCategory } from '../../shared/wishes';
import { useApp } from '../App';
import { api, del, patch, post } from '../lib/api';
import { safeHref } from '../lib/safe';
import { imageToBase64 } from '../lib/voice';
import { Icon } from '../components/Icon';
import { SubHead } from '../components/Ui';
import type { WishScan } from '../../shared/types';

type Filter = 'all' | 'watch' | 'restaurant' | 'place' | 'music' | 'done';
const FILTERS: [Filter, string][] = [['all', 'Все'], ['watch', 'Смотреть'], ['restaurant', 'Есть'], ['place', 'Места'], ['music', 'Музыка'], ['done', 'Было']];
const EMOJI: Record<WishCategory, string> = { movie: '🎬', series: '📺', restaurant: '🍽', place: '📍', music: '🎵', other: '✨' };

export function WishesScreen({ onBack }: { onBack: () => void }) {
  const { version, refresh, toast } = useApp();
  const [list, setList] = useState<Wish[]>([]);
  const [f, setF] = useState<Filter>('all');
  const [progress, setProgress] = useState('');
  const [tonight, setTonight] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [cat, setCat] = useState<WishCategory>('movie');
  const fileRef = useRef<HTMLInputElement>(null);
  const [scan, setScan] = useState<{ scan: WishScan | null; perDay: number } | null>(null);
  useEffect(() => { api<{ scan: WishScan | null; perDay: number }>('/wishes/scan-status').then(setScan).catch(() => {}); }, [version]);
  async function resetScan() {
    if (!confirm('Начать разбор галереи заново? Уже добавленное останется, но скриншоты снова пройдут через ИИ.')) return;
    await post('/wishes/scan-reset', {}); refresh();
  }
  useEffect(() => { api<{ wishes: Wish[] }>('/wishes').then((r) => setList(r.wishes)).catch((e) => toast(e.message)); }, [version]);

  const shown = list.filter((w) =>
    f === 'done' ? w.status === 'done'
      : w.status === 'want' && (f === 'all' || (f === 'watch' ? w.category === 'movie' || w.category === 'series' : w.category === f)));
  const picks = tonight !== null ? pickTonight(list, { maxMinutes: tonight || null }) : [];

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    let added = 0, skipped = 0, dup = 0;
    for (let i = 0; i < files.length; i++) {
      setProgress(`Разбираю ${i + 1} из ${files.length}…`);
      try {
        const img = await imageToBase64(files[i]);
        const r = await post<any>('/wishes/screenshot', { image_base64: img.data, mime: img.mime });
        if (r.saved) added++; else if (r.duplicate) dup++; else skipped++;
      } catch (e: any) { toast(e.message); break; }
    }
    setProgress('');
    toast(`Добавлено: ${added}${dup ? ` · уже были: ${dup}` : ''}${skipped ? ` · не по теме, удалено: ${skipped}` : ''}`);
    if (fileRef.current) fileRef.current.value = '';
    refresh();
  }
  async function addManual(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const r = await post<any>('/wishes', { category: cat, title: title.trim(), subtitle: null, details: {}, notes: null });
    toast(r.saved ? 'Добавлено' : 'Уже есть в списке');
    setTitle(''); refresh();
  }

  return (
    <>
      <SubHead title="Хочу" onBack={onBack}>
        <button className="btn primary" onClick={() => fileRef.current?.click()} disabled={!!progress}><Icon name="Image" size={19} />Скриншоты</button>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => upload(e.target.files)} />
      </SubHead>
      {progress && <p className="sub">{progress}</p>}
      <p className="sub" style={{ marginTop: 0, fontSize: 14 }}>Можно выбрать сразу несколько скринов: всё, что не фильм, место или музыка, удаляется и не сохраняется.</p>

      <div className="chips" role="tablist">
        {FILTERS.map(([k, l]) => <button key={k} className={`chip ${f === k ? 'on' : ''}`} onClick={() => setF(k)}>{l}</button>)}
      </div>

      {(f === 'all' || f === 'watch') && (
        <div className="box">
          <h2>Что посмотреть вечером?</h2>
          <div className="btns" style={{ marginTop: 0 }}>
            {[[90, 'до 1,5 ч'], [130, 'до 2 ч'], [0, 'любое']].map(([m, l]) => <button key={m} className={`btn ${tonight === m ? 'primary' : ''}`} onClick={() => setTonight(m as number)}>{l}</button>)}
          </div>
          {tonight !== null && (picks.length
            ? picks.map((w) => <WishRow key={w.id} w={w} onChange={refresh} highlight />)
            : <p className="none">Подходящих фильмов и сериалов в списке нет</p>)}
        </div>
      )}

      <div className="box">
        {!shown.length && <p className="none">{f === 'done' ? 'Пока пусто' : 'Скиньте скриншот постера, ресторана, места или Shazam — или скажите Кэлу «хочу посмотреть …».'}</p>}
        {shown.map((w) => <WishRow key={w.id} w={w} onChange={refresh} />)}
      </div>

      <details className="box">
        <summary><b>Скриншоты сами, без кнопок</b></summary>
        <p className="sub">Нужен ключ из «Настройки → Siri» — тот же, что в команде «Кэл» (можно скопировать оттуда). Адрес:</p>
        <code style={{ display: 'block', fontSize: 13, overflowWrap: 'anywhere', background: 'var(--surface-2)', padding: '8px 10px', borderRadius: 10 }}>{location.origin}/api/wishes/ingest</code>
        <p><b>1. Двойной тап по задней крышке</b> — снимок экрана сразу в «Хочу»:</p>
        <ol style={{ paddingLeft: 20 }}>
          <li>«Команды» → «+» → назовите «В Хочу».</li>
          <li>Действия по порядку: «Сделать снимок экрана» → «Конвертировать изображение» (JPEG) → «Изменить размер изображения» (ширина 1600).</li>
          <li>«Получить содержимое URL»: адрес выше, метод POST, заголовок Authorization = «Bearer ключ», тело запроса — «Файл» = изображение.</li>
          <li>«Показать уведомление» с «Содержимым URL».</li>
          <li>Настройки iPhone → Универсальный доступ → Касание → Касание задней панели → Двойное касание → «В Хочу».</li>
        </ol>
        <p><b>2. Каждый вечер автоматически</b> — все скриншоты за день:</p>
        <ol style={{ paddingLeft: 20 }}>
          <li>«Команды» → «Автоматизация» → «+» → «Время суток» 21:00 → «Запускать сразу».</li>
          <li>«Найти фото»: «Скриншот» — да, «Дата снятия» — сегодня.</li>
          <li>«Повторить с каждым»: «Конвертировать» (JPEG) → «Изменить размер» (1600) → «Получить содержимое URL» как выше.</li>
        </ol>
        <p><b>3. Один раз — вся галерея</b>, от новых скриншотов к старым, пачками. Адрес для этой команды:</p>
        <code style={{ display: 'block', fontSize: 13, overflowWrap: 'anywhere', background: 'var(--surface-2)', padding: '8px 10px', borderRadius: 10 }}>{location.origin}/api/wishes/scan</code>
        <ol style={{ paddingLeft: 20 }}>
          <li>«Команды» → «+» → назовите «Хочу: вся галерея».</li>
          <li>«Получить содержимое URL»: адрес выше, метод GET, заголовок Authorization = «Bearer ключ».</li>
          <li>«Получить даты из входных данных» — из «Содержимого URL».</li>
          <li>«Найти фото»: «Скриншот» — да; «Дата снятия» — «раньше» «Даты»; сортировка по дате снятия, сначала новые; ограничение 200.</li>
          <li>«Если» «Фото» не имеет значения → «Показать уведомление» «Вся галерея разобрана» → «Остановить эту команду».</li>
          <li>«Повторить с каждым»: «Форматировать дату» (дата снятия объекта, формат ISO 8601 со временем) → «Конвертировать» (JPEG) → «Изменить размер» (ширина 800) → «Получить содержимое URL»: метод POST, заголовки Authorization и X-Taken-At = «Отформатированная дата», тело — «Файл» = изображение.</li>
          <li>Внутри повтора: «Если» «Содержимое URL» содержит «хватит» → «Остановить эту команду».</li>
          <li>Запускайте команду, пока не придёт «Вся галерея разобрана». Каждый запуск продолжает с того места, где остановился.</li>
        </ol>
        {scan?.scan && (
          <p className="sub" style={{ fontSize: 14 }}>
            Разобрано {scan.scan.seen}, добавлено {scan.scan.saved}
            {scan.scan.before && <> · дошли до {new Date(scan.scan.before).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jerusalem' })}</>}
            {' · '}<button className="btn ghost" style={{ minHeight: 0, padding: 0, display: 'inline' }} onClick={resetScan}>начать заново</button>
          </p>
        )}
        <p className="sub" style={{ fontSize: 13 }}>Не больше {scan?.perDay ?? 3000} скриншотов в сутки. Разбор одного стоит около $0,0003 (тысяча скриншотов — примерно $0,3). Уже разобранные повторно не отправляются в ИИ.</p>
        <p className="sub" style={{ fontSize: 13 }}>Всё, что не фильм, место, ресторан или музыка (переписки, банк, коды), Кэл сразу отбрасывает: картинки не сохраняются нигде. Каждый скрин всё же проходит через ИИ для проверки — если это смущает, используйте только двойной тап.</p>
      </details>

      <form className="box quickadd wrap" onSubmit={addManual}>
        <select className="input" style={{ flex: '1 1 120px' }} value={cat} onChange={(e) => setCat(e.target.value as WishCategory)}>
          {(Object.keys(CATEGORY_LABEL) as WishCategory[]).map((k) => <option key={k} value={k}>{CATEGORY_LABEL[k]}</option>)}
        </select>
        <input className="input" style={{ flex: '2 1 180px' }} placeholder="Название" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn primary">Добавить</button>
      </form>
    </>
  );
}

function WishRow({ w, onChange, highlight }: { w: Wish; onChange: () => void; highlight?: boolean }) {
  const [open, setOpen] = useState(highlight ?? false);
  const meta = [w.subtitle, w.details.duration_min && `${w.details.duration_min} мин`, w.details.where_to_watch, w.details.price].filter(Boolean).join(' · ');
  const set = async (b: Partial<Wish>) => { await patch(`/wishes/${w.id}`, b); onChange(); };
  return (
    <div className="lrow" style={{ alignItems: 'flex-start' }}>
      <div className="time" style={{ fontSize: 24, paddingTop: 8 }}>{EMOJI[w.category]}</div>
      <div className="main" role="button" onClick={() => setOpen(!open)} style={{ paddingTop: 8 }}>
        <div className="title">{w.title}{w.my_rating ? ` ${'★'.repeat(w.my_rating)}` : ''}</div>
        {meta && <div className="meta">{meta}</div>}
        {open && (
          <div onClick={(e) => e.stopPropagation()}>
            {w.details.summary_ru && <p style={{ margin: '6px 0' }}>{w.details.summary_ru}</p>}
            {w.details.address && <p className="sub" style={{ margin: '4px 0' }}>{w.details.address}</p>}
            <div className="btns">
              {wishLinks(w).map((l) => safeHref(l.url) && <a key={l.label} className="btn" href={safeHref(l.url)} target="_blank" rel="noopener noreferrer">{l.label}</a>)}
            </div>
            <div className="btns">
              {w.status === 'want'
                ? [1, 2, 3, 4, 5].map((n) => <button key={n} className="btn" aria-label={`Было, оценка ${n}`} onClick={() => set({ status: 'done', my_rating: n })}>{'★'.repeat(n)}</button>).slice(0, 5)
                : <button className="btn" onClick={() => set({ status: 'want', my_rating: null })}>Вернуть в «хочу»</button>}
              <button className="btn danger" onClick={async () => { if (confirm('Удалить?')) { await del(`/wishes/${w.id}`); onChange(); } }}>Удалить</button>
            </div>
            {w.status === 'want' && <p className="sub" style={{ fontSize: 13 }}>Звёзды — «было» с оценкой.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
