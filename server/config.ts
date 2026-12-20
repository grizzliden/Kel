// Конфигурация из переменных окружения. Ключи живут только на сервере.
import type { IntegrationStatus } from '../shared/types.js';
import { currentAi } from './aiKeys.js';

// Пробелы, переносы и случайные кавычки вокруг значения отбрасываются.
const env = (k: string) => (process.env[k] ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();

export const config = {
  get production() { return env('NODE_ENV') === 'production'; },
  // Хранилище и вход
  get supabaseUrl() { return env('SUPABASE_URL'); },
  get supabaseAnonKey() { return env('SUPABASE_ANON_KEY'); },
  get supabaseServiceKey() { return env('SUPABASE_SERVICE_ROLE_KEY'); },
  get allowedEmails() { return env('ALLOWED_EMAILS').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean); },
  get appPassword() { return env('APP_PASSWORD'); },
  get sessionSecret() { return env('SESSION_SECRET'); },
  get dataFile() { return env('DATA_FILE') || 'data/db.json'; },
  get useSupabase() { return !!(this.supabaseUrl && this.supabaseAnonKey); },
  // ИИ
  // Ключи ИИ — того, чья это работа (свои или сервера), см. aiKeys.ts
  get anthropicKey() { const c = currentAi(); return c ? c.anthropic : env('ANTHROPIC_API_KEY'); },
  /** 'auto' — модель по сложности задачи; иначе фиксированная модель для всего. */
  get assistantModel() { return env('ASSISTANT_MODEL') || 'auto'; },
  get assistantEffort() { return (env('ASSISTANT_EFFORT') || '') as '' | 'low' | 'medium' | 'high'; },
  /** Сколько скриншотов в сутки разбирать при проходе по всей галерее (расходы на ИИ). */
  get wishScanPerDay() { return Math.max(1, Number(env('WISH_SCAN_PER_DAY') || 3000)); },
  modelFor(tier: 'easy' | 'medium' | 'hard'): string {
    if (this.assistantModel !== 'auto') return this.assistantModel;
    return {
      easy: env('ASSISTANT_MODEL_EASY') || 'claude-haiku-5-5',
      medium: env('ASSISTANT_MODEL_MEDIUM') || 'claude-sonnet-5-5',
      hard: env('ASSISTANT_MODEL_HARD') || 'claude-opus-5-5',
    }[tier];
  },
  effortFor(tier: 'easy' | 'medium' | 'hard'): 'low' | 'medium' | 'high' {
    return this.assistantEffort || ({ easy: 'low', medium: 'low', hard: 'medium' } as const)[tier];
  },
  // Распознавание речи
  get openaiKey() { const c = currentAi(); return c ? c.openai : env('OPENAI_API_KEY'); },
  get sttModel() { return env('STT_MODEL') || 'gpt-4o-transcribe'; },
  get sttTestText() { return env('STT_TEST_TEXT'); },
  // Телефония
  get twilioSid() { return env('TWILIO_ACCOUNT_SID'); },
  get twilioToken() { return env('TWILIO_AUTH_TOKEN'); },
  get twilioFrom() { return env('TWILIO_FROM_NUMBER'); },
  get twilioSttLang() { return env('TWILIO_STT_LANGUAGE') || 'iw-IL'; },
  get twilioVoice() { return env('TWILIO_TTS_VOICE') || 'Google.he-IL-Wavenet-A'; },
  get publicBaseUrl() { return env('PUBLIC_BASE_URL').replace(/\/$/, ''); },
  get callsLive() { return !!(this.twilioSid && this.twilioToken && this.twilioFrom && this.publicBaseUrl && this.anthropicKey); },
  // Calmark
  get calmarkMode() { return (env('CALMARK_MODE') || 'test') as 'test' | 'handoff' | 'browser'; },
  // Маршруты
  get googleMapsKey() { return env('GOOGLE_MAPS_API_KEY'); },
  // Cron
  get cronSecret() { return env('CRON_SECRET'); },
};

export function integrations(): IntegrationStatus[] {
  const c = config;
  return [
    {
      key: 'storage', label: 'Хранилище и вход',
      mode: c.useSupabase ? 'live' : 'test',
      note: c.useSupabase ? 'Supabase Postgres + Auth, RLS' : 'Локальный файл, вход по паролю (режим разработки)',
    },
    {
      key: 'assistant', label: 'Понимание команд',
      mode: c.anthropicKey ? 'live' : 'test',
      note: !c.anthropicKey
        ? 'Локальный разбор по правилам — без ИИ, понимает простые фразы'
        : c.assistantModel === 'auto'
          ? `Claude, авто по сложности: ${c.modelFor('easy')} / ${c.modelFor('medium')} / ${c.modelFor('hard')}`
          : `Claude (${c.assistantModel})`,
    },
    {
      key: 'stt', label: 'Распознавание речи',
      mode: c.openaiKey ? 'live' : 'test',
      note: c.openaiKey ? `Серверное (${c.sttModel})` : c.sttTestText ? 'Тест: сервер возвращает фиксированный текст' : 'Встроенное распознавание Safari (Web Speech)',
    },
    {
      key: 'tts', label: 'Голос Кэла',
      mode: c.openaiKey ? 'live' : 'test',
      note: c.openaiKey ? 'Нейросетевой голос OpenAI' : 'Встроенный голос iPhone',
    },
    {
      key: 'calmark', label: 'Calmark (барбер)',
      mode: c.calmarkMode === 'test' ? 'test' : 'live',
      note: c.calmarkMode === 'test'
        ? 'Тестовые слоты, запись не создаётся'
        : c.calmarkMode === 'browser'
          ? 'Управляемый браузер: поиск слотов; финальный шаг — на сайте Calmark'
          : 'Передача на сайт Calmark: вы подтверждаете запись сами',
    },
    {
      key: 'calls', label: 'Звонки на иврите',
      mode: c.callsLive ? 'live' : 'test',
      note: c.callsLive ? 'Twilio + голосовой агент Claude' : 'Тестовый режим: звонок симулируется',
    },
    {
      key: 'search', label: 'Поиск с источниками',
      mode: c.anthropicKey ? 'live' : 'test',
      note: c.anthropicKey ? 'Claude web search' : 'Тест: без реального поиска',
    },
    {
      key: 'vision', label: 'Разбор скриншотов',
      mode: c.anthropicKey ? 'live' : 'off',
      note: c.anthropicKey ? 'Claude (изображения)' : 'Нужен ANTHROPIC_API_KEY; пока скрин можно только прикрепить к записи',
    },
    {
      key: 'routes', label: 'Время в пути',
      mode: c.googleMapsKey ? 'live' : 'test',
      note: c.googleMapsKey ? 'Google Routes API с пробками' : 'Оценка без карт (30 мин), помечена как тест',
    },
  ];
}

/** Отпечаток ключа для диагностики: начало, длина, последние 4 символа. Сам ключ не раскрывается. */
export function keyFingerprint(k: string) {
  if (!k) return null;
  return { start: k.slice(0, 10), length: k.length, end: k.slice(-4), hasSpaces: /\s/.test(k) };
}
