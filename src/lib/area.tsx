import { useState } from 'react';
import { areaOf, type Area } from '../../shared/types';

export type AreaFilter = 'all' | Area;

/** Фильтр «Все / Личное / Дом / Работа», запоминается на устройстве. */
export function useAreaFilter(key: string) {
  const [f, setF] = useState<AreaFilter>(() => {
    try { return (localStorage.getItem(`area:${key}`) as AreaFilter) || 'all'; } catch { return 'all'; }
  });
  const set = (v: AreaFilter) => { setF(v); try { localStorage.setItem(`area:${key}`, v); } catch { /* */ } };
  const match = (x: { area?: Area | null; kind?: string }) => f === 'all' || areaOf(x) === f;
  return [f, set, match] as const;
}

export function AreaSeg({ value, onChange }: { value: AreaFilter; onChange: (v: AreaFilter) => void }) {
  return (
    <div className="seg" role="tablist" aria-label="Личное или работа">
      {([['all', 'Все'], ['personal', 'Личное'], ['home', 'Дом'], ['work', 'Работа']] as const).map(([k, l]) => (
        <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>
      ))}
    </div>
  );
}
