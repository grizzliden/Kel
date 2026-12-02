// Дни рождения близких: ближайшая дата, возраст, попадание в диапазон.
import { DateTime } from 'luxon';
import { TZ } from './time.js';

export interface Person {
  id: string;
  name: string; // «Мама», «Саша»
  relation: string; // «мама», «друг», «коллега» — необязательно
  birthday: string; // YYYY-MM-DD или --MM-DD, если год неизвестен
  notes: string; // идеи подарков и т. п.
  remind_days: number[]; // за сколько дней напомнить: 7, 1, 0
}

export const DEFAULT_REMIND = [7, 1, 0];

export function parseBirthday(b: string): { year: number | null; month: number; day: number } | null {
  const m = b.match(/^(\d{4}|-)-?(\d{2})-(\d{2})$/) ?? b.match(/^--(\d{2})-(\d{2})$/);
  if (!m) return null;
  if (m.length === 3) return { year: null, month: +m[1], day: +m[2] };
  return { year: m[1] === '-' ? null : +m[1], month: +m[2], day: +m[3] };
}

/** Дата праздника в нужном году (29 февраля в невисокосный — 28-го). */
function inYear(month: number, day: number, year: number): DateTime {
  const first = DateTime.fromObject({ year, month, day: 1 }, { zone: TZ });
  return first.set({ day: Math.min(day, first.daysInMonth!) });
}

export interface BirthdayHit { person: Person; date: string; age: number | null; daysLeft: number }

/** Ближайший день рождения начиная с `from` (включительно). */
export function nextBirthday(p: Person, from: string): BirthdayHit | null {
  const b = parseBirthday(p.birthday);
  if (!b) return null;
  const f = DateTime.fromISO(from, { zone: TZ });
  let d = inYear(b.month, b.day, f.year);
  if (d.toISODate()! < from) d = inYear(b.month, b.day, f.year + 1);
  return { person: p, date: d.toISODate()!, age: b.year ? d.year - b.year : null, daysLeft: Math.round(d.diff(f.startOf('day'), 'days').days) };
}

/** Все дни рождения в [from, to] (даты включительно), по возрастанию. */
export function birthdaysInRange(people: Person[], from: string, to: string): BirthdayHit[] {
  const out: BirthdayHit[] = [];
  for (const p of people) {
    let h = nextBirthday(p, from);
    while (h && h.date <= to) {
      out.push(h);
      h = nextBirthday(p, DateTime.fromISO(h.date).plus({ days: 1 }).toISODate()!);
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.person.name.localeCompare(b.person.name));
}

const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

export const ageLabel = (age: number | null) => (age ? `${age} ${plural(age, 'год', 'года', 'лет')}` : '');

export function birthdayTitle(h: BirthdayHit) {
  return `🎂 ${h.person.name}${h.age ? ` — ${ageLabel(h.age)}` : ''}`;
}

export function whenLabel(daysLeft: number) {
  if (daysLeft === 0) return 'сегодня';
  if (daysLeft === 1) return 'завтра';
  return `через ${daysLeft} ${plural(daysLeft, 'день', 'дня', 'дней')}`;
}
