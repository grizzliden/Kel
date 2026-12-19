import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { CalendarEvent, Settings } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import { AssistantSheet } from './components/AssistantSheet';
import { EventEditor } from './components/EventEditor';
import { Welcome } from './components/Welcome';
import { IconCal, IconErrands, IconMic, IconStar, IconTasks, IconToday } from './components/Icons';
import { WishesScreen } from './screens/Wishes';
import { preStartVoice, unlockSpeech, voiceMode } from './lib/voice';
import { MfaPrompt } from './components/Mfa';
import { mfaNeeded, setMfaHandler, api, isSignedIn, loadConfig, setUnauthorizedHandler, signIn, type AppConfig } from './lib/api';
import { CalendarScreen } from './screens/Calendar';
import { ErrandsScreen } from './screens/Errands';
import { SettingsScreen } from './screens/Settings';
import { TasksScreen } from './screens/Tasks';
import { TodayScreen } from './screens/Today';

type Tab = 'today' | 'calendar' | 'tasks' | 'wishes' | 'errands' | 'settings';

interface Ctx {
  cfg: AppConfig;
  settings: Settings;
  setSettings: (s: Settings) => void;
  version: number;
  refresh: () => void;
  openAssistant: (opts?: { voice?: boolean }) => void;
  openEvent: (ev: Partial<CalendarEvent> & { date?: string }) => void;
  goto: (t: Tab, arg?: string) => void;
  toast: (msg: string) => void;
  attention: number;
  setAttention: (n: number) => void;
}
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

export function App() {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [cfgError, setCfgError] = useState('');
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [mfa, setMfa] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => { setAuthed(false); setMfa(false); });
    setMfaHandler(() => setMfa(true));
    loadConfig().then(async (c) => { setCfg(c); const ok = await isSignedIn(); if (ok && (await mfaNeeded())) setMfa(true); setAuthed(ok); }).catch((e) => setCfgError(e.message));
  }, []);

  if (cfgError) return <div className="login"><h1>Кэл</h1><p className="err">{cfgError}</p><button className="btn" onClick={() => location.reload()}>Повторить</button></div>;
  if (!cfg || authed === null) return <div className="login"><p className="sub">Загрузка…</p></div>;
  if (!authed) return <Login cfg={cfg} onDone={async () => { if (await mfaNeeded()) setMfa(true); setAuthed(true); }} />;
  if (mfa) return <MfaPrompt onDone={() => setMfa(false)} />;
  return <Shell cfg={cfg} />;
}

function Login({ cfg, onDone }: { cfg: AppConfig; onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await signIn({ email, password }); onDone(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="login" onSubmit={submit}>
      <h1>Кэл</h1>
      <p className="sub">Личный вход</p>
      {cfg.authMode === 'supabase' && (
        <label className="field"><span>Email</span><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
      )}
      <label className="field"><span>Пароль</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
      {err && <p className="err">{err}</p>}
      <button className="btn primary block" disabled={busy}>{busy ? 'Вход…' : 'Войти'}</button>
      {cfg.authMode === 'local' && <p className="sub" style={{ marginTop: 16 }}>Режим разработки: локальный пароль (APP_PASSWORD).</p>}
    </form>
  );
}

function Shell({ cfg }: { cfg: AppConfig }) {
  const [tab, setTab] = useState<Tab>('today');
  const [tabArg, setTabArg] = useState<string | undefined>();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [version, setVersion] = useState(0);
  const [assistant, setAssistant] = useState<null | { voice?: boolean }>(null);
  const [editing, setEditing] = useState<(Partial<CalendarEvent> & { date?: string }) | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  const [attention, setAttention] = useState(0);

  const [loaded, setLoaded] = useState(false);
  useEffect(() => { api<{ settings: Settings }>('/me').then((r) => { setSettings(r.settings); setLoaded(true); }).catch(() => {}); }, []);
  useEffect(() => {
    api<{ errands: any[] }>('/errands').then((r) => setAttention(r.errands.filter((e) => ['needs_confirmation', 'needs_user_action', 'slot_found'].includes(e.status)).length)).catch(() => {});
  }, [version]);
  // Ссылки из уведомлений: /?tab=errands&id=… или /?tab=calendar&date=…
  useEffect(() => {
    const open = (url: string) => {
      const q = new URL(url, location.origin).searchParams;
      const t = q.get('tab') as Tab | null;
      if (t && ['today', 'calendar', 'tasks', 'wishes', 'errands', 'settings'].includes(t)) {
        setTab(t); setTabArg(q.get('id') ?? q.get('date') ?? undefined); setVersion((v) => v + 1);
      }
    };
    if (location.search.includes('tab=')) { open(location.href); history.replaceState(null, '', '/'); }
    const onMsg = (e: MessageEvent) => e.data?.type === 'open' && open(e.data.url);
    navigator.serviceWorker?.addEventListener('message', onMsg);
    return () => navigator.serviceWorker?.removeEventListener('message', onMsg);
  }, []);
  // обновлять данные при возвращении в приложение и раз в минуту
  useEffect(() => {
    const bump = () => document.visibilityState === 'visible' && setVersion((v) => v + 1);
    document.addEventListener('visibilitychange', bump);
    const id = setInterval(bump, 60000);
    return () => { document.removeEventListener('visibilitychange', bump); clearInterval(id); };
  }, []);

  const toast = useCallback((m: string) => { setToastMsg(m); setTimeout(() => setToastMsg(''), 3200); }, []);
  const ctx: Ctx = {
    cfg, settings, setSettings, version, refresh: () => setVersion((v) => v + 1),
    openAssistant: (o) => setAssistant(o ?? {}),
    openEvent: (ev) => { if (ev.id?.startsWith('p:')) return; if (ev.id?.startsWith('bday:')) { setTab('tasks'); setTabArg('birthdays'); } else setEditing(ev); },
    goto: (t, arg) => { setTab(t); setTabArg(arg); window.scrollTo(0, 0); }, toast, attention, setAttention,
  };

  return (
    <AppCtx.Provider value={ctx}>
      <main className="app">
        {tab === 'today' && <TodayScreen />}
        {tab === 'calendar' && <CalendarScreen initialDate={tabArg} />}
        {tab === 'tasks' && <TasksScreen key={tabArg ?? 'tasks'} initial={tabArg} />}
        {tab === 'wishes' && <WishesScreen />}
        {tab === 'errands' && <ErrandsScreen focusId={tabArg} />}
        {tab === 'settings' && <SettingsScreen />}
      </main>
      <button className="mic-fab" aria-label="Сказать помощнику" onClick={() => { unlockSpeech(); preStartVoice(voiceMode(cfg.serverStt)); setAssistant({ voice: true }); }}><IconMic /></button>
      <div className="tabbar">
        <nav>
          {([['today', 'Сегодня', IconToday], ['calendar', 'Календарь', IconCal], ['tasks', 'Задачи', IconTasks], ['wishes', 'Хочу', IconStar], ['errands', 'Поручения', IconErrands]] as const).map(([k, label, Icon]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => ctx.goto(k)} aria-label={label}>
              <Icon /><span>{label}</span>
              {k === 'errands' && attention > 0 && <span className="badge">{attention}</span>}
            </button>
          ))}
        </nav>
      </div>
      {assistant && <AssistantSheet startVoice={!!assistant.voice} onClose={() => setAssistant(null)} />}
      {editing && <EventEditor initial={editing} onClose={() => setEditing(null)} />}
      {loaded && !settings.owner_name && <Welcome />}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </AppCtx.Provider>
  );
}
