// Серверные функции, доступные помощнику. Каждая — конкретное действие с данными пользователя.
import type Anthropic from '@anthropic-ai/sdk';
import type { AssistantAction, CalendarEvent, Errand, Task } from '../../shared/types.js';
import { areaOf, ERRAND_STATUS_LABEL } from '../../shared/types.js';
import { dayBounds, toLocalDate, toLocalTime, untilDay } from '../../shared/time.js';
import { completeTask, createEvent, createTask, deleteEvent, describeEvent, findEvents, freeTime, getEvent, listEvents, openTasks, shiftEnd, updateEvent } from '../domain.js';
import { barberAction, requestBarber, startWatch, watchAction } from '../flows/calmark.js';
import { callAction, requestCall } from '../flows/calls.js';
import { research } from '../flows/research.js';
import { alongTheWay, departure } from '../flows/travel.js';
import type { UserStore } from '../store/types.js';
import { describeRecurrence } from '../../shared/recurrence.js';
import { describeVehicle, newVehicle, syncVehicleTasks } from '../vehicles.js';
import { ageLabel, DEFAULT_REMIND, nextBirthday, parseBirthday, whenLabel, type BirthdayHit } from '../../shared/birthdays.js';
import { todayISODate } from '../../shared/time.js';
import crypto from 'node:crypto';
import { markShift, partnerSchedule } from '../partner.js';
import { extractRecipe, recipeToShopping, saveRecipe } from '../flows/recipes.js';
import { searchRecipes, type Recipe } from '../../shared/recipes.js';
import { saveWish } from '../flows/wishes.js';
import { messageAction, messageReply, prepareMessage } from '../flows/messages.js';
import { CATEGORY_LABEL, type Wish } from '../../shared/wishes.js';

type Schema = Anthropic.Tool['input_schema'];
const str = (description: string) => ({ type: 'string', description });
const date = str('Дата YYYY-MM-DD (Asia/Jerusalem)');
const recurrence = {
  type: 'object',
  description: 'Повтор: «каждый вторник» → {freq:"weekly", byweekday:[2]}; «каждый месяц 10-го» → {freq:"monthly"} с date 10-го; «раз в год» → {freq:"yearly"}. byweekday: 0=вс…6=сб.',
  properties: {
    freq: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
    interval: { type: 'integer', description: 'Каждые N (по умолчанию 1)' },
    byweekday: { type: 'array', items: { type: 'integer' } },
    until: { type: 'string', description: 'До какой даты включительно, YYYY-MM-DD' },
  },
  required: ['freq'],
};
const area = { type: 'string', enum: ['personal', 'home', 'work'], description: 'Личное, дом или работа. Работа: смены, клиенты, заказчики, офис, отчёты, совещания, коллеги, рабочие звонки. Дом: покупки для дома, уборка, ремонт, счета за квартиру (ארנונה, свет, вода, газ), растения, мастера на дом. Иначе personal.' };
const scope = { type: 'string', enum: ['one', 'all'], description: 'Для повторяющегося события: one — только этот день (по умолчанию), all — вся серия' };
const time = (d = 'Время HH:mm, 24 ч') => str(d);

export const TOOL_DEFS: { name: string; description: string; input_schema: Schema }[] = [
  {
    name: 'get_schedule',
    description: 'События, рабочие смены и задачи со сроком за период. Используй для вопросов «что у меня…».',
    input_schema: { type: 'object', properties: { date_from: date, date_to: str('Последний день включительно, YYYY-MM-DD') }, required: ['date_from', 'date_to'] },
  },
  {
    name: 'find_free_time',
    description: 'Свободные окна в календаре в заданный день и диапазон.',
    input_schema: { type: 'object', properties: { date, after: time('Не раньше, HH:mm'), before: time('Не позже, HH:mm'), min_minutes: { type: 'integer' } }, required: ['date'] },
  },
  {
    name: 'get_shift_end',
    description: 'Во сколько заканчивается рабочая смена в этот день (для «после работы»). Возвращает null, если смены нет — тогда спроси пользователя.',
    input_schema: { type: 'object', properties: { date }, required: ['date'] },
  },
  {
    name: 'create_event',
    description: 'Создать событие с конкретной датой (и временем, если известно). Рабочая смена — kind="shift".',
    input_schema: {
      type: 'object',
      properties: {
        title: str('Короткое название по-русски'), date, start_time: time(), end_time: time(), duration_min: { type: 'integer' },
        location: str('Адрес'), reminder_min: { type: 'integer', description: 'За сколько минут напомнить' }, notes: str('Заметки'),
        kind: { type: 'string', enum: ['event', 'shift', 'appointment'] }, recurrence, area,
      },
      required: ['title', 'date'],
    },
  },
  {
    name: 'update_event',
    description: 'Перенести или изменить событие. Если меняется только дата — время сохраняется. У повторяющихся событий id вида «серия__дата»: по умолчанию меняется только этот день; «навсегда/все» — scope=all.',
    input_schema: {
      type: 'object',
      properties: { event_id: str('id события'), title: str('Новое название'), date, start_time: time(), end_time: time(), duration_min: { type: 'integer' }, location: str('Адрес'), reminder_min: { type: 'integer' }, recurrence, scope, area },
      required: ['event_id'],
    },
  },
  { name: 'delete_event', description: 'Удалить событие (только по явной просьбе). Для повтора: scope=one — только этот день, all — вся серия.', input_schema: { type: 'object', properties: { event_id: str('id события'), scope }, required: ['event_id'] } },
  { name: 'find_events', description: 'Найти события по словам из названия/адреса (на 90 дней вперёд и неделю назад).', input_schema: { type: 'object', properties: { query: str('Слова для поиска') }, required: ['query'] } },
  {
    name: 'create_task',
    description: 'Задача без конкретного времени встречи: «позвонить», «оплатить до пятницы». Срок — due_date. Чек-лист — пункты. Повторяющаяся задача («каждый месяц оплатить арнону») — recurrence: после выполнения появится следующая.',
    input_schema: { type: 'object', properties: { title: str('Задача'), due_date: date, due_time: time('Время срока, если названо'), checklist: { type: 'array', items: { type: 'string' } }, location: str('Где сделать (адрес/город)'), notes: str('Детали'), recurrence, area }, required: ['title'] },
  },
  { name: 'create_note', description: 'Заметка (информация без срока).', input_schema: { type: 'object', properties: { text: str('Текст заметки') }, required: ['text'] } },
  { name: 'list_tasks', description: 'Открытые задачи и заметки.', input_schema: { type: 'object', properties: {} } },
  { name: 'complete_task', description: 'Отметить задачу выполненной.', input_schema: { type: 'object', properties: { task_id: str('id задачи') }, required: ['task_id'] } },
  {
    name: 'book_barber',
    description: 'Записаться к барберу через Calmark: ищет слот у мастера в день и диапазон, сверяет с календарём, записывает в пределах условий. Другой день/мастер/услуга — только через alt_date, если пользователь сам разрешил. Повторный запрос на тот же день не создаёт вторую запись.',
    input_schema: { type: 'object', properties: { date, after: time('Не раньше'), before: time('Закончить до'), master: str('Мастер (по умолчанию из настроек, Gasan)'), service: str('Услуга по-русски: мужская стрижка (по умолчанию), стрижка + борода, стрижка ножницами, VIP-стрижка, оформление бороды, детская стрижка, воск'), alt_date: str('Запасной день, если пользователь разрешил («если занято — воскресенье»)') }, required: ['date'] },
  },
  {
    name: 'watch_barber',
    description: '«Поймай окошко»: следить за освобождением времени у барбера в заданный день и диапазон.',
    input_schema: { type: 'object', properties: { date, after: time('Не раньше'), before: time('Закончить до'), master: str('Мастер') }, required: ['date'] },
  },
  {
    name: 'call_business',
    description: 'Позвонить в израильскую компанию: помощник говорит на иврите, уточняет информацию или записывает в заданных пределах. Если номера нет — сначала web_research. Результат появится в «Поручениях».',
    input_schema: {
      type: 'object',
      properties: {
        business: str('Название и филиал'), phone: str('Телефон'), goal: str('Что нужно, по-русски, полностью'),
        date, after: time('Не раньше'), before: time('Не позже'), max_price: { type: 'number', description: 'Лимит цены, ₪' },
        details: str('Детали: модель машины, размер, артикул…'), address: str('Адрес компании'),
      },
      required: ['business', 'goal'],
    },
  },
  {
    name: 'web_research',
    description: 'Проверить на сайтах: наличие в филиале, цену, часы работы, телефон. Возвращает ссылки. Если сайт не показывает наличие по филиалам — предложит звонок.',
    input_schema: { type: 'object', properties: { question: str('Что узнать, со всеми деталями (модель, размер, район)'), area: str('Город/район') }, required: ['question'] },
  },
  {
    name: 'vehicle',
    description: 'Машины пользователя: показать карточку или обновить её (техосмотр/טסט, страховка, ТО, пробег, сервис и телефон). Сроки автоматически становятся повторяющимися задачами. Без полей — только показать.',
    input_schema: {
      type: 'object',
      properties: {
        name: str('Название машины, например Ducato'), plate: str('Номер'), test_due: str('Срок техосмотра YYYY-MM-DD'), insurance_due: str('Срок страховки YYYY-MM-DD'),
        service_due: str('Следующее ТО YYYY-MM-DD'), service_every_months: { type: 'integer' }, mileage: { type: 'integer', description: 'Пробег, км' },
        service_place: str('Сервис'), service_phone: str('Телефон сервиса'), notes: str('Заметки'),
      },
    },
  },
  {
    name: 'birthday',
    description: 'Дни рождения близких: добавить/изменить (имя, дата, идеи подарков, за сколько дней напомнить), удалить или показать ближайшие. Год рождения можно не указывать.',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['save', 'remove', 'list'] },
        name: str('Имя, как называет пользователь: «Мама», «Саша»'),
        date: str('Дата рождения YYYY-MM-DD; если год неизвестен — --MM-DD'),
        relation: str('Кем приходится'), notes: str('Идеи подарков, заметки'),
        remind_days: { type: 'array', items: { type: 'integer' }, description: 'За сколько дней напомнить, по умолчанию [7,1,0]' },
      },
      required: ['action'],
    },
  },
  {
    name: 'save_recipe',
    description: 'Сохранить рецепт. Если пользователь надиктовал или вставил рецепт — передай text целиком (разберётся сам) или уже разложенные поля. Если дал ссылку — url.',
    input_schema: { type: 'object', properties: { text: str('Текст рецепта как есть'), url: str('Ссылка на рецепт') } },
  },
  { name: 'find_recipes', description: 'Найти рецепты по названию, метке или ингредиентам («что приготовить из курицы и риса»). Без запроса — последние.', input_schema: { type: 'object', properties: { query: str('Слова для поиска') } } },
  { name: 'recipe_to_shopping', description: 'Добавить ингредиенты рецепта в список покупок (задача-чек-лист), с пересчётом на порции.', input_schema: { type: 'object', properties: { recipe_id: str('id рецепта'), servings: { type: 'integer' } }, required: ['recipe_id'] } },
  {
    name: 'save_wish',
    description: '«Хочу»: добавить фильм/сериал/ресторан/место/музыку, которые пользователь хочет посмотреть, посетить или послушать.',
    input_schema: { type: 'object', properties: { category: { type: 'string', enum: ['movie', 'series', 'restaurant', 'place', 'music', 'other'] }, title: str('Название'), subtitle: str('Год и жанр / район / исполнитель'), notes: str('Заметка') }, required: ['category', 'title'] },
  },
  { name: 'find_wishes', description: 'Список «Хочу»: что посмотреть/куда сходить/что послушать. «Что посмотреть вечером?» — category movie/series, status want; учти длительность и настроение и предложи 1–3 варианта.', input_schema: { type: 'object', properties: { category: { type: 'string', enum: ['movie', 'series', 'restaurant', 'place', 'music', 'other'] }, status: { type: 'string', enum: ['want', 'done'] }, query: str('Слова для поиска') } } },
  { name: 'mark_wish', description: 'Отметить в «Хочу»: посмотрели/сходили (status done) и оценка 1–5.', input_schema: { type: 'object', properties: { wish_id: str('id'), status: { type: 'string', enum: ['want', 'done'] }, rating: { type: 'integer' } }, required: ['wish_id'] } },
  {
    name: 'prepare_whatsapp',
    description: 'Подготовить сообщение в WhatsApp человеку или компании: ты пишешь текст на иврите (вежливо, коротко, по делу, от первого лица пользователя) и перевод на русский; указываешь, когда отправить (компаниям — в рабочее время; шаббат и праздники сервер перенесёт сам). Пользователь отправит сам одним тапом. Номер — если известен (найди через web_research, если нужен номер компании).',
    input_schema: { type: 'object', properties: {
      to_name: str('Кому: имя или компания'), phone: str('Номер WhatsApp, если известен'), text_he: str('Текст сообщения на иврите'), text_ru: str('Перевод на русский'),
      purpose_ru: str('Что хотим узнать/сделать'), send_date: date, send_time: time('Когда отправить, HH:mm'),
    }, required: ['to_name', 'text_he', 'text_ru'] },
  },
  {
    name: 'whatsapp_reply',
    description: 'Пользователь вставил ответ из WhatsApp по открытой переписке: переведи его, кратко подведи итог и, если нужно, напиши следующий ответ на иврите (с переводом). done=true, если вопрос решён.',
    input_schema: { type: 'object', properties: {
      errand_id: str('id переписки'), their_he: str('Ответ как есть'), their_ru: str('Перевод ответа'), summary_ru: str('Итог по-русски: что узнали/договорились'),
      next_he: str('Следующее сообщение на иврите (если нужно)'), next_ru: str('Его перевод'), done: { type: 'boolean' },
    }, required: ['errand_id', 'their_he', 'their_ru'] },
  },
  { name: 'shift_mark', description: 'Пользователь начал или закончил работу («я закончила», «начал смену»). Отмечает смену и сообщает партнёру (если пара и разрешено).', input_schema: { type: 'object', properties: { status: { type: 'string', enum: ['started', 'finished'] } }, required: ['status'] } },
  { name: 'partner_schedule', description: 'Смены партнёра (девушки/парня) за период и последняя отметка «начала/закончила». Для «когда она заканчивает?», «когда могу приехать?».', input_schema: { type: 'object', properties: { date_from: date, date_to: str('Последний день включительно, YYYY-MM-DD') }, required: ['date_from'] } },
  { name: 'find_errands', description: 'Поручения и их итоги: что сказали по телефону, что нашли. Для «что мне сказали в сервисе…».', input_schema: { type: 'object', properties: { query: str('Слова для поиска (необязательно)') } } },
  { name: 'errand_reply', description: 'Ответить по поручению: выбрать один из предложенных вариантов (option_id из find_errands). Для «booked_confirmed»/«booked_pending» передай time, если пользователь назвал время, на которое записался на Calmark.', input_schema: { type: 'object', properties: { errand_id: str('id поручения'), option_id: str('id варианта'), time: str('Время записи HH:mm (для booked_*)') }, required: ['errand_id', 'option_id'] } },
  { name: 'departure_time', description: 'Когда выезжать на событие с адресом (время в пути + запас на парковку).', input_schema: { type: 'object', properties: { event_id: str('id события') }, required: ['event_id'] } },
  { name: 'along_the_way', description: 'Какие задачи с адресом можно совместить с поездками дня.', input_schema: { type: 'object', properties: { date }, required: ['date'] } },
];

const evBrief = (e: CalendarEvent) => ({
  id: e.id, title: e.title, date: toLocalDate(e.start_at), start: e.all_day ? null : toLocalTime(e.start_at), end: e.all_day ? null : toLocalTime(e.end_at),
  all_day: e.all_day, location: e.location, kind: e.kind, status: e.status, area: areaOf(e),
  repeats: e.recurrence ? describeRecurrence(e.recurrence, e.start_at) : undefined,
});
const taskBrief = (t: Task) => ({ id: t.id, kind: t.kind, area: areaOf(t), title: t.title, repeats: t.recurrence ? describeRecurrence(t.recurrence) : undefined, due: t.due_at ? `${toLocalDate(t.due_at)} ${toLocalTime(t.due_at)}` : null, checklist: t.checklist, location: t.location });
const errandBrief = (e: Errand) => ({
  id: e.id, type: e.type, title: e.title, status: ERRAND_STATUS_LABEL[e.status], mode: e.mode, summary: e.summary, question: e.question,
  options: e.options.map((o) => ({ id: o.id, label: o.label })), sources: e.sources, updated: e.updated_at,
  transcript: e.type === 'call' ? e.result?.transcript?.slice(-12) : undefined,
});

export interface ToolResult { content: string; actions: AssistantAction[]; isError?: boolean }

export async function runTool(s: UserStore, name: string, input: any): Promise<ToolResult> {
  const actions: AssistantAction[] = [];
  const ok = (data: unknown) => ({ content: JSON.stringify(data), actions });
  try {
    switch (name) {
      case 'get_schedule': {
        const from = dayBounds(input.date_from).from;
        const to = dayBounds(input.date_to ?? input.date_from).to;
        const events = await listEvents(s, from, to);
        const tasks = (await openTasks(s)).filter((t) => t.due_at && t.due_at < to);
        return ok({ events: events.map(evBrief), tasks_due: tasks.map(taskBrief) });
      }
      case 'find_free_time':
        return ok({ date: input.date, free: await freeTime(s, input.date, input.after ?? '08:00', input.before ?? '22:00', input.min_minutes ?? 30) });
      case 'get_shift_end':
        return ok({ date: input.date, shift_end: await shiftEnd(s, input.date) });
      case 'create_event': {
        const { event, conflicts } = await createEvent(s, { ...input, source: 'assistant' });
        actions.push({ type: 'event_created', id: event.id, label: describeEvent(event) });
        return ok({ created: evBrief(event), conflicts: conflicts.map(evBrief) });
      }
      case 'update_event': {
        const { event_id, scope: sc, ...patch } = input;
        const { event, conflicts } = await updateEvent(s, event_id, patch, sc === 'all' ? 'all' : 'one');
        actions.push({ type: 'event_updated', id: event.id, label: describeEvent(event) });
        return ok({ updated: evBrief(event), conflicts: conflicts.map(evBrief) });
      }
      case 'delete_event': {
        const ev = await getEvent(s, input.event_id);
        if (!ev) throw new Error('Событие не найдено');
        await deleteEvent(s, input.event_id, input.scope === 'all' ? 'all' : 'one');
        actions.push({ type: 'event_deleted', id: ev.id, label: describeEvent(ev) });
        return ok({ deleted: evBrief(ev) });
      }
      case 'find_events':
        return ok({ events: (await findEvents(s, input.query)).slice(0, 10).map(evBrief) });
      case 'create_task': {
        const t = await createTask(s, { ...input, source: 'assistant' });
        actions.push({ type: 'task_created', id: t.id, label: t.title + (t.due_at ? ` — ${untilDay(toLocalDate(t.due_at))}` : '') });
        return ok({ created: taskBrief(t) });
      }
      case 'create_note': {
        const t = await createTask(s, { title: input.text, kind: 'note', source: 'assistant' });
        actions.push({ type: 'note_created', id: t.id, label: t.title });
        return ok({ created: taskBrief(t) });
      }
      case 'list_tasks':
        return ok({ tasks: (await openTasks(s)).map(taskBrief) });
      case 'complete_task': {
        const { task: t, next } = await completeTask(s, input.task_id, true);
        actions.push({ type: 'task_updated', id: t.id, label: `Выполнено: ${t.title}${next?.due_at ? ` · следующий раз ${untilDay(toLocalDate(next.due_at)).replace(/^до /, '')}` : ''}` });
        return ok({ done: taskBrief(t), next: next ? taskBrief(next) : null });
      }
      case 'book_barber': {
        const r = await requestBarber(s, input);
        if (r.errand) actions.push({ type: 'errand_created', id: r.errand.id, label: r.errand.title });
        if ('event' in r && r.event && r.status === 'booked') actions.push({ type: 'event_created', id: r.event.id, label: describeEvent(r.event) });
        return ok({ status: r.status, message: r.message, errand: r.errand ? errandBrief(r.errand) : null });
      }
      case 'watch_barber': {
        const e = await startWatch(s, input);
        actions.push({ type: 'errand_created', id: e.id, label: e.title });
        return ok({ errand: errandBrief(e) });
      }
      case 'call_business': {
        const r = await requestCall(s, input);
        actions.push({ type: 'errand_created', id: r.errand.id, label: r.errand.title });
        if (r.errand.event_id) actions.push({ type: 'event_created', id: r.errand.event_id, label: 'Встреча по итогам звонка' });
        return ok({ message: r.message, errand: errandBrief(r.errand) });
      }
      case 'web_research': {
        const r = await research(s, input);
        actions.push({ type: 'errand_created', id: r.errand.id, label: r.errand.title });
        return ok({ answer: r.message, sources: r.errand.sources, suggested_calls: r.callHints, errand_id: r.errand.id });
      }
      case 'vehicle': {
        const st = await s.getSettings();
        const { name, ...fields } = input ?? {};
        const changes = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== ''));
        if (!name && !Object.keys(changes).length) return ok({ vehicles: st.vehicles.map(describeVehicle) });
        const list = [...st.vehicles];
        let v = list.find((x) => name && x.name.toLowerCase() === String(name).toLowerCase()) ?? (list.length === 1 && !name ? list[0] : undefined);
        if (!v) { if (!name) throw new Error('Какая машина?'); v = newVehicle(String(name)); list.push(v); }
        if (!Object.keys(changes).length) return ok({ vehicle: describeVehicle(v) });
        Object.assign(v, changes);
        const saved = await s.saveSettings({ ...st, vehicles: list });
        await syncVehicleTasks(s, saved, st);
        actions.push({ type: 'task_updated', id: v.id, label: describeVehicle(v) });
        return ok({ vehicle: describeVehicle(v) });
      }
      case 'birthday': {
        const st = await s.getSettings();
        const people = [...(st.people ?? [])];
        const today = todayISODate();
        const find = (n?: string) => people.find((p) => n && p.name.toLowerCase() === String(n).toLowerCase());
        if (input.action === 'list') {
          const up = people.map((p) => nextBirthday(p, today)).filter(Boolean).sort((a, b) => a!.daysLeft - b!.daysLeft) as BirthdayHit[];
          const hit = input.name ? up.filter((h) => h.person.name.toLowerCase() === String(input.name).toLowerCase()) : up.slice(0, 10);
          return ok({ birthdays: hit.map((h) => ({ name: h.person.name, date: h.date, when: whenLabel(h.daysLeft), turns: h.age, notes: h.person.notes || undefined })) });
        }
        if (!input.name) throw new Error('Чей день рождения?');
        if (input.action === 'remove') {
          const p = find(input.name);
          if (!p) throw new Error(`Не нашёл ${input.name}`);
          await s.saveSettings({ ...st, people: people.filter((x) => x.id !== p.id) });
          actions.push({ type: 'task_updated', id: p.id, label: `Удалён день рождения: ${p.name}` });
          return ok({ removed: p.name });
        }
        let p = find(input.name);
        if (!p) {
          if (!input.date) throw new Error('Какая дата рождения?');
          p = { id: crypto.randomUUID(), name: String(input.name), relation: '', birthday: '', notes: '', remind_days: [...DEFAULT_REMIND] };
          people.push(p);
        }
        if (input.date) { if (!parseBirthday(input.date)) throw new Error('Дата в формате YYYY-MM-DD или --MM-DD'); p.birthday = input.date; }
        if (input.relation !== undefined) p.relation = input.relation;
        if (input.notes !== undefined) p.notes = p.notes && !String(input.notes).includes(p.notes) ? `${p.notes}; ${input.notes}` : input.notes;
        if (Array.isArray(input.remind_days)) p.remind_days = input.remind_days;
        await s.saveSettings({ ...st, people });
        const h = nextBirthday(p, today)!;
        actions.push({ type: 'task_updated', id: p.id, label: `🎂 ${p.name}: ${h.date.slice(8)}.${h.date.slice(5, 7)}${h.age ? `, исполнится ${ageLabel(h.age)}` : ''} (${whenLabel(h.daysLeft)})` });
        return ok({ saved: p.name, next: h.date, when: whenLabel(h.daysLeft), turns: h.age });
      }
      case 'save_recipe': {
        const d = await extractRecipe({ text: input.text, url: input.url });
        const r = await saveRecipe(s, d);
        actions.push({ type: 'note_created', id: r.id, label: `🍳 Рецепт: ${r.title} (${r.ingredients.length} ингр., ${r.steps.length} шагов)` });
        return ok({ saved: r.title, id: r.id, ingredients: r.ingredients.length, steps: r.steps.length });
      }
      case 'find_recipes': {
        const all = await s.list<Recipe>('recipes', { order: { field: 'updated_at', asc: false }, limit: 500 });
        const hits = (input.query ? searchRecipes(all, input.query) : all).slice(0, 8);
        return ok({ recipes: hits.map((r) => ({ id: r.id, title: r.title, time_min: r.time_min, servings: r.servings, tags: r.tags, ingredients: r.ingredients.map((i) => i.name) })) });
      }
      case 'recipe_to_shopping': {
        const r = await recipeToShopping(s, input.recipe_id, input.servings);
        actions.push({ type: 'task_created', id: r.task.id, label: `${r.task.title} — ${r.count} поз.` });
        return ok({ task: r.task.title, items: r.count });
      }
      case 'save_wish': {
        const r = await saveWish(s, { category: input.category, title: input.title, subtitle: input.subtitle ?? null, details: {}, notes: input.notes ?? null }, 'voice');
        if ('saved' in r) actions.push({ type: 'note_created', id: r.saved.id, label: `${CATEGORY_LABEL[r.saved.category]}: ${r.saved.title}` });
        return ok('saved' in r ? { saved: r.saved.title } : 'duplicate' in r ? { already: r.duplicate.title } : { skipped: true });
      }
      case 'find_wishes': {
        let list = await s.list<Wish>('wishes', { order: { field: 'created_at', asc: true }, limit: 1000 });
        if (input.category) list = list.filter((w) => w.category === input.category || (input.category === 'movie' && w.category === 'series'));
        list = list.filter((w) => w.status === (input.status ?? 'want'));
        if (input.query) { const q = String(input.query).toLowerCase(); list = list.filter((w) => JSON.stringify([w.title, w.subtitle, w.details]).toLowerCase().includes(q)); }
        return ok({ wishes: list.slice(0, 20).map((w) => ({ id: w.id, category: w.category, title: w.title, subtitle: w.subtitle, duration_min: w.details.duration_min, where: w.details.where_to_watch ?? w.details.city, about: w.details.summary_ru, added: w.created_at.slice(0, 10) })) });
      }
      case 'mark_wish': {
        const w = await s.update<Wish>('wishes', input.wish_id, { status: input.status ?? 'done', ...(input.rating ? { my_rating: Math.max(1, Math.min(5, input.rating)) } : {}) });
        actions.push({ type: 'task_updated', id: w.id, label: `${w.title}: ${w.status === 'done' ? 'было ✓' : 'хочу'}${w.my_rating ? ` · ${'★'.repeat(w.my_rating)}` : ''}` });
        return ok({ updated: w.title });
      }
      case 'prepare_whatsapp': {
        const r = await prepareMessage(s, input);
        actions.push({ type: 'errand_created', id: r.errand.id, label: r.errand.title });
        return ok({ message: r.message, errand_id: r.errand.id });
      }
      case 'whatsapp_reply': {
        const r = await messageReply(s, input);
        actions.push({ type: 'errand_updated', id: r.errand.id, label: `${r.errand.title}: ${r.errand.status === 'done' ? 'готово' : 'ответ получен'}` });
        return ok({ status: r.errand.status, has_next: !!r.errand.result?.draft });
      }
      case 'shift_mark': {
        const r = await markShift(s, input.status === 'started' ? 'started' : 'finished');
        actions.push({ type: 'event_updated', id: r.event?.id ?? 'shift', label: `${input.status === 'started' ? 'Начало' : 'Конец'} смены в ${toLocalTime(r.at)}${r.notified ? ' · партнёру отправлено' : ''}` });
        return ok({ at: toLocalTime(r.at), partner_notified: r.notified, shift: r.event ? evBrief(r.event) : null });
      }
      case 'partner_schedule': {
        const r = await partnerSchedule(s, dayBounds(input.date_from).from, dayBounds(input.date_to ?? input.date_from).to);
        if (!r) return ok({ error: 'Пары нет или партнёр не делится сменами. Пригласить можно в настройках → «Пара».' });
        return ok({ partner: r.name, shifts: r.shifts.map((x) => ({ date: toLocalDate(x.start_at), start: toLocalTime(x.start_at), end: toLocalTime(x.end_at) })), last_mark: r.last_mark ? { type: r.last_mark.type, at: `${toLocalDate(r.last_mark.at)} ${toLocalTime(r.last_mark.at)}` } : null });
      }
      case 'find_errands': {
        const all = await s.list<Errand>('errands', { order: { field: 'updated_at', asc: false }, limit: 40 });
        const q = (input.query ?? '').toLowerCase().split(/\s+/).filter((w: string) => w.length > 2).map((w: string) => w.slice(0, -1));
        const hits = q.length ? all.filter((e) => q.some((w: string) => JSON.stringify([e.title, e.summary, e.params, e.result?.outcome]).toLowerCase().includes(w))) : all;
        return ok({ errands: hits.slice(0, 8).map(errandBrief) });
      }
      case 'errand_reply': {
        const e = await s.get<Errand>('errands', input.errand_id);
        if (!e) throw new Error('Поручение не найдено');
        const r = await errandAction(s, e, input.option_id, { time: input.time ?? null });
        actions.push({ type: 'errand_updated', id: r.errand.id, label: r.errand.title });
        return ok({ message: r.message, errand: errandBrief(r.errand) });
      }
      case 'departure_time': {
        const ev = await getEvent(s, input.event_id);
        if (!ev) throw new Error('Событие не найдено');
        const t = await departure(s, ev);
        return ok(t ? { ...t, depart_local: toLocalTime(t.depart_at), computed_local: toLocalTime(t.computed_at) } : { error: 'Нет адреса события или домашнего адреса в настройках' });
      }
      case 'along_the_way': {
        const r = await alongTheWay(s, input.date);
        return ok({ suggestions: r.suggestions.map((x) => ({ task: x.task.title, event: x.event.title, reason: x.reason })), note: r.note });
      }
      default:
        return { content: `Неизвестный инструмент ${name}`, actions, isError: true };
    }
  } catch (e: any) {
    return { content: `Ошибка: ${e.message}`, actions, isError: true };
  }
}

export async function errandAction(s: UserStore, e: Errand, optionId: string, extra: { time?: string | null } = {}): Promise<{ errand: Errand; message: string }> {
  if (e.type === 'calmark_booking') return barberAction(s, e, optionId, extra);
  if (e.type === 'calmark_watch') return watchAction(s, e, optionId);
  if (e.type === 'message') return messageAction(s, e, optionId);
  if (e.type === 'call') {
    const r = await callAction(s, e, optionId);
    return { errand: r.errand, message: r.message };
  }
  if (e.type === 'research' && optionId.startsWith('call:')) {
    const h = e.options.find((o) => o.id === optionId)!.payload;
    const r = await requestCall(s, { business: h.business, phone: h.phone, goal: h.question });
    return { errand: r.errand, message: r.message };
  }
  if (optionId === 'cancel') {
    const u = await s.update<Errand>('errands', e.id, { status: 'cancelled', options: [], question: null });
    return { errand: u, message: 'Отменено.' };
  }
  throw new Error('Неизвестное действие');
}

