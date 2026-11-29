import { useState } from 'react';
import { Modal } from './Modal.jsx';
import { WIDGET_LABEL, devName, fnName, isHidden, widgetTypes } from '../lib/dashboard.js';

/**
 * Copy a function's or device's widget to another function or device (or the same one, as an extra widget): pick
 * the target, then the widget editor opens for it with the copied type, size and look.
 */
export function CopyWidget({ w, raw, onPick, onClose }) {
  const [q, setQ] = useState('');
  const device = w.kind === 'device';
  const source = w.baseObj || w.obj;
  const needle = q.trim().toLowerCase();
  const nameOf = (o) => (device ? devName(o) : fnName(o));
  const list = (device ? raw.devices : raw.functions)
    .filter((o) => !isHidden(o) || o.id === source.id)
    .filter((o) => !needle || [nameOf(o), o.type, o.meta?.topic_read].some((s) => String(s || '').toLowerCase().includes(needle)))
    // the same type of object first (another temperature, another thermostat), the source itself at the top
    .sort((a, b) => (b.id === source.id) - (a.id === source.id) || (b.type === source.type) - (a.type === source.type) || nameOf(a).localeCompare(nameOf(b), 'sv'));
  return (
    <Modal title={`Kopiera ${w.name}`} onClose={onClose}>
      <p className="small">
        Välj {device ? 'enhet' : 'funktion'} för kopian. Den får samma typ ({WIDGET_LABEL[w.type] || w.type}), storlek, färg, ikon och inställningar. Namnet och det som hör till just
        {device ? ' enheten' : ' funktionen'} (topics, tillstånd) följer inte med. Du kan ändra allt innan du sparar.
      </p>
      <input className="search" placeholder={device ? 'Sök enhet…' : 'Sök funktion, typ eller topic…'} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ul className="lim-list copy-list">
        {list.slice(0, 200).map((o) => (
          <li key={o.id}>
            <button type="button" onClick={() => onPick(o)}>
              <span className="name">
                {nameOf(o)}
                {o.id === source.id && <span className="badge">samma</span>}
                {o.id !== source.id && widgetTypes(o).includes(w.type) && <span className="badge">har redan en {String(WIDGET_LABEL[w.type] || w.type).toLowerCase()}</span>}
              </span>
              <span className="small muted">
                {o.type}
                {!device && o.meta?.topic_read ? ` · ${o.meta.topic_read}` : ''}
              </span>
            </button>
          </li>
        ))}
        {!list.length && <li className="muted small">Inget matchar.</li>}
      </ul>
    </Modal>
  );
}
