import { useEffect, useId, useMemo, useState } from 'react';
import { normTopic } from '../api/lynx.js';
import { STATUS_META, STATUS_TEXT, parseLimits, statusOf } from '../lib/status.js';
import { stateMap } from '../lib/format.js';
import { fnName, unitOf } from '../lib/dashboard.js';
import { loadHistory } from '../lib/history.js';
import { LABELS, describeLimits, fromRange, fromStates, historyStats, isSetpoint, limitPeers, rangeProblems, scaleSpan, toRange, toStates } from '../lib/limitsForm.js';

const LEVEL_TEXT = ['OK', 'Varning', 'Kritisk'];
const fmt = (v, digits = 1) => (Number.isFinite(v) ? (Math.round(v * 10 ** digits) / 10 ** digits).toLocaleString('sv-SE') : '');
const levelAt = (src, x) => statusOf({ meta: { [STATUS_META.limits]: src } }, x)?.level ?? 0;

/**
 * dashboard.limits as a simple form over the stored string: a coloured scale with four fields for measured values,
 * a status per state for functions with states, or the string itself (Avancerat). Also copies limits from another
 * function, and can save the same limits on similar functions (spread: the ids, saved by the widget editor).
 */
export function LimitsEditor({ fn, value, onChange, functions, iid, clientId, current, spread = [], onSpread = null, label = 'Gränsvärden (dashboard.limits)' }) {
  const labelId = useId();
  const states = useMemo(() => stateMap(fn), [fn]);
  const range = toRange(value);
  const stateLevels = states.length ? toStates(value, states) : null;
  const simpleOk = states.length ? !!stateLevels : !!range;
  const [tab, setTab] = useState(() => (simpleOk ? 'simple' : 'text'));
  const check = parseLimits(value);
  const unit = unitOf(fn);
  const cur = Number(current);
  const hasCur = current !== undefined && current !== null && current !== '' && Number.isFinite(cur);

  const help =
    check.error ||
    (tab === 'text'
      ? 'Ger status OK / Warning / Critical. -w = varning, -c = kritisk, villkor kommaseparerade, t.ex. -w<18,>21 -c<16,>22. Tomt = ingen status.'
      : states.length
        ? 'Välj vilken status varje tillstånd ger widgeten. Sparas i IoT Open som texten under Avancerat.'
        : 'Ger widgeten status OK, Varning eller Kritisk. Tomma fält används inte. Sparas i IoT Open som texten under Avancerat.');
  return (
    // a group of controls, not one labelled field: a <label> around them would pass clicks on its text to the first
    // button and give that button the whole text as its name
    <div className="field" role="group" aria-labelledby={labelId}>
      <span id={labelId}>{label}</span>
      <div className="seg small lim-tabs" role="tablist">
        {[
          ['simple', 'Enkelt'],
          ['text', 'Avancerat'],
        ].map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'text' && <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="-w<18,>21 -c<16,>22" aria-label="Gränsvärden som text" aria-invalid={!!check.error} spellCheck={false} />}
      <small className="muted">{help}</small>

      {tab === 'simple' && !simpleOk && (
        <div className="info-box small">
          Gränsvärdena <code>{value}</code> använder villkor som bara går att redigera under Avancerat.{' '}
          <button type="button" className="link-btn" onClick={() => onChange('')}>
            Börja om här
          </button>
        </div>
      )}

      {tab === 'simple' && simpleOk && states.length > 0 && <StateLimits states={states} levels={stateLevels} onChange={(map) => onChange(fromStates(map))} current={current} />}

      {tab === 'simple' && simpleOk && !states.length && (
        <RangeLimits fn={fn} range={range} unit={unit} onChange={(r) => onChange(fromRange(r))} src={value} iid={iid} clientId={clientId} current={hasCur ? cur : null} />
      )}

      {tab === 'simple' && hasCur && !check.error && value.trim() && (
        <p className="small lim-now">
          Nu {states.length ? states.find((s) => Number(s.value) === cur)?.text || fmt(cur) : `${fmt(cur, 2)}${unit ? ` ${unit}` : ''}`} ger{' '}
          <span className={`lim-level l${levelAt(value, cur)}`}>{LEVEL_TEXT[levelAt(value, cur)]}</span>.
        </p>
      )}

      <CopyFrom fn={fn} functions={functions} onPick={(src) => onChange(src)} />
      {onSpread && <SpreadTo fn={fn} functions={functions} value={value} spread={spread} onSpread={onSpread} />}
    </div>
  );
}

/** Four fields under a coloured scale, with the current value and a week's history on it. */
function RangeLimits({ fn, range, unit, onChange, src, iid, clientId, current }) {
  const [hist, setHist] = useState(null);
  const topic = normTopic(fn.meta?.topic_read || '');
  useEffect(() => {
    if (!topic || !iid) return undefined;
    let alive = true;
    const now = Date.now() / 1000;
    loadHistory(iid, clientId, [topic], now - 7 * 86400, now, { mode: 'numeric', method: 'avg', band: true })
      .then((h) => alive && setHist(historyStats(h.byTopic.get(topic))))
      .catch(() => alive && setHist(null));
    return () => {
      alive = false;
    };
  }, [iid, clientId, topic]);

  const problems = rangeProblems(range);
  const span = scaleSpan(range, current, hist);
  const pct = (x) => (span ? ((x - span.lo) / (span.hi - span.lo)) * 100 : 0);
  // the colour of each stretch between the bounds, found with the same rules the widgets use
  const zones = useMemo(() => {
    if (!span || !src.trim() || parseLimits(src).error) return [];
    const marks = [span.lo, ...Object.values(range).filter((v) => v !== '').map((v) => Number(String(v).replace(',', '.'))), span.hi]
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const out = [];
    for (let i = 1; i < marks.length; i++) if (marks[i] > marks[i - 1]) out.push({ from: marks[i - 1], to: marks[i], level: levelAt(src, (marks[i - 1] + marks[i]) / 2) });
    return out;
  }, [span, src, range]);
  const set = (k) => (e) => onChange({ ...range, [k]: e.target.value });

  return (
    <>
      {span && (
        <div className="lim-scale" aria-hidden="true">
          <div className="lim-zones">
            {zones.length ? zones.map((z, i) => <span key={i} className={`l${z.level}`} style={{ left: `${pct(z.from)}%`, width: `${pct(z.to) - pct(z.from)}%` }} />) : <span className="l-none" style={{ left: 0, width: '100%' }} />}
            {Number.isFinite(current) && <i className="lim-marker" style={{ left: `${pct(current)}%` }} title="Nu" />}
          </div>
          {hist && (
            <div className="lim-hist" title="Senaste veckan">
              <span className="range" style={{ left: `${pct(hist.min)}%`, width: `${pct(hist.max) - pct(hist.min)}%` }} />
              <span className="typical" style={{ left: `${pct(hist.p10)}%`, width: `${Math.max(0.5, pct(hist.p90) - pct(hist.p10))}%` }} />
            </div>
          )}
          <div className="lim-ticks small muted">
            {Object.entries(range)
              .filter(([, v]) => v !== '' && Number.isFinite(Number(String(v).replace(',', '.'))))
              .map(([k, v]) => (
                <span key={k} style={{ left: `${pct(Number(String(v).replace(',', '.')))}%` }}>
                  {v}
                </span>
              ))}
          </div>
        </div>
      )}
      {hist && (
        <p className="small muted lim-hist-text">
          Senaste veckan: {fmt(hist.min)}–{fmt(hist.max)}
          {unit ? ` ${unit}` : ''}, oftast {fmt(hist.p10)}–{fmt(hist.p90)}
          {unit ? ` ${unit}` : ''} (det mörkare fältet).
        </p>
      )}
      <div className="lim-fields">
        {['critLow', 'warnLow', 'warnHigh', 'critHigh'].map((k) => (
          <label key={k} className={`lim-field ${k.startsWith('crit') ? 'crit' : 'warn'}`}>
            <span>{LABELS[k]}</span>
            <span className="lim-input">
              <input inputMode="decimal" value={range[k]} onChange={set(k)} placeholder="–" aria-label={LABELS[k]} />
              {unit && <span className="muted small">{unit}</span>}
            </span>
          </label>
        ))}
      </div>
      {problems.length > 0 && (
        <ul className="warn-box small lim-problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A status per state value: OK, Varning or Kritisk. */
function StateLimits({ states, levels, onChange, current }) {
  return (
    <div className="lim-states">
      {states.map((s) => (
        <div key={s.key} className={`lim-state ${String(current) === String(s.value) ? 'now' : ''}`}>
          <span className="name">
            {s.text || s.key} <span className="muted small">({s.value})</span>
          </span>
          <div className="seg small">
            {LEVEL_TEXT.map((t, level) => (
              <button key={t} type="button" className={levels[s.value] === level ? `on l${level}` : ''} onClick={() => onChange({ ...levels, [s.value]: level })}>
                {t}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Copies another function's limits into the form (nothing is saved until Spara). */
function CopyFrom({ fn, functions, onPick }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const withLimits = (functions || []).filter((f) => String(f.meta?.[STATUS_META.limits] || '').trim());
  const { same, rest } = limitPeers(fn, withLimits, fnName);
  if (!same.length && !rest.length) return null;
  const needle = q.trim().toLowerCase();
  // functions of another kind only on request: °C limits mean nothing to a door
  const list = (all ? [...same, ...rest] : same).filter((f) => !needle || fnName(f).toLowerCase().includes(needle));
  return (
    <div className="lim-copy">
      <button type="button" className="link-btn small" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Stäng listan' : 'Kopiera från en annan funktion…'}
      </button>
      {open && (
        <div className="lim-panel">
          {(same.length + rest.length > 6) && <input className="search" placeholder="Sök funktion…" value={q} onChange={(e) => setQ(e.target.value)} />}
          {!same.length && <p className="small muted">Inga funktioner med samma {stateMap(fn).length ? 'tillstånd' : 'enhet'} har gränsvärden.</p>}
          <ul className="lim-list">
            {list.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => (onPick(f.meta[STATUS_META.limits]), setOpen(false))}>
                  <span className="name">{fnName(f)}</span>
                  <span className="small muted">{describeLimits(f.meta[STATUS_META.limits], f)}</span>
                </button>
              </li>
            ))}
          </ul>
          {rest.length > 0 && (
            <label className="check small">
              <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Visa även andra funktioner
            </label>
          )}
        </div>
      )}
    </div>
  );
}

/** The same limits on similar functions too: ticked ones are saved with the widget (see the summary). */
function SpreadTo({ fn, functions, value, spread, onSpread }) {
  const [open, setOpen] = useState(spread.length > 0);
  const { same } = limitPeers(fn, functions, fnName);
  if (!same.length) return null;
  // setpoints (a thermostat's target …) have the same unit, but limits on them are seldom meant: listed apart and
  // left out of "Markera alla"
  const plain = same.filter((f) => !isSetpoint(f));
  const setpoints = same.filter(isSetpoint);
  const toggle = (id) => onSpread(spread.includes(id) ? spread.filter((x) => x !== id) : [...spread, id]);
  const names = same.filter((f) => spread.includes(f.id)).map(fnName);
  const row = (f) => (
    <li key={f.id}>
      <label className="check">
        <input type="checkbox" checked={spread.includes(f.id)} onChange={() => toggle(f.id)} />
        <span>
          {fnName(f)}
          <span className="small muted"> · {describeLimits(f.meta?.[STATUS_META.limits] || '', f)}</span>
        </span>
      </label>
    </li>
  );
  return (
    <div className="lim-copy">
      <button type="button" className="link-btn small" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Dölj listan' : 'Använd samma gränsvärden på fler funktioner…'}
      </button>
      {open && (
        <div className="lim-panel">
          <p className="small muted">Funktioner med samma {stateMap(fn).length ? 'tillstånd' : 'enhet'}. De ikryssade får gränsvärdena när du sparar; deras nuvarande står under namnet.</p>
          <div className="row gap small">
            {plain.length > 0 && (
              <button type="button" className="link-btn" onClick={() => onSpread([...new Set([...spread, ...plain.map((f) => f.id)])])}>
                Markera alla
              </button>
            )}
            {spread.length > 0 && (
              <button type="button" className="link-btn" onClick={() => onSpread([])}>
                Avmarkera
              </button>
            )}
          </div>
          {plain.length > 0 && <ul className="check-list">{plain.map(row)}</ul>}
          {setpoints.length > 0 && (
            <>
              <p className="small muted lim-sub">Börvärden: vad något ska vara, inte vad det är. Gränsvärden på dem ger sällan rätt varning, så de markeras inte med Markera alla.</p>
              <ul className="check-list">{setpoints.map(row)}</ul>
            </>
          )}
        </div>
      )}
      {spread.length > 0 && (
        <div className="info-box small">
          När du sparar får {spread.length === 1 ? 'även' : `även dessa ${spread.length} funktioner`} gränsvärdena{' '}
          <strong>{value.trim() ? describeLimits(value, fn) : 'inga (tas bort)'}</strong>: {names.join(', ')}.
        </div>
      )}
    </div>
  );
}

/**
 * Limits for each function of a widget that shows several (a thermostat, a device card, a timeline, a graph with
 * several lines): one row per function with its limits in plain words, and the same editor under Ändra. The edits
 * ({ id: string }) are saved by the widget's editor.
 */
export function FunctionLimits({ fns, edits, onEdit, allFunctions, iid, clientId, valueOf, title = 'Gränsvärden per funktion', help }) {
  const [open, setOpen] = useState(null);
  const list = (fns || []).filter((f) => f.meta?.topic_read);
  if (!list.length) return null;
  const valueFor = (f) => (Object.hasOwn(edits, f.id) ? edits[f.id] : f.meta?.[STATUS_META.limits] || '');
  return (
    <div className="field" role="group" aria-label={title}>
      <span>{title}</span>
      <small className="muted">
        {help || 'Widgetens status är den värsta bland funktionerna. Varje funktion har sina egna gränsvärden; de sparas när du sparar widgeten.'}
      </small>
      <ul className="lim-fns">
        {list.map((f) => (
          <li key={f.id} className={open === f.id ? 'open' : ''}>
            <div className="lim-fn-head">
              <span className="name">
                {fnName(f)}
                {isSetpoint(f) && <span className="badge">Börvärde</span>}
                {Object.hasOwn(edits, f.id) && valueFor(f) !== (f.meta?.[STATUS_META.limits] || '') && <span className="badge accent">Ändrad</span>}
              </span>
              <span className="small muted">{describeLimits(valueFor(f), f)}</span>
              <button type="button" className="link-btn small" onClick={() => setOpen(open === f.id ? null : f.id)} aria-expanded={open === f.id}>
                {open === f.id ? 'Stäng' : 'Ändra'}
              </button>
            </div>
            {open === f.id && (
              <LimitsEditor
                fn={f}
                value={valueFor(f)}
                onChange={(v) => onEdit(f.id, v)}
                functions={allFunctions}
                iid={iid}
                clientId={clientId}
                current={valueOf ? valueOf(f)?.value : undefined}
                label={`Gränsvärden för ${fnName(f)}`}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export { LEVEL_TEXT, STATUS_TEXT };
