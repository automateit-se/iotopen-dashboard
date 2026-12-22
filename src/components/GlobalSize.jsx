import { useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { WIDTH_OPTIONS } from '../lib/dashboard.js';

const HEIGHTS = [
  [0.5, '0,5 (banner)'],
  [1, '1'],
  [2, '2'],
  [3, '3'],
  [4, '4'],
];

/**
 * Size of a tile on a global dashboard that has no editor of its own: the overview, or a widget copied from a
 * source (it looks as on the source, so only its size can change here). Empty = the source's (or the default) size.
 */
export function GlobalSize({ title, layout, sourceName, sourceHref, defaultText, onSave, onClose }) {
  const [w, setW] = useState(String(layout.w ?? ''));
  const [h, setH] = useState(String(layout.h ?? ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await onSave({ w: w ? Number(w) : undefined, h: h ? Number(h) : undefined });
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Avbryt
          </button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>
            {busy ? 'Sparar…' : 'Spara'}
          </button>
        </>
      }>
      {sourceName && (
        <p className="muted small">
          Widgeten visas som på {sourceName}s dashboard. Här ändras bara storleken på den globala dashboarden.{' '}
          {sourceHref && <a href={sourceHref}>Öppna {sourceName}</a>} för att ändra innehållet.
        </p>
      )}
      <div className="row gap">
        <Field label="Bredd (av 8)">
          <select value={w} onChange={(e) => setW(e.target.value)}>
            <option value="">{defaultText}</option>
            {WIDTH_OPTIONS.map(([n, l]) => (
              <option key={n} value={n}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Höjd (rader)">
          <select value={h} onChange={(e) => setH(e.target.value)}>
            <option value="">{defaultText}</option>
            {HEIGHTS.map(([n, l]) => (
              <option key={n} value={n}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {error && <div className="error-box">{error}</div>}
    </Modal>
  );
}
