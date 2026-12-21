import { useEffect, useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { lynx } from '../api/lynx.js';
import { WIDGET_LABEL, buildWidgets, readLayout } from '../lib/dashboard.js';
import { OVERVIEW_KEY } from '../lib/global.js';

/** The widgets on an installation's own dashboard: from its loaded data, else read once. */
async function widgetsOf(iid, ctx) {
  if (ctx?.raw) return ctx.widgets;
  const [devices, functions, { layout }] = await Promise.all([lynx.devices(iid), lynx.functions(iid), readLayout(iid)]);
  return buildWidgets({ devices: devices || [], functions: functions || [] }, layout);
}

/** Adds the overview, or a widget from a source's own dashboard (it looks as it does there). */
export function GlobalAdd({ sources, ctxs, hasOverview, shown, onAdd, onCustom, onClose, globalKey }) {
  const [iid, setIid] = useState(sources[0]?.id ?? '');
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!iid) return undefined;
    let alive = true;
    setList(null);
    setError('');
    widgetsOf(Number(iid), ctxs.get(Number(iid)))
      .then((w) => alive && setList(w.filter((x) => !x.hidden && x.kind !== 'missing')))
      .catch((e) => alive && setError(e.status === 403 || e.status === 401 ? 'Ingen åtkomst till installationen.' : errText(e)));
    return () => {
      alive = false;
    };
  }, [iid]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = async (key, l) => {
    setBusy(true);
    try {
      await onAdd(key, l);
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  return (
    <Modal title="Lägg till widget" onClose={onClose}>
      <div className="g-add-overview">
        <div>
          <strong>Egen widget</strong>
          <div className="muted small">Graf, jämförelse, värde eller mätare med funktioner från en eller flera installationer, t.ex. temperaturen i två installationer i samma graf.</div>
        </div>
        <button type="button" className="btn primary" disabled={busy} onClick={onCustom}>
          Bygg
        </button>
      </div>
      {!hasOverview && (
        <div className="g-add-overview">
          <div>
            <strong>Installationsöversikt</strong>
            <div className="muted small">En rad per källa: edge-klienten, varningar, kritiska och tysta funktioner, och en länk till dess dashboard.</div>
          </div>
          <button type="button" className="btn primary" disabled={busy} onClick={() => pick(OVERVIEW_KEY, { w: 8, h: 2 })}>
            Lägg till
          </button>
        </div>
      )}
      {!sources.length ? (
        <p className="muted small">Inga källor ännu. Välj installationer eller grupper under Källor.</p>
      ) : (
        <>
          <h3 className="g-add-head">Kopia av en widget från en källa</h3>
          <Field label="Från installation" help="Widgets från installationens egen dashboard. De ser likadana ut som där.">
            <select value={iid} onChange={(e) => setIid(e.target.value)}>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name || `Installation ${s.id}`}
                </option>
              ))}
            </select>
          </Field>
          {error && <div className="error-box">{error}</div>}
          {!list && !error && <p className="muted small">Hämtar widgets…</p>}
          {list && !list.length && <p className="muted small">Installationens dashboard har inga widgets.</p>}
          {list && list.length > 0 && (
            <ul className="check-list g-pick">
              {list.map((w) => {
                const key = globalKey(iid, w.key);
                const added = shown.has(key);
                return (
                  <li key={w.key} className="row gap">
                    <span className="grow">
                      {w.name} <span className="muted small">{WIDGET_LABEL[w.type] || w.type}</span>
                    </span>
                    <button type="button" className="btn" disabled={added || busy} onClick={() => pick(key, {})}>
                      {added ? 'Tillagd' : 'Lägg till'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}
