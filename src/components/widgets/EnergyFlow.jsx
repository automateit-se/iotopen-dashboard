import { useMemo } from 'react';
import { unitOf, isHidden } from '../../lib/dashboard.js';
import { energyFunctions, flowNow, flowRows, lineWidth, formatPower } from '../../lib/energy.js';
import { formatAge } from '../../lib/format.js';
import { useSize } from './Tracker.jsx';

const ROW = 40; // px per row
const GAP = 8;
const ON = 0.005; // kW: below this a row is idle

/** A column of rows: a dot in the row's colour, the name and the power; idle rows are dimmed. */
function Rows({ rows }) {
  return (
    <div className="flow-col">
      {rows.map((r) => (
        <div key={r.key} className={`flow-row${r.kw > ON ? '' : ' idle'}`} style={{ '--flow-color': r.color || 'var(--tile-color)' }}>
          <span className="flow-dot" />
          <span className="flow-name">{r.label}</span>
          <strong className="flow-kw">{formatPower(r.kw)}</strong>
        </div>
      ))}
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
  const [box, { width }] = useSize();
  const flow = flowNow(byRole, (f) => ctx.valueOf(f)?.value, unitOf, w.layout.invert || {});
  const { left, right } = flowRows(byRole, flow);
  const any = Object.values(byRole).some((l) => l.length);
  if (!any) return <div className="muted small">Inga funktioner har en roll i energiflödet (dashboard.energy). Öppna widgetens inställningar och välj funktioner.</div>;

  const narrow = width > 0 && width < 430;
  const curve = narrow ? 26 : 56;
  const height = Math.max(left.length, right.length) * (ROW + GAP) - GAP;
  const max = Math.max(0.001, ...[...left, ...right].map((r) => r.kw || 0));
  const into = left.reduce((a, r) => a + (r.kw || 0), 0);
  const known = left.some((r) => r.kw !== null);
  const ages = Object.values(byRole).flatMap((l) => l.map((f) => ctx.valueOf(f)?.timestamp || 0));
  const newest = ages.length ? Math.max(...ages) : 0;
  const soc = flow.soc;

  return (
    <div className={`w-flow${narrow ? ' narrow' : ''}`} ref={box}>
      <div className="flow-area">
        <Rows rows={left} />
        <Lines rows={left} height={height} width={curve} toHub max={max} />
        <div className="flow-hub">
          <span className="small muted">Fastigheten</span>
          <strong>{known ? formatPower(into) : '–'}</strong>
          <span className="small muted">in</span>
        </div>
        <Lines rows={right} height={height} width={curve} max={max} />
        <Rows rows={right} />
      </div>
      <div className="flow-foot small muted">
        {flow.selfShare !== null && <span>Egen el just nu: {Math.round(flow.selfShare * 100)} %</span>}
        {soc !== null && <span>Batteri: {Math.round(soc)} %</span>}
        <span>{formatAge(newest || undefined)}</span>
      </div>
    </div>
  );
}
