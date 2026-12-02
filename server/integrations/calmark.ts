// Calmark: запись к барберу.
// Официального API у Calmark не найдено. Режимы:
//  - test:    детерминированные тестовые слоты, реальная запись не создаётся;
//  - handoff: помощник готовит параметры, финальный шаг вы делаете на calmark.io;
//  - browser: управляемый браузер (Playwright) читает свободные часы; финальную кнопку записи
//             НИКОГДА не нажимает — передаёт шаг вам. Из облачных дата-центров страницу закрывает
//             проверка Cloudflare; обходить её мы не пытаемся.
import { DateTime } from 'luxon';
import { TZ, dowSun, hhmm, minutesOfDay } from '../../shared/time.js';
import { config } from '../config.js';

export interface CalmarkService { id: string; name: string; name_ru: string; duration_min: number }
export interface CalmarkMaster { id: string; name: string; prices: Record<string, number> }
export interface Catalog {
  business: string; address: string; url: string;
  services: CalmarkService[]; masters: CalmarkMaster[];
  source: 'test' | 'live'; checked_at: string;
}

export type SlotSearch =
  | { kind: 'slots'; slots: string[]; mode: 'test' | 'live' } // HH:mm начала
  | { kind: 'handoff'; url: string; reason: string; steps: string[] };

export type BookResult =
  | { kind: 'confirmed'; booking_ref: string; mode: 'test' }
  | { kind: 'handoff'; url: string; reason: string; steps: string[] };

const BUSINESS = 'GASANBARBERSHOP';
const ADDRESS = 'כיכר המייסדים 4, ראשון לציון';

// Услуги со страницы Calmark (проверено 2026-12-02 с домашнего интернета).
// Цены по мастерам известны только для мужской стрижки (Gasan 120 ₪, Misha 100 ₪);
// для остального на странице указано «от» — используем как ориентир.
const TEST_CATALOG: Omit<Catalog, 'url' | 'checked_at'> = {
  business: BUSINESS,
  address: ADDRESS,
  source: 'test',
  services: [
    { id: 'mens-cut', name: 'תספורת גבר', name_ru: 'Мужская стрижка', duration_min: 30 },
    { id: 'cut-beard', name: 'תספורת + זקן', name_ru: 'Стрижка + борода', duration_min: 30 },
    { id: 'scissors', name: 'תספורת מספריים', name_ru: 'Стрижка ножницами', duration_min: 40 },
    { id: 'vip-long', name: 'VIP Signature Haircut', name_ru: 'VIP-стрижка (длинные волосы)', duration_min: 45 },
    { id: 'kid', name: 'תספורת ילד', name_ru: 'Детская стрижка (до 8 лет)', duration_min: 30 },
    { id: 'beard', name: 'סידור זקן', name_ru: 'Оформление бороды', duration_min: 30 },
    { id: 'nose-wax', name: 'שעווה באף', name_ru: 'Воск: нос', duration_min: 10 },
    { id: 'ear-wax', name: 'שעווה באוזניים', name_ru: 'Воск: уши', duration_min: 10 },
  ],
  masters: [
    { id: 'gasan', name: 'Gasan', prices: { 'mens-cut': 120, 'cut-beard': 120, scissors: 150, 'vip-long': 150, kid: 120, beard: 50, 'nose-wax': 20, 'ear-wax': 20 } },
    { id: 'misha', name: 'Misha', prices: { 'mens-cut': 100, 'cut-beard': 120, scissors: 150, 'vip-long': 150, kid: 120, beard: 50, 'nose-wax': 20, 'ear-wax': 20 } },
  ],
};

export function catalog(url: string): Catalog {
  return { ...TEST_CATALOG, url, checked_at: new Date().toISOString(), source: config.calmarkMode === 'test' ? 'test' : 'live' };
}

export function resolveService(cat: Catalog, q?: string) {
  const s = (q ?? '').toLowerCase();
  return (
    cat.services.find((x) => x.id === s || x.name === q || x.name_ru.toLowerCase() === s) ??
    cat.services.find((x) => s && (x.name_ru.toLowerCase().includes(s) || x.name.includes(q ?? '\u0000'))) ??
    (s.includes('бород') && s.includes('стриж') ? cat.services.find((x) => x.id === 'cut-beard') : undefined) ??
    (s.includes('бород') ? cat.services.find((x) => x.id === 'beard') : undefined) ??
    (s.includes('дет') || s.includes('сын') ? cat.services.find((x) => x.id === 'kid') : undefined) ??
    (s.includes('ножниц') ? cat.services.find((x) => x.id === 'scissors') : undefined) ??
    cat.services[0]
  );
}

export function resolveMaster(cat: Catalog, q?: string) {
  const s = (q ?? '').toLowerCase();
  const alias: Record<string, string> = { 'гасан': 'gasan', 'гасану': 'gasan', 'миша': 'misha', 'мише': 'misha' };
  const id = alias[s] ?? s;
  return cat.masters.find((m) => m.id === id || m.name.toLowerCase() === id) ?? null;
}

// ---- Тестовый режим ----

function hash(str: string) {
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function testHours(date: string): [string, string] | null {
  const d = dowSun(date);
  if (d === 6) return null; // суббота — закрыто
  if (d === 5) return ['09:00', '15:00']; // пятница — короткий день
  return ['10:00', '20:00'];
}

/** Тестовые свободные слоты. `checks` моделирует появление окна при повторной проверке. */
export function testSlots(date: string, master: string, durationMin: number, checks = 0): string[] {
  const hours = testHours(date);
  if (!hours) return [];
  const out: string[] = [];
  for (let m = minutesOfDay(hours[0]); m + durationMin <= minutesOfDay(hours[1]); m += 30) {
    const t = hhmm(m);
    // Пятница после 14:00 у Gasan всегда занята — сценарий «всё занято, покажи воскресенье».
    if (dowSun(date) === 5 && master === 'gasan' && m >= 14 * 60) continue;
    const busy = hash(`${date}|${master}|${t}`) % 100 < 55;
    if (!busy) out.push(t);
  }
  // «Поймай окошко»: на второй проверке освобождается 18:30 (если день рабочий и слот был занят)
  if (checks >= 1 && hours[1] >= '19:00' && !out.includes('18:30')) out.push('18:30');
  return out.sort();
}

// ---- Живые режимы ----

function handoffSteps(cat: Catalog, service: CalmarkService, master: CalmarkMaster, date: string, time?: string) {
  const d = DateTime.fromISO(date, { zone: TZ }).toFormat('dd.MM');
  return [
    `Откройте страницу ${cat.business} на Calmark`,
    `Услуга: «${service.name}» (${service.name_ru})`,
    `Мастер: ${master.name}`,
    `Дата: ${d}${time ? `, время ${time}` : ''}`,
    'Подтвердите запись (Calmark может попросить телефон и SMS-код)',
    'Вернитесь и нажмите «Я записался» или пришлите скрин подтверждения',
  ];
}

async function browserSlots(url: string, service: CalmarkService, master: CalmarkMaster, date: string): Promise<SlotSearch> {
  let chromium: any;
  try {
    ({ chromium } = await import(/* @vite-ignore */ 'playwright' as string));
  } catch {
    return { kind: 'handoff', url, reason: 'Playwright не установлен на сервере', steps: [] };
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ locale: 'he-IL', viewport: { width: 390, height: 844 } });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(4000);
    const title: string = await page.title();
    const body: string = await page.innerText('body').catch(() => '');
    if (/just a moment|רק רגע|אימות אבטחה|verify you are human/i.test(title + body)) {
      return { kind: 'handoff', url, reason: 'Calmark показал проверку безопасности (Cloudflare) — продолжите в Safari', steps: [] };
    }
    // Путь, проверенный вручную: услуга → мастер → дата → свободные часы.
    await page.getByText(service.name, { exact: false }).first().click({ timeout: 8000 });
    await page.getByText(master.name, { exact: false }).first().click({ timeout: 8000 });
    const day = String(DateTime.fromISO(date).day);
    await page.getByRole('button', { name: new RegExp(`^${day}$`) }).first().click({ timeout: 8000 });
    await page.waitForTimeout(1500);
    const texts: string[] = await page.locator('button, [role=button], div').allInnerTexts();
    const slots = [...new Set(texts.map((t) => t.trim()).filter((t) => /^\d{1,2}:\d{2}$/.test(t)))].map((t) => t.padStart(5, '0')).sort();
    return { kind: 'slots', slots, mode: 'live' };
  } catch (e: any) {
    return { kind: 'handoff', url, reason: `Не удалось пройти страницу автоматически: ${e.message?.slice(0, 120)}`, steps: [] };
  } finally {
    await browser.close();
  }
}

export async function findSlots(opts: { url: string; date: string; master: CalmarkMaster; service: CalmarkService; checks?: number }): Promise<SlotSearch> {
  const cat = catalog(opts.url);
  const mode = config.calmarkMode;
  if (mode === 'test') return { kind: 'slots', slots: testSlots(opts.date, opts.master.id, opts.service.duration_min, opts.checks), mode: 'test' };
  if (mode === 'browser') {
    const r = await browserSlots(opts.url, opts.service, opts.master, opts.date);
    if (r.kind === 'handoff') r.steps = handoffSteps(cat, opts.service, opts.master, opts.date);
    return r;
  }
  return {
    kind: 'handoff', url: opts.url,
    reason: 'Свободное время у барбера видно только на странице Calmark — время выберите там',
    steps: handoffSteps(cat, opts.service, opts.master, opts.date),
  };
}

export async function book(opts: { url: string; date: string; time: string; master: CalmarkMaster; service: CalmarkService }): Promise<BookResult> {
  const cat = catalog(opts.url);
  if (config.calmarkMode === 'test') {
    return { kind: 'confirmed', booking_ref: `TEST-${hash(opts.date + opts.time + opts.master.id).toString(36).toUpperCase()}`, mode: 'test' };
  }
  // Финальный шаг бронирования не автоматизирован: подтверждение, вход и SMS — на стороне Calmark.
  return {
    kind: 'handoff', url: opts.url,
    reason: 'Запись подтверждается на странице Calmark (там же может понадобиться SMS-код)',
    steps: handoffSteps(cat, opts.service, opts.master, opts.date, opts.time),
  };
}
