import { useMemo } from 'react';
import { unitOf, isHidden, fnName } from '../../lib/dashboard.js';
import { config } from '../../api/config.js';
import { staleReason } from '../../lib/fresh.js';
import { ROLES, energyFunctions, flowNow, flowRows, ratedPower, lineWidth, formatPower } from '../../lib/energy.js';
import { formatAge } from '../../lib/format.js';
import { useSize } from './Tracker.jsx';

const ROW = 40; // px per row
const GAP = 8;
const ON = 0.005; // kW: below this a row is idle

const STALE_TEXT = { tyst: 'tyst', offline: 'edge-klienten offline' };

/** "Vind 1 (tyst), Vind 2 (edge-klienten offline)": the functions left out of a row and why. */
const staleText = (list, why) => list.map((f) => `${fnName(f)} (${STALE_TEXT[why(f)] || why(f)})`).join(', ');

/** "4 % av 150 kW": a source's power compared with its rated power. */
const ratedText = (r) => (r.rated > 0 && r.kw !== null ? `${Math.round((r.kw / r.rated) * 100)} % av ${formatPower(r.rated)}` : '');

/**
 * A column of rows: a dot in the row's colour, the name and the power; idle rows are dimmed. A source with a rated
 * power (producer.power_kw on its device) shows how much of it is used. A row with a function
 * left out (silent or behind an offline edge client) is marked, and says which in its tooltip.
 */
function Rows({ rows, why }) {
  return (
    <div className="flow-col">
      {rows.map((r) => {
        const out = r.stale?.length ? staleText(r.stale, why) : '';
        const rated = ratedText(r);
        return (
          <div
            key={r.key}
            className={`flow-row${r.kw > ON ? '' : ' idle'}${out ? ' stale' : ''}`}
            style={{ '--flow-color': r.color || 'var(--tile-color)' }}
            title={out ? `Inget färskt värde, räknas inte med: ${out}` : rated ? `${r.label}: ${formatPower(r.kw)}, ${rated}` : undefined}>
            <span className="flow-dot" />
            <span className="flow-name">
              {r.label}
              {rated && <small>{rated}</small>}
            </span>
            {out && <span className="flow-stale" aria-label="Inget färskt värde">!</span>}
            <strong className="flow-kw">{formatPower(r.kw)}</strong>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Curves from each row to the middle of the hub (toHub) or from the hub to each row, `width` px wide. A line's
 * width follows its power; while power flows, light dashes run along it the way it goes.
 */
function Lines({ rows, height, width, toHub, max }) {
  const n = rows.length;
  const top = (height - (n * (ROW + GAP) - GAP)) / 2;
  const mid = height / 2;
  return (
    <svg className="flow-lines" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {rows.map((r, i) => {
        const y = top + i * (ROW + GAP) + ROW / 2;
        const d = toHub ? `M0,${y} C${width / 2},${y} ${width / 2},${mid} ${width},${mid}` : `M0,${mid} C${width / 2},${mid} ${width / 2},${y} ${width},${y}`;
        const on = r.kw > ON;
        return (
          <g key={r.key} style={{ '--flow-color': r.color || 'var(--tile-color)' }}>
            <path d={d} className={`flow-path${on ? '' : ' idle'}`} strokeWidth={on ? lineWidth(r.kw, max) : 1} />
            {on && <path d={d} className="flow-run" />}
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Energiflöde: where the power comes from right now (sun, wind, backup power, bought, from the battery), the
 * property in the middle, and where it goes (use, sold, to the battery). Each function's part is its metadata
 * dashboard.energy; without a load function the use is worked out.
 */
export function EnergyFlowWidget({ w, ctx }) {
  const byRole = useMemo(() => energyFunctions(ctx.raw?.functions, isHidden), [ctx.raw]);
  const rated = useMemo(() => ratedPower(ctx.raw?.devices), [ctx.raw]);
  const [box, { width }] = useSize();
  // a value that cannot be trusted right now is left out: silent (metric_monitor) or older than an edge outage
  const why = staleReason(ctx, config.local);
  const flow = flowNow(byRole, (f) => ctx.valueOf(f)?.value, unitOf, w.layout.invert || {}, why);
  const { left, right } = flowRows(byRole, flow, rated);
  const any = Object.values(byRole).some((l) => l.length);
  if (!any) return <div className="muted small">Inga funktioner har en roll i energiflödet (dashboard.energy). Öppna widgetens inställningar och välj funktioner.</div>;

  const narrow = width > 0 && width < 430;
  const curve = narrow ? 26 : 56;
  const height = Math.max(left.length, right.length) * (ROW + GAP) - GAP;
  const max = Math.max(0.001, ...[...left, ...right].map((r) => r.kw || 0));
  const into = left.reduce((a, r) => a + (r.kw || 0), 0);
  const known = left.some((r) => r.kw !== null);
  const ages = Object.values(byRole).flatMap((l) => l.filter((f) => !why(f)).map((f) => ctx.valueOf(f)?.timestamp || 0));
  const missing = [...new Set(Object.entries(flow.stale).filter(([, l]) => l.length).map(([r]) => ROLES.find((x) => x.id === r)?.label || r))];
  const newest = ages.length ? Math.max(...ages) : 0;
  const soc = flow.soc;

  return (
    <div className={`w-flow${narrow ? ' narrow' : ''}`} ref={box}>
      <div className="flow-area">
        <Rows rows={left} why={why} />
        <Lines rows={left} height={height} width={curve} toHub max={max} />
        <div className="flow-hub">
          <span className="small muted">Fastigheten</span>
          <strong>{known ? formatPower(into) : '–'}</strong>
          <span className="small muted">in</span>
        </div>
        <Lines rows={right} height={height} width={curve} max={max} />
        <Rows rows={right} why={why} />
      </div>
      <div className="flow-foot small muted">
        {missing.length > 0 && <span className="flow-missing">Inget färskt värde: {missing.join(', ')}</span>}
        {flow.ownShare !== null && <span title="Egen produktion som inte säljs, av förbrukningen. Batteriet räknas inte: det flyttar bara energi i tid.">Egen produktion just nu: {Math.round(flow.ownShare * 100)} %</span>}
        {soc !== null && <span>Batteri: {Math.round(soc)} %</span>}
        <span>{formatAge(newest || undefined)}</span>
      </div>
    </div>
  );
}
