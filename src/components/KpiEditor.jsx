import { useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { DEFAULT_LAYOUT, WIDTH_OPTIONS, heightOptions, fnName, devName, isDiscrete, unitOf } from '../lib/dashboard.js';
import { COUNTERS, KPI_PERIODS, BATTERY_META, counterOf, spotFunction, batteries, formatEnergy, formatKw, isMeter, suggestKpi } from '../lib/kpi.js';

/**
 * Creates or edits the key figures (Nyckeltal energi). A meter's part is its metadata dashboard.energy = bought, sold,
 * produced, charged or discharged (several per role are added up); the spot price function, the period shown
 * first, the name and the size are in the layout under "e:kpi". The battery's size is metadata on its devices,
 * shown here but set in Lynx.
 */
export function KpiEditor({ raw, entry, onSave, onRemove, onClose }) {
  const fns = raw?.functions || [];
  const isNew = !!entry?.removed || (!entry && !fns.some(counterOf));
  const base = { ...DEFAULT_LAYOUT.energykpi, ...(entry || {}) };
  const [pick, setPick] = useState(() => Object.fromEntries(COUNTERS.map((c) => [c.id, fns.filter((f) => counterOf(f) === c.id).map((f) => String(f.id))])));
  const [spot, setSpot] = useState(base.spot === undefined || base.spot === null ? '' : String(base.spot));
  const [period, setPeriod] = useState(base.period || 'month');
  const [label, setLabel] = useState(base.label || '');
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
  const byId = new Map(fns.map((f) => [String(f.id), f]));
  const analog = fns.filter((f) => !isDiscrete(f)).sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'sv'));
  // meter readings in Wh, kWh or MWh; prices per kWh (all analog functions with "Visa alla funktioner")
  const options = all ? analog : analog.filter((f) => isMeter(f, unitOf(f)));
  const priceOptions = all ? analog : analog.filter((f) => /\/\s*kwh$/i.test(unitOf(f)) || String(f.type || '').toLowerCase().startsWith('spot price'));
  const autoSpot = spotFunction(fns);
  const bat = batteries(raw?.devices);

  const add = (role, id) => id && setPick((p) => ({ ...p, [role]: p[role].includes(id) ? p[role] : [...p[role], id] }));
  const suggest = () => {
    const found = suggestKpi(fns, raw?.devices);
    const roles = Object.keys(found);
    if (!roles.length) return setHint('Hittade inga funktioner med de vanliga topic-namnen (t.ex. grid/bought, battery/charged). Välj dem i listorna.');
    setPick((p) => ({ ...p, ...Object.fromEntries(roles.map((r) => [r, found[r].map(String)])) }));
    setHint(`Föreslog ${roles.map((r) => COUNTERS.find((c) => c.id === r).label.toLowerCase()).join(', ')}. Kontrollera och spara.`);
  };
  const drop = (role, id) => setPick((p) => ({ ...p, [role]: p[role].filter((x) => x !== id) }));

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const roles = {};
      for (const c of COUNTERS)
        for (const id of pick[c.id]) {
          if (roles[id]) throw new Error(`${nameOf(byId.get(id))} kan bara ha en roll.`);
          roles[id] = c.id;
        }
      if (!Object.keys(roles).length) throw new Error('Välj minst en mätarställning.');
      await onSave(roles, { label: label.trim(), spot: spot === '' ? '' : Number(spot) || spot, period, w: Number(w), h: Number(h) });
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
      title={isNew ? 'Ny widget: Nyckeltal energi' : 'Redigera Nyckeltal energi'}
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
        Energi, effekttoppar, kostnad till spotpris och batteriets nyckeltal per dag, vecka, månad eller år. Välj <strong>mätarställningar</strong>: värden i kWh som hela tiden ökar, inte effekt. Valet sparas som <code>dashboard.energy</code> på funktionen. Flera funktioner med samma roll summeras.
      </p>
      <div className="row gap kpi-tools">
        <button type="button" className="btn" onClick={suggest} title="Fyller i rollerna från vanliga topic-namn som grid/bought, grid/sold, pv/energy, battery/charged och battery/discharged. Finns samma mätare på en enhet av typen energy_storage (hela anläggningen) väljs den, inte varje dels.">
          Föreslå
        </button>
        <label className="check small" title="Även funktioner som inte har typen energy eller enheten Wh, kWh eller MWh">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Visa alla funktioner
        </label>
      </div>
      {hint && <p className="small muted">{hint}</p>}
      {COUNTERS.map((c) => (
        <Field key={c.id} label={c.label} help={`${c.help}.`}>
          {pick[c.id].length > 0 && (
            <div className="kpi-chips">
              {pick[c.id].map((id) => (
                <span key={id} className="kpi-chip">
                  {byId.get(id) ? nameOf(byId.get(id)) : `Funktion ${id}`}
                  <button type="button" className="link-btn" aria-label="Ta bort" onClick={() => drop(c.id, id)}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <select value="" onChange={(e) => add(c.id, e.target.value)}>
            <option value="">{pick[c.id].length ? 'Lägg till en till…' : options.length ? 'Finns inte' : 'Inga funktioner i kWh (se Visa alla funktioner)'}</option>
            {options
              .filter((o) => !pick[c.id].includes(String(o.id)))
              .map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {nameOf(o)}
                </option>
              ))}
          </select>
        </Field>
      ))}
      <Field label="Spotpris" help="Priset per timme som köpt och såld energi räknas med (utan avgifter, skatt och moms).">
        <select value={spot} onChange={(e) => setSpot(e.target.value)}>
          <option value="">{autoSpot ? `Automatiskt: ${nameOf(autoSpot)}` : 'Automatiskt (ingen funktion av typen spot price)'}</option>
          {priceOptions.map((o) => (
            <option key={o.id} value={String(o.id)}>
              {nameOf(o)}
            </option>
          ))}
          {spot !== '' && !priceOptions.some((o) => String(o.id) === spot) && byId.get(spot) && <option value={spot}>{nameOf(byId.get(spot))}</option>}
        </select>
      </Field>
      <Field label="Batteri" help={`Batteriets storlek läggs som metadata på batteriets enhet (eller på varje växelriktare) i Lynx: ${BATTERY_META.capacity}, ${BATTERY_META.power}, ${BATTERY_META.min} och ${BATTERY_META.max} (%). Alla enheter med ${BATTERY_META.capacity} summeras.`}>
        {bat ? (
          <ul className="kpi-bat small">
            {bat.list.map((b) => (
              <li key={b.device.id}>
                {devName(b.device)}: {formatEnergy(b.capacity)}
                {b.power ? `, ${formatKw(b.power)}` : ''}, {Math.round(b.min)}-{Math.round(b.max)} %
              </li>
            ))}
            {bat.list.length > 1 && (
              <li>
                <strong>
                  Totalt: {formatEnergy(bat.capacity)}
                  {bat.power ? `, ${formatKw(bat.power)}` : ''}, användbart {formatEnergy(bat.usable)}
                </strong>
              </li>
            )}
          </ul>
        ) : (
          <div className="muted small">Ingen enhet har {BATTERY_META.capacity}. Cykler, energi nu och högsta effekt i förhållande till batteriets visas inte.</div>
        )}
      </Field>
      <Field label="Period" help="Den period som visas först. Alla kan byta i widgeten utan att spara.">
        <select value={period} onChange={(e) => setPeriod(e.target.value)}>
          {KPI_PERIODS.map(([id, l]) => (
            <option key={id} value={id}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Namn" help="Tomt = Nyckeltal energi.">
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Nyckeltal energi" />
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
            {heightOptions('energykpi')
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
