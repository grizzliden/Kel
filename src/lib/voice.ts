// Голосовой ввод: запись по кнопке → серверное распознавание; иначе — встроенное распознавание Safari.
import { api, authHeader } from './api';

export type VoiceMode = 'server' | 'browser' | 'none';

const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;

export function voiceMode(serverStt: boolean): VoiceMode {
  const canRecord = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  if (serverStt && canRecord) return 'server';
  if (SR) return 'browser';
  return 'none';
}

export interface Recorder { stop: () => Promise<string>; cancel: () => void; level?: () => number }

/** Громкость микрофона 0…1 для анимации. */
function meter(stream: MediaStream) {
  try {
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ac: AudioContext = new AC();
    const an = ac.createAnalyser(); an.fftSize = 512;
    ac.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let smooth = 0;
    return {
      level: () => { an.getByteTimeDomainData(buf); let s = 0; for (const v of buf) s += (v - 128) ** 2; const rms = Math.sqrt(s / buf.length) / 50; smooth = smooth * .7 + Math.min(1, rms) * .3; return smooth; },
      close: () => { void ac.close().catch(() => {}); },
    };
  } catch { return { level: () => 0, close: () => {} }; }
}

/**
 * Запись с микрофона. stop() возвращает распознанный текст.
 * onSilence — вызывается, когда человек договорил (после речи ~1,1 с тишины): не нужно жать «стоп».
 */
export async function startServerRecording(onSilence?: () => void): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(250);
  const m = meter(stream);
  let vad: ReturnType<typeof setInterval> | null = null;
  if (onSilence) {
    // Порог подстраивается под шум комнаты; без речи запись сама не прерывается
    let floor = 1, loud = 0, quiet = 0, spoke = false, ticks = 0;
    vad = setInterval(() => {
      const l = m.level(); ticks++;
      if (ticks <= 5) { floor = Math.min(floor, l); return; }
      const thr = Math.max(0.07, Math.min(floor, 0.2) * 2.5);
      if (l > thr) { loud++; quiet = 0; if (loud >= 3) spoke = true; }
      else { loud = 0; if (spoke && ++quiet >= 11) { stopVad(); onSilence(); } }
      if (ticks > 600) { stopVad(); onSilence(); } // не дольше минуты
    }, 100);
  }
  const stopVad = () => { if (vad) clearInterval(vad); vad = null; };
  const release = () => { stopVad(); m.close(); stream.getTracks().forEach((t) => t.stop()); };
  return {
    level: m.level,
    cancel: () => { try { rec.stop(); } catch { /* */ } release(); },
    stop: () =>
      new Promise((resolve, reject) => {
        rec.onstop = async () => {
          release();
          try {
            const type = rec.mimeType || 'audio/mp4';
            const blob = new Blob(chunks, { type });
            if (blob.size < 1000) return resolve('');
            const fd = new FormData();
            fd.append('audio', blob, type.includes('webm') ? 'voice.webm' : 'voice.m4a');
            const r = await api<{ text: string }>('/stt', { method: 'POST', body: fd });
            resolve(r.text);
          } catch (e) { reject(e); }
        };
        rec.stop();
      }),
  };
}

const SR_ERRORS: Record<string, string> = {
  'not-allowed': 'Нет доступа к микрофону или распознаванию. Разрешите в Настройки → Safari → Микрофон / Распознавание речи',
  'service-not-allowed': 'Распознавание речи недоступно в этом режиме Safari. Используйте диктовку на клавиатуре',
  'audio-capture': 'Микрофон недоступен',
  network: 'Распознавание речи требует интернет',
  'language-not-supported': 'Русский язык распознавания недоступен на устройстве',
};

/**
 * Встроенное распознавание (Web Speech API, ru-RU).
 * iOS: запускать только прямо в обработчике нажатия; Safari сам останавливает распознавание
 * после паузы — тогда вызывается onAutoEnd, а stop() возвращает уже собранный текст.
 */
export function startBrowserRecognition(onPartial: (t: string) => void, onAutoEnd?: () => void): Recorder {
  const r = new SR();
  r.lang = 'ru-RU';
  r.interimResults = true;
  r.continuous = true;
  let finalText = '';
  let interim = '';
  let ended = false;
  let error: string | null = null;
  let waiter: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;
  let stopping = false;
  const text = () => (finalText + interim).trim();
  const finish = () => {
    ended = true;
    if (waiter) {
      const w = waiter;
      waiter = null;
      if (!text() && error) w.reject(new Error(SR_ERRORS[error] ?? `ошибка ${error}`));
      else w.resolve(text());
    } else if (!stopping) onAutoEnd?.();
  };
  r.onresult = (e: any) => {
    interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript + ' ';
      else interim += e.results[i][0].transcript;
    }
    onPartial(text());
  };
  r.onerror = (e: any) => { if (e.error !== 'no-speech' && e.error !== 'aborted') error = e.error; };
  r.onend = finish;
  r.start();
  return {
    cancel: () => { stopping = true; waiter = null; try { r.abort(); } catch { /* */ } },
    stop: () =>
      new Promise((resolve, reject) => {
        stopping = true;
        if (ended) {
          if (!text() && error) reject(new Error(SR_ERRORS[error] ?? `ошибка ${error}`));
          else resolve(text());
          return;
        }
        waiter = { resolve, reject };
        try { r.stop(); } catch { /* */ }
        // Safari иногда не присылает onend — не ждём бесконечно
        setTimeout(() => { if (waiter) { waiter = null; resolve(text()); } }, 3000);
      }),
  };
}

// Запуск записи прямо в обработчике нажатия (требование iOS), до открытия окна помощника.
interface PreStarted { rec: Promise<Recorder>; hooks: { partial: (t: string) => void; autoEnd: () => void } }
let preStarted: PreStarted | null = null;

export function preStartVoice(mode: VoiceMode) {
  if (mode === 'none') return;
  const hooks = { partial: (_t: string) => {}, autoEnd: () => {} };
  try {
    const rec = mode === 'server'
      ? startServerRecording(() => hooks.autoEnd())
      : Promise.resolve(startBrowserRecognition((t) => hooks.partial(t), () => hooks.autoEnd()));
    rec.catch(() => {});
    preStarted = { rec, hooks };
  } catch (e) {
    preStarted = { rec: Promise.reject(e), hooks };
    preStarted.rec.catch(() => {});
  }
}

export function takePreStarted(): PreStarted | null {
  const p = preStarted;
  preStarted = null;
  return p;
}

let ruVoice: SpeechSynthesisVoice | null = null;
function pickVoice() {
  const vs = window.speechSynthesis?.getVoices() ?? [];
  const ru = vs.filter((v) => v.lang.startsWith('ru'));
  ruVoice = ru.find((v) => /premium|enhanced|улучш|расшир/i.test(v.name)) ?? ru.find((v) => /milena|катя|katya/i.test(v.name)) ?? ru[0] ?? null;
}
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  pickVoice();
  window.speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
}

/**
 * iOS разрешает озвучку только если синтез впервые запущен прямо в обработчике нажатия.
 * Вызывать в onClick кнопки микрофона: беззвучная фраза «разблокирует» синтез для последующих ответов.
 */
let speechUnlocked = false;
let player: HTMLAudioElement | null = null;
let currentUrl: string | null = null;

/** Короткая тишина (WAV) — чтобы «разблокировать» воспроизведение звука на iOS в момент нажатия. */
function silentWavUrl() {
  const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

/**
 * iOS разрешает звук только если воспроизведение впервые запущено прямо в обработчике нажатия.
 * Вызывать в onClick кнопки микрофона: «разблокирует» и встроенный синтез, и аудиоплеер для нейроголоса.
 */
export function unlockSpeech() {
  if (speechUnlocked) return;
  speechUnlocked = true;
  try {
    player ??= new Audio();
    player.src = silentWavUrl();
    void player.play().catch(() => {});
  } catch { /* */ }
  if (!('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    u.lang = 'ru-RU';
    window.speechSynthesis.speak(u);
  } catch { /* */ }
}

export function stopSpeaking() {
  speakToken++;
  try { player?.pause(); } catch { /* */ }
  try { window.speechSynthesis?.cancel(); } catch { /* */ }
}

let speakToken = 0;

/** Первая фраза (если она не слишком короткая) и остаток. */
export function splitFirst(text: string): [string, string] {
  const re = /[.!?…](?=\s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const cut = m.index + 1;
    if (cut >= 25) return cut >= text.length - 15 ? [text, ''] : [text.slice(0, cut).trim(), text.slice(cut).trim()];
  }
  return [text, ''];
}

async function playBlob(blob: Blob) {
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = URL.createObjectURL(blob);
  player ??= new Audio();
  player.src = currentUrl;
  await player.play();
}

function ended(): Promise<void> {
  return new Promise((resolve) => {
    if (!player || player.paused || player.ended) return resolve();
    const done = () => { player?.removeEventListener('ended', done); player?.removeEventListener('pause', done); resolve(); };
    player.addEventListener('ended', done);
    player.addEventListener('pause', done);
  });
}

/** Озвучить ответ: нейроголос с сервера, при ошибке — встроенный голос iPhone. */
export async function speakReply(text: string, opts: { server: boolean; voice?: string }) {
  const clean = text.replace(/\[Тест\]\s*/g, 'Тест. ').replace(/⚠️[^\n]*/g, '').replace(/[«»"*_#]/g, '').trim();
  if (!clean) return;
  if (opts.server && opts.voice !== 'device') {
    try {
      // Первую фразу озвучиваем отдельно: она короткая и готова быстрее — Кэл начинает говорить раньше,
      // а остальное в это время уже синтезируется.
      const [first, rest] = splitFirst(clean);
      const fetchAudio = async (t: string) => {
        const r = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
          body: JSON.stringify({ text: t, voice: opts.voice }),
        });
        if (!r.ok) throw new Error(String(r.status));
        return r.blob();
      };
      const token = ++speakToken;
      const a = fetchAudio(first);
      const b = rest ? fetchAudio(rest) : null;
      b?.catch(() => {});
      await playBlob(await a);
      if (b && token === speakToken) {
        const blob = await b;
        await ended();
        if (token === speakToken) await playBlob(blob);
      }
      return;
    } catch { /* падаем на встроенный голос */ }
  }
  speak(clean);
}

export function speak(text: string) {
  if (!('speechSynthesis' in window) || !text) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const clean = text.replace(/\[Тест\]\s*/g, 'Тест. ').replace(/[«»"]/g, '').replace(/⚠️/g, '');
  // Длинный текст iOS иногда обрывает — читаем по предложениям
  const parts = clean.match(/[^.!?\n]+[.!?]?/g) ?? [clean];
  for (const p of parts) {
    const u = new SpeechSynthesisUtterance(p.trim());
    u.lang = 'ru-RU';
    if (!ruVoice) pickVoice();
    if (ruVoice) u.voice = ruVoice;
    u.rate = 1.05;
    synth.speak(u);
  }
  // iOS после записи с микрофона иногда оставляет синтез на паузе
  if (synth.paused) synth.resume();
}

/** Сжать изображение до ≤1600px JPEG для разбора скриншота. */
export async function imageToBase64(file: File): Promise<{ data: string; mime: 'image/jpeg' }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.85);
  return { data: url.split(',')[1], mime: 'image/jpeg' };
}

/** Файл (PDF) как есть в base64. */
export async function fileToBase64(file: File): Promise<{ data: string; mime: 'application/pdf' }> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { data: btoa(bin), mime: 'application/pdf' };
}

/** Фото профиля: квадрат 256×256 по центру, JPEG ~15–30 КБ. */
export async function avatarFromFile(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  c.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
  return c.toDataURL('image/jpeg', 0.82);
}
