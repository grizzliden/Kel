// Озвучка ответов нейросетевым голосом OpenAI (gpt-4o-mini-tts). Ключ — только на сервере.
import { config } from '../config.js';

export const TTS_VOICES = ['ash', 'ballad', 'coral', 'echo', 'onyx', 'sage', 'shimmer', 'verse', 'nova', 'alloy', 'fable'] as const;
export type TtsVoice = (typeof TTS_VOICES)[number];

export const ttsAvailable = () => !!config.openaiKey;

const STYLE = 'Говори по-русски естественно, как живой человек: тепло, спокойно, с лёгкой улыбкой, в обычном разговорном темпе. Не читай как диктор. Названия на иврите и английском произноси как носитель.';

export async function synthesize(text: string, voice: string): Promise<ArrayBuffer> {
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.openaiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.TTS_MODEL || 'gpt-4o-mini-tts',
      voice: (TTS_VOICES as readonly string[]).includes(voice) ? voice : 'ash',
      input: text.slice(0, 1500),
      instructions: STYLE,
      response_format: 'mp3',
    }),
  });
  if (!res.ok) {
    const j: any = await res.json().catch(() => ({}));
    throw new Error(j.error?.message ?? `TTS ${res.status}`);
  }
  return res.arrayBuffer();
}
