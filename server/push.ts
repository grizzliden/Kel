// Web Push (iOS 16.4+ для приложения с экрана «Домой»). Ключи VAPID создаются один раз и хранятся в базе.
import * as webpushNs from 'web-push';

// web-push — CommonJS: в разных сборках функции лежат либо в default, либо в самом модуле
const webpush: typeof import('web-push') = ((webpushNs as any).default ?? webpushNs) as any;
import { config } from './config.js';
import { getStore } from './storeInstance.js';

interface Vapid { publicKey: string; privateKey: string; subject: string }
let cached: Vapid | null = null;

export async function vapid(origin?: string): Promise<Vapid> {
  if (cached) return cached;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    cached = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT || origin || 'https://kel.invalid' };
    return cached;
  }
  const store = getStore();
  let raw = await store.getSecret('vapid');
  if (!raw) {
    const k = webpush.generateVAPIDKeys();
    // subject должен быть https-адресом или mailto; берём адрес приложения
    const subject = config.publicBaseUrl || (origin?.startsWith('https://') ? origin : 'https://kel.invalid');
    raw = await store.setSecretOnce('vapid', JSON.stringify({ ...k, subject }));
  }
  cached = JSON.parse(raw) as Vapid;
  return cached;
}

export interface PushPayload { title: string; body: string; url?: string; tag?: string }

/** Отправить уведомление на все устройства пользователя. Возвращает число доставленных. */
export async function notify(userId: string, payload: PushPayload): Promise<number> {
  let v: Vapid;
  try { v = await vapid(); } catch { return 0; }
  const s = getStore().service(userId);
  let subs: any[] = [];
  try { subs = await s.list<any>('push_subs'); } catch { return 0; }
  let ok = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: sub.keys },
        JSON.stringify(payload),
        { vapidDetails: v, TTL: 3600, urgency: 'high' },
      );
      ok++;
    } catch (e: any) {
      if (e.statusCode === 404 || e.statusCode === 410) await s.remove('push_subs', sub.id).catch(() => {});
      else console.error('push:', e.statusCode, e.body ?? e.message);
    }
  }
  return ok;
}
