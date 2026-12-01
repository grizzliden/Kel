// Twilio Voice: исходящий звонок + TwiML-цикл <Gather input="speech">.
// Работает на serverless (без WebSocket). Для иврита в распознавании используем код iw-IL:
// по данным поддержки Twilio, he-IL в <Gather> может молча падать в английский.
import crypto from 'node:crypto';
import { config } from '../config.js';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function twimlSayGather(sayHe: string, actionUrl: string) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" language="${config.twilioSttLang}" speechTimeout="auto" timeout="8" action="${esc(actionUrl)}" method="POST"><Say language="he-IL" voice="${esc(config.twilioVoice)}">${esc(sayHe)}</Say></Gather><Redirect method="POST">${esc(actionUrl)}&amp;silence=1</Redirect></Response>`;
}

export function twimlSayHangup(sayHe: string) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="he-IL" voice="${esc(config.twilioVoice)}">${esc(sayHe)}</Say><Hangup/></Response>`;
}

export async function startCall(errandId: string, to: string) {
  const base = config.publicBaseUrl;
  const body = new URLSearchParams({
    To: to,
    From: config.twilioFrom,
    Url: `${base}/api/twilio/voice?e=${errandId}`,
    StatusCallback: `${base}/api/twilio/status?e=${errandId}`,
    StatusCallbackEvent: 'completed',
    Timeout: '30',
  });
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilioSid}/Calls.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${config.twilioSid}:${config.twilioToken}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });
  const json: any = await res.json();
  if (!res.ok) throw new Error(`Twilio: ${json.message ?? res.status}`);
  return json.sid as string;
}

/** Проверка подписи X-Twilio-Signature (HMAC-SHA1 от URL + отсортированных параметров). */
export function validTwilioSignature(url: string, params: Record<string, string>, signature: string | undefined) {
  if (!signature || !config.twilioToken) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', config.twilioToken).update(data).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Номер в формат E.164 для Израиля. */
export function toE164IL(phone: string): string | null {
  const d = phone.replace(/[^\d+]/g, '');
  if (d.startsWith('+')) return d.length >= 10 ? d : null;
  if (d.startsWith('972')) return '+' + d;
  if (d.startsWith('0') && d.length >= 9) return '+972' + d.slice(1);
  if (/^\*?\d{4}$/.test(phone.trim())) return null; // короткие номера (*1234) Twilio не наберёт
  return null;
}
