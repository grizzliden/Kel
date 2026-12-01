// Распознавание речи на сервере. Anthropic не распознаёт аудио, поэтому — OpenAI (gpt-4o-transcribe).
// Без ключа клиент использует встроенное распознавание Safari (Web Speech API).
import { config } from '../config.js';

export function sttAvailable() {
  return !!(config.openaiKey || config.sttTestText);
}

export async function transcribe(audio: Blob, filename: string): Promise<{ text: string; mode: 'live' | 'test' }> {
  if (config.openaiKey) {
    const fd = new FormData();
    fd.append('file', audio, filename);
    fd.append('model', config.sttModel);
    fd.append('language', 'ru');
    fd.append('prompt', 'Ришон-ле-Цион, Гасан, Calmark, Fiat Ducato, Nike, сервис, шекели');
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${config.openaiKey}` }, body: fd,
    });
    const j: any = await res.json();
    if (!res.ok) throw new Error(j.error?.message ?? `STT ${res.status}`);
    return { text: String(j.text ?? '').trim(), mode: 'live' };
  }
  if (config.sttTestText) return { text: config.sttTestText, mode: 'test' };
  throw new Error('Серверное распознавание не настроено');
}
