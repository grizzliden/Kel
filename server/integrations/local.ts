// Израильский календарь (Hebcal) и погода (Open-Meteo). Оба сервиса бесплатные и без ключа.
import { addDays, todayISODate } from '../../shared/time.js';

export interface Place { name: string; lat: number; lon: number }
export const DEFAULT_PLACE: Place = { name: 'Ришон-ле-Цион', lat: 31.973, lon: 34.792 };

export const PLACES: Place[] = [
  DEFAULT_PLACE,
  { name: 'Тель-Авив', lat: 32.085, lon: 34.782 },
  { name: 'Иерусалим', lat: 31.778, lon: 35.235 },
  { name: 'Холон', lat: 32.011, lon: 34.774 },
  { name: 'Бат-Ям', lat: 32.023, lon: 34.751 },
  { name: 'Ришон (запад)', lat: 31.963, lon: 34.746 },
  { name: 'Ашдод', lat: 31.804, lon: 34.655 },
  { name: 'Нетания', lat: 32.332, lon: 34.86 },
  { name: 'Хайфа', lat: 32.794, lon: 34.99 },
  { name: 'Беэр-Шева', lat: 31.252, lon: 34.791 },
  { name: 'Петах-Тиква', lat: 32.087, lon: 34.887 },
  { name: 'Реховот', lat: 31.894, lon: 34.812 },
];

const cache = new Map<string, { at: number; data: any }>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T;
  const data = await load();
  cache.set(key, { at: Date.now(), data });
  return data;
}

async function getJSON(url: string, timeoutMs = 6000) {
  if (process.env.KEL_OFFLINE === '1') throw new Error('offline'); // тесты
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'kel-personal-assistant/1.0' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// ---------- Шаббат и праздники ----------

export interface JewishDay {
  date: string;
  holidays: string[]; // по-русски
  candles: string | null; // время зажигания свечей HH:mm
  havdalah: string | null; // исход субботы/праздника HH:mm
  closed: boolean; // шаббат или праздник с запретом работы (йом тов) — большинство мест закрыто
  shortDay: boolean; // канун (пятница/эрев хаг) — часто работают до обеда
}

const hhmm = (iso: string) => iso.slice(11, 16);

export async function jewishDays(from: string, to: string, place: Place = DEFAULT_PLACE): Promise<Record<string, JewishDay>> {
  const key = `heb:${place.lat},${place.lon}:${from}:${to}`;
  return cached(key, 6 * 3600 * 1000, async () => {
    const url = `https://www.hebcal.com/hebcal?v=1&cfg=json&maj=on&min=on&mod=on&nx=on&mf=on&ss=on&c=on&M=on&s=off&i=on&lg=ru`
      + `&geo=pos&latitude=${place.lat}&longitude=${place.lon}&tzid=Asia/Jerusalem&start=${from}&end=${to}`;
    const j = await getJSON(url);
    const out: Record<string, JewishDay> = {};
    const day = (d: string) => (out[d] ??= { date: d, holidays: [], candles: null, havdalah: null, closed: false, shortDay: false });
    for (const it of j.items ?? []) {
      const d = String(it.date).slice(0, 10);
      if (it.category === 'candles') { day(d).candles = hhmm(it.date); day(d).shortDay = true; }
      else if (it.category === 'havdalah') day(d).havdalah = hhmm(it.date);
      else if (it.category === 'holiday' || it.category === 'roshchodesh') {
        const t = String(it.title).replace(/^Ханука: (\d+) Свеч\S*/, 'Ханука, $1-я свеча');
        if (!day(d).holidays.includes(t)) day(d).holidays.push(t);
        if (it.yomtov) day(d).closed = true;
      }
    }
    // Суббота — всегда «закрыто»
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (new Date(d + 'T12:00:00Z').getUTCDay() === 6) day(d).closed = true;
      if (new Date(d + 'T12:00:00Z').getUTCDay() === 5) day(d).shortDay = true;
    }
    return out;
  });
}

export function describeJewishDay(j?: JewishDay): string {
  if (!j) return '';
  const parts: string[] = [];
  if (j.holidays.length) parts.push(j.holidays.join(', '));
  if (j.candles) parts.push(`свечи ${j.candles}`);
  if (j.havdalah) parts.push(`исход ${j.havdalah}`);
  if (j.closed) parts.push('большинство мест закрыто');
  else if (j.shortDay) parts.push('короткий день');
  return parts.join(' · ');
}

// ---------- Погода ----------

export interface DayWeather { date: string; tmin: number; tmax: number; rain: number; code: number; text: string; icon: string }

const WMO: Record<number, [string, string]> = {
  0: ['ясно', '☀️'], 1: ['в основном ясно', '🌤'], 2: ['переменная облачность', '⛅️'], 3: ['пасмурно', '☁️'],
  45: ['туман', '🌫'], 48: ['туман', '🌫'], 51: ['морось', '🌦'], 53: ['морось', '🌦'], 55: ['морось', '🌦'],
  61: ['небольшой дождь', '🌧'], 63: ['дождь', '🌧'], 65: ['сильный дождь', '🌧'], 66: ['ледяной дождь', '🌧'], 67: ['ледяной дождь', '🌧'],
  71: ['снег', '🌨'], 73: ['снег', '🌨'], 75: ['снег', '🌨'], 80: ['ливни', '🌦'], 81: ['ливни', '🌧'], 82: ['сильные ливни', '⛈'],
  95: ['гроза', '⛈'], 96: ['гроза с градом', '⛈'], 99: ['гроза с градом', '⛈'],
};

export async function weather(place: Place = DEFAULT_PLACE): Promise<DayWeather[]> {
  return cached(`wx:${place.lat},${place.lon}:${todayISODate()}`, 3 * 3600 * 1000, async () => {
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}`
      + `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=Asia%2FJerusalem&forecast_days=7`);
    const d = j.daily;
    return (d.time as string[]).map((date, i) => {
      const code = d.weather_code[i];
      const [text, icon] = WMO[code] ?? ['', '🌡'];
      return { date, tmin: Math.round(d.temperature_2m_min[i]), tmax: Math.round(d.temperature_2m_max[i]), rain: d.precipitation_probability_max[i] ?? 0, code, text, icon };
    });
  });
}

export function describeWeather(w?: DayWeather): string {
  if (!w) return '';
  return `${w.icon} ${w.tmin}–${w.tmax}°, ${w.text}${w.rain >= 40 ? `, дождь ${w.rain}%` : ''}`;
}

/** Безопасно: при недоступности сервиса — пусто, приложение работает дальше. */
export async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try { return await p; } catch { return fallback; }
}

export const placeFor = (city?: string | null): Place => PLACES.find((p) => p.name === city) ?? DEFAULT_PLACE;

/** Сводка «что за дни впереди» для контекста Кэла. */
export async function outlook(city: string | undefined, from: string, days = 8) {
  const place = placeFor(city);
  const to = addDays(from, days - 1);
  const [jd, wx] = await Promise.all([safe(jewishDays(from, to, place), {}), safe(weather(place), [])]);
  const lines: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const parts = [describeJewishDay(jd[d]), describeWeather(wx.find((w) => w.date === d))].filter(Boolean);
    if (parts.length) lines.push(`${d}: ${parts.join(' · ')}`);
  }
  return { jewish: jd, weather: wx, text: lines.join('\n') };
}
