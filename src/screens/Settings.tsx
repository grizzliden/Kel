import { useEffect, useRef, useState } from 'react';
import type { Settings } from '../../shared/types';
import { useApp } from '../App';
import { ModeChip } from '../components/Bits';
import { SiriAndCalendar } from '../components/Integrations';
import { PartnerSettings } from '../components/Partner';
import { MfaSettings } from '../components/Mfa';
import { AiKeys } from '../components/AiKeys';
import { VehiclesEditor } from '../components/Vehicles';
import { Avatar, SubHead } from '../components/Ui';
import { api, post, signOut } from '../lib/api';
import { enablePush, pushState, type PushState } from '../lib/push';
import { avatarFromFile, speakReply, unlockSpeech } from '../lib/voice';

export function SettingsScreen({ onBack }: { onBack: () => void }) {
  const { settings, setSettings, cfg, toast } = useApp();
  const [s, set] = useState<Settings>(settings);
  const [busy, setBusy] = useState(false);
  const [keys, setKeys] = useState<Record<string, null | { start: string; length: number; end: string; hasSpaces: boolean }>>({});
  useEffect(() => { api('/me').then((r) => setKeys(r.keys ?? {})).catch(() => {}); }, []);
  const [push, setPush] = useState<PushState | null>(null);
  useEffect(() => { pushState().then(setPush).catch(() => setPush('unsupported')); }, []);
  const photoRef = useRef<HTMLInputElement>(null);
  async function setAvatar(file: File | null | undefined, remove = false) {
    try {
      const avatar = remove ? null : file ? await avatarFromFile(file) : undefined;
      if (avatar === undefined) return;
      const r = await api<{ settings: Settings }>('/me/avatar', { method: 'PUT', body: JSON.stringify({ avatar }) });
      setSettings(r.settings); set((x) => ({ ...x, avatar: r.settings.avatar })); toast(remove ? 'Фото убрано' : 'Фото сохранено');
    } catch (e: any) { toast(e.message); }
    if (photoRef.current) photoRef.current.value = '';
  }
  // Форма могла открыться с сохранёнными на телефоне данными: когда придут свежие с сервера,
  // подставляем их во все поля, кроме тех, что уже начали править.
  const dirty = useRef(new Set<keyof Settings>());
  useEffect(() => {
    set((x) => { const n: Settings = { ...settings }; for (const k of dirty.current) (n as any)[k] = x[k]; return n; });
  }, [settings]);
  const upd = <K extends keyof Settings>(k: K, v: Settings[K]) => { dirty.current.add(k); set((x) => ({ ...x, [k]: v })); };

  async function save() {
    if ((s.vehicles ?? []).some((v) => !v.name.trim())) return toast('Укажите название машины');
    setBusy(true);
    try {
      const r = await api<{ settings: Settings }>('/settings', { method: 'PUT', body: JSON.stringify(s) });
      dirty.current.clear(); setSettings(r.settings); toast('Сохранено');
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <>
      <SubHead title="Настройки" onBack={onBack} />
      <div className="box">
        <h2>Помощник</h2>
        <div className="field">
          <span>Фото профиля</span>
          <div className="row" style={{ gap: 14, alignItems: 'center' }}>
            <Avatar name={s.owner_name || 'К'} src={settings.avatar} size={64} me />
            <button type="button" className="btn" onClick={() => photoRef.current?.click()}>{settings.avatar ? 'Сменить' : 'Выбрать фото'}</button>
            {settings.avatar && <button type="button" className="btn ghost" onClick={() => setAvatar(null, true)}>Убрать</button>}
            <input ref={photoRef} type="file" accept="image/*" hidden onChange={(e) => setAvatar(e.target.files?.[0])} />
          </div>
        </div>
        <label className="field"><span>Имя помощника</span><input value={s.assistant_name} onChange={(e) => upd('assistant_name', e.target.value)} maxLength={40} /></label>
        <label className="field"><span>Как обращаться ко мне</span><input value={s.owner_name} onChange={(e) => upd('owner_name', e.target.value)} /></label>
        {cfg.serverTts && (
          <div className="field">
            <span>Голос Кэла</span>
            <div className="quickadd">
              <select className="input" value={s.tts_voice} onChange={(e) => upd('tts_voice', e.target.value)}>
                {[['ash', 'Ash — мужской, спокойный'], ['ballad', 'Ballad — мужской, мягкий'], ['onyx', 'Onyx — мужской, низкий'], ['echo', 'Echo — мужской'], ['verse', 'Verse — выразительный'],
                  ['coral', 'Coral — женский, тёплый'], ['sage', 'Sage — женский, спокойный'], ['shimmer', 'Shimmer — женский'], ['nova', 'Nova — женский, бодрый'], ['alloy', 'Alloy — нейтральный'],
                  ['device', 'Встроенный голос iPhone']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <button className="btn" onClick={() => { unlockSpeech(); void speakReply(`Привет, ${s.owner_name || 'это Кэл'}! Завтра в десять у тебя врач, выезжать в девять двадцать.`, { server: true, voice: s.tts_voice }); }}>▶︎</button>
            </div>
          </div>
        )}
        <label className="lrow"><span className="main">Озвучивать ответы на голосовые команды</span><input type="checkbox" checked={s.speak_replies} onChange={(e) => upd('speak_replies', e.target.checked)} style={{ width: 24, height: 24 }} /></label>
      </div>
      <AiKeys />
      <div className="box">
        <h2>Уведомления</h2>
        <p className="sub" style={{ margin: '0 0 8px' }}>
          {push === 'on' && 'Включены: напоминания о событиях, «освободилось окошко», итоги звонков.'}
          {push === 'off' && 'Напоминания о событиях и новости по поручениям придут на этот iPhone.'}
          {push === 'denied' && 'Уведомления запрещены. Включите: Настройки iPhone → Уведомления → Кэл.'}
          {push === 'need-home-screen' && 'На iPhone уведомления работают, только если открыть Кэл с экрана «Домой».'}
          {push === 'unsupported' && 'Этот браузер не поддерживает уведомления.'}
        </p>
        <div className="btns">
          {push === 'off' && <button className="btn primary" onClick={async () => { try { setPush(await enablePush()); } catch (e: any) { toast(e.message); } }}>Включить уведомления</button>}
          {push === 'on' && <button className="btn" onClick={async () => { const r = await post('/push/test', {}); toast(r.delivered ? 'Отправил тестовое уведомление' : 'Не доставлено — попробуйте включить заново'); }}>Проверить</button>}
          {push === 'on' && <button className="btn" onClick={async () => { try { setPush(await enablePush()); toast('Подписка обновлена'); } catch (e: any) { toast(e.message); } }}>Переподключить</button>}
        </div>
      </div>
      <MfaSettings />
      <PartnerSettings />
      <SiriAndCalendar />
      <div className="box">
        <h2>Утренняя сводка</h2>
        <label className="lrow"><span className="main">Присылать уведомлением</span><input type="checkbox" checked={s.briefing_push} onChange={(e) => upd('briefing_push', e.target.checked)} style={{ width: 24, height: 24 }} /></label>
        {s.briefing_push && <label className="field"><span>Во сколько</span><input type="time" value={s.briefing_time} onChange={(e) => upd('briefing_time', e.target.value)} /></label>}
        <label className="lrow"><span className="main">Обзор недели по воскресеньям</span><input type="checkbox" checked={s.weekly_review} onChange={(e) => upd('weekly_review', e.target.checked)} style={{ width: 24, height: 24 }} /></label>
      </div>
      <div className="box">
        <h2>Дорога</h2>
        <label className="field"><span>Город (время шаббата и погода)</span>
          <select value={s.city} onChange={(e) => upd('city', e.target.value)}>
            {['Ришон-ле-Цион', 'Тель-Авив', 'Иерусалим', 'Холон', 'Бат-Ям', 'Ашдод', 'Нетания', 'Хайфа', 'Беэр-Шева', 'Петах-Тиква', 'Реховот'].map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="field"><span>Домашний адрес</span><input value={s.home_address} onChange={(e) => upd('home_address', e.target.value)} placeholder="Для расчёта времени выезда" /></label>
        <label className="field"><span>Адрес работы</span><input value={s.work_address} onChange={(e) => upd('work_address', e.target.value)} /></label>
        <div className="grid2">
          <label className="field"><span>Запас на парковку, мин</span><input type="number" inputMode="numeric" min={0} max={120} value={s.parking_buffer_min} onChange={(e) => upd('parking_buffer_min', Number(e.target.value))} /></label>
          <label className="field"><span>Событие по умолчанию, мин</span><input type="number" inputMode="numeric" min={5} max={600} value={s.default_event_min} onChange={(e) => upd('default_event_min', Number(e.target.value))} /></label>
        </div>
      </div>
      <VehiclesEditor value={s.vehicles ?? []} onChange={(v) => upd('vehicles', v)} />
      <div className="box">
        <h2>Барбер (Calmark)</h2>
        <label className="field"><span>Страница</span><input value={s.calmark.url} onChange={(e) => upd('calmark', { ...s.calmark, url: e.target.value })} /></label>
        <div className="grid2">
          <label className="field"><span>Мастер</span>
            <select value={s.calmark.master} onChange={(e) => upd('calmark', { ...s.calmark, master: e.target.value })}><option>Gasan</option><option>Misha</option></select>
          </label>
          <label className="field"><span>Услуга</span>
            <select value={s.calmark.service} onChange={(e) => upd('calmark', { ...s.calmark, service: e.target.value })}>
              <option value="תספורת גבר">Мужская стрижка · 30 мин</option>
              <option value="תספורת + זקן">Стрижка + борода · 30 мин</option>
              <option value="תספורת מספריים">Стрижка ножницами · 40 мин</option>
              <option value="VIP Signature Haircut">VIP-стрижка · 45 мин</option>
              <option value="סידור זקן">Оформление бороды · 30 мин</option>
              <option value="תספורת ילד">Детская стрижка · 30 мин</option>
            </select>
          </label>
        </div>
      </div>
      <div className="box">
        <h2>Звонки</h2>
        <label className="field"><span>Лимит цены без моего согласия, ₪</span>
          <input type="number" inputMode="numeric" value={s.call_price_limit ?? ''} onChange={(e) => upd('call_price_limit', e.target.value === '' ? null : Number(e.target.value))} placeholder="Не задан" />
        </label>
      </div>
      <button className="btn primary block" onClick={save} disabled={busy}>Сохранить</button>

      <div className="box" style={{ marginTop: 20 }}>
        <h2>Интеграции</h2>
        {cfg.integrations.map((i) => (
          <div key={i.key} className="lrow">
            <div className="main"><div className="title">{i.label}</div><div className="meta">{i.note}</div></div>
            <ModeChip mode={i.mode} />
          </div>
        ))}
      </div>
      <div className="box">
        <h2>Ключи на сервере</h2>
        {([['anthropic', 'Anthropic (Claude)', 'sk-ant-api03-'], ['openai', 'OpenAI (речь)', 'sk-proj-']] as const).map(([k, label, prefix]) => {
          const f = keys[k];
          return (
            <div key={k} className="lrow">
              <div className="main">
                <div className="title">{label}</div>
                <div className="meta tnum">
                  {f ? `${f.start}… · ${f.length} символов · …${f.end}${f.hasSpaces ? ' · ⚠️ есть пробелы' : ''}` : 'не задан'}
                  {f && !f.start.startsWith(prefix.slice(0, 7)) ? ` · ⚠️ ожидается начало ${prefix}` : ''}
                </div>
              </div>
            </div>
          );
        })}
        <p className="sub" style={{ fontSize: 13 }}>Сравните последние 4 символа с ключом в консоли сервиса.</p>
      </div>
      <button className="btn block" onClick={() => signOut()}>Выйти</button>
      <p className="sub" style={{ textAlign: 'center', fontSize: 13, marginTop: 16 }}>Версия {__BUILD__} UTC</p>
    </>
  );
}
