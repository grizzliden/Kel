import type { Vehicle } from '../../shared/types';

const blank = (): Vehicle => ({
  id: crypto.randomUUID(), name: '', plate: '', test_due: null, insurance_due: null, service_due: null,
  service_every_months: 12, mileage: null, service_place: '', service_phone: '', notes: '',
});

export function VehiclesEditor({ value, onChange }: { value: Vehicle[]; onChange: (v: Vehicle[]) => void }) {
  const upd = (i: number, patch: Partial<Vehicle>) => onChange(value.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  return (
    <div className="card">
      <h2>Машины</h2>
      <p className="sub" style={{ margin: '0 0 8px' }}>Сроки станут задачами и попадут в утреннюю сводку за неделю до срока. После выполнения появится следующая.</p>
      {value.map((v, i) => (
        <div key={v.id} style={{ borderTop: i ? '1px solid var(--line)' : undefined, paddingTop: i ? 10 : 0, marginTop: i ? 10 : 0 }}>
          <div className="grid2">
            <label className="field"><span>Название</span><input value={v.name} placeholder="Ducato" onChange={(e) => upd(i, { name: e.target.value })} /></label>
            <label className="field"><span>Номер</span><input value={v.plate} onChange={(e) => upd(i, { plate: e.target.value })} /></label>
          </div>
          <div className="grid2">
            <label className="field"><span>Техосмотр (טסט)</span><input type="date" value={v.test_due ?? ''} onChange={(e) => upd(i, { test_due: e.target.value || null })} /></label>
            <label className="field"><span>Страховка до</span><input type="date" value={v.insurance_due ?? ''} onChange={(e) => upd(i, { insurance_due: e.target.value || null })} /></label>
          </div>
          <div className="grid2">
            <label className="field"><span>Следующее ТО</span><input type="date" value={v.service_due ?? ''} onChange={(e) => upd(i, { service_due: e.target.value || null })} /></label>
            <label className="field"><span>ТО каждые, мес.</span><input type="number" inputMode="numeric" min={1} max={60} value={v.service_every_months ?? ''} onChange={(e) => upd(i, { service_every_months: e.target.value ? Number(e.target.value) : null })} /></label>
          </div>
          <div className="grid2">
            <label className="field"><span>Сервис</span><input value={v.service_place} placeholder="Fiat, Ришон" onChange={(e) => upd(i, { service_place: e.target.value })} /></label>
            <label className="field"><span>Телефон сервиса</span><input type="tel" value={v.service_phone} onChange={(e) => upd(i, { service_phone: e.target.value })} /></label>
          </div>
          <label className="field"><span>Пробег, км</span><input type="number" inputMode="numeric" value={v.mileage ?? ''} onChange={(e) => upd(i, { mileage: e.target.value ? Number(e.target.value) : null })} /></label>
          <button className="btn danger" onClick={() => confirm(`Удалить ${v.name || 'машину'}?`) && onChange(value.filter((_, j) => j !== i))}>Удалить машину</button>
        </div>
      ))}
      <div className="btns"><button className="btn" onClick={() => onChange([...value, blank()])}>+ Добавить машину</button></div>
    </div>
  );
}
