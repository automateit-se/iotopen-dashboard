import { useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { ColorPicker } from './ColorPicker.jsx';
import { DEFAULT_LAYOUT, WIDTH_OPTIONS, heightOptions, fnName, devName, isDiscrete, unitOf } from '../lib/dashboard.js';
import { ROLES, roleOf, fitsRole, suggestFlow } from '../lib/energy.js';
import { formatValue } from '../lib/format.js';

/**
 * Creates or edits the energy flow (Energiflöde). A function's part in it is its metadata dashboard.energy = <role>,
 * so other energy widgets can find the same functions; size, colour and "invert" are in the layout under "e:flow".
 * One function per role here; more than one per role (summed) can be set in Lynx.
 */
export function EnergyEditor({ raw, entry, valueOf, onSave, onRemove, onClose }) {
  const isNew = !entry && !(raw?.functions || []).some(roleOf);
  const base = { ...DEFAULT_LAYOUT.energyflow, ...(entry || {}) };
  const fns = raw?.functions || [];
  const first = (role) => fns.find((f) => roleOf(f) === role)?.id ?? '';
  const [pick, setPick] = useState(() => Object.fromEntries(ROLES.map((r) => [r.id, first(r.id)])));
  const [invert, setInvert] = useState(() => ({ ...(base.invert || {}) }));
  const [label, setLabel] = useState(base.label || '');
  const [color, setColor] = useState(base.color || '');
  const [w, setW] = useState(base.w);
  const [h, setH] = useState(base.h);
  const [all, setAll] = useState(false);
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const devById = new Map((raw?.devices || []).map((d) => [String(d.id), d]));
  const nameOf = (f) => {
    const d = devById.get(String(f.meta?.device_id));
    return d ? `${devName(d)} · ${fnName(f)}` : fnName(f);
  };
  // analog functions only, by device and name
  const options = fns.filter((f) => !isDiscrete(f)).sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'sv'));
  // per role the functions with a fitting unit (power, or % for the battery level), plus the one chosen now
  const optionsFor = (role) => options.filter((f) => all || fitsRole(role, unitOf(f)) || String(f.id) === String(pick[role]));
  const suggest = () => {
    const s = suggestFlow(fns, raw?.devices);
    const roles = Object.keys(s.pick);
    if (!roles.length) return setHint('Hittade inga kända funktioner (t.ex. från Solinteg). Välj dem i listorna.');
    setPick((p) => ({ ...p, ...s.pick }));
    setInvert((x) => ({ ...x, ...Object.fromEntries(roles.map((r) => [r, !!s.invert[r]])) }));
    setHint(`Föreslog ${roles.map((r) => ROLES.find((x) => x.id === r).label.toLowerCase()).join(', ')}. Kontrollera och spara.`);
  };
  const several = ROLES.filter((r) => fns.filter((f) => roleOf(f) === r.id).length > 1);
  const chosen = Object.values(pick).filter((x) => x !== '');

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      if (!chosen.length) throw new Error('Välj minst en funktion.');
      const roles = {};
      for (const r of ROLES) if (pick[r.id] !== '') roles[String(pick[r.id])] = roles[String(pick[r.id])] ? 'dubbel' : r.id;
      if (Object.values(roles).includes('dubbel')) throw new Error('En funktion kan bara ha en roll.');
      const inv = Object.fromEntries(Object.entries(invert).filter(([r, on]) => on && pick[r] !== ''));
      await onSave(roles, { label: label.trim(), color: color.trim(), invert: Object.keys(inv).length ? inv : '', w: Number(w), h: Number(h) });
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await onRemove();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isNew ? 'Nytt energiflöde' : 'Redigera energiflödet'}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button type="button" className="btn danger" onClick={remove} disabled={busy}>
              Ta bort widgeten
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Avbryt
          </button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>
            {busy ? 'Sparar…' : 'Spara'}
          </button>
        </>
      }
    >
      <p className="muted small">
        Effekten just nu mellan sol, vind, reservkraft, elnätet, batteriet och fastigheten. Välj den funktion som mäter effekten (W eller kW) för det som finns. Valet sparas som <code>dashboard.energy</code> på funktionen.
      </p>
      <div className="row gap kpi-tools">
        <button type="button" className="btn" onClick={suggest} title="Fyller i rollerna från kända topics, t.ex. Solinteg-integrationens, med rätt tecken">
          Föreslå
        </button>
        <label className="check small" title="Även funktioner utan enheten W, kW, MW (eller % för laddnivån)">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Visa alla funktioner
        </label>
      </div>
      {hint && <p className="small muted">{hint}</p>}
      {several.length > 0 && <div className="warn-box">Flera funktioner har rollen {several.map((r) => r.label.toLowerCase()).join(', ')} (de summeras). Sparar du här behålls bara den valda.</div>}
      {ROLES.map((r) => {
        const f = fns.find((x) => String(x.id) === String(pick[r.id]));
        const v = f ? valueOf(f)?.value : undefined;
        return (
          <Field key={r.id} label={r.label} help={`${r.help}.${f ? ` Nu: ${formatValue(f, v)}${unitOf(f) ? '' : ' (ingen enhet: räknas som kW)'}.` : ''}`}>
            <div className="row gap">
              <select className="grow" value={pick[r.id]} onChange={(e) => setPick((p) => ({ ...p, [r.id]: e.target.value === '' ? '' : Number(e.target.value) || e.target.value }))}>
                <option value="">Finns inte</option>
                {optionsFor(r.id).map((o) => (
                  <option key={o.id} value={o.id}>
                    {nameOf(o)}
                  </option>
                ))}
              </select>
              {r.signed && (
                <label className="check small" title="För en mätare som räknar åt andra hållet">
                  <input type="checkbox" checked={!!invert[r.id]} onChange={(e) => setInvert((x) => ({ ...x, [r.id]: e.target.checked }))} disabled={pick[r.id] === ''} /> Omvänt tecken
                </label>
              )}
            </div>
          </Field>
        );
      })}
      <Field label="Namn" help="Tomt = Energiflöde.">
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Energiflöde" />
      </Field>
      <Field label="Färg" help="Fastighetens färg. Tomt = temats widgetfärg.">
        <ColorPicker value={color} onChange={setColor} />
      </Field>
      <div className="row gap">
        <Field label="Bredd (av 8)">
          <select value={w} onChange={(e) => setW(e.target.value)}>
            {WIDTH_OPTIONS.map(([n, l]) => (
              <option key={n} value={n}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Höjd (rader)">
          <select value={h} onChange={(e) => setH(e.target.value)}>
            {heightOptions('energyflow')
              .filter(([n]) => n >= 2)
              .map(([n, l]) => (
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
