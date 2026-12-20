import type { Recurrence } from './recurrence.js';
import type { Person } from './birthdays.js';
export type { Person } from './birthdays.js';
export type { Recurrence } from './recurrence.js';

// Общие типы для клиента и сервера.

export type EventKind = 'event' | 'shift' | 'appointment';
export type Area = 'personal' | 'home' | 'work';
/** Смена — всегда работа; иначе по полю area (пусто = личное). */
export const areaOf = (x: { area?: Area | null; kind?: string }): Area => (x.kind === 'shift' || x.area === 'work' ? 'work' : x.area === 'home' ? 'home' : 'personal');
export const AREA_LABEL: Record<Area, string> = { personal: 'Личное', home: 'Дом', work: 'Работа' };
export type EventStatus = 'confirmed' | 'pending' | 'cancelled';
export type Source = 'manual' | 'assistant' | 'calmark' | 'call' | 'screenshot';

export interface CalendarEvent {
  id: string;
  user_id: string;
  title: string;
  start_at: string; // ISO UTC
  end_at: string; // ISO UTC
  all_day: boolean;
  location: string | null;
  kind: EventKind;
  status: EventStatus;
  reminder_min: number | null;
  notes: string | null;
  source: Source;
  errand_id: string | null;
  attachment_ids: string[];
  area?: Area | null; // личное / работа
  recurrence?: Recurrence | null; // повтор серии
  exdates?: string[]; // пропущенные даты повтора (YYYY-MM-DD)
  series_id?: string; // для отдельного повтора: id серии
  occurrence_date?: string; // для отдельного повтора: его дата
  created_at: string;
  updated_at: string;
}

export interface ChecklistItem { text: string; done: boolean }

export interface Task {
  id: string;
  user_id: string;
  kind: 'task' | 'note';
  title: string;
  notes: string | null;
  due_at: string | null; // ISO UTC — срок (конец дня, если время не указано)
  done: boolean;
  checklist: ChecklistItem[];
  location: string | null;
  source: Source;
  area?: Area | null;
  recurrence?: Recurrence | null;
  created_at: string;
  updated_at: string;
}

export type ErrandType = 'calmark_booking' | 'calmark_watch' | 'call' | 'research' | 'message' | 'generic';

export type ErrandStatus =
  | 'scheduled' // Запланировано на время
  | 'working' // Помощник работает
  | 'searching' // Ищу время
  | 'needs_confirmation' // Нужно подтверждение от меня
  | 'needs_user_action' // Нужен мой шаг на стороне сервиса (вход, SMS, оплата)
  | 'submitted' // Запись отправлена, ждём подтверждения
  | 'slot_found' // Освободилось окно (ещё НЕ запись)
  | 'confirmed' // Запись подтверждена
  | 'done' // Выполнено (информация получена)
  | 'no_answer' // Не дозвонился
  | 'failed'
  | 'cancelled';

export interface ErrandLogEntry { at: string; text: string }
export interface SourceRef { url?: string; title: string; note?: string; kind: 'web' | 'phone' | 'calmark' | 'screenshot' | 'whatsapp' }

export interface Errand {
  id: string;
  user_id: string;
  type: ErrandType;
  title: string;
  status: ErrandStatus;
  mode: 'live' | 'test';
  params: Record<string, any>;
  result: Record<string, any>;
  summary: string | null;
  sources: SourceRef[];
  event_id: string | null;
  question: string | null; // что нужно от меня
  options: ErrandOption[]; // варианты для выбора
  handoff_url: string | null; // где продолжить на стороне сервиса
  next_check_at: string | null;
  follow_up_at: string | null;
  log: ErrandLogEntry[];
  created_at: string;
  updated_at: string;
}

export interface ErrandOption { id: string; label: string; payload: Record<string, any> }

export interface Vehicle {
  id: string;
  name: string; // «Ducato»
  plate: string;
  test_due: string | null; // техосмотр (טסט), YYYY-MM-DD
  insurance_due: string | null; // страховка
  service_due: string | null; // следующее ТО
  service_every_months: number | null; // интервал ТО
  mileage: number | null; // пробег, км
  service_place: string; // сервис
  service_phone: string;
  notes: string;
}

export interface Settings {
  assistant_name: string;
  owner_name: string;
  speak_replies: boolean;
  tts_voice: string; // голос озвучки (OpenAI); 'device' — встроенный голос iPhone
  home_address: string;
  work_address: string;
  parking_buffer_min: number;
  default_event_min: number;
  calmark: { url: string; master: string; service: string };
  call_price_limit: number | null;
  city: string; // для времени шаббата и погоды
  briefing_push: boolean; // утренняя сводка уведомлением
  briefing_time: string; // HH:mm
  weekly_review: boolean; // обзор недели по воскресеньям
  vehicles: Vehicle[];
  people: Person[]; // близкие — дни рождения
  partner: { user_id: string; name: string } | null; // пара (взаимная)
  share_with_partner: { shifts: boolean; marks: boolean }; // что я показываю партнёру
  last_shift_mark: { type: 'started' | 'finished'; at: string } | null;
  /** Разбор всей галереи в «Хочу»: идём от новых к старым; меняет только сервер. */
  wish_scan: WishScan | null;
  /** Фото профиля: маленький JPEG 256×256 (data URL). Видит и партнёр по паре. */
  avatar: string | null;
}

export interface WishScan {
  before: string | null; // самый старый разобранный скриншот (ISO); следующая пачка — раньше него
  seen: number; saved: number;
  day: string; today: number; // счётчик за сутки (лимит расходов)
}

export const DEFAULT_SETTINGS: Settings = {
  assistant_name: 'Кэл',
  owner_name: '', // спрашивается при первом входе
  speak_replies: true,
  tts_voice: 'ash',
  home_address: '',
  work_address: '',
  parking_buffer_min: 10,
  default_event_min: 60,
  calmark: { url: 'https://calmark.io/p/sXfrs', master: 'Gasan', service: 'תספורת גבר' },
  call_price_limit: null,
  city: 'Ришон-ле-Цион',
  briefing_push: true,
  briefing_time: '07:30',
  weekly_review: true,
  vehicles: [],
  people: [],
  partner: null,
  share_with_partner: { shifts: true, marks: true },
  last_shift_mark: null,
  wish_scan: null,
  avatar: null,
};

export interface ChatMessage {
  id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: Record<string, any>;
  created_at: string;
}

export interface Attachment {
  id: string;
  user_id: string;
  event_id: string | null;
  mime: string;
  data_base64: string;
  extracted: Record<string, any> | null;
  created_at: string;
}

export type IntegrationMode = 'live' | 'test' | 'off';
export interface IntegrationStatus {
  key: string;
  label: string;
  mode: IntegrationMode;
  note: string;
}

export interface AssistantAction {
  type: 'event_created' | 'event_updated' | 'event_deleted' | 'task_created' | 'note_created' | 'task_updated' | 'errand_created' | 'errand_updated';
  id: string;
  label: string;
}

export interface AssistantReply {
  reply: string;
  actions: AssistantAction[];
  engine: 'claude' | 'local';
  model?: string; // какой моделью ответил Claude
  pending?: boolean; // ждём уточнения
}

export const ERRAND_STATUS_LABEL: Record<ErrandStatus, string> = {
  scheduled: 'Запланировано',
  working: 'В работе',
  searching: 'Ищу время',
  needs_confirmation: 'Нужно подтверждение',
  needs_user_action: 'Нужен ваш шаг',
  submitted: 'Отправлено, ждём подтверждения',
  slot_found: 'Освободилось окно',
  confirmed: 'Запись подтверждена',
  done: 'Готово',
  no_answer: 'Не дозвонился',
  failed: 'Не получилось',
  cancelled: 'Отменено',
};

export const ATTENTION_STATUSES: ErrandStatus[] = ['needs_confirmation', 'needs_user_action', 'slot_found'];
export const ACTIVE_STATUSES: ErrandStatus[] = ['scheduled', 'working', 'searching', 'submitted', ...ATTENTION_STATUSES];
