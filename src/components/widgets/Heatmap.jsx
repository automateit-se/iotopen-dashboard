import { useEffect, useMemo, useRef, useState } from 'react';
import { normTopic } from '../../api/lynx.js';
import { loadRecent } from '../../lib/history.js';
import { fnName, safeColor } from '../../lib/dashboard.js';
import {
  HEATMAP_DEFAULTS,
  bucketFor,
  bucketTotals,
  centreOf,
  dayProfile,
  fmtAmount,
  level,
  localOffset,
  metresOf,
  outline,
  parseGeometry,
  parseLive,
  trailSegments,
  trailSeconds,
  parsePeriods,
  profileMax,
  profileWindow,
  sumCells,
  timeline,
  windowAt,
  windowCells,
  windowMax,
  windowsFor,
  zoneCells,
  zoneInk,
} from '../../lib/heatmap.js';
import { useDark } from './MultiChart.jsx';
import { findImage, imageUrl, installationFiles } from '../../lib/images.js';
import { RangePicker, useTimeWindow } from './RangePicker.jsx';
import { useQuietReload } from './useQuiet.js';

const MAX_PERIODS = 20000;
const LIVE_ASK_MS = 30000; // "auto": asked again while live is on (the sensor answers for a minute)
const LIVE_OFF_MS = 10 * 60000; // live turns itself off after 10 minutes
const DAY_STEP = 900; // a typical day in 15-minute buckets
const MODES = [
  ['all', 'Hela perioden'],
  ['time', 'Tidslinje'],
  ['day', 'Dygnsprofil'],
];
const fmtSpan = (sec) => (sec < 3600 ? `${sec / 60} min` : sec < 86400 ? `${sec / 3600} h` : sec === 86400 ? '1 dygn' : `${sec / 86400} dygn`);
const hhmm = (sec) => `${String(Math.floor(sec / 3600) % 24).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`;
const fmtTs = (ts, withDay) =>
  new Date(ts * 1000).toLocaleString('sv-SE', withDay ? { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
const fmtM = (v) => v.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The area's shape: the function chosen in the layout ("shape"), else a function of the same device whose latest
 * message is a geometry. Without one, the grid alone (from the data) is drawn.
 */
function geometryOf(w, ctx) {
  const fns = ctx.raw?.functions || [];
  const pick = (f) => (f ? parseGeometry(ctx.valueOf(f)?.msg) : null);
  if (w.layout.shape) return pick(fns.find((f) => String(f.id) === String(w.layout.shape)));
  const dev = w.obj?.meta?.device_id;
  for (const f of fns) if (f.id !== w.obj?.id && dev && String(f.meta?.device_id) === String(dev)) {
    const g = pick(f);
    if (g) return g;
  }
  return null;
}

/** Heat map: how much each cell of an area was used in the chosen period, summed from the function's messages. */
export function HeatmapWidget({ w, ctx, iid }) {
  const s = { ...HEATMAP_DEFAULTS, ...w.layout };
  const tw = useTimeWindow(s.hours);
  const topic = normTopic(w.obj?.meta?.topic_read);
  const [entries, setEntries] = useState(null);
  const [capped, setCapped] = useState(false);
  const [err, setErr] = useState('');
  const [hover, setHover] = useState(null); // cell index
  const [bg, setBg] = useState(null);
  // over time: the whole window, a slider along it, or a typical day
  const [mode, setMode] = useState('all');
  const [winIdx, setWinIdx] = useState(2);
  const [pos, setPos] = useState(null); // bucket under the slider; null = the latest / now
  const [playing, setPlaying] = useState(false);
  // live: the sensor's positions in real time, on top of the map
  const [liveOn, setLiveOn] = useState(false);
  const [frames, setFrames] = useState([]); // [{ t (ms), p: [[col, row], …] }]
  const [liveSince, setLiveSince] = useState(0);
  const [, setClock] = useState(0);

  const quiet = useQuietReload(ctx.dataVersion);
  useEffect(() => {
    if (!topic) return;
    let alive = true;
    if (!quiet()) setEntries(null);
    setErr('');
    const { from, to } = tw.win;
    loadRecent(iid, ctx.inst?.client_id, [topic], from, to, MAX_PERIODS)
      .then((m) => {
        if (!alive) return;
        const list = m.get(topic) || [];
        setCapped(list.length >= MAX_PERIODS);
        setEntries(list);
      })
      .catch((e) => alive && setErr(e.status === 403 ? 'Saknar behörighet till loggen' : e.message));
    const off = ctx.onLive((e) => {
      if (e.topic !== topic || !e.msg) return;
      setEntries((l) => (l ? [...l, { ts: e.timestamp, value: e.value, msg: e.msg }] : l));
    });
    return () => {
      alive = false;
      off();
    };
  }, [iid, topic, tw.key, ctx.onLive, ctx.inst?.client_id, ctx.dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // a floor plan or photo under the grid (one of the installation's images)
  useEffect(() => {
    if (!s.image) return setBg(null);
    let alive = true;
    installationFiles(iid, ctx.fileVersion || 0)
      .then((files) => findImage(files, { file: s.image }))
      .then((f) => (f ? imageUrl(f) : null))
      .then((u) => alive && setBg(u))
      .catch(() => alive && setBg(null));
    return () => {
      alive = false;
    };
  }, [iid, s.image, ctx.fileVersion]);

  const geom = geometryOf(w, ctx);
  const sum = useMemo(() => (entries ? sumCells(entries, tw.win.from, tw.win.to) : null), [entries, tw.win.from, tw.win.to]);
  const grid = sum?.grid || geom?.grid;
  const unit = geom?.unit ?? 's';
  const dark = useDark();
  const zones = useMemo(() => {
    if (!geom || !grid || geom.grid[0] !== grid[0] || geom.grid[1] !== grid[1]) return [];
    return geom.zones.map((z) => {
      const cells = zoneCells(z, grid[0]);
      // the colour drawn with: '' (the text colour) where the zone's own would vanish, e.g. white on a light page
      return { ...z, ink: zoneInk(z.color, dark), cells, edges: outline(cells, grid[0]), centre: centreOf(cells, grid[0]) };
    });
  }, [geom, grid, dark]);

  const liveTopic = geom?.live && geom.liveMode !== 'off' ? geom.live : '';
  // how long a position stays as a fading dot (the widget's choice, else the sensor's "trail_s")
  const trailMs = trailSeconds(w.layout, geom) * 1000;
  const trailRef = useRef(trailMs);
  const liveInk = safeColor(s.liveColor); // '' = the text colour (CSS)
  trailRef.current = trailMs;
  useEffect(() => {
    if (!liveOn || !liveTopic || !ctx.watchTopic) return;
    setFrames([]);
    setLiveSince(Date.now());
    const off = ctx.watchTopic(`${liveTopic}/positions`, (pl) => {
      const p = parseLive(pl?.msg, grid);
      if (p) setFrames((f) => [...f.filter((x) => x.t > Date.now() - trailRef.current), { t: Date.now(), p }]);
    });
    const ask = () => geom.liveMode === 'auto' && ctx.publish(`${liveTopic}/want`, 1);
    ask();
    const asking = setInterval(ask, LIVE_ASK_MS);
    const fade = setInterval(() => setClock((n) => n + 1), 250);
    const stop = setTimeout(() => setLiveOn(false), LIVE_OFF_MS);
    return () => {
      off();
      clearInterval(asking);
      clearInterval(fade);
      clearTimeout(stop);
      setFrames([]);
    };
  }, [liveOn, liveTopic]); // eslint-disable-line react-hooks/exhaustive-deps

  const { from, to } = tw.win;
  const span = to - from;
  const periods = useMemo(() => (entries && mode !== 'all' ? parsePeriods(entries, from, to) : null), [entries, mode, from, to]);
  const tl = useMemo(() => {
    if (!periods) return null;
    return mode === 'time' ? timeline(periods, from, to, bucketFor(span)) : dayProfile(periods, from, to, DAY_STEP, localOffset);
  }, [periods, mode, from, to, span]);
  const widths = mode === 'day' ? windowsFor(86400) : windowsFor(span);
  const winSec = widths[Math.min(winIdx, widths.length - 1)];
  const width = tl ? Math.max(1, Math.round(winSec / tl.step)) : 1;
  const scaleMax = useMemo(() => (!tl ? 0 : mode === 'day' ? profileMax(tl, width) : windowMax(tl, width)), [tl, mode, width]);
  const zoneSets = useMemo(() => zones.map((z) => z.cells), [zones]);
  const curve = useMemo(() => (tl ? bucketTotals(tl, zoneSets) : null), [tl, zoneSets]);
  // where the slider stands: by default now (the end of the window), or the time of day now in a typical day
  const nowPos = tl ? (mode === 'day' ? Math.floor(((((Date.now() / 1000 + localOffset(Date.now() / 1000)) % 86400) + 86400) % 86400) / tl.step) : tl.count - 1) : 0;
  const at0 = tl ? Math.min(tl.count - 1, Math.max(0, pos ?? nowPos)) : 0;
  const win = tl ? (mode === 'day' ? profileWindow(tl, at0, width) : windowAt(tl, at0, width)) : null;
  const now = useMemo(() => (tl && win ? windowCells(tl, win[0], win[1]) : null), [tl, win?.[0], win?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  // play: one bucket at a time, the whole window in about 20 s
  useEffect(() => {
    if (!playing || !tl) return;
    const ms = Math.max(40, Math.min(250, 20000 / tl.count));
    const t = setInterval(() => {
      setPos((p) => {
        const next = (p ?? nowPos) + 1;
        if (next >= tl.count) {
          if (mode === 'day') return 0;
          setPlaying(false);
          return tl.count - 1;
        }
        return next;
      });
    }, ms);
    return () => clearInterval(t);
  }, [playing, tl, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPos(null);
    setPlaying(false);
  }, [mode, tw.key]);

  if (!topic) return <div className="muted small">Funktionen saknar topic_read.</div>;
  const [cols, rows] = grid || [0, 0];
  const nowMs = Date.now();
  const latest = frames.length ? frames[frames.length - 1] : null;
  const fresh = latest && nowMs - latest.t < 3000;
  const liveText = !liveOn
    ? ''
    : fresh
      ? latest.p.length
        ? `${latest.p.length} ${latest.p.length === 1 ? 'person' : 'personer'} just nu`
        : 'Ingen just nu'
      : nowMs - liveSince < 8000
        ? 'Väntar på sensorn…'
        : 'Inget svar från sensorn';
  const sliding = mode !== 'all' && !!now;
  const shown = sliding ? now : sum?.sums;
  const top = sliding ? scaleMax : sum?.max || 0;
  const winText = !win
    ? ''
    : mode === 'day'
      ? `kl. ${hhmm(win[0] * tl.step)}–${hhmm(win[1] * tl.step)}, snitt per dag (${Math.round(tl.days)} dygn)`
      : `${fmtTs(tl.from + win[0] * tl.step, true)}–${fmtTs(Math.min(to, tl.from + win[1] * tl.step), false)}`;
  const at = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const c = Math.floor(((e.clientX - r.left) / r.width) * cols);
    const ro = Math.floor(((e.clientY - r.top) / r.height) * rows);
    setHover(c >= 0 && c < cols && ro >= 0 && ro < rows ? ro * cols + c : null);
  };
  const info = (i) => {
    const v = sum?.sums[i] || 0;
    const where = metresOf(i, cols, geom);
    const zone = zones.filter((z) => z.cells.has(i)).map((z) => z.name).filter(Boolean);
    const share = sum?.total ? ` (${Math.round((v / sum.total) * 100)} %)` : '';
    const place = `${where ? `${fmtM(where[0])} m, ${fmtM(where[1])} m` : `ruta ${(i % cols) + 1}, ${Math.floor(i / cols) + 1}`}${zone.length ? ` · ${zone.join(', ')}` : ''}`;
    if (sliding) return `${place}: ${fmtAmount(now[i] || 0, unit)} här · ${fmtAmount(v, unit)} hela perioden`;
    return `${place}: ${fmtAmount(v, unit)}${share}`;
  };

  return (
    <div className="hmap">
      <div className="mchart-top">
        <RangePicker tw={tw} />
      </div>
      {err ? (
        <div className="muted small">{err}</div>
      ) : !entries ? (
        <div className="muted small">Läser historik…</div>
      ) : !grid ? (
        <div className="muted small">Inga värden i tidsfönstret.</div>
      ) : (
        <>
          <div className="hmap-plot">
            <svg viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="xMidYMid meet" className="hmap-svg" onMouseMove={at} onMouseLeave={() => setHover(null)} role="img" aria-label={`Värmekarta ${fnName(w.obj)}`}>
              <rect x="0" y="0" width={cols} height={rows} className="hmap-frame" />
              {bg && <image href={bg} x="0" y="0" width={cols} height={rows} preserveAspectRatio="none" opacity={Math.min(100, Math.max(0, Number(s.imageOpacity))) / 100} />}
              {shown &&
                Array.from(shown, (v, i) =>
                  v > 0 ? <rect key={i} x={i % cols} y={Math.floor(i / cols)} width="1" height="1" className="hmap-cell" fillOpacity={(0.12 + 0.88 * level(v, top)).toFixed(3)} /> : null,
                )}
              <path d={Array.from({ length: cols - 1 }, (_, c) => `M${c + 1},0V${rows}`).join('') + Array.from({ length: rows - 1 }, (_, r) => `M0,${r + 1}H${cols}`).join('')} className="hmap-grid" vectorEffect="non-scaling-stroke" />
              {zones.map((z, k) => (
                <path key={k} d={z.edges.map(([a, b, c, d]) => `M${a},${b}L${c},${d}`).join('')} className="hmap-zone" style={z.ink ? { stroke: z.ink } : undefined} vectorEffect="non-scaling-stroke" />
              ))}
              {zones.map((z, k) =>
                z.name ? (
                  <text key={`t${k}`} x={z.centre[0]} y={z.centre[1]} className="hmap-label" fontSize={Math.max(0.45, Math.min(cols, rows) / 22)}>
                    {z.name}
                  </text>
                ) : null,
              )}
              {geom?.origin && <circle cx={geom.origin[0]} cy={geom.origin[1]} r={Math.max(0.25, Math.min(cols, rows) / 40)} className="hmap-origin" />}
              {liveOn &&
                trailSegments(frames, nowMs, trailMs).map((g, k) => (
                  <line key={`s${k}`} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} className="hmap-trail" style={liveInk ? { stroke: liveInk } : undefined} opacity={(1 - g.age) * 0.75} vectorEffect="non-scaling-stroke" />
                ))}
              {liveOn && latest && latest.p.map(([x, y], k) => <circle key={`p${k}`} cx={x} cy={y} r={0.42} className="hmap-live" style={liveInk ? { fill: liveInk } : undefined} vectorEffect="non-scaling-stroke" />)}
              {hover !== null && <rect x={hover % cols} y={Math.floor(hover / cols)} width="1" height="1" className="hmap-hover" vectorEffect="non-scaling-stroke" />}
            </svg>
          </div>
          <div className="hmap-legend small">
            <span className="muted">0</span>
            <span className="hmap-ramp" aria-hidden="true" />
            <span className="muted">
              {fmtAmount(top, unit)} per ruta{sliding ? ` på ${fmtSpan(winSec)}` : ''}
            </span>
            <span className="hmap-total">
              {hover !== null
                ? info(hover)
                : sliding
                  ? `${winText}: ${fmtAmount(now.reduce((a, b) => a + b, 0), unit)}`
                  : `Totalt ${fmtAmount(sum?.total || 0, unit)}${geom?.cell ? ` · ruta ${fmtM(geom.cell)} × ${fmtM(geom.cell)} m` : ''}`}
            </span>
          </div>
          <div className="hmap-time small">
            <div className="seg" role="group" aria-label="Visa">
              {MODES.map(([m, l]) => (
                <button key={m} type="button" className={mode === m ? 'on' : ''} aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {l}
                </button>
              ))}
            </div>
            {liveTopic && (
              <button type="button" className={`btn hmap-play hmap-livebtn ${liveOn ? 'on' : ''}`} aria-pressed={liveOn} onClick={() => setLiveOn((v) => !v)} title="Sensorns positioner just nu (sparas inte)">
                ● Live
              </button>
            )}
            {liveOn && <span className="muted" aria-live="polite">{liveText}</span>}
            {mode !== 'all' && (
              <>
                <select value={Math.min(winIdx, widths.length - 1)} onChange={(e) => setWinIdx(Number(e.target.value))} aria-label="Fönstrets längd">
                  {widths.map((sec, k) => (
                    <option key={sec} value={k}>
                      {fmtSpan(sec)}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn hmap-play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pausa' : 'Spela upp'}>
                  {playing ? '❚❚' : '▶'}
                </button>
              </>
            )}
          </div>
          {sliding && curve && (
            <div className="hmap-scrub">
              <svg viewBox={`0 0 ${tl.count} 100`} preserveAspectRatio="none" className="hmap-curve" aria-hidden="true">
                <rect x={win[0] % tl.count} y="0" width={Math.min(width, tl.count)} height="100" className="hmap-band" />
                {win[1] > tl.count && <rect x="0" y="0" width={win[1] - tl.count} height="100" className="hmap-band" />}
                {(() => {
                  const series = zones.length ? zones.map((z, k) => [curve.zones[k], z.ink || 'var(--text)']) : [[curve.total, 'var(--tile-color)']];
                  const m = Math.max(1e-9, ...series.flatMap(([a]) => Array.from(a)));
                  return series.map(([a, c], k) => (
                    <path key={k} d={Array.from(a, (v, b) => `${b ? 'L' : 'M'}${(b + 0.5).toFixed(1)},${(96 - (v / m) * 90).toFixed(1)}`).join('')} fill="none" stroke={c} strokeWidth="2" vectorEffect="non-scaling-stroke" />
                  ));
                })()}
              </svg>
              <input
                type="range"
                min="0"
                max={tl.count - 1}
                value={at0}
                onChange={(e) => {
                  setPlaying(false);
                  setPos(Number(e.target.value));
                }}
                aria-label={mode === 'day' ? 'Tid på dygnet' : 'Tid'}
                aria-valuetext={winText}
              />
              <div className="hmap-ticks" aria-hidden="true">
                {(mode === 'day' ? ['00', '06', '12', '18', '24'] : [fmtTs(tl.from, true), fmtTs(to, true)]).map((t, k, all) => (
                  <span key={k} style={{ left: `${(k / (all.length - 1)) * 100}%` }}>
                    {t}
                  </span>
                ))}
              </div>
              {zones.length > 0 && (
                <div className="hmap-keys">
                  {zones.map((z, k) => (
                    <span key={k}>
                      <span className="swatch-dot" style={{ background: z.ink || 'var(--text)' }} /> {z.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          {sum?.skipped > 0 && <div className="data-note">{sum.skipped} perioder med ett annat rutnät är inte med.</div>}
          {capped && <div className="data-note">Visar de senaste {MAX_PERIODS.toLocaleString('sv-SE')} perioderna.</div>}
        </>
      )}
    </div>
  );
}
