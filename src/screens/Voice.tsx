// Голосовой экран Кэла (дизайн 2.0): сфера, «Слушаю…», волна, клавиатура / стоп / готово.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AssistantReply, ChatMessage } from '../../shared/types';
import type { RecipeDraft } from '../../shared/recipes';
import { useApp } from '../App';
import { Icon, Logo } from '../components/Icon';
import { AddRecipe } from '../components/Recipes';
import { Sheet } from '../components/Sheet';
import { IconBtn } from '../components/Ui';
import { api, post } from '../lib/api';
import { runOrb } from '../lib/orb';
import { ACCENTS } from '../lib/theme';
import { useLook } from './More';
import { fileToBase64, imageToBase64, speakReply, startBrowserRecognition, startServerRecording, stopSpeaking, takePreStarted, unlockSpeech, voiceMode, type Recorder } from '../lib/voice';

interface Msg { role: 'user' | 'assistant'; content: string; actions?: AssistantReply['actions']; engine?: string; model?: string }
type Shot = { id: string; extracted: any; error: string | null; recipe?: RecipeDraft | null };

const modelLabel = (m?: string) => (m ? (/haiku/.test(m) ? 'Haiku' : /sonnet/.test(m) ? 'Sonnet' : /opus/.test(m) ? 'Opus' : /fable/.test(m) ? 'Fable' : m) : '');

function waveBars() {
  return Array.from({ length: 41 }, (_, i) => {
    const u = i / 40;
    const h = (3 + Math.pow(Math.sin(Math.PI * u), 1.3) * (10 + 31 * (.5 + .5 * Math.sin(1.78 * i + 3 * Math.cos(.45 * i)))) * (.8 + .24 * Math.cos(i * 2.72)));
    return { ['--amp' as any]: `${h.toFixed(1)}px`, ['--lag' as any]: `${(-Math.sin(i * 3 + 1.1) * .6 - .8).toFixed(2)}s`, ['--dur' as any]: `${(.84 + .16 * Math.cos(.97 * i)).toFixed(2)}s`, opacity: +(.42 + .58 * Math.sin(Math.PI * u)).toFixed(2) };
  });
}

export function VoiceScreen({ onClose, startVoice }: { onClose: () => void; startVoice: boolean }) {
  const { cfg, settings, refresh, toast, goto } = useApp();
  const look = useLook();
  const mode = voiceMode(cfg.serverStt);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [typing, setTyping] = useState(!startVoice || mode === 'none');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [partial, setPartial] = useState('');
  const [said, setSaid] = useState('');
  const [reply, setReply] = useState<Msg | null>(null);
  const [history, setHistory] = useState(false);
  const [shot, setShot] = useState<Shot | null>(null);
  const [recipeDraft, setRecipeDraft] = useState<RecipeDraft | null>(null);
  const rec = useRef<Recorder | null>(null);
  const preRef = useRef<ReturnType<typeof takePreStarted> | undefined>(undefined);
  const fileRef = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stopRef = useRef<() => void>(() => {});
  stopRef.current = () => { void stopRec(); };
  const bars = useMemo(waveBars, []);
  const engine = cfg.integrations.find((i) => i.key === 'assistant');
  const palette = ACCENTS.find((a) => a.key === look.accent)?.orb ?? ACCENTS[0].orb;

  // сфера движется, пока слушаем или думаем; громкость голоса делает её «дыхание» сильнее
  useEffect(() => {
    if (!canvas.current) return;
    return runOrb(canvas.current, palette, { still: !(recording || busy), level: () => rec.current?.level?.() ?? (busy ? .15 : 0) });
  }, [recording, busy, palette.join(), typing]);

  useEffect(() => {
    api<{ messages: ChatMessage[] }>('/assistant/history')
      .then((r) => setMsgs(r.messages.map((m) => ({ role: m.role, content: m.content, actions: m.meta?.actions, engine: m.meta?.engine, model: m.meta?.model }))))
      .catch(() => {});
    if (startVoice && mode !== 'none') {
      if (preRef.current === undefined) preRef.current = takePreStarted();
      const pre = preRef.current;
      if (pre) {
        pre.hooks.partial = setPartial;
        pre.hooks.autoEnd = () => stopRef.current();
        pre.rec.then((r) => { rec.current = r; setRecording(true); }).catch(micError);
      }
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', esc);
    document.body.style.overflow = 'hidden';
    return () => { rec.current?.cancel(); window.removeEventListener('keydown', esc); document.body.style.overflow = ''; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function close() { rec.current?.cancel(); rec.current = null; stopSpeaking(); onClose(); }
  function micError(e: any) {
    setRecording(false);
    toast(e?.name === 'NotAllowedError' ? 'Разрешите доступ к микрофону: Настройки → Safari → Микрофон' : `Микрофон: ${e?.message ?? e}`);
  }

  async function send(t: string, fromVoice = false) {
    const clean = t.trim();
    if (!clean || busy) return;
    setMsgs((m) => [...m, { role: 'user', content: clean }]);
    setSaid(clean); setText(''); setPartial(''); setReply(null); setBusy(true);
    try {
      const r = await post<AssistantReply>('/assistant', { text: clean });
      const m: Msg = { role: 'assistant', content: r.reply, actions: r.actions, engine: r.engine, model: r.model };
      setMsgs((x) => [...x, m]); setReply(m);
      if (fromVoice && settings.speak_replies) void speakReply(r.reply, { server: cfg.serverTts, voice: settings.tts_voice });
      if (r.actions.length) refresh();
    } catch (e: any) {
      const m: Msg = { role: 'assistant', content: `Ошибка: ${e.message}` };
      setMsgs((x) => [...x, m]); setReply(m);
    } finally { setBusy(false); }
  }

  async function startRec() {
    try {
      unlockSpeech(); stopSpeaking(); setReply(null); setSaid(''); setTyping(false);
      rec.current = mode === 'server' ? await startServerRecording(() => stopRef.current()) : startBrowserRecognition(setPartial, () => stopRef.current());
      setRecording(true);
    } catch (e: any) { micError(e); }
  }
  async function stopRec() {
    unlockSpeech();
    const r = rec.current;
    rec.current = null;
    setRecording(false);
    if (!r) return;
    setBusy(true);
    try {
      const t = await r.stop();
      setBusy(false);
      if (t) await send(t, true);
      else { setSaid(''); toast('Не расслышал — попробуйте ещё раз'); }
    } catch (e: any) { setBusy(false); toast(`Распознавание: ${e.message}`); }
  }
  function toKeyboard() {
    if (rec.current) { rec.current.cancel(); rec.current = null; setRecording(false); }
    setTyping(true);
  }

  async function onImage(f: File | undefined) {
    if (!f) return;
    setBusy(true); setReply(null); setSaid('Разбираю файл…');
    try {
      const img = f.type === 'application/pdf' ? await fileToBase64(f) : await imageToBase64(f);
      if (img.data.length > 5_700_000) { toast('Файл слишком большой (до ~4 МБ)'); return; }
      const r = await post<{ attachment_id: string; extracted: any; error: string | null; recipe?: RecipeDraft | null; wish?: any }>('/screenshots', { image_base64: img.data, mime: img.mime });
      setSaid('');
      if (r.wish) { const m: Msg = { role: 'assistant', content: r.wish.saved ? `Добавил в «Хочу»: ${r.wish.saved.title}${r.wish.saved.subtitle ? ` (${r.wish.saved.subtitle})` : ''}.` : `Уже есть в «Хочу»: ${r.wish.duplicate.title}.` }; setMsgs((x) => [...x, m]); setReply(m); refresh(); return; }
      setShot({ id: r.attachment_id, extracted: r.extracted, error: r.error, recipe: r.recipe });
    } catch (e: any) { toast(e.message); setSaid(''); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }
  async function applyShot(as: 'event' | 'task' | 'shifts') {
    if (!shot) return;
    try {
      const r = await post<{ message: string }>(`/screenshots/${shot.id}/apply`, { as });
      const m: Msg = { role: 'assistant', content: r.message };
      setMsgs((x) => [...x, m]); setReply(m); setShot(null); refresh();
    } catch (e: any) { toast(e.message); }
  }

  const heading = recording ? 'Слушаю…' : busy ? 'Думаю…' : reply ? settings.assistant_name : typing ? 'Что запомнить?' : mode === 'none' ? 'Напишите Кэлу' : 'Нажмите и говорите';
  const calm = typing || !!reply;

  return (
    <div className="phone-page voice" role="dialog" aria-modal="true" aria-label={`Сказать ${settings.assistant_name}у`}>
      <div className="voice-view">
        <div className="voice-top between">
          <IconBtn name="History" label="История запросов" cls="voice-icon" onClick={() => setHistory(true)} />
          <Logo label={settings.assistant_name} small />
          <IconBtn name="X" label="Закрыть" cls="voice-icon" size={23} onClick={close} />
        </div>
        <div className={`voice-layout ${calm ? 'transcribing' : ''}`}>
          <div className="orb-place"><canvas ref={canvas} data-wave aria-hidden="true" /></div>
          <div className="transcript" aria-live="polite">
            <h2>{heading}</h2>
            {!reply && (recording || said || partial) && <p className="said"><span>{partial || said || <em>Говорите — нажмите стоп, когда закончите</em>}{recording && <i aria-hidden="true" />}</span></p>}
            {!reply && !recording && !said && !typing && mode !== 'none' && <p className="said"><em>Например: «Напомни завтра в девять утра позвонить в клинику»</em></p>}
            {engine?.mode !== 'live' && !reply && <p className="hint smalltext" style={{ marginTop: 8 }}>Тестовый режим: {engine?.note}</p>}
          </div>
          {reply && (
            <div className="reply">
              {reply.content}
              {!!reply.actions?.length && (
                <div className="acts">
                  {reply.actions.map((a, j) => (
                    <button key={j} type="button" onClick={() => { if (a.type.startsWith('errand')) { close(); goto('errands', a.id); } }}><Icon name="Check" size={16} />{a.label}</button>
                  ))}
                </div>
              )}
              {reply.model && <div className="model">{modelLabel(reply.model)}</div>}
            </div>
          )}
          {recording && <div className="listening-wave" aria-hidden="true">{bars.map((st, i) => <i key={i} style={st} />)}</div>}
          {typing ? (
            <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
              <button type="button" className="is-circ voice-side soft-btn" style={{ ['--box' as any]: '52px' }} aria-label="Скриншот, письмо или счёт" onClick={() => fileRef.current?.click()}><Icon name="Image" size={23} /></button>
              <textarea rows={1} autoFocus placeholder={`Написать ${settings.assistant_name}у…`} value={text} onChange={(e) => setText(e.target.value)} aria-label="Текст команды"
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text); } }} />
              {text.trim() || mode === 'none'
                ? <button className="is-circ send" disabled={!text.trim() || busy} aria-label="Отправить"><Icon name="Send" size={22} /></button>
                : <button type="button" className="is-circ send" aria-label="Говорить" onClick={startRec}><Icon name="Mic" size={24} /></button>}
            </form>
          ) : (
            <div className="speak-controls">
              <button type="button" className="is-circ voice-side soft-btn" aria-label="Ввести текст" onClick={toKeyboard}><Icon name="Keyboard" size={25} /></button>
              {recording
                ? <button type="button" className="stop-btn" aria-label="Остановить и отправить" onClick={stopRec}><span /></button>
                : <button type="button" className="stop-btn" aria-label="Говорить" disabled={busy || mode === 'none'} onClick={startRec}><Icon name="Mic" size={32} /></button>}
              {recording
                ? <button type="button" className="is-circ voice-side soft-btn" aria-label="Готово" onClick={stopRec}><Icon name="Check" size={26} /></button>
                : <button type="button" className="is-circ voice-side soft-btn" aria-label="Скриншот, письмо или счёт" disabled={busy} onClick={() => fileRef.current?.click()}><Icon name="Image" size={25} /></button>}
            </div>
          )}
          <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => onImage(e.target.files?.[0])} />
        </div>
      </div>

      {history && (
        <Sheet title="История" onClose={() => setHistory(false)}>
          {msgs.length ? (
            <div className="chat">
              {msgs.slice(-40).map((m, i) => (
                <div key={i} className={`msg ${m.role}`}>
                  {m.content}
                  {!!m.actions?.length && <div className="hint smalltext" style={{ marginTop: 6, color: 'var(--green)' }}>{m.actions.map((a) => `✓ ${a.label}`).join('\n')}</div>}
                </div>
              ))}
            </div>
          ) : <p className="hint">Здесь появятся ваши запросы.</p>}
          <p className="sheet-label">Попробуйте сказать</p>
          <div className="stack g8">
            {['Напомни завтра в девять утра позвонить в клинику', 'Купить кофе сегодня в 17:30', 'Запиши меня к Гасану на пятницу после 14:00'].map((t) => (
              <button key={t} type="button" className="suggestion" onClick={() => { setHistory(false); setTyping(true); void send(t); }}><Icon name="Mic" size={17} />{t}</button>
            ))}
          </div>
        </Sheet>
      )}

      {shot && (
        <Sheet title={({ bill: 'Счёт', letter: 'Письмо', payment: 'Оплата', appointment: 'Запись', schedule: 'График', recipe: 'Рецепт' } as Record<string, string>)[shot.extracted?.kind] ?? 'Скриншот'} onClose={() => setShot(null)}>
          {shot.error && <p className="form-error">{shot.error}</p>}
          {shot.extracted ? (
            <>
              <div className="event-detail-box" data-tone={shot.extracted.action_required ? 'peach' : 'blue'}>
                <p>{shot.extracted.sender ?? 'Документ'}</p>
                <b>{shot.extracted.title_ru}</b>
              </div>
              {shot.extracted.action_ru ? <p className="hint">{shot.extracted.action_ru}</p> : <p className="hint">{shot.extracted.summary_ru}</p>}
              {shot.extracted.payment_ref && <p className="hint num">Номер для оплаты: {shot.extracted.payment_ref}</p>}
              <p className="hint smalltext">{[shot.extracted.date, shot.extracted.time, shot.extracted.address, shot.extracted.amount != null ? `${shot.extracted.amount} ${shot.extracted.currency ?? '₪'}` : null, shot.extracted.deadline ? `срок ${shot.extracted.deadline}` : null].filter(Boolean).join(' · ')}</p>
              {shot.extracted.translation_ru && <details><summary>Перевод</summary><p className="hint" style={{ whiteSpace: 'pre-wrap' }}>{shot.extracted.translation_ru}</p></details>}
              {shot.recipe && <button type="button" className="btn primary wide" onClick={() => setRecipeDraft(shot.recipe!)}><Icon name="CookingPot" size={19} />Сохранить рецепт</button>}
              {!!shot.extracted.shifts?.length && <button type="button" className="btn primary wide" onClick={() => applyShot('shifts')}><Icon name="CalendarDays" size={19} />Добавить смены ({shot.extracted.shifts.length})</button>}
              {shot.extracted.date && shot.extracted.kind === 'appointment' && <button type="button" className="btn primary wide" onClick={() => applyShot('event')}><Icon name="Calendar" size={19} />В календарь</button>}
              {(shot.extracted.action_required || shot.extracted.deadline || shot.extracted.kind !== 'appointment') && <button type="button" className={`btn wide ${shot.extracted.kind !== 'appointment' ? 'primary' : 'secondary-button'}`} onClick={() => applyShot('task')}><Icon name="SquareCheckBig" size={19} />{shot.extracted.deadline ? 'Задача со сроком' : 'Как задачу'}</button>}
              {shot.extracted.date && shot.extracted.kind !== 'appointment' && <button type="button" className="btn secondary-button wide" onClick={() => applyShot('event')}><Icon name="Calendar" size={19} />В календарь</button>}
            </>
          ) : <p className="hint">Скрин сохранён. Его можно прикрепить к событию в редакторе.</p>}
        </Sheet>
      )}
      {recipeDraft && <AddRecipe initial={recipeDraft} onClose={() => setRecipeDraft(null)} onSaved={(r) => { setRecipeDraft(null); setShot(null); const m: Msg = { role: 'assistant', content: `Сохранил рецепт «${r.title}». Он в «Ещё» → «Рецепты».` }; setMsgs((x) => [...x, m]); setReply(m); refresh(); }} />}
    </div>
  );
}
