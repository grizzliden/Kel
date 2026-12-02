// Сценарий записи к барберу: поиск слота → сверка с ежедневником → запись/передача шага → календарь.
import type { CalendarEvent, Errand, ErrandOption } from '../../shared/types.js';
import { addDays, dowSun, humanDate, inDay, localToISO, minutesOfDay, onDay, relativeDay } from '../../shared/time.js';
import { createErrand, createEvent, eventsOnDay, freeTime, isFree, updateErrand } from '../domain.js';
import { book, catalog, findSlots, resolveMaster, resolveService, type CalmarkMaster, type CalmarkService } from '../integrations/calmark.js';
import type { UserStore } from '../store/types.js';
import { config } from '../config.js';
import { notify } from '../push.js';
import { jewishDays, placeFor, safe } from '../integrations/local.js';

export interface BarberRequest {
  date: string;
  after?: string | null; // HH:mm
  before?: string | null;
  master?: string | null;
  service?: string | null;
  alt_date?: string | null; // разрешённый запасной день («если всё занято, покажи воскресенье»)
}

interface Ctx { s: UserStore; url: string; master: CalmarkMaster; service: CalmarkService; price: number | undefined }

async function ctx(s: UserStore, req: Pick<BarberRequest, 'master' | 'service'>): Promise<Ctx> {
  const settings = await s.getSettings();
  const cat = catalog(settings.calmark.url);
  const master = resolveMaster(cat, req.master ?? settings.calmark.master) ?? cat.masters[0];
  const service = resolveService(cat, req.service ?? settings.calmark.service);
  return { s, url: settings.calmark.url, master, service, price: master.prices[service.id] };
}

const HE_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const mode = () => (config.calmarkMode === 'test' ? 'test' : 'live') as 'test' | 'live';

/** Уже есть запись к барберу в этот день? (повтор команды не должен создавать вторую запись) */
export async function existingBarber(s: UserStore, date: string) {
  const ev = (await eventsOnDay(s, date)).find((e) => e.source === 'calmark' && e.status !== 'cancelled');
  if (ev) return { event: ev as CalendarEvent, errand: null as Errand | null };
  const errands = await s.list<Errand>('errands', { filters: [{ field: 'type', op: 'eq', value: 'calmark_booking' }] });
  const errand = errands.find((e) => e.result?.slot?.date === date && ['submitted', 'confirmed', 'needs_user_action'].includes(e.status));
  return errand ? { event: null, errand } : null;
}

async function fittingSlots(c: Ctx, date: string, after?: string | null, before?: string | null, checks = 0) {
  const r = await findSlots({ url: c.url, date, master: c.master, service: c.service, checks });
  if (r.kind === 'handoff') return r;
  const fits: string[] = [];
  for (const t of r.slots) {
    if (after && minutesOfDay(t) < minutesOfDay(after)) continue;
    if (before && minutesOfDay(t) + c.service.duration_min > minutesOfDay(before)) continue;
    const start = localToISO(date, t);
    if (Date.parse(start) < Date.now() + 30 * 60000) continue; // не предлагать прошедшее время
    const end = new Date(Date.parse(start) + c.service.duration_min * 60000).toISOString();
    if ((await isFree(c.s, start, end)).free) fits.push(t);
  }
  return { kind: 'slots' as const, slots: fits, all: r.slots };
}

const slotLabel = (c: Ctx, date: string, t: string) => `${relativeDay(date)} в ${t} — ${c.master.name}${c.price ? `, ${c.price} ₪` : ''}`;

export async function requestBarber(s: UserStore, req: BarberRequest) {
  const c = await ctx(s, req);
  const dup = await existingBarber(s, req.date);
  if (dup) {
    return {
      status: 'duplicate' as const,
      message: dup.event
        ? `Вы уже записаны: ${dup.event.title}, ${inDay(req.date)} ${new Date(dup.event.start_at).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' })}. Новую запись не создаю.`
        : `По этому дню уже есть поручение «${dup.errand!.title}» (${dup.errand!.status}). Новую запись не создаю.`,
      errand: dup.errand, event: dup.event,
    };
  }
  const windowTxt = `${req.after ? `после ${req.after}` : ''}${req.before ? ` до ${req.before}` : ''}`.trim();
  const errand = await createErrand(s, {
    type: 'calmark_booking',
    title: `Стрижка у ${c.master.name}, ${relativeDay(req.date)}${windowTxt ? ' ' + windowTxt : ''}`,
    status: 'searching', mode: mode(),
    params: { ...req, master: c.master.id, service: c.service.id },
    sources: [{ kind: 'calmark', title: `Calmark — ${c.master.name}, ${c.service.name}`, url: c.url }],
  });

  const r = await fittingSlots(c, req.date, req.after, req.before);
  if (r.kind === 'handoff') {
    // Подсказка: когда вы свободны в нужный день (с учётом длительности услуги)
    const free = (await freeTime(s, req.date, req.after ?? '08:00', req.before ?? '21:00', c.service.duration_min))
      .map((w) => `${w.start}–${w.end}`);
    const settings = await s.getSettings();
    const jd = (await safe(jewishDays(req.date, req.date, placeFor(settings.city)), {} as Record<string, any>))[req.date];
    const dayWarn = jd?.closed ? ` Внимание: ${inDay(req.date)} ${jd.holidays.length ? jd.holidays.join(', ') : 'шаббат'} — барбершоп, скорее всего, закрыт.` : jd?.shortDay ? ` ${cap(inDay(req.date))} короткий день${jd.candles ? ` (свечи в ${jd.candles})` : ''} — ищите время пораньше.` : '';
    const freeTxt = (free.length ? `Вы свободны ${inDay(req.date)}: ${free.join(', ')}.` : `${cap(inDay(req.date))} в этом промежутке у вас всё занято.`) + dayWarn;
    const e = await updateErrand(s, errand.id, {
      status: 'needs_user_action', handoff_url: r.url,
      result: {
        ...errand.result,
        free_windows: free,
        // Шпаргалка для страницы Calmark: те же надписи, что на их экранах
        cheat: {
          service_he: c.service.name, service_ru: c.service.name_ru, duration_min: c.service.duration_min,
          master: c.master.name, price: c.price ?? null,
          date: req.date, day_he: HE_DAYS[dowSun(req.date)], day_num: Number(req.date.slice(8)),
          free,
        },
      },
      question: `${freeTxt} ${r.reason}. Шаги: ${r.steps.join(' → ')}`,
      options: [
        { id: 'booked_confirmed', label: 'Я записался, Calmark подтвердил', payload: { date: req.date } },
        { id: 'booked_pending', label: 'Отправил, ждёт подтверждения', payload: { date: req.date } },
      ],
    }, r.reason);
    return { status: 'handoff' as const, errand: e, message: `${freeTxt} Время выберите на странице Calmark — ссылка в «Поручениях». Потом нажмите «Я записался».` };
  }

  if (r.slots.length) {
    // В заданных пределах — записываем сразу на самое раннее подходящее время.
    return bookSlot(s, errand.id, req.date, r.slots[0]);
  }

  // В заданный день ничего нет — собираем варианты, но записываем только после согласования.
  const options: ErrandOption[] = [];
  const altDays = req.alt_date ? [req.alt_date] : [1, 2, 3, 4].map((n) => addDays(req.date, n)).filter((d) => dowSun(d) !== 6).slice(0, 2);
  for (const d of altDays) {
    const ar = await fittingSlots(c, d, req.after, req.before);
    if (ar.kind === 'slots') for (const t of ar.slots.slice(0, 3)) options.push({ id: `slot:${d}:${t}`, label: slotLabel(c, d, t), payload: { date: d, time: t } });
  }
  options.push({ id: 'watch', label: `Поймать окошко ${relativeDay(req.date)}${windowTxt ? ' ' + windowTxt : ''}`, payload: { date: req.date, after: req.after, before: req.before } });
  const busyReason = r.all.length ? 'все подходящие часы заняты или пересекаются с вашим календарём' : 'свободных часов нет';
  const q = `${cap(inDay(req.date))}${windowTxt ? ' ' + windowTxt : ''} у ${c.master.name} ${busyReason}. Выберите вариант${req.alt_date ? ` ${onDay(req.alt_date)}` : ''} или включите «Поймай окошко». Также можно встать в лист ожидания на странице Calmark.`;
  const e = await updateErrand(s, errand.id, { status: 'needs_confirmation', question: q, options, handoff_url: c.url }, 'В заданное время свободных слотов нет');
  return { status: 'no_slots' as const, errand: e, message: q, options };
}

export async function bookSlot(s: UserStore, errandId: string, date: string, time: string) {
  const errand = await s.get<Errand>('errands', errandId);
  if (!errand) throw new Error('Поручение не найдено');
  const c = await ctx(s, { master: errand.params.master, service: errand.params.service });
  const dup = await existingBarber(s, date);
  if (dup && dup.errand?.id !== errandId) {
    return { status: 'duplicate' as const, errand, message: 'На этот день уже есть запись к барберу — вторую не создаю.' };
  }
  const start = localToISO(date, time);
  const end = new Date(Date.parse(start) + c.service.duration_min * 60000).toISOString();
  const free = await isFree(s, start, end);
  if (!free.free) {
    return { status: 'conflict' as const, errand, message: `${time} пересекается с «${free.conflicts[0].title}». Выберите другое время.` };
  }
  const res = await book({ url: c.url, date, time, master: c.master, service: c.service });
  const slot = { date, time, master: c.master.name, service: c.service.name, price: c.price };
  if (res.kind === 'handoff') {
    const e = await updateErrand(s, errandId, {
      status: 'needs_user_action', handoff_url: res.url, result: { ...errand.result, slot },
      question: `${res.reason}. Шаги: ${res.steps.join(' → ')}`,
      options: [
        { id: 'booked_confirmed', label: 'Calmark подтвердил запись', payload: { date, time } },
        { id: 'booked_pending', label: 'Отправил, ждёт подтверждения', payload: { date, time } },
      ],
    }, `Подходящее время: ${relativeDay(date)} ${time}. Нужен ваш шаг на Calmark`);
    return { status: 'handoff' as const, errand: e, message: `Нашёл ${inDay(date)} в ${time} у ${c.master.name}. Финальный шаг — на Calmark: открыл ссылку в поручении.` };
  }
  const { event } = await createEvent(s, {
    title: `Стрижка — ${c.master.name}`, date, start_time: time, duration_min: c.service.duration_min,
    location: `${catalog(c.url).business}, ${catalog(c.url).address}`, kind: 'appointment', source: 'calmark',
    status: 'confirmed', reminder_min: 60, errand_id: errandId,
    notes: `${c.service.name}${c.price ? `, ${c.price} ₪` : ''}. Номер: ${res.booking_ref}${res.mode === 'test' ? ' (ТЕСТ — реальная запись не создана)' : ''}`,
  });
  const e = await updateErrand(s, errandId, {
    status: 'confirmed', event_id: event.id, question: null, options: [], handoff_url: null,
    result: { ...errand.result, slot, booking_ref: res.booking_ref },
    summary: `Записан к ${c.master.name}: ${humanDate(date)}, ${time}${c.price ? `, ${c.price} ₪` : ''}${res.mode === 'test' ? ' — тестовый режим' : ''}`,
  }, `Запись подтверждена (${res.booking_ref})`);
  return { status: 'booked' as const, errand: e, event, message: `${res.mode === 'test' ? '[Тест] ' : ''}Записал к ${c.master.name} ${onDay(date)}, ${time}${c.price ? `, ${c.price} ₪` : ''}. Добавил в календарь.` };
}

/** Ответ пользователя по поручению (выбор варианта, «я записался», отмена). */
export async function barberAction(s: UserStore, errand: Errand, optionId: string, extra: { time?: string | null } = {}) {
  const opt = errand.options.find((o) => o.id === optionId);
  if (optionId === 'cancel') return { errand: await updateErrand(s, errand.id, { status: 'cancelled', options: [], question: null }, 'Отменено вами'), message: 'Отменил поручение.' };
  if (!opt) throw new Error('Такого варианта нет');
  if (optionId.startsWith('slot:')) {
    const r = await bookSlot(s, errand.id, opt.payload.date, opt.payload.time);
    return { errand: r.errand, message: r.message };
  }
  if (optionId === 'watch') {
    const w = await startWatch(s, { ...errand.params, ...opt.payload, date: opt.payload.date ?? errand.params.date });
    await updateErrand(s, errand.id, { status: 'cancelled', options: [], question: null }, 'Переведено в «Поймай окошко»');
    return { errand: w, message: 'Включил «Поймай окошко». Сообщу, когда появится подходящее время.' };
  }
  if (optionId === 'booked_confirmed' || optionId === 'booked_pending') {
    const c = await ctx(s, { master: errand.params.master, service: errand.params.service });
    const base = errand.result?.slot ?? opt.payload;
    const slot = extra.time ? { ...base, time: extra.time } : base;
    if (!slot?.time) {
      // Время выбирали на Calmark — его нужно узнать у пользователя.
      const e = await updateErrand(s, errand.id, { question: 'На какое время вы записались? Нажмите кнопку ещё раз и укажите время или скажите помощнику: «записался на 14:30».' });
      return { errand: e, message: e.question! };
    }
    const confirmed = optionId === 'booked_confirmed';
    const existing = (await eventsOnDay(s, slot.date)).find((e) => e.errand_id === errand.id);
    const event = existing ?? (await createEvent(s, {
      title: `Стрижка — ${c.master.name}`, date: slot.date, start_time: slot.time, duration_min: c.service.duration_min,
      location: `${catalog(c.url).business}, ${catalog(c.url).address}`, kind: 'appointment', source: 'calmark',
      status: confirmed ? 'confirmed' : 'pending', reminder_min: 60, errand_id: errand.id,
    })).event;
    if (existing) await s.update('events', existing.id, { status: confirmed ? 'confirmed' : 'pending' });
    const e = await updateErrand(s, errand.id, {
      status: confirmed ? 'confirmed' : 'submitted', event_id: event.id, question: null,
      options: confirmed ? [] : [{ id: 'booked_confirmed', label: 'Calmark подтвердил', payload: slot }],
      summary: `${confirmed ? 'Записан' : 'Заявка отправлена'}: ${c.master.name}, ${humanDate(slot.date)} ${slot.time}`,
    }, confirmed ? 'Вы подтвердили запись на Calmark' : 'Заявка отправлена, ждём подтверждения Calmark');
    return { errand: e, message: confirmed ? 'Отметил запись как подтверждённую и добавил в календарь.' : 'Добавил в календарь как «не подтверждено». Отметьте, когда Calmark подтвердит.' };
  }
  throw new Error('Неизвестное действие');
}

// ---- «Поймай окошко» ----

export async function startWatch(s: UserStore, p: { date: string; after?: string | null; before?: string | null; master?: string; service?: string }) {
  const c = await ctx(s, p);
  const windowTxt = `${p.after ? `после ${p.after}` : ''}${p.before ? ` до ${p.before}` : ''}`.trim();
  if (config.calmarkMode === 'handoff') {
    return createErrand(s, {
      type: 'calmark_watch', title: `Окошко у ${c.master.name}: ${relativeDay(p.date)} ${windowTxt}`.trim(),
      status: 'needs_user_action', mode: 'live', params: { ...p, master: c.master.id, service: c.service.id },
      handoff_url: c.url,
      question: 'Автоматически следить за слотами без доступа к Calmark нельзя. Встаньте в лист ожидания на странице Calmark — он пришлёт уведомление сам.',
    });
  }
  return createErrand(s, {
    type: 'calmark_watch', title: `Окошко у ${c.master.name}: ${relativeDay(p.date)} ${windowTxt}`.trim(),
    status: 'searching', mode: mode(), params: { ...p, master: c.master.id, service: c.service.id, checks: 0 },
    next_check_at: new Date(Date.now() + 10 * 60000).toISOString(),
  });
}

export async function checkWatch(s: UserStore, errand: Errand) {
  const p = errand.params;
  if (localToISO(p.date, p.before ?? '23:59') < new Date().toISOString()) {
    return updateErrand(s, errand.id, { status: 'failed', next_check_at: null, summary: 'Подходящее окно так и не появилось' }, 'Время прошло');
  }
  const c = await ctx(s, p);
  const r = await fittingSlots(c, p.date, p.after, p.before, (p.checks ?? 0) + 1);
  const checks = (p.checks ?? 0) + 1;
  if (r.kind === 'handoff') {
    return updateErrand(s, errand.id, { status: 'needs_user_action', handoff_url: r.url, next_check_at: null, question: r.reason, params: { ...p, checks } }, r.reason);
  }
  if (r.slots.length) {
    void notify(s.userId, { title: 'Освободилось окошко', body: `${c.master.name}, ${inDay(p.date)}: ${r.slots.slice(0, 3).join(', ')}. Это ещё не запись.`, url: `/?tab=errands&id=${errand.id}`, tag: `watch-${errand.id}` });
    const options: ErrandOption[] = r.slots.slice(0, 3).map((t) => ({ id: `slot:${p.date}:${t}`, label: `Записаться: ${slotLabel(c, p.date, t)}`, payload: { date: p.date, time: t } }));
    return updateErrand(s, errand.id, {
      status: 'slot_found', next_check_at: null, options, params: { ...p, checks },
      question: `Освободилось окно: ${r.slots.slice(0, 3).join(', ')}. Это ещё не запись — записать?`,
    }, `Найдено окно: ${r.slots.join(', ')}`);
  }
  return updateErrand(s, errand.id, { params: { ...p, checks }, next_check_at: new Date(Date.now() + 15 * 60000).toISOString() }, `Проверка #${checks}: окон нет`);
}

/** Выбор слота в «Поймай окошко» → переводим в обычную запись. */
export async function watchAction(s: UserStore, errand: Errand, optionId: string) {
  if (optionId === 'cancel') return { errand: await updateErrand(s, errand.id, { status: 'cancelled', next_check_at: null, options: [] }, 'Остановлено вами'), message: 'Остановил наблюдение.' };
  const opt = errand.options.find((o) => o.id === optionId);
  if (!opt) throw new Error('Такого варианта нет');
  const booking = await createErrand(s, {
    type: 'calmark_booking', title: `Стрижка (из окошка) ${relativeDay(opt.payload.date)} ${opt.payload.time}`,
    status: 'working', mode: errand.mode, params: { ...errand.params, date: opt.payload.date },
    sources: errand.sources,
  });
  const r = await bookSlot(s, booking.id, opt.payload.date, opt.payload.time);
  await updateErrand(s, errand.id, { status: 'done', options: [], question: null, summary: 'Окно найдено, передано в запись' }, 'Передано в запись');
  return { errand: r.errand, message: r.message };
}

