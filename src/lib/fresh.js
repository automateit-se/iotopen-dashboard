// Whether a function's value can be trusted right now, for widgets that add values together (Energiflöde,
// Nyckeltal energi): a silent function (metric_monitor) or a value older than an edge client outage is left out.
import { staleOf } from './status.js';
import { edgeStale, isBridgeStatus } from './edge.js';

/**
 * A function that gives why a function's value is not fresh: 'tyst' (metric_monitor), 'offline' (the edge client
 * is offline and the value is older than the outage) or null. `ctx` is the installation (raw, edge, liveState,
 * valueOf); `local` is the edge app's local mode, where the bridge to IoT Open does not matter.
 */
export function staleReason(ctx, local = false) {
  const down = !local && ctx?.liveState === 'live' && ctx?.edge?.up === false;
  return (f) => (staleOf(f, ctx?.raw) ? 'tyst' : down && !isBridgeStatus(f) && edgeStale(ctx.edge, ctx.valueOf(f)) ? 'offline' : null);
}
