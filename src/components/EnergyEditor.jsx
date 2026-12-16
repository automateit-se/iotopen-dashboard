import { useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { ColorPicker } from './ColorPicker.jsx';
import { DEFAULT_LAYOUT, WIDTH_OPTIONS, heightOptions, fnName, devName, isDiscrete, unitOf } from '../lib/dashboard.js';
import { ROLES, roleOf, fitsRole, suggestFlow, isInverted, EXPORT_POSITIVE } from '../lib/energy.js';
import { formatValue } from '../lib/format.js';

/**
 * Creates or edits the energy flow (Energiflöde). A function's part in it is its metadata dashboard.energy = <role>,
 * so other energy widgets can find the same functions; several functions per role are added up. A grid or battery
 * function that counts the other way gets dashboard.energy_sign = export_positive ("Omvänt tecken"). Size and colour
 * are in the layout under "e:flow".
 */
export function EnergyEditor({ raw, entry, valueOf, onSave, onRemove, onClose }) {
  // a removed widget is a new one again, from the roles left on the functions
  const isNew = !!entry?.removed || (!entry && !(raw?.functions || []).some(roleOf));
  const base = { ...DEFAULT_LAYOUT.energyflow, ...(entry?.removed ? { invert: entry.invert } : entry || {}) };
  const fns = raw?.functions || [];
  const byId = new Map(fns.map((f) => [String(f.id), f]));
  const [pick, setPick] = useState(() => Object.fromEntries(ROLES.map((r) => [r.id, fns.filter((f) => roleOf(f) === r.id).map((f) => String(f.id))])));
  // per function: counts the other way (its metadata, else the layout's older "invert" for its role)
  const [inv, setInv] = useState(() => Object.fromEntries(fns.filter(roleOf).map((f) => [String(f.id), isInverted(f, roleOf(f), base.invert)])));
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
  // analog functions only, by device and name; per role those with a fitting unit (power, or % for the battery level)
  const options = fns.filter((f) => !isDiscrete(f)).sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'sv'));
  const optionsFor = (role) => options.filter((f) => !pick[role].includes(String(f.id)) && (all || fitsRole(role, unitOf(f))));
  // a function's own sign when it is chosen: its metadata, else the role's older layout setting
  const signOf = (id, role) => inv[id] ?? isInverted(byId.get(id), role, base.invert);
  const add = (role, id) => id && setPick((p) => ({ ...p, [role]: p[role].includes(id) ? p[role] : [...p[role], id] }));
  const drop = (role, id) => setPick((p) => ({ ...p, [role]: p[role].filter((x) => x !== id) }));
  const suggest = () => {
    const found = suggestFlow(fns, raw?.devices);
    const roles = Object.keys(found);
    if (!roles.length) return setHint('Hittade inga funktioner med de vanliga topic-namnen (t.ex. grid/power, battery/power). Välj dem i listorna.');
    setPick((p) => ({ ...p, ...Object.fromEntries(roles.map((r) => [r, found[r].map(String)])) }));
    setHint(`Föreslog ${roles.map((r) => ROLES.find((x) => x.id === r).label.toLowerCase()).join(', ')}. Kontrollera tecknet och spara.`);
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const roles = {};
      const signs = {};
      for (const r of ROLES)
        for (const id of pick[r.id]) {
          if (roles[id]) throw new Error(`${nameOf(byId.get(id))} kan bara ha en roll.`);
          roles[id] = r.id;
          if (r.signed) signs[id] = signOf(id, r.id) ? EXPORT_POSITIVE : '';
        }
      if (!Object.keys(roles).length) throw new Error('Välj minst en funktion.');
      // the sign is now on each function; the layout's older "invert" goes
      await onSave(roles, signs, { label: label.trim(), color: color.trim(), invert: '', w: Number(w), h: Number(h) });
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
        Effekten just nu mellan sol, vind, reservkraft, elnätet, batteriet och fastigheten. Välj de funktioner som mäter effekten (W, kW eller MW) för det som finns; flera med samma roll summeras. Valet sparas som <code>dashboard.energy</code> på funktionen.
      </p>
      <div className="row gap kpi-tools">
        <button type="button" className="btn" onClick={suggest} title="Fyller i rollerna från vanliga topic-namn som pv/power, grid/power, battery/power och battery/soc. Finns samma funktion på en enhet av typen energy_storage (hela anläggningen) väljs den, inte varje dels.">
          Föreslå
        </button>
        <label className="check small" title="Även funktioner utan enheten W, kW, MW (eller % för laddnivån)">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Visa alla funktioner
        </label>
      </div>
      {hint && <p className="small muted">{hint}</p>}
      {ROLES.map((r) => {
        const list = pick[r.id];
        const opts = optionsFor(r.id);
        return (
          <Field key={r.id} label={r.label} help={`${r.help}.${r.signed ? ' Omvänt tecken för en funktion som räknar åt andra hållet (sparas som dashboard.energy_sign = export_positive).' : ''}`}>
            {list.length > 0 && (
              <div className="energy-picked">
                {list.map((id) => {
                  const f = byId.get(id);
                  const v = f ? valueOf(f)?.value : undefined;
                  return (
                    <div key={id} className="energy-pick">
                      <span className="kpi-chip">
                        {f ? nameOf(f) : `Funktion ${id}`}
                        <button type="button" className="link-btn" aria-label="Ta bort" onClick={() => drop(r.id, id)}>
                          ×
                        </button>
                      </span>
                      {f && (
                        <span className="small muted">
                          Nu: {formatValue(f, v)}
                          {unitOf(f) || r.percent ? '' : ' (ingen enhet: räknas som kW)'}
                        </span>
                      )}
                      {r.signed && (
                        <label className="check small" title="För en mätare som räknar åt andra hållet">
                          <input type="checkbox" checked={!!signOf(id, r.id)} onChange={(e) => setInv((x) => ({ ...x, [id]: e.target.checked }))} /> Omvänt tecken
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <select value="" onChange={(e) => add(r.id, e.target.value)}>
              <option value="">{list.length ? 'Lägg till en till…' : opts.length ? 'Finns inte' : 'Inga funktioner med passande enhet (se Visa alla funktioner)'}</option>
              {opts.map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {nameOf(o)}
                </option>
              ))}
            </select>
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
