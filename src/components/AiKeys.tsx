// Свои ключи ИИ: Claude (команды, скриншоты, поиск) и OpenAI (распознавание речи и голос Кэла).
import { useEffect, useState } from 'react';
import { useApp } from '../App';
import { api } from '../lib/api';

type State = { canStore: boolean; anthropic: string | null; openai: string | null; using: { anthropic: Src; openai: Src } };
type Src = 'own' | 'server' | 'none';

const USING: Record<'anthropic' | 'openai', Record<Src, string>> = {
  anthropic: { own: 'свой ключ', server: 'ключ владельца', none: 'нет ключа — только простой разбор команд, без скриншотов и поиска' },
  openai: { own: 'свой ключ', server: 'ключ владельца', none: 'нет ключа — распознавание Safari и встроенный голос iPhone' },
};

export function AiKeys() {
  const { toast, reloadMe } = useApp();
  const [st, setSt] = useState<State | null>(null);
  const [anthropic, setAnthropic] = useState('');
  const [openai, setOpenai] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api<State>('/ai-keys').then(setSt).catch(() => {});
  useEffect(() => { void load(); }, []);

  async function save(body: { anthropic?: string | null; openai?: string | null }, done: string) {
    setBusy(true);
    try {
      await api('/ai-keys', { method: 'PUT', body: JSON.stringify(body) });
      setAnthropic(''); setOpenai(''); toast(done);
      await load(); await reloadMe();
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }

  if (!st) return null;
  const row = (kind: 'anthropic' | 'openai', label: string, value: string, set: (v: string) => void, ph: string) => (
    <div className="field">
      <span>{label}: <b>{USING[kind][st.using[kind]]}</b>{st[kind] && <> · <code>{st[kind]}</code></>}</span>
      <div className="quickadd">
        <input className="input" type="password" autoComplete="off" spellCheck={false} placeholder={ph} value={value} onChange={(e) => set(e.target.value.trim())} />
        <button type="button" className="btn primary" disabled={busy || !value} onClick={() => save({ [kind]: value }, 'Ключ проверен и сохранён')}>Сохранить</button>
      </div>
      {st[kind] && <button type="button" className="btn ghost" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => confirm('Удалить свой ключ?') && save({ [kind]: null }, 'Ключ удалён')}>Удалить свой ключ</button>}
    </div>
  );
  return (
    <div className="box">
      <h2>Ключи ИИ</h2>
      <p className="sub" style={{ marginTop: 0 }}>Со своим ключом ИИ работает за ваш счёт: расходы приходят на ваш аккаунт Anthropic и OpenAI. Ключ хранится на сервере зашифрованным и обратно не показывается.</p>
      {!st.canStore && <p className="err">Сохранение ключей пока выключено на сервере.</p>}
      {row('anthropic', 'Claude', anthropic, setAnthropic, 'sk-ant-…')}
      {row('openai', 'OpenAI (голос)', openai, setOpenai, 'sk-…')}
      <details>
        <summary>Где взять ключи</summary>
        <ol style={{ paddingLeft: 20 }}>
          <li>Claude: console.anthropic.com → зарегистрироваться → Billing (пополнить от $5) → API Keys → Create Key.</li>
          <li>OpenAI: platform.openai.com → Billing (пополнить от $5) → API keys → Create new secret key.</li>
          <li>В обоих кабинетах поставьте месячный лимит расходов (Limits) — так счёт точно не выйдет за рамки.</li>
        </ol>
      </details>
    </div>
  );
}
