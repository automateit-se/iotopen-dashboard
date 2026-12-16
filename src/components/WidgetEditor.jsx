import { useEffect, useState } from 'react';
import { lynx } from '../api/lynx.js';
import { HEATMAP_DEFAULTS, TRAIL_DEFAULT_S, parseGeometry } from '../lib/heatmap.js';
import { displayName, imageFiles } from '../lib/images.js';
import { PENDING_LORA, PENDING_META, pendingTimeout } from '../lib/pending.js';
import { SCHEDULER_TYPE, SCHEDULER_URL } from '../lib/schedule.js';
import { Modal, Field, errText } from './Modal.jsx';
import { Icon, ICON_NAMES } from './icons.jsx';
import { RANGE_OPTIONS } from './widgets/RangePicker.jsx';
import { AGGR_METHODS } from '../lib/history.js';
import { CHART_STYLES, chartStyle } from '../lib/buckets.js';
import { STATUS_META, STATUS_TEXT, parseLimits } from '../lib/status.js';
import { FUNCTION_WIDGETS, DEVICE_WIDGETS, DEFAULT_LAYOUT, OBJ_META, WIDTH_OPTIONS, HALF_HEIGHT_TYPES, heightOptions, writeTopic, onOffTopics, controlTopic, topicKeys, isHidden, stateColorKey, widgetTypes, WIDGET_LABEL, seriesColors, fnName, safeColor, unitOf, isDiscrete, writeObjectMeta } from '../lib/dashboard.js';
import { SPARK_RANGES } from '../lib/sparkline.js';

const TRAIL_CHOICES = [5, 15, 30, 60, 120, 300, 600];
import { DEFAULT_ZONES, zonesOf } from '../lib/thermostat.js';
import { stateMap } from '../lib/format.js';
import { FunctionLimits, LimitsEditor } from './LimitsEditor.jsx';
import { changedLimits, limitsOrder } from '../lib/limitsForm.js';
import { ColorPicker, SeriesColor } from './ColorPicker.jsx';
import { PERIODS, MODES } from './widgets/Consumption.jsx';
import { SPOT_DEFAULTS, SPOT_BLOCKS } from './widgets/SpotPrice.jsx';
import { SUMMARY_PERIODS, summaryPeriods } from '../lib/periods.js';

/** state_<key> name for a new row: from the text (a-z, 0-9, _), else the value; unique among the rows. */
function newStateKey(row, rows) {
  const base =
    String(row.text || row.value)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'state';
  let key = base;
  for (let n = 2; rows.some((r) => r !== row && r.key === key); n++) key = `${base}_${n}`;
  return key;
}

/**
 * Consumption: more functions whose bars stand next to the widget's own function, e.g. visitors in and out.
 * The order they are ticked in is the order of the bars; each can get its own colour.
 */
function MoreFunctions({ obj, raw, more, setMore, series, setSeries, q, setQ }) {
  const needle = q.trim().toLowerCase();
  const list = raw.functions
    .filter((f) => f.id !== obj.id && f.meta?.topic_read && (!isHidden(f) || more.includes(f.id)))
    .filter((f) => more.includes(f.id) || !needle || [fnName(f), f.type, f.meta?.topic_read].some((s) => String(s || '').toLowerCase().includes(needle)))
    .sort((a, b) => (more.includes(b.id) - more.includes(a.id)) || fnName(a).localeCompare(fnName(b), 'sv'));
  const ids = [obj.id, ...more];
  // the colour each one gets without its own: the same rules as the widget (see seriesColors)
  const auto = seriesColors(ids.map((id) => raw.functions.find((f) => f.id === id) || { id }), series);
  const fallbackOf = (f) => auto[Math.max(0, ids.indexOf(f.id))];
  const toggle = (id) => setMore((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const units = [...new Set([obj, ...raw.functions.filter((f) => more.includes(f.id))].map((f) => unitOf(f) || '–'))];
  return (
    <Field
      label="Fler funktioner i samma diagram"
      help="Valfritt. Staplarna för varje period står bredvid varandra, t.ex. besökare in och ut per timme. Alla räknas på samma sätt (mätarställning eller per värde) och delar skala."
    >
      <input className="search" placeholder="Sök funktion, typ eller topic…" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="check-list">
        {more.length > 0 && (
          <li className="row gap">
            <SeriesColor value={series[obj.id] || ''} fallback={fallbackOf(obj)} label={fnName(obj)} onChange={(c) => setSeries((s) => ({ ...s, [obj.id]: c }))} />
            <label className="check grow">
              <input type="checkbox" checked disabled />
              <span>
                {fnName(obj)} <span className="muted small">· widgetens egen funktion</span>
              </span>
            </label>
          </li>
        )}
        {list.map((f) => (
          <li key={f.id} className="row gap">
            {more.includes(f.id) && <SeriesColor value={series[f.id] || ''} fallback={fallbackOf(f)} label={fnName(f)} onChange={(c) => setSeries((s) => ({ ...s, [f.id]: c }))} />}
            <label className="check grow">
              <input type="checkbox" checked={more.includes(f.id)} onChange={() => toggle(f.id)} />
              <span>
                {fnName(f)}
                <span className="muted small">
                  {' '}
                  · {f.type}
                  {unitOf(f) ? ` · ${unitOf(f)}` : ''}
                </span>
              </span>
            </label>
          </li>
        ))}
        {!list.length && <li className="muted small">Inga andra funktioner med topic_read hittades.</li>}
      </ul>
      {more.length > 0 && units.length > 1 && <div className="warn-box">Olika enheter ({units.join(', ')}) delar samma skala.</div>}
    </Field>
  );
}

// state texts longer than this may have to shrink or be cut on small widgets (the editor says so)
const LONG_STATE_TEXT = 40;

/**
 * Edits one widget (or creates one from a candidate when `isNew`).
 * Simple settings go to the object's metadata, size and technical parameters to the layout file.
 */
/** Widget types that send to the function and wait for it to report back (see lib/pending.js). */
const PENDING_TYPES = ['switch', 'number', 'mode'];

export function WidgetEditor({ kind, obj, raw, widgetType, layoutEntry, isNew, extra = false, seed = null, onSave, onRemove, onClose, iid, clientId, current, valueOf }) {
  // a copy starts from the source widget's look and control settings (seed), on top of the target's own metadata
  const m = { ...(obj.meta || {}), ...(seed || {}) };
  const types = kind === 'device' ? DEVICE_WIDGETS : FUNCTION_WIDGETS;
  // types the object's metadata widgets already have; one more of the same type becomes an extra widget
  // (layout file only), so a new widget or an extra one can be any type
  const taken = extra ? widgetTypes(obj) : widgetTypes(obj).filter((t) => isNew || t !== widgetType);
  const free = (t) => isNew || extra || !taken.includes(t);
  const [type, setType] = useState(() => {
    if (!isNew && widgetType) return widgetType;
    const s = layoutEntry?.suggested;
    return s && free(s) ? s : (types.find((t) => free(t.id)) || types[0]).id;
  });
  // with several widgets on the object, the colour is stored per widget (layout file) instead of dashboard.color
  const several = taken.length > 0 || extra;
  // an extra widget: name, icon, colour and control settings are its own (layout file)
  const extraMode = extra || (isNew && taken.includes(type));
  const [nickname, setNickname] = useState(m[OBJ_META.nickname] || '');
  const [color, setColor] = useState(several ? layoutEntry?.color || '' : m[OBJ_META.color] || '');
  const [icon, setIcon] = useState(m[OBJ_META.icon] || '');
  const base = { ...(DEFAULT_LAYOUT[type] || {}), ...(layoutEntry || {}) };
  const [w, setW] = useState(base.w || 1);
  const [h, setH] = useState(base.h || 1);
  const [min, setMin] = useState(base.min ?? 0);
  const [max, setMax] = useState(base.max ?? '');
  const [hours, setHours] = useState(base.hours ?? 24);
  const [aggr, setAggr] = useState(base.aggr || 'avg');
  const [style, setStyle] = useState(chartStyle(base));
  // spot price: the cheapest stretch, öre or kr, surcharge and VAT, quarters or hours
  const spot = { ...SPOT_DEFAULTS, ...(layoutEntry || {}) };
  const [block, setBlock] = useState(Number(spot.block));
  const [priceUnit, setPriceUnit] = useState(spot.unit === 'kr' ? 'kr' : 'ore');
  const [extraCost, setExtraCost] = useState(spot.extra ? String(spot.extra) : '');
  const [vat, setVat] = useState(!!spot.vat);
  const [perHour, setPerHour] = useState(!!spot.hourly);
  // heat map: the function with the area's shape, an image under the grid and how much of it shows
  const [shape, setShape] = useState(base.shape ? String(base.shape) : '');
  const [hmImage, setHmImage] = useState(type === 'heatmap' ? base.image || '' : '');
  const [hmOpacity, setHmOpacity] = useState(base.imageOpacity ?? HEATMAP_DEFAULTS.imageOpacity);
  const [hmTrail, setHmTrail] = useState(base.trail ? String(base.trail) : '');
  const [hmLive, setHmLive] = useState(base.liveColor || '');
  const [images, setImages] = useState(null);
  useEffect(() => {
    if (type !== 'heatmap' || images) return;
    lynx
      .files(iid)
      .then((all) => setImages(imageFiles(all || [])))
      .catch(() => setImages([]));
  }, [type, iid]); // eslint-disable-line react-hooks/exhaustive-deps
  const shapes = type === 'heatmap' ? (raw?.functions || []).filter((f) => f.id !== obj.id && parseGeometry(valueOf?.(f)?.msg)) : [];
  // value: Minigraf (a small curve with MIN / MEDEL / MAX under the value)
  const [spark, setSpark] = useState(!!base.spark);
  const [sparkStats, setSparkStats] = useState(base.stats !== false);
  const canSpark = kind === 'function' && !isDiscrete(obj);
  // thermostat: buttons or dial, Minigraf (shares spark / hours), the temperature line's colour and the zones
  const [view, setView] = useState(base.view === 'dial' ? 'dial' : 'buttons');
  const [tempColor, setTempColor] = useState(base.tempColor || '');
  const [zoneRows, setZoneRows] = useState(() => zonesOf(base.zones).map((z) => ({ to: z.to === undefined ? '' : String(z.to), text: z.text, color: z.color })));
  const setZone = (i, patch) => setZoneRows((rows) => rows.map((z, j) => (j === i ? { ...z, ...patch } : z)));
  // the least height a thermostat needs: buttons 2 rows, the dial 3; the Minigraf takes the space left
  const thermoHeight = (v) => (v === 'dial' ? 3 : 2);
  const fitThermo = (v) => Number(h) < thermoHeight(v) && setH(thermoHeight(v));
  const [period, setPeriod] = useState(base.period || 'day');
  const [count, setCount] = useState(base.count ?? 7);
  const [mode, setMode] = useState(base.mode || 'counter');
  // summary: which periods it shows
  const [sumPeriods, setSumPeriods] = useState(() => summaryPeriods(base.periods).map(([id]) => id));
  // consumption: more functions in the same diagram (layout "more") and a colour per function (layout "series")
  const [more, setMore] = useState(() => (Array.isArray(base.more) ? base.more.map(Number).filter((id) => id !== obj.id) : []));
  const [series, setSeries] = useState(() => ({ ...(base.series || {}) }));
  const [moreQ, setMoreQ] = useState('');
  const [limits, setLimits] = useState(m[STATUS_META.limits] || '');
  const limitsCheck = parseLimits(limits);
  // other functions that get the same limits when the widget is saved
  const [spread, setSpread] = useState([]);
  // limits edited per function for widgets that show several (a device's functions, a diagram's other functions)
  const [limitEdits, setLimitEdits] = useState({});
  const deviceFns = kind === 'device' ? limitsOrder((raw?.functions || []).filter((f) => String(f.meta?.device_id) === String(obj.id))) : [];
  // manual status: '' = none (key removed, limits decide), '0'/'1'/'2' = OK/Warning/Critical – can then be changed in IoT Open
  const [status, setStatus] = useState(() => {
    const v = m[STATUS_META.status];
    return v !== undefined && v !== '' && Number.isFinite(Number(v)) ? String(Math.max(0, Math.min(2, Math.round(Number(v))))) : '';
  });
  const [statusText, setStatusText] = useState(m[STATUS_META.text] || '');
  // states: value -> text (state_<x>/text_<x>, IoT Open's convention) + colour (dashboard.color_<x>)
  const initialStates = stateMap(obj).map((st) => ({ key: st.key, value: st.value, text: st.text, color: m[stateColorKey(st.key)] || '' }));
  const [states, setStates] = useState(initialStates);
  const setState = (i, patch) => setStates((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const [press, setPress] = useState(m[OBJ_META.press] || '');
  const [release, setRelease] = useState(m[OBJ_META.release] || '');
  const [pressDelay, setPressDelay] = useState(m[OBJ_META.press_delay] || '');
  const [pendingWait, setPendingWait] = useState(m[PENDING_META] || '');
  const [releaseDelay, setReleaseDelay] = useState(m[OBJ_META.release_delay] || '');
  // advanced control (switch/button): msg with the value, and another topic; hidden until "Avancerat" is ticked
  const [msgA, setMsgA] = useState(m[OBJ_META.press_msg] || m[OBJ_META.on_msg] || '');
  const [msgB, setMsgB] = useState(m[OBJ_META.release_msg] || m[OBJ_META.off_msg] || '');
  const [topic, setTopic] = useState(m[OBJ_META.topic] || '');
  const keys = topicKeys(obj);
  const [customTopic, setCustomTopic] = useState(() => !!m[OBJ_META.topic] && !keys.includes(m[OBJ_META.topic]));
  const [advanced, setAdvanced] = useState(() => !!(m[OBJ_META.press_msg] || m[OBJ_META.release_msg] || m[OBJ_META.on_msg] || m[OBJ_META.off_msg] || m[OBJ_META.topic] || m[OBJ_META.press_delay] || m[OBJ_META.release_delay]));
  const initiallyVisible = !isHidden(obj);
  const [visible, setVisible] = useState(initiallyVisible);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const changeType = (t) => {
    setType(t);
    const d = DEFAULT_LAYOUT[t] || {};
    if (isNew) {
      setW(d.w || 1);
      setH(d.h || 1);
    } else if (Number(h) < 1 && !HALF_HEIGHT_TYPES.includes(t)) setH(1);
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      if (!free(type)) throw new Error(`Funktionen har redan en widget av typen ${WIDGET_LABEL[type] || type}.`);
      const params = { w: Number(w), h: Number(h), color: several ? color.trim() : '' };
      if (type === 'gauge') {
        if (max !== '' && !(Number(max) > Number(min))) throw new Error('Max måste vara större än min, eller tomt för automatiskt.');
        Object.assign(params, { min: Number(min), max: max === '' ? '' : Number(max) });
      }
      if (type === 'chart') Object.assign(params, { hours: Number(hours), aggr, style });
      if (type === 'heatmap') {
        const op = Math.round(Number(hmOpacity));
        if (!(op >= 0 && op <= 100)) throw new Error('Bildens synlighet: 0-100 %.');
        const lc = hmLive.trim();
        if (lc && !safeColor(lc)) throw new Error(`"${lc}" är ingen giltig färg för Live.`);
        Object.assign(params, { hours: Number(hours), shape: shape ? Number(shape) : '', image: hmImage, imageOpacity: op, trail: hmTrail ? Number(hmTrail) : '', liveColor: lc });
      }
      if (type === 'thermostat') {
        const rows = zoneRows.map((z, i) => ({ ...z, last: i === zoneRows.length - 1 }));
        const zones = [];
        let prev = -Infinity;
        for (const z of rows) {
          if (!safeColor(z.color)) throw new Error(`Zon "${z.text || zones.length + 1}": "${z.color}" är ingen giltig färg.`);
          if (z.last) {
            zones.push({ color: z.color.trim(), text: z.text.trim() });
            break;
          }
          const to = Number(String(z.to).replace(',', '.'));
          if (String(z.to).trim() === '' || !Number.isFinite(to)) throw new Error(`Zon "${z.text || zones.length + 1}": ange en övre gräns i grader.`);
          if (to <= prev) throw new Error('Zonernas gränser måste öka nedåt i listan.');
          prev = to;
          zones.push({ to, color: z.color.trim(), text: z.text.trim() });
        }
        const tc = tempColor.trim();
        if (tc && !safeColor(tc)) throw new Error(`"${tc}" är ingen giltig färg för temperaturlinjen.`);
        Object.assign(params, { view, spark, hours: Number(hours), tempColor: tc, zones });
      }
      if (type === 'value') Object.assign(params, spark && canSpark ? { spark: true, hours: Number(hours), stats: sparkStats } : { spark: false });
      if (type === 'consumption') {
        const most = PERIODS.find(([p]) => p === period)[2];
        const n = Math.round(Number(count));
        if (!(n >= 1 && n <= most)) throw new Error(`Antal staplar: 1-${most} för vald period.`);
        const ids = [obj.id, ...more];
        const bad = ids.map((id) => series[id]).find((c) => c && !safeColor(c));
        if (bad) throw new Error(`"${bad}" är ingen giltig CSS-färg.`);
        const own = more.length ? Object.fromEntries(ids.filter((id) => series[id]).map((id) => [id, series[id]])) : {};
        Object.assign(params, { period, count: n, mode, more, series: own });
      }
      if (type === 'spotprice') {
        const ex = String(extraCost).trim().replace(',', '.');
        if (ex !== '' && !(Number(ex) >= 0 && Number(ex) <= 1000)) throw new Error('Påslag: öre per kWh, 0-1000.');
        Object.assign(params, { block, unit: priceUnit, extra: ex === '' ? 0 : Number(ex), vat, hourly: perHour });
      }
      if (type === 'sum') {
        if (!sumPeriods.length) throw new Error('Välj minst en period.');
        Object.assign(params, { periods: SUMMARY_PERIODS.map(([id]) => id).filter((id) => sumPeriods.includes(id)), mode });
      }
      // states: only for value/status; rows removed in the editor delete their three keys
      let st = {};
      if (kind === 'function' && (type === 'value' || type === 'status')) {
        const rows = states.filter((r) => String(r.value).trim() !== '' || r.key);
        if (rows.some((r) => String(r.value).trim() === '')) throw new Error('Varje tillstånd behöver ett värde.');
        const vals = rows.map((r) => String(r.value).trim());
        if (new Set(vals).size !== vals.length) throw new Error('Två tillstånd har samma värde.');
        const keyed = [];
        for (const r of rows) keyed.push(r.key ? r : { ...r, key: newStateKey(r, [...rows, ...keyed]) });
        for (const r of initialStates) if (!keyed.some((k) => k.key === r.key)) Object.assign(st, { [`state_${r.key}`]: '', [`text_${r.key}`]: '', [stateColorKey(r.key)]: '' });
        for (const r of keyed) Object.assign(st, { [`state_${r.key}`]: String(r.value).trim(), [`text_${r.key}`]: r.text.trim(), [stateColorKey(r.key)]: r.color.trim() });
      }
      const btn = kind === 'function' && type === 'button' ? { press: press.trim(), release: release.trim() } : {};
      // the advanced fields belong to the type being edited; turning "Avancerat" off clears them
      const on = advanced && kind === 'function';
      const t = on ? topic.trim() : '';
      if (t && !/^topic_/.test(t) && !/^[^\s#+]+$/.test(t)) throw new Error('Topic får inte innehålla mellanslag, # eller +.');
      // on and off delay (seconds): a number from 0.5 to 3600; the off delay needs a value to send when it has passed
      const secondsOf = (value, label) => {
        const text = on && type === 'button' ? String(value).trim().replace(',', '.') : '';
        if (text && !(Number(text) >= 0.5 && Number(text) <= 3600)) throw new Error(`${label}: ange sekunder mellan 0,5 och 3600, eller lämna tomt.`);
        return text;
      };
      const pressDelayText = secondsOf(pressDelay, 'Tillslagsfördröjning');
      const delayText = secondsOf(releaseDelay, 'Frånslagsfördröjning');
      if (delayText && !release.trim()) throw new Error('Frånslagsfördröjning kräver ett värde vid släpp (dashboard.release), t.ex. 0.');
      // pending: seconds to wait for the device's confirmation (0-86400), empty = the default
      const waitText = kind === 'function' && PENDING_TYPES.includes(type) ? String(pendingWait).trim().replace(',', '.') : String(m[PENDING_META] || '');
      if (waitText && !(Number(waitText) >= 0 && Number(waitText) <= 86400)) throw new Error('Väntetid på bekräftelse: ange sekunder mellan 0 och 86400, eller lämna tomt.');
      const wait = kind === 'function' ? { [PENDING_META]: waitText } : {};
      const adv =
        kind === 'function' && type === 'button'
          ? { press_msg: on ? msgA.trim() : '', release_msg: on ? msgB.trim() : '', press_delay: pressDelayText, release_delay: delayText, topic: t }
          : kind === 'function' && type === 'switch'
            ? { on_msg: on ? msgA.trim() : '', off_msg: on ? msgB.trim() : '', topic: t }
            : {};
      // IoT Open's own "visible" flag: always written as "true"/"false" (never deleted), and only when changed
      const vis = kind === 'function' && visible !== initiallyVisible ? { visible: visible ? 'true' : 'false' } : {};
      if (limitsCheck.error) throw new Error(`Gränsvärden: ${limitsCheck.error}`);
      const lim =
        kind === 'function'
          ? { [STATUS_META.limits]: limits.trim(), [STATUS_META.status]: status, [STATUS_META.text]: status ? statusText.trim() : '' }
          : {};
      // the same limits on the ticked functions, before the widget itself so the reload after it shows them too
      if (kind === 'function' && spread.length) {
        for (const id of spread) {
          const f = raw.functions.find((x) => x.id === id);
          if (f && String(f.meta?.[STATUS_META.limits] || '') !== limits.trim()) await writeObjectMeta(iid, 'function', f, { [STATUS_META.limits]: limits.trim() });
        }
      }
      // limits edited per function (a device's, or a diagram's other functions)
      const listed = kind === 'device' ? deviceFns : type === 'consumption' ? (raw?.functions || []).filter((f) => more.includes(f.id)) : [];
      const changed = changedLimits(listed, limitEdits);
      for (const [f, src] of changed) if (parseLimits(src).error) throw new Error(`Gränsvärden för ${fnName(f)}: ${parseLimits(src).error}`);
      for (const [f, src] of changed) await writeObjectMeta(iid, 'function', f, { [STATUS_META.limits]: src });
      await onSave({ widget: type, nickname: nickname.trim(), ...(several ? {} : { color: color.trim() }), icon, ...vis, ...lim, ...st, ...btn, ...adv, ...wait }, params);
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await onRemove();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  const objLabel = kind === 'device' ? `Enhet ${obj.id} (${obj.type || 'okänd typ'})` : `Funktion ${obj.id} (${obj.type || 'okänd typ'})`;

  return (
    <Modal
      title={isNew ? 'Lägg till widget' : 'Redigera widget'}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button type="button" className="btn danger" onClick={remove} disabled={busy}>
              Ta bort från dashboarden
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
        {objLabel} · {m.name || '–'}
        {m.topic_read ? ` · ${m.topic_read}` : ''}
      </p>
      {extraMode ? (
        <p className="muted small">
          {isNew ? `${kind === 'device' ? 'Enheten' : 'Funktionen'} har redan en ${(WIDGET_LABEL[type] || type).toLowerCase()}, så den här blir en egen widget.` : 'Egen widget.'} Namn, ikon, färg och inställningar för styrning gäller bara den här widgeten och sparas i layoutfilen. Gränsvärden, tillstånd och synlighet delas med {kind === 'device' ? 'enheten' : 'funktionen'}.
        </p>
      ) : (
        taken.length > 0 && (
          <p className="muted small">
            Funktionen har {isNew ? 'redan' : 'också'} {taken.map((t) => WIDGET_LABEL[t] || t).join(', ')} på dashboarden. Namn, ikon, gränsvärden och tillstånd delas, storlek och färg är egna per widget.
          </p>
        )
      )}
      <Field label="Typ">
        <div className="seg">
          {types.map((t) => (
            <button key={t.id} type="button" className={type === t.id ? 'on' : ''} onClick={() => changeType(t.id)} title={free(t.id) ? t.help : 'Finns redan som widget för funktionen'} disabled={!free(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        {/* the chosen type's help in words (a tooltip alone does not reach touch screens) */}
        <span className="muted small type-help">{types.find((t) => t.id === type)?.help}</span>
      </Field>
      {type === 'schedule' && !(raw?.functions || []).some((f) => f.type === SCHEDULER_TYPE) && (
        <div className="warn-box small">
          Edge-appen Schemaläggare finns inte på installationen. Schemat kan läggas in, men körs inte förrän appen är installerad.{' '}
          <a href={SCHEDULER_URL} target="_blank" rel="noopener noreferrer">
            Om Schemaläggaren
          </a>
        </div>
      )}
      {kind === 'function' && (
        <label className="check visible-check">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
          <span>
            Synlig (visible)
            <small className="muted">
              {' '}
              · IoT Opens egen flagga, sparas som "{visible ? 'true' : 'false'}". Avbockad döljer funktionen i hela dashboarden.
              {m.visible === undefined ? ' Saknas i dag (= synlig).' : ''}
            </small>
          </span>
        </label>
      )}
      <Field label="Namn (nickname)" help={`Tomt = ${m.name || 'objektets namn'}`}>
        <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder={m.name || ''} />
      </Field>
      {kind === 'function' && (
        <LimitsEditor fn={obj} value={limits} onChange={setLimits} functions={raw?.functions || []} iid={iid} clientId={clientId} current={current} spread={spread} onSpread={setSpread} />
      )}
      {kind === 'device' && (
        <FunctionLimits
          fns={deviceFns}
          edits={limitEdits}
          onEdit={(id, v) => setLimitEdits((e) => ({ ...e, [id]: v }))}
          allFunctions={raw?.functions || []}
          iid={iid}
          clientId={clientId}
          valueOf={valueOf}
          help={`${type === 'thermostat' ? 'Termostatens' : type === 'media' ? 'Mediaspelarens' : 'Kortets'} status är den värsta bland enhetens funktioner. Varje funktion har sina egna gränsvärden; de sparas när du sparar widgeten.`}
        />
      )}
      {kind === 'function' && (
        <Field
          label="Status (dashboard.status)"
          help={
            status
              ? `Fast status som går före gränsvärdena. Ändra värdet 0 / 1 / 2 i IoT Open (eller här) för att byta läge. Ingen = nyckeln tas bort.`
              : 'Ingen = bara gränsvärdena ger status. Välj ett läge för att skapa nyckeln, så kan den sedan ändras från IoT Open.'
          }
        >
          <div className="seg">
            {[['', 'Ingen'], ...STATUS_TEXT.map((t, i) => [String(i), t])].map(([v, l]) => (
              <button key={v || 'none'} type="button" className={status === v ? 'on' : ''} onClick={() => setStatus(v)}>
                {l}
              </button>
            ))}
          </div>
        </Field>
      )}
      {kind === 'function' && status && (
        <Field label="Statustext (dashboard.status_text)" help={`Visas i märket på widgeten. Tomt = ${STATUS_TEXT[Number(status)]}.`}>
          <input value={statusText} onChange={(e) => setStatusText(e.target.value)} placeholder={STATUS_TEXT[Number(status)]} />
        </Field>
      )}
      <Field
        label="Färg"
        help={several ? `Gäller bara den här widgeten (funktionen har flera). Tomt = ${m[OBJ_META.color] ? `dashboard.color (${m[OBJ_META.color]})` : 'temats widgetfärg'}.` : 'Tomt = temats widgetfärg.'}
      >
        <ColorPicker value={color} onChange={setColor} />
      </Field>
      <Field label="Ikon">
        <div className="icon-pick">
          <button type="button" className={!icon ? 'on' : ''} onClick={() => setIcon('')} title="Ingen">
            –
          </button>
          {ICON_NAMES.map((n) => (
            <button key={n} type="button" className={icon === n ? 'on' : ''} onClick={() => setIcon(n)} title={n}>
              <Icon name={n} size={18} />
            </button>
          ))}
        </div>
      </Field>
      <div className="row gap">
        <Field label="Bredd (av 8)">
          <select value={w} onChange={(e) => setW(e.target.value)}>
            {WIDTH_OPTIONS.map(([n, l]) => (<option key={n} value={n}>{l}</option>))}
          </select>
        </Field>
        <Field label="Höjd (rader)">
          <select value={h} onChange={(e) => setH(e.target.value)}>
            {heightOptions(type).map(([n, l]) => (
              <option key={n} value={n}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {kind === 'function' && (type === 'value' || type === 'status') && (
        <Field
          label="Tillstånd: text och färg"
          help={`Visar en text och färg beroende på värdet, t.ex. 1 = Larmat (röd) och 0 = Avlarmat (grön). Sparas som state_<namn>, text_<namn> och dashboard.color_<namn>.${type === 'value' ? ' Färgen fyller hela widgeten - med höjd 0,5 blir den en banner.' : ' Färgen används på pricken.'}`}
        >
          <div className="state-rows">
            {states.map((r, i) => (
              <div key={r.key || `new${i}`} className="state-row">
                <input value={r.value} onChange={(e) => setState(i, { value: e.target.value })} placeholder="Värde" aria-label="Värde" title={r.key ? `state_${r.key}` : 'Nytt tillstånd'} />
                <input value={r.text} onChange={(e) => setState(i, { text: e.target.value })} placeholder="Text" aria-label="Text" />
                <SeriesColor value={r.color} fallback="#0d3e53" onChange={(c) => setState(i, { color: c })} label={r.text || r.value || 'tillståndet'} />
                <button type="button" className="link-btn small" onClick={() => setStates((rows) => rows.filter((_, j) => j !== i))} aria-label="Ta bort tillståndet">
                  Ta bort
                </button>
              </div>
            ))}
            <button type="button" className="btn small-btn" onClick={() => setStates((rows) => [...rows, { key: '', value: '', text: '', color: '' }])}>
              <Icon name="plus" size={14} /> Lägg till tillstånd
            </button>
            {states.some((r) => String(r.text || '').trim().length > LONG_STATE_TEXT) && (
              <div className="warn-box">
                En text är längre än {LONG_STATE_TEXT} tecken. På små widgetar krymps den, och får den ändå inte plats kapas den med … (tryck på widgeten för att läsa allt). Korta texter läses bäst på avstånd, t.ex. på en TV.
              </div>
            )}
          </div>
        </Field>
      )}
      {type === 'button' && (
        <div className="row gap">
          <Field label="Värde vid tryck (dashboard.press)" help="Skickas till topic_write när knappen trycks ned. Tomt = 1.">
            <input value={press} onChange={(e) => setPress(e.target.value)} placeholder="1" />
          </Field>
          <Field label="Värde vid släpp (dashboard.release)" help="Valfritt. Skickas när knappen släpps. Tomt = inget skickas.">
            <input value={release} onChange={(e) => setRelease(e.target.value)} placeholder="t.ex. 0" />
          </Field>
        </div>
      )}
      {type === 'thermostat' && (
        <>
          <Field label="Visning">
            <div className="seg">
              {[
                ['buttons', 'Knappar'],
                ['dial', 'Ratt'],
              ].map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  className={view === v ? 'on' : ''}
                  onClick={() => {
                    setView(v);
                    fitThermo(v, spark);
                  }}
                >
                  {l}
                </button>
              ))}
            </div>
          </Field>
          <label className="check">
            <input
              type="checkbox"
              checked={spark}
              onChange={(e) => {
                setSpark(e.target.checked);
                if (e.target.checked) fitThermo(view, true);
              }}
            />
            <span>
              Minigraf
              <small className="muted"> · temperaturen som heldragen linje och börvärdet som streckad linje i zonens färg (tar platsen som blir över, mer höjd ger en större graf)</small>
            </span>
          </label>
          {spark && (
            <>
              <Field label="Period">
                <select value={hours} onChange={(e) => setHours(e.target.value)}>
                  {SPARK_RANGES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                  {!SPARK_RANGES.some(([v]) => String(v) === String(hours)) && <option value={hours}>{hours} timmar</option>}
                </select>
              </Field>
              <Field label="Temperaturlinjens färg" help="Standard = widgetens färg.">
                <ColorPicker value={tempColor} onChange={setTempColor} />
              </Field>
            </>
          )}
          <Field label="Färgzoner för börvärdet" help="Börvärdet, dess linje i minigrafen och ratten får färgen för zonen som börvärdet ligger i. Varje zon gäller under sin gräns; den sista gäller resten.">
            <div className="state-rows">
              {zoneRows.map((z, i) => (
                <div key={i} className="state-row zone-row">
                  {i < zoneRows.length - 1 ? (
                    <input value={z.to} onChange={(e) => setZone(i, { to: e.target.value })} inputMode="decimal" placeholder="Under °C" aria-label={`Övre gräns för zon ${i + 1}`} />
                  ) : (
                    <span className="muted small">och över</span>
                  )}
                  <input value={z.text} onChange={(e) => setZone(i, { text: e.target.value })} placeholder="Namn" aria-label={`Namn på zon ${i + 1}`} />
                  <SeriesColor value={z.color} fallback="#18a058" onChange={(c) => setZone(i, { color: c || DEFAULT_ZONES[Math.min(i, DEFAULT_ZONES.length - 1)].color })} label={z.text || `zon ${i + 1}`} />
                  <button type="button" className="link-btn small" disabled={zoneRows.length <= 2} onClick={() => setZoneRows((rows) => rows.filter((_, j) => j !== i))} aria-label={`Ta bort zon ${i + 1}`}>
                    Ta bort
                  </button>
                </div>
              ))}
              <div className="row gap">
                <button type="button" className="btn small-btn" onClick={() => setZoneRows((rows) => [...rows.slice(0, -1), { to: '', text: '', color: '#7c3aed' }, rows[rows.length - 1]])}>
                  <Icon name="plus" size={14} /> Lägg till zon
                </button>
                <button type="button" className="link-btn small" onClick={() => setZoneRows(DEFAULT_ZONES.map((z) => ({ to: z.to === undefined ? '' : String(z.to), text: z.text, color: z.color })))}>
                  Återställ standard
                </button>
              </div>
            </div>
          </Field>
        </>
      )}
      {type === 'value' && canSpark && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={spark}
              onChange={(e) => {
                setSpark(e.target.checked);
                // the curve and MIN / MEDEL / MAX need two rows
                if (e.target.checked && Number(h) < 2) setH(2);
              }}
            />
            <span>
              Minigraf
              <small className="muted"> · en liten kurva under värdet, med MIN, MEDEL och MAX för perioden (från höjd 2)</small>
            </span>
          </label>
          {spark && (
            <div className="row gap">
              <Field label="Period">
                <select value={hours} onChange={(e) => setHours(e.target.value)}>
                  {SPARK_RANGES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                  {!SPARK_RANGES.some(([v]) => String(v) === String(hours)) && <option value={hours}>{hours} timmar</option>}
                </select>
              </Field>
              <label className="check">
                <input type="checkbox" checked={sparkStats} onChange={(e) => setSparkStats(e.target.checked)} />
                <span>Visa MIN / MEDEL / MAX</span>
              </label>
            </div>
          )}
        </>
      )}
      {type === 'gauge' && (
        <div className="row gap">
          <Field label="Min">
            <input type="number" value={min} onChange={(e) => setMin(e.target.value)} />
          </Field>
          <Field label="Max" help="Tomt = automatiskt: funktionens min/max i IoT Open, 100 för procent, annars ett jämnt tal över värdet (911 ger 1000).">
            <input type="number" value={max} onChange={(e) => setMax(e.target.value)} placeholder="automatiskt" />
          </Field>
        </div>
      )}
      {type === 'heatmap' && (
        <>
          <Field label="Standardintervall" help="Värmekartan summerar alla perioder i intervallet. Tittaren kan byta intervall utan att något sparas.">
            <select value={hours} onChange={(e) => setHours(e.target.value)}>
              {RANGE_OPTIONS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Ytans form" help="Funktionen vars senaste meddelande beskriver ytan: rutnät, rutstorlek, sensorns plats och zoner. Automatiskt = en sådan funktion på samma enhet.">
            <select value={shape} onChange={(e) => setShape(e.target.value)}>
              <option value="">Automatiskt</option>
              {shapes.map((f) => (
                <option key={f.id} value={f.id}>
                  {fnName(f)}
                </option>
              ))}
              {shape && !shapes.some((f) => String(f.id) === shape) && <option value={shape}>Funktion {shape} (inget meddelande ännu)</option>}
            </select>
          </Field>
          <div className="row gap">
            <Field label="Bild under rutnätet" help="T.ex. en planritning eller en bild från kameran, sträckt över hela rutnätet. Bilder laddas upp med widgeten Bild.">
              <select value={hmImage} onChange={(e) => setHmImage(e.target.value)}>
                <option value="">Ingen</option>
                {(images || []).map((f) => (
                  <option key={f.id} value={f.name}>
                    {displayName(f.name)}
                  </option>
                ))}
                {hmImage && images && !images.some((f) => f.name === hmImage) && <option value={hmImage}>{displayName(hmImage)} (finns inte)</option>}
              </select>
            </Field>
            {hmImage && (
              <Field label="Bildens synlighet (%)">
                <input type="number" min="0" max="100" step="5" value={hmOpacity} onChange={(e) => setHmOpacity(e.target.value)} />
              </Field>
            )}
          </div>
          <Field label="Spår i Live" help={`"Från sensorn" tar trail_s ur formens meddelande (metadata heatmap.trail_s på sensorns device i IoT Open), annars ${TRAIL_DEFAULT_S} s.`}>
            <select value={hmTrail} onChange={(e) => setHmTrail(e.target.value)}>
              <option value="">Från sensorn</option>
              {TRAIL_CHOICES.map((v) => (
                <option key={v} value={v}>
                  {v < 60 ? `${v} s` : `${v / 60} min`}
                </option>
              ))}
              {hmTrail && !TRAIL_CHOICES.includes(Number(hmTrail)) && <option value={hmTrail}>{hmTrail} s</option>}
            </select>
          </Field>
          <Field label="Färg i Live" help="Punkten och linjen efter den som rör sig. Standard = textfärgen, som syns mot rutnätet i både ljust och mörkt läge.">
            <ColorPicker value={hmLive} onChange={setHmLive} />
          </Field>
        </>
      )}
      {type === 'chart' && (
        <Field label="Standardintervall" help="Tittaren kan byta intervall och zooma i grafen utan att något sparas.">
          <select value={hours} onChange={(e) => setHours(e.target.value)}>
            {RANGE_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
            {!RANGE_OPTIONS.some(([v]) => String(v) === String(hours)) && <option value={hours}>{hours} timmar</option>}
          </select>
        </Field>
      )}
{type === 'chart' && (
        <Field label="Visa som" help="Linje för något som ändras hela tiden (temperatur, effekt). Staplar för antal per period, t.ex. ett värde per dygn: en linje mellan dem antyder ett förlopp som inte finns. Punkter för enstaka avläsningar.">
          <select value={style} onChange={(e) => setStyle(e.target.value)}>
            {CHART_STYLES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      )}
      {type === 'chart' && (
        <Field label="Sammanställning för längre intervall" help="För fönster längre än 6 h räknar IoT Open fram ett värde per tidsintervall (5 min vid 24 h, 30 min vid 7 d, 3 h vid 30 d, 1 dygn vid 1 år) med vald metod. För mätarställningar passar Senaste värdet eller Maximum.">
          <select value={aggr} onChange={(e) => setAggr(e.target.value)}>
            {AGGR_METHODS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      )}
      {type === 'consumption' && (
        <>
          <div className="row gap">
            <Field label="En stapel per">
              <select value={period} onChange={(e) => setPeriod(e.target.value)}>
                {PERIODS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Antal staplar" help="T.ex. 7 dygn, 30 dygn, 52 veckor eller 12 månader. Den sista är pågående period.">
              <input type="number" min="1" max={PERIODS.find(([p]) => p === period)?.[2]} value={count} onChange={(e) => setCount(e.target.value)} />
            </Field>
          </div>
          <Field label="Funktionen visar" help="Mätarställning: skillnaden mellan avläsningarna blir förbrukningen (ett nollställt räkneverk hanteras). IoT Open sammanställer per timme eller dygn, så även lång historik går snabbt.">
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              {MODES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          {raw && kind === 'function' && <MoreFunctions obj={obj} raw={raw} more={more} setMore={setMore} series={series} setSeries={setSeries} q={moreQ} setQ={setMoreQ} />}
          {raw && kind === 'function' && more.length > 0 && (
            <FunctionLimits
              fns={raw.functions.filter((f) => more.includes(f.id))}
              edits={limitEdits}
              onEdit={(id, v) => setLimitEdits((e) => ({ ...e, [id]: v }))}
              allFunctions={raw.functions}
              iid={iid}
              clientId={clientId}
              valueOf={valueOf}
              title="Gränsvärden för de andra funktionerna"
              help="Widgetens egna gränsvärden står ovan. De andra funktionerna i diagrammet har sina egna; den värsta statusen gäller för widgeten."
            />
          )}
        </>
      )}
      {type === 'spotprice' && (
        <>
          {String(obj.type || '').toLowerCase() !== 'spot price' && <div className="warn-box">Widgeten är gjord för en funktion med elpriser sparade i förväg (typ spot price, t.ex. från edge-appen Spot price fetcher). Värdena läses som kr/kWh.</div>}
          <div className="row gap">
            <Field label="Visa billigaste" help="Den billigaste sammanhängande perioden från nu, t.ex. för diskmaskin, bil eller varmvatten.">
              <select value={block} onChange={(e) => setBlock(Number(e.target.value))}>
                {SPOT_BLOCKS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Visa i">
              <div className="seg">
                <button type="button" className={priceUnit === 'ore' ? 'on' : ''} onClick={() => setPriceUnit('ore')}>
                  öre/kWh
                </button>
                <button type="button" className={priceUnit === 'kr' ? 'on' : ''} onClick={() => setPriceUnit('kr')}>
                  kr/kWh
                </button>
              </div>
            </Field>
          </div>
          <div className="row gap">
            <Field label="Påslag (öre/kWh)" help="Läggs till före moms, t.ex. elhandlarens påslag och energiskatt. Tomt = spotpriset.">
              <input value={extraCost} onChange={(e) => setExtraCost(e.target.value)} inputMode="decimal" placeholder="0" />
            </Field>
            <Field label="Moms">
              <label className="check">
                <input type="checkbox" checked={vat} onChange={(e) => setVat(e.target.checked)} /> Med 25 % moms
              </label>
            </Field>
          </div>
          <Field label="Staplar" help="Med kvartspriser: en stapel per kvart, eller medelpriset per timme.">
            <div className="seg">
              <button type="button" className={!perHour ? 'on' : ''} onClick={() => setPerHour(false)}>
                Som priserna
              </button>
              <button type="button" className={perHour ? 'on' : ''} onClick={() => setPerHour(true)}>
                Per timme
              </button>
            </div>
          </Field>
        </>
      )}
      {type === 'sum' && (
        <>
          <div className="field">
            <span>Perioder</span>
            <div className="period-checks">
              {SUMMARY_PERIODS.map(([id, label]) => (
                <label key={id} className="check">
                  <input type="checkbox" checked={sumPeriods.includes(id)} onChange={(e) => setSumPeriods((l) => (e.target.checked ? [...l, id] : l.filter((x) => x !== id)))} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <small className="muted">Visas bredvid varandra i den här ordningen, äldst till vänster och senast till höger. Pågående period räknas fram till nu.</small>
          </div>
          <Field label="Funktionen visar" help="Mätarställning: skillnaden mellan avläsningarna blir förbrukningen (ett nollställt räkneverk hanteras).">
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              {MODES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
      {kind === 'function' && PENDING_TYPES.includes(type) && (
        <Field
          label="Väntetid på bekräftelse, s (dashboard.pending)"
          help={`Så länge väntar widgeten på att enheten rapporterar det som skickats, och visar "Väntar". Därefter "Ej bekräftad" om enheten rapporterar något annat. Tomt = ${pendingTimeout({ ...obj, meta: { ...m, [PENDING_META]: '' } })} s${pendingTimeout({ ...obj, meta: { ...m, [PENDING_META]: '' } }) === PENDING_LORA ? ' (LoRa: enheten tar bara emot när den själv skickar)' : ''}. 0 = enheten rapporterar inte tillbaka.`}
        >
          <input value={pendingWait} onChange={(e) => setPendingWait(e.target.value)} inputMode="decimal" placeholder={String(pendingTimeout({ ...obj, meta: { ...m, [PENDING_META]: '' } }))} />
        </Field>
      )}
      {kind === 'function' && (type === 'switch' || type === 'button') && (
        <>
          <label className="check visible-check">
            <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} />
            <span>{type === 'button' ? 'Avancerat: meddelande, fördröjning och topic' : 'Avancerat: meddelande och topic'}</span>
          </label>
          {advanced && (
            <>
              <div className="row gap">
                <Field label={type === 'button' ? 'Meddelande vid tryck (dashboard.press_msg)' : 'Meddelande vid på (dashboard.on_msg)'} help='Skickas som "msg" tillsammans med värdet. Tomt = inget meddelande.'>
                  <input value={msgA} onChange={(e) => setMsgA(e.target.value)} />
                </Field>
                <Field label={type === 'button' ? 'Meddelande vid släpp (dashboard.release_msg)' : 'Meddelande vid av (dashboard.off_msg)'} help={type === 'button' ? 'Skickas med värdet vid släpp, om ett sådant är satt.' : 'Skickas som "msg" när brytaren slås av.'}>
                  <input value={msgB} onChange={(e) => setMsgB(e.target.value)} />
                </Field>
              </div>
              {type === 'button' && (
                <>
                  <div className="row gap">
                    <Field label="Tillslagsfördröjning, s (dashboard.press_delay)" help="Värdet vid tryck skickas så här länge efter att knappen tryckts ned, även om den redan släppts. Tomt = direkt.">
                      <input value={pressDelay} onChange={(e) => setPressDelay(e.target.value)} inputMode="decimal" placeholder="t.ex. 2" />
                    </Field>
                    <Field label="Frånslagsfördröjning, s (dashboard.release_delay)" help="Värdet vid släpp skickas så här länge efter att knappen släppts, men aldrig före värdet vid tryck. Ett nytt tryck under tiden avbryter, och tiden börjar om när knappen släpps igen. Tomt = direkt.">
                      <input value={releaseDelay} onChange={(e) => setReleaseDelay(e.target.value)} inputMode="decimal" placeholder="t.ex. 10" />
                    </Field>
                  </div>
                  <p className="muted small">Tiderna räknas i webbläsaren. Lämnar man sidan innan värdet vid tryck skickats skickas inget, och har det skickats skickas värdet vid släpp direkt. Stängs fliken eller tappar enheten nätet skickas inget. Det som alltid måste slås av hör hemma i enheten eller i Home Assistant.</p>
                </>
              )}
              <Field label="Topic att skicka på (dashboard.topic)" help={`Skickas nu till ${controlTopic({ meta: { ...m, [OBJ_META.topic]: topic } }, type === 'switch' ? onOffTopics(obj).write : writeTopic(obj)) || '(inget topic)'}.`}>
                <select
                  value={customTopic ? '__custom' : topic}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomTopic(v === '__custom');
                    setTopic(v === '__custom' ? '' : v);
                  }}
                >
                  <option value="">Standard ({type === 'switch' && m.topic_write_onoff ? 'topic_write_onoff' : 'topic_write'})</option>
                  {keys
                    .filter((k) => k !== (type === 'switch' && m.topic_write_onoff ? 'topic_write_onoff' : 'topic_write'))
                    .map((k) => (
                      <option key={k} value={k}>
                        {k} · {m[k]}
                      </option>
                    ))}
                  <option value="__custom">Eget topic…</option>
                </select>
              </Field>
              {customTopic && (
                <Field label="Eget topic" help="Utan client id, t.ex. set/obj/grind/1. Skickas till &lt;client id&gt;/topic.">
                  <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="set/obj/…" spellCheck={false} />
                </Field>
              )}
            </>
          )}
        </>
      )}
      {(type === 'switch' || type === 'number' || type === 'button') && !writeTopic(obj) && !(type !== 'number' && advanced && topic.trim()) && <div className="warn-box">Funktionen saknar topic_write, så den kan inte styras härifrån.</div>}
      {error && <div className="error-box">{error}</div>}
    </Modal>
  );
}
