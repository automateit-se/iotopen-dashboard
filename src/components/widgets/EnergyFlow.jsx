import { useMemo } from 'react';
import { unitOf, isHidden } from '../../lib/dashboard.js';
import { ROLES, SOURCES, energyFunctions, flowNow, direction, lineWidth, formatPower, nodeNote } from '../../lib/energy.js';
import { formatAge } from '../../lib/format.js';
import { Icon } from '../icons.jsx';

const ROLE = Object.fromEntries(ROLES.map((r) => [r.id, r]));
const HUB = { x: 50, y: 52 };

/** Where the nodes go (in % of the widget): sources across the top, grid left, battery right, the property below. */
export function nodePlaces(roles) {
  const top = SOURCES.filter((r) => roles.includes(r));
  const out = {};
  top.forEach((r, i) => (out[r] = { x: top.length === 1 ? 50 : 16 + (68 * i) / (top.length - 1), y: 14 }));
  if (roles.includes('grid')) out.grid = { x: 12, y: 52 };
  if (roles.includes('battery') || roles.includes('soc')) out.battery = { x: 88, y: 52 };
  out.load = { x: 50, y: 88 };
  return out;
}

/**
 * Energiflöde: the power right now between sun, wind, backup power, the grid, a battery and the property, as lines
 * whose width follows the power and whose dashes move the way it flows. Each function's part is its metadata
 * dashboard.energy; without a load function the property's use is worked out.
 */
export function EnergyFlowWidget({ w, ctx }) {
  const byRole = useMemo(() => energyFunctions(ctx.raw?.functions, isHidden), [ctx.raw]);
  const invert = w.layout.invert || {};
  const read = (f) => ctx.valueOf(f)?.value;
  const flow = flowNow(byRole, read, unitOf, invert);
  const roles = ROLES.map((r) => r.id).filter((r) => byRole[r].length);
  const places = nodePlaces(roles);
  const nodes = Object.keys(places);
  const kwOf = (r) => (r === 'load' ? flow.load : flow[r]);
  const max = Math.max(1, ...nodes.map((r) => Math.abs(kwOf(r) || 0)));
  const ages = roles.flatMap((r) => byRole[r].map((f) => ctx.valueOf(f)?.timestamp || 0));
  const newest = ages.length ? Math.max(...ages) : 0;
  if (!roles.length) return <div className="muted small">Inga funktioner har en roll i energiflödet (dashboard.energy). Öppna widgetens inställningar och välj funktioner.</div>;

  return (
    <div className="w-flow">
      <div className="flow-area">
        <svg className="flow-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {nodes.map((r) => {
            const p = places[r];
            const kw = kwOf(r);
            const d = direction(r, kw);
            // the dashes run from the node to the hub when power comes in, from the hub to the node when it goes out
            const [a, b] = d === 'in' ? [p, HUB] : [HUB, p];
            return (
              <line
                key={r}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                className={`flow-line ${d}`}
                style={{ '--flow-color': ROLE[r].color || 'var(--tile-color)', strokeWidth: lineWidth(kw, max) }}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
        <span className="flow-hub" style={{ left: `${HUB.x}%`, top: `${HUB.y}%` }} />
        {nodes.map((r) => {
          const p = places[r];
          const role = r === 'battery' && !byRole.battery.length ? ROLE.soc : ROLE[r];
          const kw = kwOf(r);
          const note = r === 'load' ? (flow.loadMeasured ? '' : 'Beräknad') : r === 'battery' && !byRole.battery.length ? '' : nodeNote(r, kw);
          return (
            <div key={r} className={`flow-node ${direction(r, kw)}`} style={{ left: `${p.x}%`, top: `${p.y}%`, '--flow-color': role.color || 'var(--tile-color)' }}>
              <span className="flow-icon">
                <Icon name={role.icon} size={16} />
              </span>
              <span className="flow-label small">{r === 'battery' ? 'Batteri' : role.label}</span>
              {(r !== 'battery' || byRole.battery.length > 0) && <strong className="flow-value">{formatPower(r === 'grid' || r === 'battery' ? Math.abs(kw ?? NaN) : kw)}</strong>}
              {r === 'battery' && flow.soc !== null && <span className="flow-soc small">{Math.round(flow.soc)} %</span>}
              {note && <span className="flow-note small muted">{note}</span>}
            </div>
          );
        })}
      </div>
      <div className="flow-foot small muted">
        {flow.selfShare !== null && <span>Egen el just nu: {Math.round(flow.selfShare * 100)} %</span>}
        <span>{formatAge(newest || undefined)}</span>
      </div>
    </div>
  );
}
