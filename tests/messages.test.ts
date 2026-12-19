import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Errand } from '../shared/types.js';
import { localToISO } from '../shared/time.js';
import { tick } from '../server/app.js';
import { errandAction } from '../server/assistant/tools.js';
import { messageReply, prepareMessage, waLink } from '../server/flows/messages.js';
import type { UserStore } from '../server/store/types.js';
import { freshStore } from './helpers.js';

let s: UserStore;
const pushes: string[] = [];
beforeEach(async () => {
  ({ s } = freshStore('u-msg'));
  pushes.length = 0;
  const push = await import('../server/push.js');
  vi.spyOn(push, 'notify').mockImplementation(async (_u, p) => { pushes.push(p.title); return 1; });
  const local = await import('../server/integrations/local.js');
  vi.spyOn(local, 'jewishDays').mockImplementation(async (from: string) => ({ '2026-12-05': { date: '2026-12-05', holidays: [], candles: null, havdalah: '17:16', closed: true, shortDay: false } } as any));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('WhatsApp-сообщения', () => {
  it('ссылка wa.me с израильским номером и текстом', () => {
    expect(waLink('054-123-4567', 'שלום')).toBe('https://wa.me/972541234567?text=%D7%A9%D7%9C%D7%95%D7%9D');
    expect(waLink(null, 'hi')).toBe('https://wa.me/?text=hi');
  });

  it('суббота → перенос на воскресенье 10:00, напоминание, отправил, ответ и следующий шаг', async () => {
    const r = await prepareMessage(s, { to_name: 'Тами4', phone: '*2990', text_he: 'שלום, רציתי לברר לגבי מסנן אבנית', text_ru: 'Здравствуйте, хотел узнать про фильтр от накипи', send_date: '2026-12-05', send_time: '10:00' });
    expect(r.message).toBe('Подготовил сообщение для Тами4 на иврите. Напомню в воскресенье, 6 декабря в 10:00. В субботу, 5 декабря шаббат, многие закрыты — перенёс на воскресенье, 6 декабря, 10:00.');
    expect(r.errand.status).toBe('scheduled');
    expect(r.errand.next_check_at).toBe(localToISO('2026-12-06', '10:00'));

    vi.setSystemTime(new Date(localToISO('2026-12-06', '10:01')));
    await tick();
    let e = (await s.get<Errand>('errands', r.errand.id))!;
    expect(e.status).toBe('needs_user_action');
    expect(pushes).toContain('Пора написать: Тами4');

    e = (await errandAction(s, e, 'sent')).errand;
    expect(e.status).toBe('submitted');
    expect(e.result.thread).toHaveLength(1);

    const rep = await messageReply(s, { errand_id: e.id, their_he: 'המחיר 189 ₪, טכנאי יגיע ביום רביעי', their_ru: 'Цена 189 ₪, техник приедет в среду', summary_ru: 'Фильтр 189 ₪, техник в среду', next_he: 'מעולה, אפשר בבוקר?', next_ru: 'Отлично, можно утром?' });
    expect(rep.errand.status).toBe('needs_user_action');
    expect(rep.errand.handoff_url).toContain('wa.me/?text=');
    expect(rep.errand.sources[0].kind).toBe('whatsapp');

    const fin = await messageReply(s, { errand_id: e.id, their_he: 'כן, ב-9', their_ru: 'Да, в 9', summary_ru: 'Договорились: среда 9:00', done: true });
    expect(fin.errand.status).toBe('done');
    expect(fin.errand.result.thread.map((m: any) => m.who)).toEqual(['me', 'them', 'them']);
  });
});
