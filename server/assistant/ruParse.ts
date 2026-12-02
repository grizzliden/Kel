// Разбор русских фраз о датах и времени. Используется локальным режимом (без ИИ).
import { DateTime } from 'luxon';
import { TZ, addDays } from '../../shared/time.js';

const WD: [RegExp, number][] = [
  [/воскресень|воскресен/, 0], [/понедельн/, 1], [/вторн/, 2], [/сред[уаые]/, 3], [/четверг/, 4], [/пятниц/, 5], [/суббот/, 6],
];
const MONTHS: [RegExp, number][] = [
  [/январ/, 1], [/феврал/, 2], [/март/, 3], [/апрел/, 4], [/ма[яй]/, 5], [/июн/, 6], [/июл/, 7], [/август/, 8], [/сентябр/, 9], [/октябр/, 10], [/ноябр/, 11], [/декабр/, 12],
];
const NUM_WORDS: Record<string, number> = {
  'час': 13, 'одного': 13, 'двух': 14, 'два': 14, 'трёх': 15, 'трех': 15, 'три': 15, 'четырёх': 16, 'четырех': 16, 'четыре': 16,
  'пяти': 17, 'пять': 17, 'шести': 18, 'шесть': 18, 'семи': 19, 'семь': 19, 'восьми': 20, 'восемь': 20, 'девяти': 9, 'девять': 9,
  'десяти': 10, 'десять': 10, 'одиннадцати': 11, 'одиннадцать': 11, 'двенадцати': 12, 'двенадцать': 12, 'полудня': 12, 'полдень': 12,
};

export const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

/** Ближайший день недели (сегодня включительно). */
export function nextWeekday(today: string, dow: number): string {
  const d = DateTime.fromISO(today, { zone: TZ });
  const cur = d.weekday % 7;
  return addDays(today, (dow - cur + 7) % 7);
}

export interface DateHit { date: string; match: string; deadline: boolean }

/** Ищет дату в тексте. deadline=true для «до пятницы», «к среде». */
export function findDate(text: string, today: string): DateHit | null {
  const t = norm(text);
  let m: RegExpMatchArray | null;
  if ((m = t.match(/(?:^|\s)(до|к|на)?\s*послезавтра/))) return { date: addDays(today, 2), match: m[0], deadline: m[1] === 'до' || m[1] === 'к' };
  if ((m = t.match(/(?:^|\s)(до|к|на)?\s*завтра/))) return { date: addDays(today, 1), match: m[0], deadline: m[1] === 'до' || m[1] === 'к' };
  if ((m = t.match(/(?:^|\s)(до|к|на)?\s*сегодня/))) return { date: today, match: m[0], deadline: m[1] === 'до' || m[1] === 'к' };
  if ((m = t.match(/через\s+(\d+|один|два|три|неделю)\s*(дн[яей]|день)?/))) {
    const n = m[1] === 'неделю' ? 7 : ({ один: 1, два: 2, три: 3 } as Record<string, number>)[m[1]] ?? parseInt(m[1], 10);
    return { date: addDays(today, n), match: m[0], deadline: false };
  }
  if ((m = t.match(/(?:^|\s)(до|к|на|в|во)?\s*(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?!\d|:)/))) {
    const d = DateTime.fromISO(today, { zone: TZ });
    let y = m[4] ? parseInt(m[4], 10) : d.year;
    if (y < 100) y += 2000;
    let dt = DateTime.fromObject({ year: y, month: +m[3], day: +m[2] }, { zone: TZ });
    if (!m[4] && dt.toISODate()! < today) dt = dt.plus({ years: 1 });
    if (dt.isValid) return { date: dt.toISODate()!, match: m[0], deadline: m[1] === 'до' || m[1] === 'к' };
  }
  if ((m = t.match(/(?:^|\s)(до|к|на|в)?\s*(\d{1,2})\s+(январ\S*|феврал\S*|март\S*|апрел\S*|ма[яй]\S*|июн\S*|июл\S*|август\S*|сентябр\S*|октябр\S*|ноябр\S*|декабр\S*)/))) {
    const month = MONTHS.find(([re]) => re.test(m![3]))![1];
    const d = DateTime.fromISO(today, { zone: TZ });
    let dt = DateTime.fromObject({ year: d.year, month, day: +m[2] }, { zone: TZ });
    if (dt.toISODate()! < today) dt = dt.plus({ years: 1 });
    return { date: dt.toISODate()!, match: m[0], deadline: m[1] === 'до' || m[1] === 'к' };
  }
  for (const [re, dow] of WD) {
    const r = new RegExp(`(?:^|\\s)(до|к|ко|на|в|во)?\\s*(следующ\\S*\\s+)?(${re.source})\\S*`);
    if ((m = t.match(r))) {
      let date = nextWeekday(today, dow);
      if (m[2]) date = addDays(date, date === today ? 7 : 7);
      return { date, match: m[0], deadline: m[1] === 'до' || m[1] === 'к' || m[1] === 'ко' };
    }
  }
  return null;
}

export interface TimeHit { time?: string; after?: string; before?: string; afterWork?: boolean; match: string[] }

function hour(raw: string, minutes?: string, period?: string): string | null {
  let h: number;
  if (/^\d+$/.test(raw)) {
    h = parseInt(raw, 10);
    if (period && /вечер|дня|ночи/.test(period) && h < 12) h += 12;
    else if (!period && !minutes && h >= 1 && h <= 7) h += 12; // «в 5» обычно 17:00
  } else {
    const w = NUM_WORDS[raw];
    if (w === undefined) return null;
    h = w;
    if (period && /утр/.test(period) && h > 12) h -= 12;
  }
  if (h > 23) return null;
  const m = minutes ? parseInt(minutes, 10) : 0;
  if (m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const H = '(\\d{1,2}|час|одного|двух|два|тр[её]х|три|четыр[её]х|четыре|пяти|пять|шести|шесть|семи|семь|восьми|восемь|девяти|девять|десяти|десять|одиннадцати|одиннадцать|двенадцати|двенадцать|полудня|полдень)';
const MIN = '(?:[:.](\\d{2}))?(?:\\s*час(?:а|ов)?)?';
const PERIOD = '(?:\\s*(утра|вечера|дня|ночи))?';

export function findTime(text: string): TimeHit {
  const t = norm(text);
  const hit: TimeHit = { match: [] };
  let m: RegExpMatchArray | null;
  if ((m = t.match(/после\s+работы/))) { hit.afterWork = true; hit.match.push(m[0]); }
  if ((m = t.match(new RegExp(`с\\s+${H}${MIN}${PERIOD}\\s+до\\s+${H}${MIN}${PERIOD}`)))) {
    hit.time = hour(m[1], m[2], m[3] ?? m[6]) ?? undefined;
    hit.before = hour(m[4], m[5], m[6]) ?? undefined;
    hit.match.push(m[0]);
    return hit;
  }
  if ((m = t.match(new RegExp(`после\\s+${H}${MIN}${PERIOD}`)))) { hit.after = hour(m[1], m[2], m[3]) ?? undefined; hit.match.push(m[0]); }
  if ((m = t.match(new RegExp(`(?:^|\\s)до\\s+${H}${MIN}${PERIOD}(?!\\S)`))) && /\d|час|полудн|двух|тр|четыр|пят|шест|сем|восьм|девят|десят|двенадцат/.test(m[1])) {
    hit.before = hour(m[1], m[2], m[3]) ?? undefined; hit.match.push(m[0]);
  }
  if ((m = t.match(new RegExp(`(?:^|\\s)(?:в|во|к|на)\\s+${H}${MIN}${PERIOD}(?![\\d.]|\\s*(?:январ|феврал|март|апрел|ма[яй]|июн|июл|август|сентябр|октябр|ноябр|декабр))`)))) {
    const v = hour(m[1], m[2], m[3]);
    if (v) { hit.time = v; hit.match.push(m[0]); }
  }
  if (!hit.time && (m = t.match(/(?:^|\s)(\d{1,2}):(\d{2})/)) && !hit.after && !hit.before) {
    hit.time = hour(m[1], m[2]) ?? undefined; hit.match.push(m[0]);
  }
  if (!hit.time && !hit.after && !hit.afterWork) {
    if ((m = t.match(/(?:^|\s)утром/))) { hit.time = '09:00'; hit.match.push(m[0]); }
    else if ((m = t.match(/(?:^|\s)(дн[её]м|в обед)/))) { hit.time = '13:00'; hit.match.push(m[0]); }
    else if ((m = t.match(/(?:^|\s)вечером/))) { hit.time = '19:00'; hit.match.push(m[0]); }
    else if ((m = t.match(/(?:^|\s)ночью/))) { hit.time = '22:00'; hit.match.push(m[0]); }
  }
  return hit;
}

const FILLER = /(?:^|\s)(мне|нужно|надо|необходимо|ещ[её]|также|а также|потом|пожалуйста|не забыть|напомни|по работе|лично)(?=\s|$)/g;

export function cleanTitle(text: string, remove: string[]): string {
  let t = norm(text);
  for (const r of remove) if (r) t = t.replace(norm(r), ' ');
  t = t.replace(FILLER, ' ').replace(/\s+(и|а)\s*$/, '').replace(/^\s*(и|а)\s+/, '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[,.;:\s-]+|[,.;:\s-]+$/g, '');
  // вернуть исходный регистр, если удаётся
  const idx = text.toLowerCase().replace(/ё/g, 'е').indexOf(t);
  const out = idx >= 0 ? text.slice(idx, idx + t.length) : t;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Делит фразу на отдельные дела: «…, до пятницы …, ещё нужно …». */
export function splitItems(text: string): string[] {
  return text
    .split(/[;\n]|[.,](?!\d)|\s+(?:и ещ[её]|а ещ[её]|ещ[её]|а также|потом)\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);
}

// ---- Повторы: «каждый вторник», «по вторникам и четвергам», «каждый месяц 10-го», «раз в год» ----
import type { Recurrence } from '../../shared/recurrence.js';

const WD_PLURAL: [RegExp, number][] = [
  [/воскресень/, 0], [/понедельник/, 1], [/вторник/, 2], [/сред/, 3], [/четверг/, 4], [/пятниц/, 5], [/суббот/, 6],
];

export interface RecurrenceHit { rec: Recurrence; date?: string; match: string[] }

export function findRecurrence(text: string, today: string): RecurrenceHit | null {
  const t = norm(text);
  let m: RegExpMatchArray | null;
  if ((m = t.match(/кажд\S*\s+день|ежедневно/))) return { rec: { freq: 'daily' }, match: [m[0]] };
  if ((m = t.match(/по\s+((?:понедельникам|вторникам|средам|четвергам|пятницам|субботам|воскресеньям)(?:\s*(?:,|и)\s*(?:понедельникам|вторникам|средам|четвергам|пятницам|субботам|воскресеньям))*)/))) {
    const days = WD_PLURAL.filter(([re]) => re.test(m![1])).map(([, d]) => d);
    const first = days.map((d) => nextWeekday(today, d)).sort()[0];
    return { rec: { freq: 'weekly', byweekday: days }, date: first, match: [m[0]] };
  }
  if ((m = t.match(/кажд\S*\s+(понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)/))) {
    const d = WD.find(([re]) => re.test(m![1]))![1];
    return { rec: { freq: 'weekly', byweekday: [d] }, date: nextWeekday(today, d), match: [m[0]] };
  }
  if ((m = t.match(/кажд\S*\s+(\d+\s+)?недел\S*|еженедельно/))) {
    const interval = m[1] ? parseInt(m[1], 10) : 1;
    return { rec: { freq: 'weekly', interval }, match: [m[0]] };
  }
  if ((m = t.match(/(?:кажд\S*\s+месяц\S*|ежемесячно)(?:\s+(\d{1,2})(?:-?го|\s+числа))?/)) || (m = t.match(/(\d{1,2})(?:-?го|\s+числа)\s+кажд\S*\s+месяц\S*/))) {
    const day = m[1] ? parseInt(m[1], 10) : null;
    let date: string | undefined;
    if (day && day >= 1 && day <= 31) {
      const d = DateTime.fromISO(today, { zone: TZ });
      let dt = d.set({ day: Math.min(day, d.daysInMonth!) });
      if (dt.toISODate()! < today) { const nx = d.plus({ months: 1 }); dt = nx.set({ day: Math.min(day, nx.daysInMonth!) }); }
      date = dt.toISODate()!;
    }
    return { rec: { freq: 'monthly' }, date, match: [m[0]] };
  }
  if ((m = t.match(/кажд\S*\s+год|ежегодно|раз\s+в\s+год/))) return { rec: { freq: 'yearly' }, match: [m[0]] };
  return null;
}

// ---- Дни рождения: «у мамы день рождения 14 марта 1966», «день рождения Саши 3.05» ----
const MONTH_STEMS = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

/** Родительный → именительный для типичных имён и родственников (мамы → мама, Саши → Саша, Олега → Олег). */
export function nominative(gen: string): string {
  const w = gen.trim();
  let n = w;
  if (/ея$/i.test(w)) n = w.replace(/ея$/i, 'ей');
  else if (/ы$/i.test(w)) n = w.replace(/ы$/i, 'а');
  else if (/[шжчщкгх]и$/i.test(w)) n = w.replace(/и$/i, 'а');
  else if (/и$/i.test(w)) n = w.replace(/и$/i, 'я');
  else if (/[бвгдзклмнпрстфхцчшщ]а$/i.test(w) && w.length > 3) n = w.replace(/а$/i, '');
  return n.charAt(0).toUpperCase() + n.slice(1);
}

export function findBirthday(text: string): { name: string; date: string } | null {
  const t = norm(text);
  const m =
    t.match(/у\s+([а-яa-z-]+)\s+(?:день\s+рождени[яе]|др)\s+(.+)$/) ??
    t.match(/(?:день\s+рождени[яе]|др)\s+(?:у\s+)?([а-яa-z-]+)\s+(.+)$/);
  if (!m) return null;
  const rest = m[2];
  let day: number, month: number, year: number | null = null;
  let d = rest.match(/(\d{1,2})\s+([а-я]+)(?:\s+(\d{4}))?/);
  if (d) {
    const mi = MONTH_STEMS.findIndex((s) => d![2].startsWith(s));
    if (mi < 0) return null;
    day = +d[1]; month = mi + 1; year = d[3] ? +d[3] : null;
  } else if ((d = rest.match(/(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?/))) {
    day = +d[1]; month = +d[2]; year = d[3] ? (+d[3] < 100 ? 1900 + +d[3] : +d[3]) : null;
  } else return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const mm = String(month).padStart(2, '0'), dd = String(day).padStart(2, '0');
  return { name: nominative(m[1]), date: year ? `${year}-${mm}-${dd}` : `--${mm}-${dd}` };
}
