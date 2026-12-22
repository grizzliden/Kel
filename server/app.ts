// HTTP API (Hono). Один и тот же app работает локально (Node) и на Vercel.
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { limitFor, publicError, rateLimit, safeEqual } from './security.js';
import { z } from 'zod';
import type { Attachment, CalendarEvent, Errand, Task } from '../shared/types.js';
import { DEFAULT_SETTINGS } from '../shared/types.js';
import { addDays, relativeDay, todayISODate, toLocalDate, toLocalTime } from '../shared/time.js';
import { jewishDays, PLACES, placeFor, safe, weather } from './integrations/local.js';
import { notify, vapid } from './push.js';
import { sendReminders } from './reminders.js';
import { sendBriefings } from './flows/morning.js';
import { issueToken, storeForToken } from './tokens.js';
import { buildIcal } from './ical.js';
import { syncVehicleTasks } from './vehicles.js';
import { acceptInvite, createInvite, markShift, partnerSchedule, unpair } from './partner.js';
import { extractRecipe, recipeToShopping, saveRecipe } from './flows/recipes.js';
import { aiKeysFor, canStoreKeys, checkKey, decryptKey, encryptKey, forgetAiKeys, maskKey, withUserAi } from './aiKeys.js';
import { ingestScreenshot, resetScan, saveWish, scanCursor, scanScreenshot, type IngestResult } from './flows/wishes.js';
import { messageDue } from './flows/messages.js';
import { CATEGORY_LABEL, type Wish } from '../shared/wishes.js';
import { searchRecipes, type Recipe } from '../shared/recipes.js';
import { handleMessage, recentHistory } from './assistant/index.js';
import { errandAction } from './assistant/tools.js';
import { authenticate, checkPassword, issueLocalToken } from './auth.js';
import { config, integrations, keyFingerprint } from './config.js';
import { completeTask, createEvent, createTask, deleteEvent, getEvent, listEvents, openTasks, updateEvent, updateErrand } from './domain.js';
import { briefing } from './flows/briefing.js';
import { checkWatch } from './flows/calmark.js';
import { agentStep, finalizeCall, markNoAnswer, type CallRequest, type Turn } from './flows/calls.js';
import { extractFromImage } from './flows/screenshot.js';
import { alongTheWay, departure } from './flows/travel.js';
import { twimlSayGather, twimlSayHangup, validTwilioSignature } from './integrations/twilio.js';
import { sttAvailable, transcribe } from './integrations/stt.js';
import { synthesize, ttsAvailable } from './integrations/tts.js';
import { getStore } from './storeInstance.js';
import type { UserStore } from './store/types.js';

type Env = { Variables: { store: UserStore } };
export const app = new Hono<Env>().basePath('/api');

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const TIME = z.string().regex(/^\d{2}:\d{2}$/);
const RecSchema = z.object({
  freq: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval: z.number().int().min(1).max(52).nullish(),
  byweekday: z.array(z.number().int().min(0).max(6)).max(7).nullish(),
  until: DATE.nullish(),
  count: z.number().int().min(1).max(1000).nullish(),
}).nullish();
const SCOPE = z.enum(['one', 'all']).default('one');

app.onError((err, c) => {
  if (err instanceof z.ZodError) return c.json({ error: 'Некорректные данные', details: err.issues.slice(0, 5).map((i) => i.path.join('.') + ': ' + i.message) }, 400);
  console.error(c.req.method, c.req.path, err instanceof Error ? err.message : err);
  const msg = publicError(err);
  return c.json({ error: msg }, msg.startsWith('Ошибка сервера') ? 500 : 400);
});

// Заголовки безопасности для всех ответов API
app.use('*', secureHeaders({
  contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  strictTransportSecurity: 'max-age=63072000; includeSubDomains; preload',
  referrerPolicy: 'no-referrer',
  xFrameOptions: 'DENY',
  crossOriginResourcePolicy: 'same-origin',
}));
app.use('*', async (c, next) => { await next(); c.header('Cache-Control', c.res.headers.get('Cache-Control') ?? 'no-store'); });

// Размер запроса: скриншоты/аудио — до 8 МБ, остальное — до 256 КБ
app.use('*', bodyLimit({
  maxSize: 8 * 1024 * 1024,
  onError: (c) => c.json({ error: 'Слишком большой файл' }, 413),
}));
app.use('*', async (c, next) => {
  const big = /^\/api\/(screenshots|stt|recipes\/import|wishes\/(ingest|screenshot|scan$))/.test(c.req.path);
  const len = Number(c.req.header('content-length') ?? 0);
  if (!big && len > 256 * 1024) return c.json({ error: 'Слишком большой запрос' }, 413);
  await next();
});

// Лимит частоты для дорогих и чувствительных маршрутов (по ключу/пользователю/IP)
app.use('*', async (c, next) => {
  const l = limitFor(c.req.path);
  if (l) {
    const who = c.req.header('authorization')?.slice(-24) || c.req.header('x-forwarded-for')?.split(',')[0] || 'anon';
    const route = c.req.path.startsWith('/api/ical') ? '/api/ical' : c.req.path;
    if (!rateLimit(`${route}|${who}`, l[0], l[1])) return c.json({ error: 'Слишком много запросов. Подождите немного.' }, 429);
  }
  await next();
});

// ---------- Публичное ----------

app.get('/config', (c) =>
  c.json({
    authMode: config.useSupabase ? 'supabase' : 'local',
    supabaseUrl: config.useSupabase ? config.supabaseUrl : null,
    supabaseAnonKey: config.useSupabase ? config.supabaseAnonKey : null,
    serverStt: sttAvailable(),
    serverTts: ttsAvailable(),
    integrations: integrations(),
  }),
);

app.post('/auth/login', async (c) => {
  if (config.useSupabase) return c.json({ error: 'Вход через Supabase' }, 400);
  const { password } = z.object({ password: z.string().max(200) }).parse(await c.req.json());
  const ip = c.req.header('x-forwarded-for')?.split(',')[0] ?? 'local';
  const r = checkPassword(password, ip);
  if (!r.ok) return c.json({ error: r.error }, 401);
  return c.json({ token: issueLocalToken() });
});

// ---------- Twilio (подпись проверяется) ----------

async function twilioGuard(c: any) {
  const form = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
  const u = new URL(c.req.url);
  const publicUrl = `${config.publicBaseUrl}${u.pathname}${u.search}`;
  if (!validTwilioSignature(publicUrl, form, c.req.header('x-twilio-signature'))) return { ok: false as const };
  const errandId = u.searchParams.get('e') ?? '';
  const owner = await getStore().errandOwner(errandId);
  if (!owner) return { ok: false as const };
  return { ok: true as const, form, errandId, s: getStore().service(owner), silence: u.searchParams.get('silence') === '1' };
}

const twiml = (c: any, xml: string) => c.body(xml, 200, { 'Content-Type': 'text/xml; charset=utf-8' });

app.post('/twilio/voice', async (c) => {
  const g = await twilioGuard(c);
  if (!g.ok) return c.text('forbidden', 403);
  return withUserAi(g.s.userId, async () => {
    const errand = (await g.s.get<Errand>('errands', g.errandId))!;
    const settings = await g.s.getSettings();
    const step = await agentStep(errand.params as CallRequest, [], settings.owner_name);
    const transcript: Turn[] = [{ who: 'agent', text: step.say_he, at: new Date().toISOString() }];
    await updateErrand(g.s, errand.id, { result: { ...errand.result, transcript } }, 'Ответили, идёт разговор');
    return twiml(c, twimlSayGather(step.say_he, `${config.publicBaseUrl}/api/twilio/turn?e=${errand.id}`));
  });
});

app.post('/twilio/turn', async (c) => {
  const g = await twilioGuard(c);
  if (!g.ok) return c.text('forbidden', 403);
  return withUserAi(g.s.userId, async () => {
    const errand = (await g.s.get<Errand>('errands', g.errandId))!;
    const transcript: Turn[] = [...(errand.result.transcript ?? [])];
    const heard = g.form.SpeechResult?.trim();
    transcript.push({ who: 'them', text: heard || '(молчание)', at: new Date().toISOString() });
    const settings = await g.s.getSettings();
    const step = await agentStep(errand.params as CallRequest, transcript, settings.owner_name);
    transcript.push({ who: 'agent', text: step.say_he, at: new Date().toISOString() });
    await g.s.update('errands', errand.id, { result: { ...errand.result, transcript } });
    const tooLong = transcript.length > 26;
    if ((step.end_call && step.outcome) || tooLong) {
      await finalizeCall(g.s, errand.id, step.outcome ?? { status: 'no_agreement', summary_ru: 'Разговор затянулся и был завершён.', appointment: null, offer: null, price: null, facts_ru: [], follow_up: null });
      return twiml(c, twimlSayHangup(step.say_he));
    }
    return twiml(c, twimlSayGather(step.say_he, `${config.publicBaseUrl}/api/twilio/turn?e=${errand.id}`));
  });
});

app.post('/twilio/status', async (c) => {
  const g = await twilioGuard(c);
  if (!g.ok) return c.text('forbidden', 403);
  const errand = (await g.s.get<Errand>('errands', g.errandId))!;
  const st = g.form.CallStatus;
  if (['no-answer', 'busy', 'failed', 'canceled'].includes(st) && errand.status === 'working') await markNoAnswer(g.s, errand);
  else if (st === 'completed' && errand.status === 'working') {
    await updateErrand(g.s, errand.id, { status: 'failed', summary: 'Звонок завершился без итога' }, 'Связь прервалась');
  }
  return c.text('ok');
});

// ---------- Siri и календарь iPhone (вход по личному ключу) ----------

app.post('/siri', async (c) => {
  const s = await storeForToken(c.req.header('authorization')?.replace(/^Bearer\s+/i, ''), 'assistant');
  if (!s) return c.text('Ключ для Siri не подходит. Создайте новый в настройках Кэла.', 401);
  const ct = c.req.header('content-type') ?? '';
  const raw = ct.includes('json') ? (await c.req.json().catch(() => ({})))?.text : await c.req.text();
  const text = String(raw ?? '').trim().slice(0, 4000);
  if (!text) return c.text('Я ничего не услышал. Повторите, пожалуйста.');
  const r = await withUserAi(s.userId, () => handleMessage(s, text));
  return c.text(r.reply.replace(/\n+⚠️[^\n]*/g, '').trim());
});

// Картинка из «Команд»: файл формы, сырое тело или JSON с base64.
async function readShortcutImage(c: any): Promise<{ base64: string; mime: string } | Response> {
  let base64 = '', mime = 'image/jpeg';
  const ct = c.req.header('content-type') ?? '';
  if (ct.includes('multipart/form-data')) {
    const form = await c.req.parseBody();
    const f = (form.image ?? form.file ?? Object.values(form)[0]) as any;
    if (!(f instanceof Blob)) return c.text('Нет картинки', 400);
    if (f.size > 5 * 1024 * 1024) return c.text('Картинка больше 5 МБ — в команде добавьте «Изменить размер» до 1600', 413);
    mime = f.type || 'image/jpeg';
    base64 = Buffer.from(await f.arrayBuffer()).toString('base64');
  } else if (ct.startsWith('image/')) {
    const buf = Buffer.from(await c.req.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024) return c.text('Картинка больше 5 МБ', 413);
    mime = ct.split(';')[0]; base64 = buf.toString('base64');
  } else {
    const b = z.object({ image_base64: z.string().max(7_000_000), mime: z.string().max(40).optional() }).parse(await c.req.json());
    base64 = b.image_base64; mime = b.mime ?? mime;
  }
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(mime)) return c.text('Нужен скриншот (JPEG/PNG)', 400);
  if (/heic|heif/.test(mime)) return c.text('Формат HEIC не поддерживается — в команде добавьте «Конвертировать изображение» в JPEG', 400);
  return { base64, mime };
}
const ingestText = (r: IngestResult) =>
  'saved' in r ? `✓ ${CATEGORY_LABEL[r.saved.category].split(' ')[0]} ${r.saved.title}` : 'duplicate' in r ? `Уже в списке: ${r.duplicate.title}` : '—';
const siriStore = (c: any) => storeForToken(c.req.header('authorization')?.replace(/^Bearer\s+/i, ''), 'assistant');

// Скриншоты в «Хочу» из «Команд» iPhone (ключ Siri). Картинка не сохраняется; нерелевантное — отбрасывается.
app.post('/wishes/ingest', async (c) => {
  const s = await siriStore(c);
  if (!s) return c.text('Ключ не подходит. Создайте новый в настройках Кэла.', 401);
  const img = await readShortcutImage(c);
  if (img instanceof Response) return img;
  return c.text(ingestText(await withUserAi(s.userId, () => ingestScreenshot(s, img.base64, img.mime))));
});

// Разбор всей галереи пачками: «Команды» берут курсор, находят скриншоты раньше него и шлют по одному с датой снимка.
app.get('/wishes/scan', async (c) => {
  const s = await siriStore(c);
  if (!s) return c.text('Ключ не подходит. Создайте новый в настройках Кэла.', 401);
  return c.text((await scanCursor(s)).before);
});
app.post('/wishes/scan', async (c) => {
  const s = await siriStore(c);
  if (!s) return c.text('Ключ не подходит. Создайте новый в настройках Кэла.', 401);
  const raw = (c.req.header('x-taken-at') ?? '').trim();
  const t = raw ? new Date(raw) : null;
  const takenAt = t && !isNaN(t.getTime()) ? t : null;
  const img = await readShortcutImage(c);
  if (img instanceof Response) return img;
  const r = await withUserAi(s.userId, () => scanScreenshot(s, img.base64, img.mime, takenAt, config.wishScanPerDay));
  if ('already' in r) return c.text('Уже разобран');
  if ('limit' in r) return c.text(`На сегодня хватит: ${r.limit} скриншотов. Запустите команду завтра — продолжу с того же места.`);
  return c.text(ingestText(r));
});

app.get('/ical/:token', async (c) => {
  const token = c.req.param('token').replace(/\.ics$/, '');
  const s = await storeForToken(token, 'ical');
  if (!s) return c.text('Not found', 404);
  const settings = await s.getSettings();
  const body = await buildIcal(s, new URL(c.req.url).host, settings.assistant_name || 'Кэл');
  return c.body(body, 200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store' });
});

// ---------- Cron ----------

export async function tick() {
  const nowISO = new Date().toISOString();
  let reminders = 0;
  try {
    reminders = await sendReminders(nowISO);
    reminders += await sendBriefings(nowISO);
  } catch (e: any) {
    console.error('reminders:', e.message); // напр., миграция 0003 ещё не применена
  }
  try { await getStore().purgeOld(new Date(Date.now() - 60 * 86400000).toISOString()); } catch (e: any) { console.error('purge:', e.message); }
  const due = await getStore().dueErrands(nowISO);
  let n = reminders;
  for (const d of due) {
    const s = getStore().service(d.user_id);
    n += await withUserAi(d.user_id, async () => {
      const e = await s.get<Errand>('errands', d.id);
      if (e?.type === 'calmark_watch') { await checkWatch(s, e); return 1; }
      if (e?.type === 'message') { await messageDue(s, e); return 1; }
      if (e) await s.update('errands', e.id, { next_check_at: null });
      return 0;
    });
  }
  return n;
}

app.post('/cron/tick', async (c) => {
  if (!config.cronSecret || !safeEqual(c.req.header('authorization'), `Bearer ${config.cronSecret}`)) return c.text('forbidden', 403);
  return c.json({ processed: await tick() });
});
app.get('/cron/tick', async (c) => {
  // Vercel Cron делает GET с заголовком Authorization: Bearer $CRON_SECRET
  if (!config.cronSecret || !safeEqual(c.req.header('authorization'), `Bearer ${config.cronSecret}`)) return c.text('forbidden', 403);
  return c.json({ processed: await tick() });
});

// ---------- Всё остальное — только после входа ----------

app.use('*', async (c, next) => {
  const u = await authenticate(c.req.header('authorization'));
  if (!u) return c.json({ error: 'Нужен вход' }, 401);
  if (u.mfaRequired) return c.json({ error: 'Нужен код подтверждения', mfa_required: true }, 401);
  c.set('store', getStore().forUser(u.id, u.token));
  // Дальше всё — на ключах ИИ этого пользователя (свои или сервера, если он владелец)
  await withUserAi(u.id, () => next(), u.email);
});

// Личные ключи (Siri, календарь)
app.get('/tokens', async (c) => {
  const rows = await c.get('store').list<any>('api_tokens');
  return c.json({ tokens: rows.map((t) => ({ id: t.id, scope: t.scope, prefix: t.prefix, created_at: t.created_at, last_used_at: t.last_used_at })) });
});
app.post('/tokens', async (c) => {
  const { scope } = z.object({ scope: z.enum(['assistant', 'ical']) }).parse(await c.req.json());
  const token = await issueToken(c.get('store'), scope);
  const origin = new URL(c.req.url).origin;
  return c.json({
    token,
    siri_url: `${origin}/api/siri`,
    ical_url: `${origin}/api/ical/${token}.ics`,
    webcal_url: `${origin.replace(/^https?:/, 'webcal:')}/api/ical/${token}.ics`,
  });
});
app.delete('/tokens/:id', async (c) => {
  await c.get('store').remove('api_tokens', c.req.param('id'));
  return c.json({ ok: true });
});

// Хочу
const WishZ = z.object({
  category: z.enum(['movie', 'series', 'restaurant', 'place', 'music', 'other']), title: z.string().min(1).max(200),
  subtitle: z.string().max(120).nullable(), details: z.record(z.string(), z.any()).default({}), notes: z.string().max(1000).nullable().default(null),
});
app.get('/wishes', async (c) => c.json({ wishes: await c.get('store').list<Wish>('wishes', { order: { field: 'created_at', asc: false }, limit: 1000 }) }));
app.post('/wishes', async (c) => c.json(await saveWish(c.get('store'), WishZ.parse(await c.req.json()), 'manual')));
app.post('/wishes/screenshot', async (c) => {
  const b = z.object({ image_base64: z.string().max(5_800_000), mime: z.enum(['image/jpeg', 'image/png', 'image/webp']) }).parse(await c.req.json());
  return c.json(await ingestScreenshot(c.get('store'), b.image_base64, b.mime));
});
app.get('/wishes/scan-status', async (c) => c.json({ ...(await scanCursor(c.get('store'))), perDay: config.wishScanPerDay }));
app.post('/wishes/scan-reset', async (c) => { await resetScan(c.get('store')); return c.json({ ok: true }); });
app.patch('/wishes/:id', async (c) => {
  const b = z.object({ status: z.enum(['want', 'done']).optional(), my_rating: z.number().int().min(1).max(5).nullable().optional(), notes: z.string().max(1000).nullable().optional(), title: z.string().min(1).max(200).optional() }).parse(await c.req.json());
  return c.json({ wish: await c.get('store').update<Wish>('wishes', c.req.param('id'), b) });
});
app.delete('/wishes/:id', async (c) => { await c.get('store').remove('wishes', c.req.param('id')); return c.json({ ok: true }); });

// Рецепты
const IngredientZ = z.object({ name: z.string().min(1).max(120), qty: z.number().min(0).max(100000).nullable(), unit: z.string().max(20).nullable(), note: z.string().max(120).nullish() });
const RecipeZ = z.object({
  title: z.string().min(1).max(200), servings: z.number().int().min(1).max(100).nullable(), time_min: z.number().int().min(1).max(2880).nullable(),
  ingredients: z.array(IngredientZ).max(80), steps: z.array(z.string().max(1000)).max(60), tags: z.array(z.string().max(30)).max(6),
  notes: z.string().max(2000).nullable(), source_url: z.string().url().max(500).nullable().refine((u) => !u || /^https?:/i.test(u)),
});
app.get('/recipes', async (c) => {
  const all = await c.get('store').list<Recipe>('recipes', { order: { field: 'updated_at', asc: false }, limit: 500 });
  const q = c.req.query('q');
  return c.json({ recipes: q ? searchRecipes(all, q) : all });
});
app.post('/recipes', async (c) => c.json({ recipe: await saveRecipe(c.get('store'), RecipeZ.parse(await c.req.json())) }));
app.post('/recipes/import', async (c) => {
  const b = z.object({
    text: z.string().max(30000).optional(), url: z.string().url().max(500).refine((u) => /^https?:/i.test(u)).optional(),
    image_base64: z.string().max(5_800_000).optional(), mime: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
  }).refine((x) => x.text || x.url || x.image_base64, 'Нужен текст, ссылка или фото').parse(await c.req.json());
  return c.json({ draft: await extractRecipe(b) });
});
app.patch('/recipes/:id', async (c) => {
  const body = RecipeZ.partial().extend({ favorite: z.boolean().optional() }).parse(await c.req.json());
  return c.json({ recipe: await c.get('store').update<Recipe>('recipes', c.req.param('id'), body) });
});
app.delete('/recipes/:id', async (c) => { await c.get('store').remove('recipes', c.req.param('id')); return c.json({ ok: true }); });
app.post('/recipes/:id/shopping', async (c) => {
  const { servings } = z.object({ servings: z.number().int().min(1).max(100).nullish() }).parse(await c.req.json().catch(() => ({})));
  const r = await recipeToShopping(c.get('store'), c.req.param('id'), servings);
  return c.json({ task: r.task, message: `Список покупок: ${r.count} поз.` });
});

// Пара
app.post('/partner/invite', async (c) => c.json(await createInvite(c.get('store'))));
app.post('/partner/accept', async (c) => {
  const { code } = z.object({ code: z.string().regex(/^\s*\d{6}\s*$/) }).parse(await c.req.json());
  return c.json(await acceptInvite(c.get('store'), code));
});
app.post('/partner/unpair', async (c) => { await unpair(c.get('store')); return c.json({ ok: true }); });
app.get('/partner/schedule', async (c) => {
  const from = z.string().datetime({ offset: true }).parse(c.req.query('from'));
  const to = z.string().datetime({ offset: true }).parse(c.req.query('to'));
  return c.json({ partner: await partnerSchedule(c.get('store'), from, to) });
});
app.post('/shift/mark', async (c) => {
  const { type } = z.object({ type: z.enum(['started', 'finished']) }).parse(await c.req.json());
  return c.json(await markShift(c.get('store'), type));
});

// Push-подписки
app.get('/push/key', async (c) => c.json({ publicKey: (await vapid(new URL(c.req.url).origin)).publicKey }));
app.post('/push/subscribe', async (c) => {
  const s = c.get('store');
  const body = z.object({
    endpoint: z.string().url().max(1000),
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    device: z.string().max(200).nullish(),
  }).parse(await c.req.json());
  const existing = await s.list<any>('push_subs', { filters: [{ field: 'endpoint', op: 'eq', value: body.endpoint }] });
  for (const e of existing) await s.remove('push_subs', e.id);
  await s.insert('push_subs', { endpoint: body.endpoint, keys: body.keys, device: body.device ?? null });
  return c.json({ ok: true });
});
app.post('/push/test', async (c) => {
  const n = await notify(c.get('store').userId, { title: 'Проверка', body: 'Уведомления работают 👍', url: '/', tag: 'test' });
  return c.json({ delivered: n });
});

app.get('/me', async (c) => {
  const s = c.get('store');
  const ai = await aiKeysFor(s.userId);
  return c.json({
    settings: await s.getSettings(),
    keys: { anthropic: keyFingerprint(config.anthropicKey), openai: keyFingerprint(config.openaiKey) },
    // Чьими ключами работает ИИ: own — свои, server — владельца, none — нет (только локальный разбор и голос iPhone)
    ai: ai.source,
    // Серверные распознавание и голос — с ключами этого пользователя
    voice: { stt: sttAvailable(), tts: ttsAvailable() },
  });
});

// Свои ключи ИИ: показываем только начало и конец, сам ключ клиенту не отдаём никогда
app.get('/ai-keys', async (c) => {
  const s = c.get('store');
  const row = await getStore().getUserKeys(s.userId).catch(() => null);
  const ai = await aiKeysFor(s.userId);
  return c.json({
    canStore: canStoreKeys(),
    anthropic: maskKey(decryptKey(row?.anthropic_enc)), openai: maskKey(decryptKey(row?.openai_enc)),
    using: ai.source,
  });
});
app.put('/ai-keys', async (c) => {
  const b = z.object({ anthropic: z.string().trim().max(300).nullable().optional(), openai: z.string().trim().max(300).nullable().optional() }).parse(await c.req.json());
  if (!canStoreKeys()) return c.json({ error: 'На сервере не задан KEYS_SECRET — сохранить ключ нельзя' }, 400);
  const userId = c.get('store').userId;
  const patch: Record<string, string | null> = {};
  for (const kind of ['anthropic', 'openai'] as const) {
    const v = b[kind];
    if (v === undefined) continue;
    if (v === null || v === '') { patch[`${kind}_enc`] = null; continue; }
    const err = await checkKey(kind, v);
    if (err) return c.json({ error: err }, 400);
    patch[`${kind}_enc`] = encryptKey(v);
  }
  await getStore().setUserKeys(userId, patch);
  forgetAiKeys(userId);
  return c.json({ ok: true });
});

const SettingsSchema = z.object({
  assistant_name: z.string().min(1).max(40),
  owner_name: z.string().max(60),
  speak_replies: z.boolean(),
  tts_voice: z.string().max(20),
  home_address: z.string().max(300),
  work_address: z.string().max(300),
  parking_buffer_min: z.number().int().min(0).max(120),
  default_event_min: z.number().int().min(5).max(600),
  calmark: z.object({ url: z.string().url().max(300), master: z.string().max(60), service: z.string().max(100) }),
  call_price_limit: z.number().min(0).max(100000).nullable(),
  city: z.string().max(60),
  briefing_push: z.boolean(),
  briefing_time: TIME,
  weekly_review: z.boolean(),
  vehicles: z.array(z.object({
    id: z.string().max(60), name: z.string().min(1).max(60), plate: z.string().max(20),
    test_due: DATE.nullable(), insurance_due: DATE.nullable(), service_due: DATE.nullable(),
    service_every_months: z.number().int().min(1).max(60).nullable(), mileage: z.number().int().min(0).max(5_000_000).nullable(),
    service_place: z.string().max(200), service_phone: z.string().max(40), notes: z.string().max(2000),
  })).max(10),
  people: z.array(z.object({
    id: z.string().max(60), name: z.string().min(1).max(60), relation: z.string().max(40),
    birthday: z.string().regex(/^(\d{4}|-)-\d{2}-\d{2}$/), notes: z.string().max(1000),
    remind_days: z.array(z.number().int().min(0).max(60)).max(5),
  })).max(300),
  share_with_partner: z.object({ shifts: z.boolean(), marks: z.boolean() }),
});

// Фото профиля: только маленький JPEG/WebP в виде data URL (сжимается на телефоне до 256×256)
app.put('/me/avatar', async (c) => {
  const { avatar } = z.object({ avatar: z.string().max(120_000).regex(/^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/).nullable() }).parse(await c.req.json());
  const s = c.get('store');
  const saved = await s.saveSettings({ ...(await s.getSettings()), avatar });
  return c.json({ settings: saved });
});

app.put('/settings', async (c) => {
  const s = c.get('store');
  const cur = await s.getSettings();
  const next = SettingsSchema.parse({ ...DEFAULT_SETTINGS, ...cur, ...(await c.req.json()) });
  // пару и отметки смен меняет только сервер
  const saved = await s.saveSettings({ ...next, partner: cur.partner ?? null, last_shift_mark: cur.last_shift_mark ?? null, wish_scan: cur.wish_scan ?? null, avatar: cur.avatar ?? null });
  await syncVehicleTasks(s, saved, cur);
  return c.json({ settings: saved });
});

// События
app.get('/events', async (c) => {
  const from = z.string().datetime({ offset: true }).parse(c.req.query('from'));
  const to = z.string().datetime({ offset: true }).parse(c.req.query('to'));
  return c.json({ events: await listEvents(c.get('store'), from, to) });
});

const EventBody = z.object({
  title: z.string().min(1).max(200), date: DATE, start_time: TIME.nullish(), end_time: TIME.nullish(), duration_min: z.number().int().min(5).max(1440).nullish(),
  location: z.string().max(300).nullish(), reminder_min: z.number().int().min(0).max(10080).nullish(), notes: z.string().max(4000).nullish(),
  kind: z.enum(['event', 'shift', 'appointment']).optional(), status: z.enum(['confirmed', 'pending', 'cancelled']).optional(),
  recurrence: RecSchema,
  area: z.enum(['personal', 'home', 'work']).nullish(),
});

app.post('/events', async (c) => c.json(await createEvent(c.get('store'), { ...EventBody.parse(await c.req.json()), source: 'manual' })));
app.patch('/events/:id', async (c) => c.json(await updateEvent(c.get('store'), c.req.param('id'), EventBody.partial().parse(await c.req.json()), SCOPE.parse(c.req.query('scope') ?? undefined))));
app.delete('/events/:id', async (c) => {
  await deleteEvent(c.get('store'), c.req.param('id'), SCOPE.parse(c.req.query('scope') ?? undefined));
  return c.json({ ok: true });
});

// Задачи и заметки
app.get('/tasks', async (c) => {
  const s = c.get('store');
  const all = c.req.query('all') === '1';
  const tasks = all ? await s.list<Task>('tasks', { order: { field: 'created_at', asc: false }, limit: 300 }) : await openTasks(s);
  return c.json({ tasks });
});
const TaskBody = z.object({
  title: z.string().min(1).max(500), kind: z.enum(['task', 'note']).optional(), due_date: DATE.nullish(), due_time: TIME.nullish(),
  notes: z.string().max(4000).nullish(), checklist: z.array(z.string().max(200)).max(50).optional(), location: z.string().max(300).nullish(),
  recurrence: RecSchema,
  area: z.enum(['personal', 'home', 'work']).nullish(),
});
app.post('/tasks', async (c) => c.json({ task: await createTask(c.get('store'), { ...TaskBody.parse(await c.req.json()), source: 'manual' }) }));
app.patch('/tasks/:id', async (c) => {
  const body = z.object({
    title: z.string().min(1).max(500).optional(), done: z.boolean().optional(), notes: z.string().max(4000).nullish(),
    checklist: z.array(z.object({ text: z.string().max(200), done: z.boolean() })).max(50).optional(), due_at: z.string().datetime({ offset: true }).nullish(),
    location: z.string().max(300).nullish(), recurrence: RecSchema, area: z.enum(['personal', 'home', 'work']).optional(),
  }).parse(await c.req.json());
  const s = c.get('store');
  const { done, ...rest } = body;
  if (Object.keys(rest).length) await s.update<Task>('tasks', c.req.param('id'), rest);
  if (done !== undefined) {
    const r = await completeTask(s, c.req.param('id'), done);
    return c.json({ task: r.task, next: r.next });
  }
  return c.json({ task: await s.get<Task>('tasks', c.req.param('id')) });
});
app.delete('/tasks/:id', async (c) => {
  await c.get('store').remove('tasks', c.req.param('id'));
  return c.json({ ok: true });
});

// Поручения
app.get('/errands', async (c) => c.json({ errands: await c.get('store').list<Errand>('errands', { order: { field: 'updated_at', asc: false }, limit: 100 }) }));
app.get('/errands/:id', async (c) => {
  const s = c.get('store');
  const e = await s.get<Errand>('errands', c.req.param('id'));
  if (!e) return c.json({ error: 'Не найдено' }, 404);
  const event = e.event_id ? await getEvent(s, e.event_id) : null;
  return c.json({ errand: e, event });
});
app.post('/errands/:id/reply', async (c) => {
  const s = c.get('store');
  const { option_id, time } = z.object({ option_id: z.string().max(100), time: z.string().regex(/^\d{2}:\d{2}$/).nullish() }).parse(await c.req.json());
  const e = await s.get<Errand>('errands', c.req.param('id'));
  if (!e) return c.json({ error: 'Не найдено' }, 404);
  const r = await errandAction(s, e, option_id, { time: time ?? null });
  await s.insert('messages', { role: 'assistant', content: r.message, meta: { engine: 'local', errand_id: e.id } });
  return c.json(r);
});

// Помощник
app.post('/assistant', async (c) => {
  const { text } = z.object({ text: z.string().max(4000) }).parse(await c.req.json());
  return c.json(await handleMessage(c.get('store'), text));
});
app.get('/assistant/history', async (c) => c.json({ messages: await recentHistory(c.get('store'), 30) }));

app.post('/tts', async (c) => {
  if (!ttsAvailable()) return c.json({ error: 'Озвучка не настроена', fallback: 'device' }, 501);
  const { text, voice } = z.object({ text: z.string().min(1).max(1500), voice: z.string().max(20).optional() }).parse(await c.req.json());
  const st = await c.get('store').getSettings();
  const audio = await synthesize(text, voice ?? st.tts_voice ?? 'ash');
  return c.body(audio, 200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
});

app.post('/stt', async (c) => {
  if (!sttAvailable()) return c.json({ error: 'Серверное распознавание не настроено', fallback: 'browser' }, 501);
  const form = await c.req.parseBody();
  const file = form.audio;
  if (!(file instanceof Blob) || file.size > 15 * 1024 * 1024) return c.json({ error: 'Нет аудио' }, 400);
  return c.json(await transcribe(file, (file as File).name || 'voice.m4a'));
});

// Сводка, дорога
app.get('/today', async (c) => c.json(await briefing(c.get('store'), c.req.query('date') ?? undefined)));
app.get('/travel/:eventId', async (c) => {
  const s = c.get('store');
  const ev = await getEvent(s, c.req.param('eventId'));
  if (!ev) return c.json({ error: 'Не найдено' }, 404);
  return c.json({ travel: await departure(s, ev) });
});
app.get('/local', async (c) => {
  const s = c.get('store');
  const settings = await s.getSettings();
  const place = placeFor(settings.city);
  const from = DATE.parse(c.req.query('from') ?? todayISODate());
  const to = DATE.parse(c.req.query('to') ?? addDays(from, 7));
  const [days, wx] = await Promise.all([safe(jewishDays(from, to, place), {}), safe(weather(place), [])]);
  return c.json({ place: place.name, days, weather: wx, places: PLACES.map((p) => p.name) });
});
app.get('/along', async (c) => {
  const r = await alongTheWay(c.get('store'), DATE.parse(c.req.query('date')));
  return c.json({ ...r, suggestions: r.suggestions.map((x) => ({ task: x.task, event: x.event, reason: x.reason })) });
});

// Скриншоты
app.post('/screenshots', async (c) => {
  const s = c.get('store');
  const body = z.object({ image_base64: z.string().max(5_800_000), mime: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']), event_id: z.string().max(80).nullish() }).parse(await c.req.json());
  const eventId = body.event_id ? body.event_id.split('__')[0] : null; // повтор → его серия
  let extracted = null;
  let error: string | null = null;
  // Если скрин прикрепляют к событию — распознавать не обязательно, но полезно
  try { extracted = await extractFromImage(body.image_base64, body.mime); } catch (e: any) { error = e.message; }
  let recipe = null;
  let wish = null;
  if ((extracted as any)?.kind === 'wish' && body.mime !== 'application/pdf') {
    try { const w = await ingestScreenshot(s, body.image_base64, body.mime); wish = 'saved' in w ? { saved: w.saved } : 'duplicate' in w ? { duplicate: w.duplicate } : null; } catch { /* */ }
  }
  if ((extracted as any)?.kind === 'recipe' && body.mime !== 'application/pdf') {
    try { recipe = await extractRecipe({ image_base64: body.image_base64, mime: body.mime }); } catch { /* не рецепт */ }
  }
  // Минимизация: картинку храним только если её прикрепляют к событию; иначе — лишь распознанные данные
  const att = await s.insert<Attachment>('attachments', { mime: body.mime, data_base64: eventId ? body.image_base64 : '', extracted, event_id: eventId });
  if (eventId) {
    const ev = await s.get<CalendarEvent>('events', eventId);
    if (ev) await s.update('events', ev.id, { attachment_ids: [...ev.attachment_ids, att.id] });
  }
  return c.json({ attachment_id: att.id, extracted, error, recipe, wish });
});
app.post('/screenshots/:id/apply', async (c) => {
  const s = c.get('store');
  const att = await s.get<Attachment>('attachments', c.req.param('id'));
  if (!att?.extracted) return c.json({ error: 'Нет распознанных данных' }, 400);
  const x = att.extracted as any;
  const { as } = z.object({ as: z.enum(['event', 'task', 'shifts']) }).parse(await c.req.json());
  if (as === 'shifts') {
    const existing = await listEvents(s, new Date(Date.now() - 7 * 86400000).toISOString(), new Date(Date.now() + 120 * 86400000).toISOString());
    let added = 0;
    for (const sh of (x.shifts ?? []) as { date: string; start: string; end: string }[]) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(sh.date) || !/^\d{2}:\d{2}$/.test(sh.start) || !/^\d{2}:\d{2}$/.test(sh.end)) continue;
      if (existing.some((e) => e.kind === 'shift' && toLocalDate(e.start_at) === sh.date && toLocalTime(e.start_at) === sh.start)) continue;
      await createEvent(s, { title: 'Смена', date: sh.date, start_time: sh.start, end_time: sh.end, kind: 'shift', area: 'work', reminder_min: null, source: 'screenshot' });
      added++;
    }
    return c.json({ message: added ? `Добавил смен: ${added}` : 'Новых смен не нашёл — все уже в календаре' });
  }
  if (as === 'event' && x.date) {
    const { event } = await createEvent(s, { title: x.title_ru, date: x.date, start_time: x.time, end_time: x.end_time, location: x.address, notes: x.summary_ru + (x.amount ? `\nСумма: ${x.amount} ${x.currency ?? '₪'}` : ''), source: 'screenshot' });
    await s.update('events', event.id, { attachment_ids: [att.id] });
    await s.update('attachments', att.id, { event_id: event.id });
    return c.json({ event, message: `Добавил: ${x.title_ru}, ${relativeDay(toLocalDate(event.start_at))}` });
  }
  const notes = [
    x.action_ru, x.sender ? `От: ${x.sender}` : null, x.amount != null ? `Сумма: ${x.amount} ${x.currency ?? '₪'}` : null,
    x.payment_ref ? `Номер для оплаты: ${x.payment_ref}` : null, x.translation_ru ? `\n${x.translation_ru}` : x.summary_ru,
  ].filter(Boolean).join('\n');
  const title = x.kind === 'bill' || x.kind === 'payment' ? `Оплатить: ${x.title_ru}${x.amount != null ? ` — ${x.amount} ${x.currency ?? '₪'}` : ''}` : x.title_ru;
  const task = await createTask(s, { title, due_date: x.deadline ?? x.date, notes, source: 'screenshot' });
  return c.json({ task, message: `Добавил задачу: ${x.title_ru}` });
});
app.get('/attachments/:id', async (c) => {
  const att = await c.get('store').get<Attachment>('attachments', c.req.param('id'));
  if (!att) return c.json({ error: 'Не найдено' }, 404);
  return c.json({ id: att.id, mime: att.mime, data_base64: att.data_base64, extracted: att.extracted });
});
