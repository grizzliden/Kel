// Двухфакторный вход: ввод кода при входе и подключение в настройках.
import { useEffect, useState } from 'react';
import { useApp } from '../App';
import { mfaEnroll, mfaFactors, mfaSupported, mfaUnenroll, mfaVerify, signOut } from '../lib/api';

export function MfaPrompt({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await mfaVerify(code); onDone(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="login" onSubmit={submit}>
      <h1>Кэл</h1>
      <p className="sub">Введите 6-значный код из приложения-аутентификатора.</p>
      <label className="field"><span>Код</span>
        <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
      </label>
      {err && <p className="err">{err}</p>}
      <button className="btn primary block" disabled={busy || code.length !== 6}>Подтвердить</button>
      <button type="button" className="btn block" style={{ marginTop: 8 }} onClick={() => signOut()}>Выйти</button>
    </form>
  );
}

export function MfaSettings() {
  const { toast } = useApp();
  const [factors, setFactors] = useState<{ id: string }[] | null>(null);
  const [enroll, setEnroll] = useState<null | { factorId: string; qr: string; secret: string }>(null);
  const [code, setCode] = useState('');
  const load = () => mfaFactors().then(setFactors).catch(() => setFactors([]));
  useEffect(() => { if (mfaSupported()) load(); }, []);
  if (!mfaSupported()) return null;
  const on = !!factors?.length;
  return (
    <div className="card">
      <h2>Двухфакторный вход</h2>
      <p className="sub" style={{ margin: '0 0 8px' }}>
        {on ? 'Включён: при входе нужен код из приложения-аутентификатора.' : 'Защита на случай, если пароль узнают: при входе понадобится ещё код из приложения «Пароли» (iOS 18), Google Authenticator или 1Password.'}
      </p>
      {!on && !enroll && <button className="btn primary" onClick={async () => { try { setEnroll(await mfaEnroll()); } catch (e: any) { toast(e.message); } }}>Включить</button>}
      {enroll && (
        <>
          <p>1. Отсканируйте QR-код камерой iPhone (откроется «Пароли») или приложением-аутентификатором:</p>
          <img src={enroll.qr} alt="QR-код для аутентификатора" style={{ width: 200, height: 200, background: '#fff', borderRadius: 12, padding: 8 }} />
          <p className="sub" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>Или введите ключ вручную: <code>{enroll.secret}</code></p>
          <p>2. Введите код, который покажет приложение:</p>
          <div className="quickadd">
            <input className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            <button className="btn primary" disabled={code.length !== 6} onClick={async () => { try { await mfaVerify(code, enroll.factorId); setEnroll(null); setCode(''); toast('Двухфакторный вход включён'); load(); } catch (e: any) { toast(e.message); } }}>Готово</button>
          </div>
        </>
      )}
      {on && <button className="btn danger" onClick={async () => { if (confirm('Отключить двухфакторный вход?')) { try { for (const f of factors!) await mfaUnenroll(f.id); toast('Отключено'); load(); } catch (e: any) { toast(e.message); } } }}>Отключить</button>}
    </div>
  );
}
