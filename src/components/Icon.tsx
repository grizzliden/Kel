import ICONS from './lucide.json';

export type IconName = keyof typeof ICONS;

/** Иконки Lucide из дизайн-системы Кэла (ISC/MIT, см. /fonts/LICENSES.txt). */
export function Icon({ name, size = 22, className = '', filled = false }: { name: IconName; size?: number; className?: string; filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" style={{ ['--is' as any]: `${size}px` }} aria-hidden="true" focusable="false"
      className={`i ${filled ? 'filled' : ''} ${className}`} dangerouslySetInnerHTML={{ __html: ICONS[name] }} />
  );
}

export function Logo({ label = 'Кэл', small = false }: { label?: string; small?: boolean }) {
  return (
    <span className={`logo ${small ? 'small' : ''}`}>
      <svg viewBox="0 0 40 40" className="mark" fill="none" stroke="currentColor" strokeWidth="5.6" strokeLinecap="round" aria-hidden="true">
        <path d="M4.5 17v7M12.25 10v20M20 5v30M27.75 12v16M35.5 17v6" />
      </svg>
      {label && <span className="word">{label}</span>}
    </span>
  );
}
