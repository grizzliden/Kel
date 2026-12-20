import { useEffect, type ReactNode } from 'react';
import { Icon } from './Icon';

/** Нижний лист из дизайн-системы: затемнение, ручка, заголовок и кнопка закрытия. */
export function Sheet({ title, onClose, children, footer, onBack }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; onBack?: () => void }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', esc); };
  }, [onClose]);
  return (
    <div className="veil">
      <button type="button" className="scrim" aria-label="Закрыть" tabIndex={-1} onClick={onClose} />
      <section className="panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="grip" aria-hidden="true" />
        <div className="panel-heading">
          {onBack && <button type="button" className="is-circ panel-back flat" aria-label="Назад" onClick={onBack}><Icon name="ChevronLeft" size={21} /></button>}
          <h2 dir="auto">{title}</h2>
          <button type="button" className="is-circ panel-close" aria-label="Закрыть окно" onClick={onClose}><Icon name="X" size={19} /></button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer}
      </section>
    </div>
  );
}
