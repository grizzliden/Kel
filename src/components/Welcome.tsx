// Знакомство при первом входе: имя, как назвать помощника, город.
import { useState } from 'react';
import type { Settings } from '../../shared/types';
import { useApp } from '../App';
import { api } from '../lib/api';

const CITIES = ['Ришон-ле-Цион', 'Тель-Авив', 'Иерусалим', 'Холон', 'Бат-Ям', 'Ашдод', 'Нетания', 'Хайфа', 'Беэр-Шева', 'Петах-Тиква', 'Реховот'];

export function Welcome() {
  const { settings, setSettings, toast } = useApp();
  const [name, setName] = useState('');
  const [assistant, setAssistant] = useState(settings.assistant_name || 'Кэл');
  const [city, setCity] = useState(settings.city || CITIES[0]);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim()) return toast('Как тебя зовут?');
    setBusy(true);
    try {
      const r = await api<{ settings: Settings }>('/settings', { method: 'PUT', body: JSON.stringify({ owner_name: name.trim(), assistant_name: assistant.trim() || 'Кэл', city }) });
      setSettings(r.settings);
    } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="sheet-back">
      <div className="sheet" role="dialog" aria-label="Знакомство">
        <div className="sheet-body" style={{ paddingTop: 24 }}>
          <h2 style={{ fontSize: 26, margin: '0 0 6px' }}>Привет! 👋</h2>
          <p className="sub" style={{ marginTop: 0 }}>Я личный помощник: ежедневник, задачи, напоминания, звонки и сообщения на иврите. Давай познакомимся.</p>
          <label className="field"><span>Как тебя зовут?</span><input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Имя" /></label>
          <label className="field"><span>Как назвать помощника?</span><input value={assistant} onChange={(e) => setAssistant(e.target.value)} maxLength={40} /></label>
          <label className="field"><span>Город (для шаббата и погоды)</span>
            <select value={city} onChange={(e) => setCity(e.target.value)}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>
          </label>
          <button className="btn primary block" onClick={save} disabled={busy}>Начать</button>
          <p className="sub" style={{ fontSize: 13 }}>Всё это можно поменять потом в настройках.</p>
        </div>
      </div>
    </div>
  );
}
