import { useEffect, useMemo, useState } from 'react';
import { normTopic } from '../../api/lynx.js';
import { loadRecent } from '../../lib/history.js';
import { niceAxis } from '../../lib/sparkline.js';
import { dayStart, periodsOf, hourly, withCosts, periodAt, levels, cheapest, dayStats, formatPrice, clock, hourTicks, LEVEL_TEXT } from '../../lib/spot.js';
import { MiniChart } from './Sparkline.jsx';
import { useQuietReload } from './useQuiet.js';
import { useSize } from './Tracker.jsx';

export const SPOT_DEFAULTS = { block: 3, unit: 'ore', extra: 0, vat: false, hourly: false };
export const SPOT_BLOCKS = [
  [0, 'Visa inte'],
  [1, '1 timme'],
  [2, '2 timmar'],
  [3, '3 timmar'],
  [4, '4 timmar'],
  [6, '6 timmar'],
];
const LEVEL_COLOR = { low: 'var(--status-ok)', mid: 'var(--tile-color)', high: 'var(--status-crit)' };

/**
 * Elpris: the spot price of today and, once published, tomorrow, from a function with the prices stored ahead
 * (e.g. the edge app Spot price fetcher). The price right now is read from the series, not from the latest value:
 * the latest value sent is tomorrow's last period. Bars coloured cheap / normal / expensive within each day, and
 * the cheapest stretch of `block` hours from now on.
 */
export function SpotPriceWidget({ w, ctx, iid }) {
  const s = { ...SPOT_DEFAULTS, ...w.layout };
  const h = Number(w.layout.h) || 2;
  const topic = normTopic(w.obj.meta?.topic_read);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 30000);
    return () => clearInterval(t);
  }, []);
  const today = dayStart(now);
  // new prices arrive as live values (tomorrow's at about 13:00): read again a little after the last one
  const live = ctx.valueOf(w.obj)?.timestamp;
  const [stamp, setStamp] = useState(live);
  useEffect(() => {
    const t = setTimeout(() => setStamp(live), 3000);
    return () => clearTimeout(t);
  }, [live]);
  const [points, setPoints] = useState(null);
  const [err, setErr] = useState('');
  const quiet = useQuietReload(ctx.dataVersion);
  useEffect(() => {
    if (!topic) return;
    let alive = true;
    if (!quiet()) setPoints(null);
    // today and tomorrow (a day has at most 25 hours = 100 quarters)
    loadRecent(iid, ctx.inst?.client_id, [topic], today, dayStart(today, 2) - 1, 400)
      .then((m) => alive && (setPoints(m.get(topic) || []), setErr('')))
      .catch((e) => alive && setErr(e.message || 'Kunde inte läsa priserna'));
    return () => {
      alive = false;
    };
  }, [iid, topic, today, stamp, ctx.dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const periods = useMemo(() => {
    if (!points) return null;
    const p = periodsOf(points).map((x) => ({ ...x, value: withCosts(x.value, s) }));
    return s.hourly ? hourly(p) : p;
  }, [points, s.extra, s.vat, s.hourly]); // eslint-disable-line react-hooks/exhaustive-deps
  const [hover, setHover] = useState(null);
  const [chartRef, { width }] = useSize();

  if (!topic) return <div className="muted small">Funktionen saknar topic_read.</div>;
  if (err) return <div className="err small">{err}</div>;
  if (!periods) return <div className="muted small">Läser priser…</div>;
  if (!periods.length) return <div className="muted small">Inga priser för idag. Kör edge-appen Spot price fetcher, eller välj funktionen med priserna.</div>;

  const tomorrow = dayStart(today, 1);
  const end = periods.some((p) => p.ts >= tomorrow) ? dayStart(today, 2) : tomorrow;
  const shown = periods.filter((p) => p.ts >= today && p.ts < end);
  const lv = levels(shown);
  const cur = periodAt(shown, now);
  const curLevel = cur ? lv[shown.indexOf(cur)] : null;
  const best = Number(s.block) > 0 ? cheapest(shown, now, Number(s.block)) : null;
  const stats = dayStats(shown, today, tomorrow);
  const axis = niceAxis([0, ...shown.map((p) => p.value)]);
  const Y = (v) => ((axis.hi - v) / (axis.hi - axis.lo)) * 40;
  const X = (t) => ((t - today) / (end - today)) * 100;
  const fmt = (v) => formatPrice(v, s.unit);
  const fmtY = (v) => (s.unit === 'kr' ? v.toFixed(2).replace('.', ',') : String(Math.round(v * 100)));
  const shownP = hover || cur;
  const costs = [Number(s.extra) > 0 && `påslag ${String(s.extra).replace('.', ',')} öre`, s.vat && 'moms'].filter(Boolean);

  return (
    <div className="w-spot">
      <div className="spot-now">
        <span className="big" style={!hover && curLevel ? { color: curLevel === 'mid' ? undefined : LEVEL_COLOR[curLevel] } : undefined}>
          {shownP ? fmt(shownP.value) : '–'}
        </span>
        <span className="small muted">
          {shownP ? `${hover ? (hover.ts >= tomorrow ? 'Imorgon ' : 'Idag ') : 'Nu '}${clock(shownP.ts)}-${clock(shownP.ts + shownP.len)}` : 'Inget pris just nu'}
          {!hover && curLevel && <span className={`spot-level ${curLevel}`}>{LEVEL_TEXT[curLevel]}</span>}
        </span>
      </div>
      {h >= 2 && stats && (
        <div className="spot-stats small muted">
          <span>Idag: min {fmt(stats.min)} · snitt {fmt(stats.mean)} · max {fmt(stats.max)}</span>
          {costs.length > 0 && <span>inkl. {costs.join(' och ')}</span>}
        </div>
      )}
      {h >= 2 && (
        <div className="spot-chart" ref={chartRef} onPointerLeave={() => setHover(null)}>
          <MiniChart axis={axis} from={today} to={end} fmtY={fmtY} height={40} xTicks={hourTicks(today, end, width > 0 && width < 480)}>
            {best && <rect x={X(best.from)} width={X(best.to) - X(best.from)} y="0" height="40" className="spot-best" />}
            {end > tomorrow && <line x1={X(tomorrow)} x2={X(tomorrow)} y1="0" y2="40" className="spot-midnight" vectorEffect="non-scaling-stroke" />}
            {shown.map((p, i) => {
              const top = Math.min(Y(p.value), Y(0));
              return (
                <rect
                  key={p.ts}
                  x={X(p.ts) + 0.04}
                  width={Math.max(0.05, X(p.ts + p.len) - X(p.ts) - 0.08)}
                  y={top}
                  height={Math.max(0.15, Math.abs(Y(p.value) - Y(0)))}
                  fill={LEVEL_COLOR[lv[i]]}
                  opacity={p.ts + p.len <= now ? 0.4 : hover && hover.ts !== p.ts ? 0.75 : 1}
                  onPointerEnter={() => setHover(p)}
                />
              );
            })}
            <line x1={X(now)} x2={X(now)} y1="0" y2="40" className="spot-nowline" vectorEffect="non-scaling-stroke" />
          </MiniChart>
        </div>
      )}
      {h >= 2 && best && (
        <div className="spot-best-text small">
          Billigast {Number(s.block)} h: {best.from >= tomorrow ? 'imorgon ' : ''}
          {clock(best.from)}-{clock(best.to)}, snitt {fmt(best.mean)}
        </div>
      )}
      {h >= 2 && end === tomorrow && now >= today + 12 * 3600 && <div className="small muted">Morgondagens priser är inte publicerade än (brukar komma kl 13).</div>}
    </div>
  );
}
