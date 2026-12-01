// Голосовой ввод: запись по кнопке → серверное распознавание; иначе — встроенное распознавание Safari.
import { api } from './api';

export type VoiceMode = 'server' | 'browser' | 'none';

const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;

export function voiceMode(serverStt: boolean): VoiceMode {
  const canRecord = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  if (serverStt && canRecord) return 'server';
  if (SR) return 'browser';
  return 'none';
}

export interface Recorder { stop: () => Promise<string>; cancel: () => void }

/** Запись по кнопке. stop() возвращает распознанный текст. */
export async function startServerRecording(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(250);
  const release = () => stream.getTracks().forEach((t) => t.stop());
  return {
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

/** Встроенное распознавание (Web Speech API, ru-RU) с промежуточным текстом. */
export function startBrowserRecognition(onPartial: (t: string) => void): Recorder {
  const r = new SR();
  r.lang = 'ru-RU';
  r.interimResults = true;
  r.continuous = true;
  let finalText = '';
  let interim = '';
  let resolveFn: ((t: string) => void) | null = null;
  r.onresult = (e: any) => {
    interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript + ' ';
      else interim += e.results[i][0].transcript;
    }
    onPartial((finalText + interim).trim());
  };
  r.onend = () => resolveFn?.((finalText + interim).trim());
  r.onerror = () => resolveFn?.((finalText + interim).trim());
  r.start();
  return {
    cancel: () => { resolveFn = null; try { r.abort(); } catch { /* */ } },
    stop: () => new Promise((resolve) => { resolveFn = resolve; try { r.stop(); } catch { resolve((finalText + interim).trim()); } }),
  };
}

export function speak(text: string) {
  if (!('speechSynthesis' in window) || !text) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/\[Тест\]\s*/g, 'Тест. '));
  u.lang = 'ru-RU';
  const v = window.speechSynthesis.getVoices().find((x) => x.lang.startsWith('ru'));
  if (v) u.voice = v;
  window.speechSynthesis.speak(u);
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
