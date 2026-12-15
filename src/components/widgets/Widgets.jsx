import { useEffect, useRef, useState } from 'react';
import { formatValue, formatAge, isOn, onOffValues, stateFor } from '../../lib/format.js';
import { fnName, writeTopic, onOffTopics, rangeOf, isBinary, isHidden, stateColor, safeUrl, controlTopic, isDiscrete, OBJ_META } from '../../lib/dashboard.js';
import { Icon } from '../icons.jsx';
import { FitText } from '../FitText.jsx';
import { ImageWidget } from './Image.jsx';
import { HeatmapWidget } from './Heatmap.jsx';
import { TimelineWidget } from './Timeline.jsx';
import { MultiChartWidget } from './MultiChart.jsx';
import { TrackerWidget } from './Tracker.jsx';
import { ConsumptionWidget } from './Consumption.jsx';
import { SummaryWidget } from './Summary.jsx';
import { MediaWidget } from './Media.jsx';
import { Sparkline } from './Sparkline.jsx';
import { ThermostatWidget } from './Thermostat.jsx';
import { MqttWidget } from './Mqtt.jsx';
import { TextWidget } from './Text.jsx';
import { statusOf, staleProps } from '../../lib/status.js';
import { gaugeRange } from '../../lib/scale.js';
import { modeStates, modeState } from '../../lib/mode.js';
import { PendingNote, usePending } from './Pending.jsx';
import { ScheduleWidget } from './Schedule.jsx';
import { SpotPriceWidget } from './SpotPrice.jsx';
import { KpiWidget } from './Kpi.jsx';
import { EnergyFlowWidget } from './EnergyFlow.jsx';

/** CSS class for a value's status (warning/critical colour), '' when OK or none. */
export const stClass = (fn, value) => {
  const s = statusOf(fn, value);
  return s && s.level > 0 ? `st-${s.level}` : '';
};

// ---- value -------------------------------------------------------------------------------
export function ValueWidget({ w, ctx, iid }) {
  const v = ctx.valueOf(w.obj);
  const h = Number(w.layout.h) || 1;
  // Minigraf (layout "spark"): a small curve under the value, with MIN / MEDEL / MAX from height 2
  const spark = !!w.layout.spark && h >= 1 && !isDiscrete(w.obj);
  const text = formatValue(w.obj, v?.value);
  return (
    <div className={`w-value ${spark ? 'has-spark' : 'fits'}`}>
      {spark ? (
        <div className={`big ${stClass(w.obj, v?.value)}`}>{text}</div>
      ) : (
        // a long state text shrinks to fit the widget, then gets … and can be tapped to read it all
        <FitText text={text} className={`big ${stClass(w.obj, v?.value)}`} max={h < 1 ? 20 : 28} single={h < 1} heading={w.name} detail={formatAge(v?.timestamp)} />
      )}
      {spark && <Sparkline fn={w.obj} ctx={ctx} iid={iid} hours={Number(w.layout.hours) || 24} stats={w.layout.stats !== false && h >= 2} axes={h >= 2} />}
      <div className="muted small">{formatAge(v?.timestamp)}</div>
    </div>
  );
}

// ---- status (on/off indicator) -------------------------------------------------------------
export function StatusWidget({ w, ctx }) {
  const h = Number(w.layout.h) || 1;
  const v = ctx.valueOf(w.obj);
  const has = v && v.value !== undefined && v.value !== null;
  const on = has && isOn(w.obj, v.value);
  // dashboard.color_<state> colours the dot, e.g. red for "Larmat"
  const color = has ? stateColor(w.obj, v.value) : '';
  return (
    <div className="w-status">
      <span className={`dot ${has ? (on ? 'on' : 'off') : 'none'}`} style={color ? { background: color, boxShadow: `0 0 0 4px color-mix(in srgb, ${color} 22%, transparent)` } : undefined} />
      <div className="w-status-text">
        <FitText text={has ? formatValue(w.obj, v.value) : '–'} className="big" max={h < 1 ? 20 : 28} single={h < 1} heading={w.name} detail={v?.msg || formatAge(v?.timestamp)} />
        <div className="muted small">{v?.msg || formatAge(v?.timestamp)}</div>
      </div>
    </div>
  );
}

// ---- switch (publishes to topic_write, or topic_write_onoff for dimmers) --------------------------
export function Toggle({ fn, ctx, compact = false }) {
  const { read, write: usual } = onOffTopics(fn);
  const write = controlTopic(fn, usual);
  const msgOf = (next) => String(fn.meta?.[next ? OBJ_META.on_msg : OBJ_META.off_msg] ?? '').trim();
  const v = ctx.valueOfTopic(read);
  const on = v ? isOn(fn, v.value) : false;
  const [pending, setPending] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => setPending(null), [v?.timestamp]);
  const waiting = usePending(fn, ctx, fn.meta?.topic_write_onoff ? 'onoff' : 'main');
  const { on: onVal, off: offVal } = onOffValues(fn);
  // while the device has not reported what was ordered (also from another viewer), the switch shows the order
  const shown = pending ?? (waiting?.state === 'waiting' ? isOn(fn, waiting.target) : on);
  const click = () => {
    if (!write) return setErr('Funktionen saknar topic_write');
    const next = !shown;
    if (!ctx.publish(write, next ? onVal : offVal, msgOf(next))) return setErr(ctx.notSent());
    setErr('');
    setPending(next);
    setTimeout(() => setPending(null), 8000); // fall back to the reported state if nothing comes back
  };
  return (
    <span className="toggle-wrap">
      <button type="button" className={`toggle ${shown ? 'on' : ''} ${pending !== null || waiting?.state === 'waiting' ? 'pending' : ''}`} role="switch" aria-checked={shown} aria-label={`Slå av/på ${fnName(fn)}`} onClick={click} disabled={!write} title={write ? '' : 'Saknar topic_write'}>
        <span className="knob" />
      </button>
      {!compact && err && <span className="err small">{err}</span>}
      <PendingNote p={waiting} fn={fn} compact={compact} label={(x) => stateFor(fn, x)?.text || (isOn(fn, x) ? 'på' : 'av')} />
    </span>
  );
}

export function SwitchWidget({ w, ctx }) {
  const v = ctx.valueOfTopic(onOffTopics(w.obj).read);
  return (
    <div className="w-switch">
      <Toggle fn={w.obj} ctx={ctx} />
      <div>
        <div className="mid">{v ? formatValue(w.obj, v.value) : '–'}</div>
        <div className="muted small">{formatAge(v?.timestamp)}</div>
      </div>
    </div>
  );
}

// ---- number (setpoint / dimmer level, publishes to topic_write) -----------------------------------
export function NumberSet({ fn, ctx, compact = false }) {
  const v = ctx.valueOf(fn);
  const [draft, setDraft] = useState('');
  const [slide, setSlide] = useState(null);
  const [err, setErr] = useState('');
  const write = writeTopic(fn);
  const range = rangeOf(fn);
  const waiting = usePending(fn, ctx);
  const publish = (n) => {
    if (!write) return setErr('Funktionen saknar topic_write');
    if (!ctx.publish(write, n)) return setErr(ctx.notSent());
    setErr('');
    return true;
  };
  const send = (e) => {
    e.preventDefault();
    const n = Number(String(draft).replace(',', '.'));
    if (draft === '' || !Number.isFinite(n)) return setErr('Ange ett tal');
    if (publish(n)) setDraft('');
  };
  useEffect(() => setSlide(null), [v?.timestamp]);

  if (range) {
    const cur = slide ?? (Number.isFinite(Number(v?.value)) ? Number(v.value) : range.min);
    const commit = () => slide !== null && publish(slide);
    return (
      <div className={`numset ${compact ? 'compact' : ''}`}>
        {!compact && <span className="mid">{formatValue(fn, cur)}</span>}
        <input
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={cur}
          disabled={!write}
          aria-label={`Nivå för ${fnName(fn)}`}
          onChange={(e) => setSlide(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
        />
        {compact && <span className="small">{formatValue(fn, cur)}</span>}
        {!compact && err && <span className="err small">{err}</span>}
        <PendingNote p={waiting} fn={fn} compact={compact} />
      </div>
    );
  }
  return (
    <form className={`numset ${compact ? 'compact' : ''}`} onSubmit={send}>
      {!compact && <span className="mid">{formatValue(fn, v?.value)}</span>}
      <input inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={v?.value !== undefined ? String(v.value) : ''} aria-label={`Nytt värde för ${fnName(fn)}`} disabled={!write} />
      <button type="submit" className="btn" disabled={!write}>
        Sätt
      </button>
      {!compact && err && <span className="err small">{err}</span>}
      <PendingNote p={waiting} fn={fn} compact={compact} />
    </form>
  );
}

export function NumberWidget({ w, ctx }) {
  // a dimmer with a separate on/off topic gets its toggle next to the slider
  return (
    <div className="w-number">
      {w.obj.meta?.topic_write_onoff && <Toggle fn={w.obj} ctx={ctx} />}
      <NumberSet fn={w.obj} ctx={ctx} />
    </div>
  );
}

// ---- push button (momentary, e.g. a door bell) ------------------------------------------------
/**
 * Sends dashboard.press (default 1) to topic_write when pressed and dashboard.release, if set, when released.
 * Works with mouse, touch and keyboard (space/enter); leaving the button while held counts as a release.
 * Time relays: dashboard.press_delay (on delay, the press value goes that long after the button is pressed) and
 * dashboard.release_delay (off delay, the release value goes that long after it is let go, never before the press).
 */
export function ButtonWidget({ w, ctx }) {
  const fn = w.obj;
  const write = controlTopic(fn, writeTopic(fn));
  const press = String(fn.meta?.[OBJ_META.press] ?? '').trim() || '1';
  const release = String(fn.meta?.[OBJ_META.release] ?? '').trim();
  const pressMsg = String(fn.meta?.[OBJ_META.press_msg] ?? '').trim();
  const releaseMsg = String(fn.meta?.[OBJ_META.release_msg] ?? '').trim();
  const seconds = (key) => Math.max(0, Number(String(fn.meta?.[key] ?? '').replace(',', '.')) || 0);
  // time relays (seconds), counted in this browser: the press value goes this long after the button is pressed
  // (on delay) and the release value this long after it is let go (off delay), never before the press value
  const onDelay = seconds(OBJ_META.press_delay);
  const offDelay = release !== '' ? seconds(OBJ_META.release_delay) : 0;
  const [err, setErr] = useState('');
  const [held, setHeld] = useState(false);
  // what is waiting: the press value (at), the release value (at), as epoch ms; and whether the value is on
  const [pending, setPending] = useState({ press: 0, release: 0 });
  const [now, setNow] = useState(Date.now());
  const st = useRef({ held: false, on: false, pressTimer: 0, releaseTimer: 0, pressAt: 0, releaseAt: 0, letGoAt: 0 });
  const v = ctx.valueOf(fn);

  const show = () => setPending({ press: st.current.pressTimer ? st.current.pressAt : 0, release: st.current.releaseTimer ? st.current.releaseAt : 0 });
  const sendRelease = () => {
    const s = st.current;
    clearTimeout(s.releaseTimer);
    s.releaseTimer = 0;
    s.on = false;
    show();
    if (release !== '' && !ctx.publish(write, release, releaseMsg)) setErr(ctx.notSent());
  };
  // the release value at `at` (ms), but never before the press value has gone
  const scheduleRelease = (at) => {
    const s = st.current;
    clearTimeout(s.releaseTimer);
    s.releaseTimer = 0;
    if (release === '') return void (s.on = false);
    const wait = at - Date.now();
    if (wait <= 0) return sendRelease();
    s.releaseAt = at;
    s.releaseTimer = setTimeout(sendRelease, wait);
    show();
  };
  const sendPress = () => {
    const s = st.current;
    s.pressTimer = 0;
    show();
    if (!ctx.publish(write, press, pressMsg)) return setErr(ctx.notSent());
    setErr('');
    // without a release value the button is only momentary: nothing stays on
    s.on = release !== '';
    // already let go while the on delay ran: the off delay counts from when it was let go
    if (!s.held && s.on) scheduleRelease(s.letGoAt + offDelay * 1000);
    else show();
  };
  const sendReleaseRef = useRef(sendRelease);
  sendReleaseRef.current = sendRelease;
  // a countdown on the button while something waits
  useEffect(() => {
    if (!pending.press && !pending.release) return undefined;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [pending.press, pending.release]);
  // leaving the page (or editing the widget): a press value not yet sent is dropped, a value that is on is
  // released now, never forgotten
  useEffect(
    () => () => {
      const s = st.current;
      clearTimeout(s.pressTimer);
      clearTimeout(s.releaseTimer);
      if (s.on) sendReleaseRef.current();
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const start = () => {
    const s = st.current;
    if (s.held) return;
    if (!write) return setErr('Funktionen saknar topic_write');
    s.held = true;
    setHeld(true);
    if (s.releaseTimer) {
      // pressed again while the off delay ran: the value stays on, the delay starts over when let go
      clearTimeout(s.releaseTimer);
      s.releaseTimer = 0;
      return show();
    }
    if (s.pressTimer || s.on) return; // the press value is on its way, or on
    if (onDelay > 0) {
      s.pressAt = Date.now() + onDelay * 1000;
      s.pressTimer = setTimeout(sendPress, onDelay * 1000);
      show();
    } else sendPress();
  };
  const end = () => {
    const s = st.current;
    if (!s.held) return;
    s.held = false;
    setHeld(false);
    s.letGoAt = Date.now();
    // the press value still waits: the release is planned when it has gone
    if (s.on) scheduleRelease(s.letGoAt + offDelay * 1000);
  };
  const key = (e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), e.type === 'keydown' ? !e.repeat && start() : end());
  const describe = [
    `skickar ${press}${onDelay > 0 ? ` ${onDelay} s efter tryck` : ''}`,
    release !== '' ? (offDelay > 0 ? `${release} ${offDelay} s efter att den släppts` : `${release} när den släpps`) : '',
  ]
    .filter(Boolean)
    .join(', ');
  const secsTo = (at) => Math.max(0, Math.ceil((at - now) / 1000));
  const lit = held || pending.press || pending.release || st.current.on;

  return (
    <div className="w-button">
      <button
        type="button"
        className={`push ${held ? 'down' : ''} ${pending.press ? 'arming' : ''} ${!held && lit && !pending.press ? 'timing' : ''}`}
        disabled={!write}
        title={write ? describe.charAt(0).toUpperCase() + describe.slice(1) : 'Saknar topic_write'}
        aria-pressed={!!lit}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          start();
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onKeyDown={key}
        onKeyUp={key}
        onBlur={end}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Icon name={w.icon || 'bell'} size={20} />
        <span>{fnName(fn)}</span>
      </button>
      {err ? (
        <span className="err small">{err}</span>
      ) : pending.press ? (
        <span className="muted small" aria-live="polite">
          Skickar {press} om {secsTo(pending.press)} s
        </span>
      ) : pending.release ? (
        <span className="muted small" aria-live="polite">
          Skickar {release} om {secsTo(pending.release)} s
        </span>
      ) : (
        v && <span className="muted small">{formatValue(fn, v.value)} · {formatAge(v.timestamp)}</span>
      )}
    </div>
  );
}

// ---- link button (www) ---------------------------------------------------------------------------
// ---- mode (the installation's mode from the Mode app: one button per state) ----------------------------
export function ModeWidget({ w, ctx }) {
  const fn = w.obj;
  const write = controlTopic(fn, writeTopic(fn));
  const states = modeStates(fn);
  const v = ctx.valueOf(fn);
  const current = modeState(fn, v?.value);
  const [pending, setPending] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => setPending(null), [v?.timestamp]);
  const waiting = usePending(fn, ctx);
  const ordered = waiting?.state === 'waiting' ? modeState(fn, waiting.target)?.value : undefined;
  const shown = pending ?? ordered ?? current?.value;
  const pick = (s) => {
    if (!write) return setErr('Funktionen saknar topic_write');
    if (s.value === shown) return;
    // the msg is kept in IoT Open's log, so it is clear the change came from a dashboard
    if (!ctx.publish(write, s.value, 'Dashboard')) return setErr(ctx.notSent());
    setErr('');
    setPending(s.value);
    setTimeout(() => setPending(null), 8000); // back to the reported mode if the Mode app does not answer
  };
  if (!states.length) return <div className="muted small">Läget saknar mode.states</div>;
  return (
    <div className="w-mode">
      <div className="seg" role="radiogroup" aria-label={fnName(fn)}>
        {states.map((s) => (
          <button key={s.value} type="button" role="radio" aria-checked={s.value === shown} className={`${s.value === shown ? 'on' : ''} ${pending === s.value || ordered === s.value ? 'pending' : ''}`} onClick={() => pick(s)} disabled={!write}>
            {s.label}
          </button>
        ))}
      </div>
      <div className="muted small">{err ? <span className="err">{err}</span> : v ? `${v.msg ? `${v.msg}, ` : ''}${formatAge(v.timestamp)}` : 'inget värde'}</div>
      <PendingNote p={waiting} fn={fn} />
    </div>
  );
}

export function LinkWidget({ w, iid }) {
  // a page of this dashboard: a plain hash link, same tab
  if (w.layout.target_page) {
    return (
      <div className="w-link">
        <a className="link-btn-big" href={`#/i/${iid}/p/${encodeURIComponent(w.layout.target_page)}`}>
          <Icon name={w.icon || 'home'} size={18} />
          <span>{w.name}</span>
        </a>
      </div>
    );
  }
  const url = safeUrl(w.layout.url);
  if (!url) return <div className="muted small">Ingen giltig webbadress (http/https).</div>;
  const newTab = w.layout.newTab !== false;
  return (
    <div className="w-link">
      <a className="link-btn-big" href={url} target={newTab ? '_blank' : undefined} rel="noopener noreferrer">
        <Icon name={w.icon || 'link'} size={18} />
        <span>{w.name}</span>
      </a>
    </div>
  );
}

// ---- an extra widget whose function or device is gone ------------------------------------------------
export function MissingWidget() {
  return <div className="muted small">Funktionen eller enheten finns inte längre. Ta bort widgeten i redigeringsläget.</div>;
}

// ---- gauge ---------------------------------------------------------------------------------
export function GaugeWidget({ w, ctx }) {
  const v = ctx.valueOf(w.obj);
  // an empty max is automatic: a round number above the value, so a growing counter still fits
  const { min, max } = gaugeRange(w.layout, v?.value, { range: rangeOf(w.obj), percent: /%/.test(String(w.obj?.meta?.format || w.obj?.meta?.unit || '')) });
  const n = Number(v?.value);
  const frac = Number.isFinite(n) && max > min ? Math.min(1, Math.max(0, (n - min) / (max - min))) : 0;
  const over = Number.isFinite(n) && (n > max || n < min);
  const r = 40;
  const len = Math.PI * r;
  return (
    <div className="w-gauge">
      <svg viewBox="0 0 100 58" className={`gauge${over ? ' over' : ''}`}>
        <path d="M10 50 A40 40 0 0 1 90 50" className="track" />
        <path d="M10 50 A40 40 0 0 1 90 50" className="fill" style={{ strokeDasharray: `${len * frac} ${len}` }} />
      </svg>
      <div className="big">{formatValue(w.obj, v?.value)}</div>
      <div className="row between small muted gauge-scale">
        <span>{min}</span>
        <span>{formatAge(v?.timestamp)}</span>
        <span title={over ? 'Värdet ligger utanför mätarens skala' : undefined}>{max}</span>
      </div>
    </div>
  );
}

// ---- chart: one function, same engine as the multi-line graph (zoom, ranges, sampling) -----------
export function ChartWidget(props) {
  return <MultiChartWidget {...props} single />;
}

// ---- device card ---------------------------------------------------------------------------
export function CardWidget({ w, ctx }) {
  const fns = (ctx.raw?.functions || []).filter((f) => String(f.meta?.device_id) === String(w.obj.id) && !isHidden(f));
  if (!fns.length) return <div className="muted small">Inga funktioner kopplade till enheten (meta.device_id).</div>;
  return (
    <ul className="w-card">
      {fns.map((f) => {
        const v = ctx.valueOf(f);
        return (
          <li key={f.id} {...staleProps(f, ctx.raw)}>
            <span className="name">{fnName(f)}</span>
            <span className={`val ${stClass(f, v?.value)}`}>
              {writeTopic(f) && isBinary(f) ? (
                <Toggle fn={f} ctx={ctx} compact />
              ) : writeTopic(f) ? (
                <>
                  {f.meta?.topic_write_onoff && <Toggle fn={f} ctx={ctx} compact />}
                  {!rangeOf(f) && formatValue(f, v?.value)} <NumberSet fn={f} ctx={ctx} compact />
                </>
              ) : (
                formatValue(f, v?.value)
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export const WIDGET_COMPONENTS = {
  timeline: TimelineWidget,
  multichart: MultiChartWidget,
  tracker: TrackerWidget,
  consumption: ConsumptionWidget,
  sum: SummaryWidget,
  value: ValueWidget,
  status: StatusWidget,
  switch: SwitchWidget,
  number: NumberWidget,
  button: ButtonWidget,
  mode: ModeWidget,
  www: LinkWidget,
  mqtt: MqttWidget,
  text: TextWidget,
  image: ImageWidget,
  gauge: GaugeWidget,
  chart: ChartWidget,
  card: CardWidget,
  media: MediaWidget,
  thermostat: ThermostatWidget,
  schedule: ScheduleWidget,
  heatmap: HeatmapWidget,
  spotprice: SpotPriceWidget,
  energyflow: EnergyFlowWidget,
  energykpi: KpiWidget,
  missing: MissingWidget,
};
