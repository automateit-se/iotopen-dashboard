import { useEffect, useState } from 'react';
import { Modal, errText } from '../Modal.jsx';
import { Icon } from '../icons.jsx';
import { lynx } from '../../api/lynx.js';
import { formatValue, stateMap } from '../../lib/format.js';
import { fnName, unitOf, writeTopic } from '../../lib/dashboard.js';
import { isMode, modeStates } from '../../lib/mode.js';
import { ALL_DAYS, DAYS, SCHEDULER_TYPE, SCHEDULER_URL, WEEKDAYS, WEEKEND, daysText, nextRun, normalizeTime, parseTimeAnswer, rowProblem, scheduleChanges, scheduleRows, schedulerState, timeView, whenText } from '../../lib/schedule.js';

/** The values a function can be given: [{ value, label }] for states and modes, or null for a number. */
function choices(fn) {
  if (isMode(fn)) return modeStates(fn).map((s) => ({ value: s.value, label: s.label }));
  const states = stateMap(fn).filter((s) => Number.isFinite(Number(s.value)));
  return states.length ? states.map((s) => ({ value: s.value, label: s.text || s.key })) : null;
}

/** The edge app's status from its function (see lib/schedule.js). */
const schedulerOf = (ctx) => {
  const fn = (ctx.raw?.functions || []).find((f) => f.type === SCHEDULER_TYPE);
  return schedulerState(fn, fn ? ctx.valueOf(fn) : null);
};

/** Without the edge app nothing runs the schedule: said plainly, with where to get it. */
function MissingScheduler() {
  return (
    <div className="warn-box small sched-missing" role="status">
      <strong>Schemat körs inte: edge-appen Schemaläggare är inte installerad.</strong> Den krävs på installationens gateway för att schemat ska köras, i lokal tid och även utan internet.{' '}
      <a href={SCHEDULER_URL} target="_blank" rel="noopener noreferrer">
        Om Schemaläggaren
      </a>
    </div>
  );
}

const SHOW_MS = 8000; // how long the gateway's time is shown (it is not current for long)

/**
 * "Gatewayens tid": asks the edge app for its clock and shows it for a few seconds, with how far it is from this
 * device's clock. A new tap asks again.
 */
function GatewayTime({ ctx }) {
  const [shown, setShown] = useState(null); // { view, answer } | { error } | { asking }
  useEffect(() => {
    if (!shown || shown.asking) return undefined;
    const id = setTimeout(() => setShown(null), shown.error ? SHOW_MS + 4000 : SHOW_MS);
    return () => clearTimeout(id);
  }, [shown]);
  const ask = async () => {
    setShown({ asking: true });
    try {
      const { payload, sent, received } = await ctx.askGatewayTime();
      const answer = parseTimeAnswer(payload);
      setShown(answer ? { answer, view: timeView(answer, sent, received) } : { error: 'Svaret från gatewayen gick inte att läsa.' });
    } catch (e) {
      setShown({ error: e.message });
    }
  };
  return (
    <>
      <button type="button" className="btn small" onClick={ask} disabled={shown?.asking}>
        <Icon name="clock" size={14} /> {shown?.asking ? 'Frågar…' : 'Gatewayens tid'}
      </button>
      {shown && !shown.asking && (
        <div className={`gw-time ${shown.error ? 'error' : shown.answer?.trusted ? '' : 'warn'}`} role="status">
          <button type="button" className="icon-btn" aria-label="Stäng" onClick={() => setShown(null)}>
            <Icon name="close" size={14} />
          </button>
          {shown.error ? (
            <span>{shown.error}</span>
          ) : (
            <>
              <div>
                Gatewayens klocka: <strong className="gw-clock">{shown.view.time}</strong> <span className="muted">({shown.view.zone})</span>
              </div>
              <div>{shown.answer.text}</div>
              <div className="muted small">
                Skillnad mot din klocka: {shown.view.diffText}
                {shown.view.roundTrip > 1500 ? ` · svaret tog ${(shown.view.roundTrip / 1000).toFixed(1).replace('.', ',')} s` : ''}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

/** The edge app's status, with its details unfolded on a tap (touch, mouse and keyboard alike). */
function SchedulerStatus({ ctx }) {
  const [open, setOpen] = useState(false);
  const s = schedulerOf(ctx);
  if (s.level === 'missing') return <span />;
  return (
    <span className={`sched-status ${s.level}`}>
      <button type="button" className="link-btn small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={`pending-dot ${s.level === 'ok' ? 'ok' : 'unconfirmed'}`} aria-hidden="true" /> {s.text}
      </button>
      {open && (
        <span className="pending-more">{s.detail}</span>
      )}
    </span>
  );
}

/**
 * A function's schedule: when it gets which value, and the next change. The schedules are IoT Open's own with the
 * executor of the edge app Schemaläggare, which runs them on the gateway (see lib/schedule.js).
 */
export function ScheduleWidget({ w, ctx, iid, admin, viewOnly }) {
  const fn = w.obj;
  const topic = writeTopic(fn);
  const [editing, setEditing] = useState(false);
  const rows = scheduleRows(ctx.schedules, topic);
  const next = nextRun(rows);
  const text = (v) => formatValue(fn, v);
  if (!topic) return <div className="muted small">Funktionen saknar topic_write: den kan inte styras av ett schema.</div>;
  const missing = schedulerOf(ctx).level === 'missing';
  return (
    <div className="w-schedule">
      {missing && <MissingScheduler />}
      {ctx.schedules === null && !ctx.schedulesError ? (
        <p className="muted small">Läser schemat…</p>
      ) : (
        <>
          {next && !missing && (
            <div className="sched-next">
              Nästa: <strong>{whenText(next.at)}</strong> → {text(next.row.value)}
            </div>
          )}
          {rows.length ? (
            <ul className="sched-list">
              {rows.map((r) => (
                <li key={r.id} className={r.active ? '' : 'inactive'} title={r.active ? undefined : 'Pausad'}>
                  {r.simple ? (
                    <>
                      <span className="sched-time">{r.time}</span>
                      <span className="sched-days">{daysText(r.days)}</span>
                    </>
                  ) : (
                    <span className="sched-days" title="Avancerat schema (cron), ändras i IoT Open">
                      <code>{r.cron}</code>
                    </span>
                  )}
                  <span className="sched-val">{text(r.value)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">Inget schema ännu.</p>
          )}
        </>
      )}
      {ctx.schedulesError && <div className="err small">Schemat kunde inte läsas: {errText(ctx.schedulesError)}</div>}
      <div className="sched-foot">
        <SchedulerStatus ctx={ctx} />
        <span className="grow" />
        {/* the question is an MQTT message: not for a read-only share, and pointless without the edge app */}
        {!viewOnly && !missing && <GatewayTime ctx={ctx} />}
        {admin && (
          <button type="button" className="btn small" onClick={() => setEditing(true)} disabled={ctx.schedules === null}>
            <Icon name="edit" size={14} /> Ändra schema
          </button>
        )}
      </div>
      {editing && <ScheduleEditor fn={fn} topic={topic} rows={rows} iid={iid} ctx={ctx} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** Editing a function's schedule: one row per change (days, time, value). Saved to IoT Open as one schedule per row. */
function ScheduleEditor({ fn, topic, rows: initial, iid, ctx, onClose }) {
  const opts = choices(fn);
  const current = ctx.valueOf(fn)?.value;
  const [rows, setRows] = useState(() => initial.map((r) => ({ ...r, days: [...r.days], value: String(r.value) })));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // an error about the rows goes when they are changed
  const set = (i, patch) => {
    setError('');
    setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  const toggleDay = (i, d) => set(i, { days: rows[i].days.includes(d) ? rows[i].days.filter((x) => x !== d) : [...rows[i].days, d] });
  const add = () =>
    setRows((list) => [...list, { id: undefined, simple: true, active: true, days: [...ALL_DAYS], time: '07:00', value: String(opts ? opts[0].value : (current ?? '')) }]);

  const save = async () => {
    setError('');
    const bad = rows.map(rowProblem).findIndex(Boolean);
    if (bad >= 0) return setError(`Rad ${bad + 1}: ${rowProblem(rows[bad])}`);
    const clean = rows.map((r) => ({ ...r, value: Number(String(r.value).replace(',', '.')) }));
    const { create, update, remove } = scheduleChanges(initial, clean, topic);
    setBusy(true);
    try {
      for (const id of remove) await lynx.deleteSchedule(iid, id);
      for (const s of update) await lynx.updateSchedule(iid, s.id, s);
      for (const s of create) await lynx.createSchedule(iid, { ...s, installation_id: iid });
      await ctx.reloadSchedules();
      onClose();
    } catch (e) {
      setError(`Schemat sparades inte helt: ${errText(e)}`);
      ctx.reloadSchedules();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Schema för ${fnName(fn)}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Avbryt
          </button>
          <button type="button" className="btn primary" onClick={save} disabled={busy}>
            {busy ? 'Sparar…' : 'Spara'}
          </button>
        </>
      }
    >
      {schedulerOf(ctx).level === 'missing' && <MissingScheduler />}
      <p className="small muted">
        En rad per ändring, t.ex. 06:30 → 21 °C och 22:00 → 18 °C. Tiderna gäller installationens lokala tid. Schemaläggaren på gatewayen sköter sommar- och vintertid, och kör schemat även utan
        internet.
      </p>
      <div className="sched-rows">
        {rows.map((r, i) => (
          <div key={r.id ?? `new${i}`} className={`sched-row ${r.active ? '' : 'inactive'}`}>
            {r.simple ? (
              <>
                <div className="sched-day-pick" role="group" aria-label={`Dagar, rad ${i + 1}`}>
                  <div className="seg small">
                    {DAYS.map(([d, name]) => (
                      <button key={d} type="button" aria-pressed={r.days.includes(d)} className={r.days.includes(d) ? 'on' : ''} onClick={() => toggleDay(i, d)}>
                        {name}
                      </button>
                    ))}
                  </div>
                  <div className="sched-presets small">
                    {[
                      ['Vardagar', WEEKDAYS],
                      ['Helg', WEEKEND],
                      ['Alla', ALL_DAYS],
                    ].map(([label, days]) => (
                      <button key={label} type="button" className="link-btn small" onClick={() => set(i, { days: [...days] })}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {/* 24 hours whatever the browser's language (its own time field shows AM/PM in English) */}
                <input
                  className="sched-time-input"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={5}
                  placeholder="07:00"
                  value={r.time}
                  onChange={(e) => set(i, { time: e.target.value })}
                  onBlur={() => normalizeTime(r.time) && set(i, { time: normalizeTime(r.time) })}
                  aria-label={`Tid (24 timmar), rad ${i + 1}`}
                  aria-invalid={!normalizeTime(r.time)}
                />
                {opts ? (
                  <select value={r.value} onChange={(e) => set(i, { value: e.target.value })} aria-label={`Värde, rad ${i + 1}`}>
                    {opts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="sched-num-wrap">
                    <input className="sched-num" inputMode="decimal" value={r.value} onChange={(e) => set(i, { value: e.target.value })} aria-label={`Värde, rad ${i + 1}`} placeholder={current !== undefined ? String(current) : ''} />
                    {unitOf(fn) && <span className="muted small">{unitOf(fn)}</span>}
                  </span>
                )}
              </>
            ) : (
              <span className="small">
                Avancerat schema <code>{r.cron}</code> → {formatValue(fn, r.value)}. Ändras i IoT Open.
              </span>
            )}
            <label className="check small">
              <input type="checkbox" checked={r.active} onChange={(e) => set(i, { active: e.target.checked })} /> Aktiv
            </label>
            <button type="button" className="icon-btn" aria-label={`Ta bort rad ${i + 1}`} onClick={() => setRows((list) => list.filter((_, j) => j !== i))}>
              <Icon name="close" size={16} />
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="btn" onClick={add}>
        <Icon name="plus" size={16} /> Lägg till tid
      </button>
      {error && <div className="error-box">{error}</div>}
    </Modal>
  );
}
