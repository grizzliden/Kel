import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { CalendarEvent, Settings } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';
import { VoiceScreen } from './screens/Voice';
import { EventEditor } from './components/EventEditor';
import { Welcome } from './components/Welcome';
import { Icon, Logo } from './components/Icon';
import { SubHead } from './components/Ui';
import { WishesScreen } from './screens/Wishes';
import { MoreScreen, NotesScreen, LookScreen } from './screens/More';
import { RecipesView } from './components/Recipes';
import { BirthdaysView } from './components/Birthdays';
import { preStartVoice, unlockSpeech, voiceMode } from './lib/voice';
import { MfaPrompt } from './components/Mfa';
import { mfaNeeded, setMfaHandler, api, apiSWR, isSignedIn, loadConfig, setUnauthorizedHandler, signIn, type AppConfig } from './lib/api';
import { CalendarScreen } from './screens/Calendar';
import { SettingsScreen } from './screens/Settings';
import { TasksScreen } from './screens/Tasks';
import { TodayScreen } from './screens/Today';

export type Tab = 'today' | 'calendar' | 'tasks' | 'more';
export type Page = Tab | 'wishes' | 'recipes' | 'birthdays' | 'notes' | 'settings' | 'look';
type GotoTarget = Page | 'errands' | 'messages';

interface Ctx {
  ai: AiSource | null;
  reloadMe: () => Promise<unknown>;
  cfg: AppConfig;
  settings: Settings;
  setSettings: (s: Settings) => void;
  version: number;
  refresh: () => void;
  openAssistant: (opts?: { voice?: boolean }) => void;
  openEvent: (ev: Partial<CalendarEvent> & { date?: string }) => void;
  goto: (t: GotoTarget, arg?: string) => void;
  toast: (msg: string) => void;
  attention: number;
  setAttention: (n: number) => void;
}
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

export type AiSource = { anthropic: 'own' | 'server' | 'none'; openai: 'own' | 'server' | 'none' };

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

  if (cfgError) return <div className="login"><Logo /><p className="err">{cfgError}</p><button className="btn primary" onClick={() => location.reload()}>Повторить</button></div>;
  if (!cfg || authed === null) return <div className="login" aria-busy="true"><Logo /></div>;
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
    <form className="login form-stack" onSubmit={submit}>
      <Logo />
      <p className="hint">Личный вход</p>
      {cfg.authMode === 'supabase' && (
        <label className="field"><span>Email</span><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
      )}
      <label className="field"><span>Пароль</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
      {err && <p className="err">{err}</p>}
      <button className="btn primary wide" disabled={busy}>{busy ? 'Вход…' : 'Войти'}</button>
      {cfg.authMode === 'local' && <p className="sub" style={{ marginTop: 16 }}>Режим разработки: локальный пароль (APP_PASSWORD).</p>}
    </form>
  );
}

function Shell({ cfg: baseCfg }: { cfg: AppConfig }) {
  const [page, setPage] = useState<Page>('today');
  const [arg, setArg] = useState<string | undefined>();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [version, setVersion] = useState(0);
  const [voice, setVoice] = useState<null | { voice: boolean }>(null);
  const [editing, setEditing] = useState<(Partial<CalendarEvent> & { date?: string }) | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  const [attention, setAttention] = useState(0);
  const [loaded, setLoaded] = useState(false);
  // Чьими ключами работает ИИ у этого пользователя; без ключа OpenAI — распознавание Safari и голос iPhone
  const [ai, setAi] = useState<AiSource | null>(null);
  const [voiceCaps, setVoiceCaps] = useState<{ stt: boolean; tts: boolean } | null>(null);
  const cfg: AppConfig = voiceCaps ? { ...baseCfg, serverStt: voiceCaps.stt, serverTts: voiceCaps.tts } : baseCfg;

  const loadMe = useCallback(() => apiSWR<{ settings: Settings; ai?: AiSource; voice?: { stt: boolean; tts: boolean } }>('/me', (r) => { setSettings(r.settings); if (r.ai) setAi(r.ai); if (r.voice) setVoiceCaps(r.voice); setLoaded(true); }).catch(() => {}), []);
  useEffect(() => { void loadMe(); }, [loadMe]);
  useEffect(() => {
    apiSWR<{ errands: any[] }>('/errands', (r) => setAttention(r.errands.filter((e) => ['needs_confirmation', 'needs_user_action', 'slot_found'].includes(e.status)).length)).catch(() => {});
  }, [version]);

  const goto = useCallback((t: GotoTarget, a?: string) => {
    if (t === 'errands' || t === 'messages') { setPage('tasks'); setArg(`${t}:${a ?? ''}`); }
    else if (t === 'tasks' && (a === 'birthdays' || a === 'recipes')) { setPage(a); setArg(undefined); }
    else { setPage(t); setArg(a); }
    window.scrollTo(0, 0);
  }, []);

  // Ссылки из уведомлений: /?tab=errands&id=… или /?tab=calendar&date=…
  useEffect(() => {
    const open = (url: string) => {
      const q = new URL(url, location.origin).searchParams;
      const t = q.get('tab');
      const known = ['today', 'calendar', 'tasks', 'more', 'wishes', 'recipes', 'birthdays', 'notes', 'settings', 'errands', 'messages'];
      if (t && known.includes(t)) { goto(t as GotoTarget, q.get('id') ?? q.get('date') ?? undefined); setVersion((v) => v + 1); }
    };
    if (location.search.includes('tab=')) { open(location.href); history.replaceState(null, '', '/'); }
    const onMsg = (e: MessageEvent) => e.data?.type === 'open' && open(e.data.url);
    navigator.serviceWorker?.addEventListener('message', onMsg);
    return () => navigator.serviceWorker?.removeEventListener('message', onMsg);
  }, [goto]);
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
    openAssistant: (o) => setVoice({ voice: !!o?.voice }),
    openEvent: (ev) => { if (ev.id?.startsWith('p:')) return; if (ev.id?.startsWith('bday:')) goto('birthdays'); else setEditing(ev); },
    goto, toast, attention, setAttention, ai, reloadMe: loadMe,
  };
  const startVoice = () => { unlockSpeech(); preStartVoice(voiceMode(cfg.serverStt)); setVoice({ voice: true }); };
  const tab: Tab = page === 'today' || page === 'calendar' || page === 'tasks' ? page : 'more';
  const back = () => goto('more');

  return (
    <AppCtx.Provider value={ctx}>
      <main className={`app-main ${page}-view`}>
        {page === 'today' && <TodayScreen />}
        {page === 'calendar' && <CalendarScreen initialDate={arg} />}
        {page === 'tasks' && <TasksScreen key={arg ?? 'tasks'} initial={arg} />}
        {page === 'more' && <MoreScreen />}
        {page === 'wishes' && <WishesScreen onBack={back} />}
        {page === 'recipes' && <><SubHead title="Рецепты" onBack={back} /><RecipesView /></>}
        {page === 'birthdays' && <><SubHead title="Дни рождения" onBack={back} /><BirthdaysView /></>}
        {page === 'notes' && <NotesScreen onBack={back} />}
        {page === 'settings' && <SettingsScreen onBack={back} />}
        {page === 'look' && <LookScreen onBack={back} />}
      </main>
      <nav className="tabbar fixed" aria-label="Навигация">
        {([['today', 'Сегодня', 'Sun'], ['calendar', 'Календарь', 'CalendarDays'], ['voice', 'Сказать Кэлу', 'Mic'], ['tasks', 'Дела', 'SquareCheckBig'], ['more', 'Ещё', 'LayoutGrid']] as const).map(([k, label, icon]) =>
          k === 'voice'
            ? <button key={k} type="button" className="talk-btn" aria-label={`Сказать ${settings.assistant_name}у`} onClick={startVoice}><Icon name="Mic" size={28} /></button>
            : (
              <button key={k} type="button" className="tab" aria-current={tab === k ? 'page' : undefined} onClick={() => goto(k)} aria-label={label + (k === 'tasks' && attention ? `, нужен ответ: ${attention}` : '')}>
                <span className="tab-icon"><Icon name={icon} size={23} />{k === 'tasks' && attention > 0 && <b className="tiny-count">{attention}</b>}</span>
                <span>{label}</span>
              </button>
            ))}
      </nav>
      {voice && <VoiceScreen startVoice={voice.voice} onClose={() => setVoice(null)} />}
      {editing && <EventEditor initial={editing} onClose={() => setEditing(null)} />}
      {loaded && !settings.owner_name && <Welcome />}
      {toastMsg && <div className="toast" role="status"><span>{toastMsg}</span></div>}
    </AppCtx.Provider>
  );
}
