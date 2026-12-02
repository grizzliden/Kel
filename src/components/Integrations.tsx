// Siri (через «Команды») и подписка на календарь iPhone.
import { useEffect, useState } from 'react';
import { useApp } from '../App';
import { api, del, post } from '../lib/api';

interface Tok { id: string; scope: 'assistant' | 'ical'; prefix: string; created_at: string; last_used_at: string | null }
interface Issued { token: string; siri_url: string; ical_url: string; webcal_url: string }

function Copy({ text, label }: { text: string; label: string }) {
  const { toast } = useApp();
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '6px 0' }}>
      <code style={{ flex: 1, fontSize: 13, overflowWrap: 'anywhere', background: 'var(--surface-2)', padding: '8px 10px', borderRadius: 10 }}>{text}</code>
      <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(text); toast(`${label}: скопировано`); } catch { toast('Не удалось скопировать — выделите вручную'); } }}>Копировать</button>
    </div>
  );
}

export function SiriAndCalendar() {
  const { settings, toast } = useApp();
  const [tokens, setTokens] = useState<Tok[]>([]);
  const [siri, setSiri] = useState<Issued | null>(null);
  const [cal, setCal] = useState<Issued | null>(null);
  const load = () => api<{ tokens: Tok[] }>('/tokens').then((r) => setTokens(r.tokens)).catch(() => {});
  useEffect(() => { load(); }, []);
  const has = (s: Tok['scope']) => tokens.find((t) => t.scope === s);
  const issue = async (scope: Tok['scope']) => {
    if (has(scope) && !confirm('Создать новый ключ? Старый перестанет работать.')) return;
    try {
      const r = await post<Issued>('/tokens', { scope });
      scope === 'assistant' ? setSiri(r) : setCal(r);
      load();
    } catch (e: any) { toast(e.message); }
  };
  const revoke = async (t: Tok) => { if (confirm('Отключить?')) { await del(`/tokens/${t.id}`); load(); setSiri(null); setCal(null); } };
  const name = settings.assistant_name || 'Кэл';

  return (
    <>
      <div className="card">
        <h2>Siri</h2>
        <p className="sub" style={{ margin: '0 0 8px' }}>
          «Привет, Siri, {name}» — и говорите команду. Работает и на Apple Watch. Настраивается один раз в приложении «Команды».
        </p>
        {has('assistant') && !siri && <p className="sub">Ключ создан{has('assistant')!.last_used_at ? ', уже использовался' : ''}.</p>}
        <div className="btns">
          <button className="btn primary" onClick={() => issue('assistant')}>{has('assistant') ? 'Новый ключ для Siri' : 'Подключить Siri'}</button>
          {has('assistant') && <button className="btn danger" onClick={() => revoke(has('assistant')!)}>Отключить</button>}
        </div>
        {siri && (
          <div style={{ marginTop: 10 }}>
            <p className="sub">Ключ показывается один раз — скопируйте его в команду.</p>
            <ol style={{ paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <li>Откройте «Команды» → <b>+</b> → назовите команду <b>«{name}»</b>.</li>
              <li>Добавьте действие <b>«Диктовать текст»</b>: язык — русский, «Остановить прослушивание» — после паузы.</li>
              <li>Добавьте <b>«Получить содержимое URL»</b>. URL:<Copy text={siri.siri_url} label="Адрес" />
                Нажмите «Показать больше»: метод <b>POST</b>; заголовок <b>Authorization</b> со значением:
                <Copy text={`Bearer ${siri.token}`} label="Ключ" />
                Текст запроса — <b>JSON</b>, поле <b>text</b> (текст) = «Продиктованный текст».</li>
              <li>Добавьте <b>«Произнести текст»</b> и выберите «Содержимое URL».</li>
              <li>Готово: «Привет, Siri, {name}». Для часов — в настройках команды включите «Показывать на Apple Watch».</li>
            </ol>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Календарь iPhone</h2>
        <p className="sub" style={{ margin: '0 0 8px' }}>
          События и сроки задач появятся в обычном «Календаре», в виджетах и на часах. Только просмотр: менять — здесь или голосом.
        </p>
        <div className="btns">
          <button className="btn primary" onClick={() => issue('ical')}>{has('ical') ? 'Новая ссылка' : 'Подключить календарь'}</button>
          {has('ical') && <button className="btn danger" onClick={() => revoke(has('ical')!)}>Отключить</button>}
        </div>
        {cal && (
          <div style={{ marginTop: 10 }}>
            <a className="btn primary block" href={cal.webcal_url}>Добавить в Календарь iPhone</a>
            <p className="sub" style={{ fontSize: 13 }}>Если кнопка не сработала: Настройки iPhone → Календарь → Учётные записи → Новая → Другое → «Подписной календарь» и вставьте ссылку:</p>
            <Copy text={cal.ical_url} label="Ссылка" />
            <p className="sub" style={{ fontSize: 13 }}>iPhone обновляет подписку сам, обычно раз в 15–60 минут. Ссылка секретная — не пересылайте её.</p>
          </div>
        )}
      </div>
    </>
  );
}
