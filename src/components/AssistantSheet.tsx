import { useEffect, useRef, useState } from 'react';
import type { AssistantReply, ChatMessage } from '../../shared/types';
import { useApp } from '../App';
import { api, post } from '../lib/api';
import { fileToBase64, imageToBase64, speakReply, stopSpeaking, unlockSpeech, startBrowserRecognition, startServerRecording, takePreStarted, voiceMode, type Recorder } from '../lib/voice';
import { IconImage, IconMic, IconSend, IconStop } from './Icons';
import { Sheet } from './Sheet';
import { AddRecipe } from './Recipes';
import type { RecipeDraft } from '../../shared/recipes';

interface Msg { role: 'user' | 'assistant'; content: string; actions?: AssistantReply['actions']; engine?: string; model?: string }

const modelLabel = (m?: string) => (m ? (/haiku/.test(m) ? 'Haiku' : /sonnet/.test(m) ? 'Sonnet' : /opus/.test(m) ? 'Opus' : /fable/.test(m) ? 'Fable' : m) : '');

export function AssistantSheet({ onClose, startVoice }: { onClose: () => void; startVoice: boolean }) {
  const { cfg, settings, refresh, toast, goto } = useApp();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [partial, setPartial] = useState('');
  const [shot, setShot] = useState<null | { id: string; extracted: any; error: string | null; recipe?: RecipeDraft | null; wish?: any }>(null);
  const [recipeDraft, setRecipeDraft] = useState<RecipeDraft | null>(null);
  const rec = useRef<Recorder | null>(null);
  const preRef = useRef<ReturnType<typeof takePreStarted> | undefined>(undefined);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const mode = voiceMode(cfg.serverStt);
  const engine = cfg.integrations.find((i) => i.key === 'assistant');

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
    return () => rec.current?.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy, shot]);

  const stopRef = useRef<() => void>(() => {});
  stopRef.current = () => { void stopRec(); };

  function micError(e: any) {
    toast(e?.name === 'NotAllowedError' ? 'Разрешите доступ к микрофону: Настройки → Safari → Микрофон' : `Микрофон: ${e?.message ?? e}`);
  }

  async function send(t: string, fromVoice = false) {
    const clean = t.trim();
    if (!clean || busy) return;
    setMsgs((m) => [...m, { role: 'user', content: clean }]);
    setText(''); setPartial(''); setBusy(true);
    try {
      const r = await post<AssistantReply>('/assistant', { text: clean });
      setMsgs((m) => [...m, { role: 'assistant', content: r.reply, actions: r.actions, engine: r.engine, model: r.model }]);
      if (fromVoice && settings.speak_replies) void speakReply(r.reply, { server: cfg.serverTts, voice: settings.tts_voice });
      if (r.actions.length) refresh();
    } catch (e: any) {
      setMsgs((m) => [...m, { role: 'assistant', content: `Ошибка: ${e.message}` }]);
    } finally { setBusy(false); }
  }

  async function startRec() {
    try {
      unlockSpeech();
      stopSpeaking();
      rec.current = mode === 'server' ? await startServerRecording() : startBrowserRecognition(setPartial, () => stopRef.current());
      setRecording(true);
    } catch (e: any) {
      micError(e);
    }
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
      else toast('Не расслышал — попробуйте ещё раз');
    } catch (e: any) { setBusy(false); toast(`Распознавание: ${e.message}`); }
  }

  async function onImage(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    try {
      const img = f.type === 'application/pdf' ? await fileToBase64(f) : await imageToBase64(f);
      if (img.data.length > 5_700_000) { toast('Файл слишком большой (до ~4 МБ)'); return; }
      const r = await post<{ attachment_id: string; extracted: any; error: string | null; recipe?: RecipeDraft | null; wish?: any }>('/screenshots', { image_base64: img.data, mime: img.mime });
      if (r.wish) { setMsgs((m) => [...m, { role: 'assistant', content: r.wish.saved ? `Добавил в «Хочу»: ${r.wish.saved.title}${r.wish.saved.subtitle ? ` (${r.wish.saved.subtitle})` : ''}.` : `Уже есть в «Хочу»: ${r.wish.duplicate.title}.` }]); refresh(); return; }
      setShot({ id: r.attachment_id, extracted: r.extracted, error: r.error, recipe: r.recipe });
    } catch (e: any) { toast(e.message); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }
  async function applyShot(as: 'event' | 'task' | 'shifts') {
    if (!shot) return;
    try {
      const r = await post<{ message: string }>(`/screenshots/${shot.id}/apply`, { as });
      setMsgs((m) => [...m, { role: 'assistant', content: r.message }]);
      setShot(null); refresh();
    } catch (e: any) { toast(e.message); }
  }

  return (
    <Sheet
      title={settings.assistant_name}
      onClose={onClose}
      footer={
        <>
          <div className="voice-zone">
            {mode !== 'none' ? (
              <button className={`mic-big ${recording ? 'rec' : ''}`} onClick={recording ? stopRec : startRec} disabled={busy && !recording} aria-label={recording ? 'Остановить запись' : 'Начать запись'}>
                {recording ? <IconStop /> : <IconMic />}
              </button>
            ) : (
              <p className="sub" style={{ textAlign: 'center', margin: '0 16px' }}>Голосовой ввод недоступен в этом браузере — используйте диктовку на клавиатуре iPhone.</p>
            )}
            <div className="live-text">{recording ? partial || 'Говорите… нажмите ещё раз, чтобы закончить' : busy ? 'Думаю…' : ''}</div>
          </div>
          <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
            <button type="button" className="icon-btn" aria-label="Скриншот, письмо или счёт" onClick={() => fileRef.current?.click()}><IconImage /></button>
            <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => onImage(e.target.files?.[0])} />
            <textarea rows={1} placeholder="Написать помощнику…" value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text); } }} aria-label="Текст команды"
              onFocus={() => { if (rec.current) { rec.current.cancel(); rec.current = null; setRecording(false); setPartial(''); } }} />
            <button className="icon-btn" style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }} disabled={!text.trim() || busy} aria-label="Отправить"><IconSend /></button>
          </form>
        </>
      }
    >
      {engine?.mode !== 'live' && <p className="sub" style={{ margin: '4px 0' }}><span className="chip test">тест</span> {engine?.note}</p>}
      <div className="chat">
        {!msgs.length && <p className="empty">Например: «В четверг вечером забрать машину, до пятницы оплатить счёт»</p>}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.content}
            {m.model && <div className="sub" style={{ fontSize: 11, marginTop: 4 }}>{modelLabel(m.model)}</div>}
            {!!m.actions?.length && (
              <div className="acts">
                {m.actions.map((a, j) => (
                  <span key={j} className="act" role={a.type.startsWith('errand') ? 'button' : undefined}
                    onClick={() => { if (a.type.startsWith('errand')) { onClose(); goto('errands', a.id); } }}>
                    ✓ {a.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
        {shot && (
          <div className="card">
            <h2>{({ bill: 'Счёт', letter: 'Письмо', payment: 'Оплата' } as Record<string, string>)[shot.extracted?.kind] ?? 'Скриншот'}</h2>
            {shot.error && <p className="err">{shot.error}</p>}
            {shot.extracted && (
              <>
                <b>{shot.extracted.title_ru}</b>
                {shot.extracted.sender && <div className="sub">{shot.extracted.sender}</div>}
                {shot.extracted.action_ru && <p className="q" style={{ margin: '8px 0', padding: '10px 12px', borderRadius: 12, background: shot.extracted.action_required ? 'var(--warn-soft)' : 'var(--surface-2)' }}>{shot.extracted.action_ru}</p>}
                {!shot.extracted.action_ru && <p style={{ margin: '6px 0' }}>{shot.extracted.summary_ru}</p>}
                {shot.extracted.payment_ref && <p className="sub tnum">Номер для оплаты: {shot.extracted.payment_ref}</p>}
                {shot.extracted.translation_ru && <details><summary>Перевод</summary><p style={{ whiteSpace: 'pre-wrap' }}>{shot.extracted.translation_ru}</p></details>}
                <p className="sub">
                  {[shot.extracted.date, shot.extracted.time, shot.extracted.address, shot.extracted.amount != null ? `${shot.extracted.amount} ${shot.extracted.currency ?? '₪'}` : null, shot.extracted.deadline ? `срок ${shot.extracted.deadline}` : null].filter(Boolean).join(' · ')}
                </p>
                <div className="btns">
                  {shot.recipe && <button className="btn primary" onClick={() => setRecipeDraft(shot.recipe!)}>🍳 Сохранить рецепт</button>}
                  {!!shot.extracted.shifts?.length && <button className="btn primary" onClick={() => applyShot('shifts')}>Добавить смены ({shot.extracted.shifts.length})</button>}
                  {shot.extracted.date && shot.extracted.kind === 'appointment' && <button className="btn primary" onClick={() => applyShot('event')}>В календарь</button>}
                  {(shot.extracted.action_required || shot.extracted.deadline || shot.extracted.kind !== 'appointment') && <button className={`btn ${shot.extracted.kind !== 'appointment' ? 'primary' : ''}`} onClick={() => applyShot('task')}>{shot.extracted.deadline ? 'Задача со сроком' : 'Как задачу'}</button>}
                  {shot.extracted.date && shot.extracted.kind !== 'appointment' && <button className="btn" onClick={() => applyShot('event')}>В календарь</button>}
                </div>
              </>
            )}
            {!shot.extracted && <p className="sub">Скрин сохранён. Его можно прикрепить к событию в редакторе.</p>}
          </div>
        )}
        <div ref={endRef} />
      </div>
      {recipeDraft && <AddRecipe initial={recipeDraft} onClose={() => setRecipeDraft(null)} onSaved={(r) => { setRecipeDraft(null); setShot(null); setMsgs((m) => [...m, { role: 'assistant', content: `Сохранил рецепт «${r.title}». Он в Задачах → 🍳.` }]); refresh(); }} />}
    </Sheet>
  );
}
