import { useEffect, useMemo, useState } from 'react';
import { normTopic } from '../../api/lynx.js';
import { loadRecent } from '../../lib/history.js';
import { fnName } from '../../lib/dashboard.js';
import { HEATMAP_DEFAULTS, centreOf, fmtAmount, level, metresOf, outline, parseGeometry, sumCells, zoneCells } from '../../lib/heatmap.js';
import { findImage, imageUrl, installationFiles } from '../../lib/images.js';
import { RangePicker, useTimeWindow } from './RangePicker.jsx';

const MAX_PERIODS = 20000;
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

  useEffect(() => {
    if (!topic) return;
    let alive = true;
    setEntries(null);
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
  }, [iid, topic, tw.key, ctx.onLive, ctx.inst?.client_id]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const zones = useMemo(() => {
    if (!geom || !grid || geom.grid[0] !== grid[0] || geom.grid[1] !== grid[1]) return [];
    return geom.zones.map((z) => {
      const cells = zoneCells(z, grid[0]);
      return { ...z, cells, edges: outline(cells, grid[0]), centre: centreOf(cells, grid[0]) };
    });
  }, [geom, grid]);

  if (!topic) return <div className="muted small">Funktionen saknar topic_read.</div>;
  const [cols, rows] = grid || [0, 0];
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
    return `${where ? `${fmtM(where[0])} m, ${fmtM(where[1])} m` : `ruta ${(i % cols) + 1}, ${Math.floor(i / cols) + 1}`}${zone.length ? ` · ${zone.join(', ')}` : ''}: ${fmtAmount(v, unit)}${share}`;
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
              {sum &&
                Array.from(sum.sums, (v, i) =>
                  v > 0 ? <rect key={i} x={i % cols} y={Math.floor(i / cols)} width="1" height="1" className="hmap-cell" fillOpacity={(0.12 + 0.88 * level(v, sum.max)).toFixed(3)} /> : null,
                )}
              <path d={Array.from({ length: cols - 1 }, (_, c) => `M${c + 1},0V${rows}`).join('') + Array.from({ length: rows - 1 }, (_, r) => `M0,${r + 1}H${cols}`).join('')} className="hmap-grid" vectorEffect="non-scaling-stroke" />
              {zones.map((z, k) => (
                <path key={k} d={z.edges.map(([a, b, c, d]) => `M${a},${b}L${c},${d}`).join('')} className="hmap-zone" style={z.color ? { stroke: z.color } : undefined} vectorEffect="non-scaling-stroke" />
              ))}
              {zones.map((z, k) =>
                z.name ? (
                  <text key={`t${k}`} x={z.centre[0]} y={z.centre[1]} className="hmap-label" fontSize={Math.max(0.45, Math.min(cols, rows) / 22)}>
                    {z.name}
                  </text>
                ) : null,
              )}
              {geom?.origin && <circle cx={geom.origin[0]} cy={geom.origin[1]} r={Math.max(0.25, Math.min(cols, rows) / 40)} className="hmap-origin" />}
              {hover !== null && <rect x={hover % cols} y={Math.floor(hover / cols)} width="1" height="1" className="hmap-hover" vectorEffect="non-scaling-stroke" />}
            </svg>
          </div>
          <div className="hmap-legend small">
            <span className="muted">0</span>
            <span className="hmap-ramp" aria-hidden="true" />
            <span className="muted">{fmtAmount(sum?.max || 0, unit)} per ruta</span>
            <span className="hmap-total">{hover !== null ? info(hover) : `Totalt ${fmtAmount(sum?.total || 0, unit)}${geom?.cell ? ` · ruta ${fmtM(geom.cell)} × ${fmtM(geom.cell)} m` : ''}`}</span>
          </div>
          {sum?.skipped > 0 && <div className="data-note">{sum.skipped} perioder med ett annat rutnät är inte med.</div>}
          {capped && <div className="data-note">Visar de senaste {MAX_PERIODS.toLocaleString('sv-SE')} perioderna.</div>}
        </>
      )}
    </div>
  );
}
