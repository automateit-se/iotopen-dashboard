import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons.jsx';

/**
 * A dialog over the whole page. It is drawn at the end of <body> (a portal), not where it is used: inside a widget
 * with a glass background (backdrop-filter) a fixed-position dialog would otherwise be caught by the widget and cut
 * to its edges, and take on the widget's glass styles.
 */
export function Modal({ title, onClose, children, footer }) {
  useEffect(() => {
    const on = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Stäng">
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Field({ label, help, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {help && <small className="muted">{help}</small>}
    </label>
  );
}

/** Human readable error, with the IoT Open permission case spelled out. */
export const errText = (e) => (e?.status === 403 ? 'IoT Open nekade ändringen (403). Ditt konto saknar behörighet.' : e?.message || String(e));
