import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/** Заголовок экрана как в дизайне: крупный title, подпись и кнопки справа. */
export function TitleRow({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="phone-head between">
      <div className="grow"><h2>{title}</h2>{sub && <div className="head-sub">{sub}</div>}</div>
      {children}
    </div>
  );
}

export function SectionHeader({ label, count, after }: { label: ReactNode; count?: number; after?: ReactNode }) {
  return <div className="list-title between"><h3>{label}{count ? <span className="count">{count}</span> : null}</h3>{after}</div>;
}

export function LinkBtn({ label, onClick, icon }: { label: string; onClick: () => void; icon?: IconName }) {
  return <button type="button" className="text-btn" onClick={onClick}>{label}{icon && <Icon name={icon} size={17} />}</button>;
}

export function IconBtn({ name, label, onClick, size = 22, cls = 'flat' }: { name: IconName; label: string; onClick: () => void; size?: number; cls?: string }) {
  return <button type="button" className={`is-circ ${cls}`} aria-label={label} title={label} onClick={onClick}><Icon name={name} size={size} /></button>;
}

/** Подстраница внутри «Ещё»: стрелка назад и заголовок. */
export function SubHead({ title, onBack, children }: { title: string; onBack: () => void; children?: ReactNode }) {
  return (
    <div className="sub-head">
      <IconBtn name="ChevronLeft" label="Назад" onClick={onBack} size={24} />
      <h2 className="grow">{title}</h2>
      {children}
    </div>
  );
}

export function Segments<T extends string>({ options, value, onChange, label }: { options: [T, string][]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

export function Filters<T extends string>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="filters" role="group" aria-label="Фильтр">
      {options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

export function Empty({ icon, title, hint, action }: { icon: IconName; title: string; hint?: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="empty">
      <span><Icon name={icon} size={32} /></span>
      <p>{title}</p>
      {hint && <div className="hint">{hint}</div>}
      {action && <button type="button" className="btn secondary-button" onClick={action.onClick}><Icon name="Plus" size={19} />{action.label}</button>}
    </div>
  );
}

export function PlainRow({ title, icon, end, onClick }: { title: string; icon: IconName; end?: string; onClick: () => void }) {
  return (
    <button type="button" className="plain-row" onClick={onClick}>
      <Icon name={icon} size={21} /><span className="grow">{title}</span>
      {end && <span className="plain-end">{end}</span>}
      <Icon name="ChevronRight" size={17} className="row-chevron" />
    </button>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className="toggle-row" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}>
      <span>{label}</span><i />
    </button>
  );
}

export function IconTile({ icon, tone = 'peach', size = 22 }: { icon: IconName; tone?: string; size?: number }) {
  return <span className="icon-tile" data-tone={tone}><Icon name={icon} size={size} /></span>;
}

/** Ивритские слова внутри русского текста изолируем, чтобы числа и знаки не «переезжали» (₪, суммы). */
export function Bidi({ text }: { text: string }) {
  const parts = text.split(/([\u0590-\u05FF][\u0590-\u05FF\s"'׳״-]*[\u0590-\u05FF]|[\u0590-\u05FF])/);
  if (parts.length === 1) return <>{text}</>;
  return <>{parts.map((p, i) => (i % 2 ? <bdi key={i} dir="rtl" lang="he">{p}</bdi> : p))}</>;
}

/** Аватар: фото, если есть, иначе первая буква имени. */
export function Avatar({ name, src, size, me, children }: { name: string; src?: string | null; size: number; me?: boolean; children?: React.ReactNode }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase();
  return src
    ? <span className="portrait" style={{ ['--size' as any]: `${size}px` }}><img src={src} alt="" />{children}</span>
    : <span className={`portrait initials${me ? ' me' : ''}`} style={{ ['--size' as any]: `${size}px` }}><span>{initial}</span>{children}</span>;
}
