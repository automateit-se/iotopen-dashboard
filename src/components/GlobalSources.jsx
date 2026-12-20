import { useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { GROUP_META, MAX_SOURCES, groupsOf, parseGroups, sourcesOf } from '../lib/global.js';

/**
 * The sources of a global dashboard: installations chosen by hand and groups (every installation whose metadata
 * dashboard.group has the group). Stored under "global" in the global installation's layout file.
 */
export function GlobalSources({ installations, settings, onSave, onClose }) {
  const [ids, setIds] = useState(() => new Set(settings.ids));
  const [groups, setGroups] = useState(settings.groups.join(', '));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const metaKnown = installations.some((i) => i.meta);
  const known = [...new Set(installations.flatMap(groupsOf))].sort((a, b) => a.localeCompare(b, 'sv'));
  const next = { ids: [...ids], groups: parseGroups(groups) };
  const result = sourcesOf(installations, next, null).list;
  const needle = q.trim().toLowerCase();
  const shown = installations.filter((i) => !needle || String(i.name || '').toLowerCase().includes(needle) || String(i.id).includes(needle));
  const toggle = (id) =>
    setIds((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const addGroup = (g) => setGroups((cur) => parseGroups(`${cur},${g}`).join(', '));
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await onSave(next);
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Källor"
      onClose={onClose}
      footer={
        <>
          {error && <span className="error-text small">{error}</span>}
          <span className="grow small muted">
            {result.length} {result.length === 1 ? 'installation' : 'installationer'}
            {result.length > MAX_SOURCES ? `, bara ${MAX_SOURCES} hämtas` : ''}
          </span>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Avbryt
          </button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>
            {busy ? 'Sparar…' : 'Spara'}
          </button>
        </>
      }>
      <p className="muted small">Den globala dashboarden visar data från de här installationerna, med varje tittares egen behörighet: den som inte har åtkomst till en installation ser "Ingen åtkomst" på dess widgets. Bara installationer i samma IoT Open som du är inloggad mot kan väljas.</p>
      <Field label="Grupper" help={`Kommaseparerat. Alla installationer med gruppen i metadata ${GROUP_META} kommer med, även de som får gruppen senare.${metaKnown ? '' : ' Ditt konto får inte läsa installationernas metadata, så grupper kan inte användas.'}`}>
        <input value={groups} onChange={(e) => setGroups(e.target.value)} placeholder="t.ex. Energi" disabled={!metaKnown} />
      </Field>
      {known.length > 0 && (
        <div className="kpi-chips g-groups">
          {known.map((g) => (
            <button key={g} type="button" className="kpi-chip link-btn" onClick={() => addGroup(g)} title={`Lägg till gruppen ${g}`}>
              + {g} ({installations.filter((i) => groupsOf(i).some((x) => x.toLowerCase() === g.toLowerCase())).length})
            </button>
          ))}
        </div>
      )}
      <Field label="Installationer" help="Välj installationer som inte ingår i en grupp.">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Sök…" />
      </Field>
      <ul className="check-list">
        {shown.map((i) => (
          <li key={i.id}>
            <label className="check">
              <input type="checkbox" checked={ids.has(i.id)} onChange={() => toggle(i.id)} />
              <span>
                {i.name || `Installation ${i.id}`} <span className="muted small">id {i.id}{groupsOf(i).length ? ` · ${groupsOf(i).join(', ')}` : ''}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
