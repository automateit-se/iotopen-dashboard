import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { Icon, ICON_NAMES } from './icons.jsx';
import { ColorPicker } from './ColorPicker.jsx';
import { lynx } from '../api/lynx.js';
import { WIDTH_OPTIONS, heightOptions, fnName, devName } from '../lib/dashboard.js';
import { CUSTOM_TYPES, customType, itemsOf, sameNamed } from '../lib/global.js';

const hasTopic = (f) => !!String(f?.meta?.topic_read || '').trim();

/**
 * Builds or changes a global widget of its own: its kind, name and look, and its functions, picked per
 * installation, device and function. Only the global dashboard's layout file is written.
 * installations: those that can be picked from (not global dashboards), sources first.
 */
export function GlobalWidgetEditor({ entry, installations, sources, ctxs, onSave, onRemove, onClose }) {
  const l = entry?.layout || {};
  const [type, setType] = useState(l.type || 'multichart');
  const t = customType(type);
  const [name, setName] = useState(l.name || '');
  const [icon, setIcon] = useState(l.icon || '');
  const [color, setColor] = useState(l.color || '');
  const [w, setW] = useState(String(l.w ?? t.w));
  const [h, setH] = useState(String(l.h ?? t.h));
  const [hours, setHours] = useState(String(l.hours ?? 24));
  const [spark, setSpark] = useState(l.spark !== false);
  const [items, setItems] = useState(() => itemsOf(l));
  const [iid, setIid] = useState(() => String(itemsOf(l)[0]?.iid || sources[0]?.id || installations[0]?.id || ''));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // devices and functions per installation: from the page when it has them, else read once
  const cache = useRef(new Map());
  const [, setLoaded] = useState(0);
  const load = (id) => {
    const ctx = ctxs.get(id);
    if (ctx?.raw) return Promise.resolve(ctx.raw);
    if (!cache.current.has(id)) {
      const p = Promise.all([lynx.devices(id), lynx.functions(id)]).then(([devices, functions]) => ({ devices: devices || [], functions: functions || [] }));
      cache.current.set(id, p);
      p.then(
        (r) => (cache.current.set(id, r), setLoaded((n) => n + 1)),
        (e) => (cache.current.set(id, { error: e }), setLoaded((n) => n + 1)),
      );
    }
    const c = cache.current.get(id);
    return c instanceof Promise ? c : c.error ? Promise.reject(c.error) : Promise.resolve(c);
  };
  const rawOf = (id) => {
    const ctx = ctxs.get(id);
    if (ctx?.raw) return ctx.raw;
    const c = cache.current.get(id);
    return c && !(c instanceof Promise) ? c : null;
  };
  useEffect(() => {
    if (iid) load(Number(iid)).catch(() => {});
  }, [iid]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (id) => installations.find((i) => i.id === id)?.name || `Installation ${id}`;
  const fnOf = (it) => rawOf(it.iid)?.functions?.find((f) => Number(f.id) === it.fid) || null;
  const has = (id, fid) => items.some((x) => x.iid === id && x.fid === fid);

  const add = (id, fid) => {
    if (has(id, fid)) return;
    setItems((cur) => (t.single ? [{ iid: id, fid, label: '' }] : [...cur, { iid: id, fid, label: '' }]));
  };
  const removeItem = (i) => setItems((cur) => cur.filter((_, n) => n !== i));
  const setLabel = (i, v) => setItems((cur) => cur.map((x, n) => (n === i ? { ...x, label: v } : x)));
  const move = (i, step) =>
    setItems((cur) => {
      const next = [...cur];
      const j = i + step;
      if (j < 0 || j >= next.length) return cur;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  // the same function (by name) in every source
  const [sameBusy, setSameBusy] = useState(false);
  const addSame = async (fn) => {
    setSameBusy(true);
    setError('');
    const lists = await Promise.all(sources.map((s) => load(s.id).then((r) => ({ iid: s.id, functions: r.functions }), () => ({ iid: s.id, functions: [] }))));
    const found = sameNamed(fn, lists, fnName);
    setItems((cur) => [...cur, ...found.filter((x) => !cur.some((c) => c.iid === x.iid && c.fid === x.fid)).map((x) => ({ ...x, label: '' }))]);
    setSameBusy(false);
  };

  const pickRaw = iid ? rawOf(Number(iid)) : null;
  const pickErr = iid && cache.current.get(Number(iid))?.error;
  const groups = useMemo(() => {
    if (!pickRaw) return [];
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const match = (f, d) => {
      const text = `${fnName(f)} ${f.type || ''} ${d ? devName(d) : ''}`.toLowerCase();
      return words.every((x) => text.includes(x));
    };
    const fns = (pickRaw.functions || []).filter(hasTopic);
    const byDev = new Map();
    for (const f of fns) {
      const d = (pickRaw.devices || []).find((x) => String(x.id) === String(f.meta?.device_id)) || null;
      if (!match(f, d)) continue;
      const k = d ? d.id : 0;
      if (!byDev.has(k)) byDev.set(k, { dev: d, fns: [] });
      byDev.get(k).fns.push(f);
    }
    const list = [...byDev.values()];
    for (const g of list) g.fns.sort((a, b) => fnName(a).localeCompare(fnName(b), 'sv'));
    list.sort((a, b) => (a.dev ? devName(a.dev) : '\uffff').localeCompare(b.dev ? devName(b.dev) : '\uffff', 'sv'));
    return list;
  }, [pickRaw, q]);

  const changeType = (next) => {
    const nt = customType(next);
    setType(next);
    if (nt.single) setItems((cur) => cur.slice(0, 1));
    if (!entry) {
      setW(String(nt.w));
      setH(String(nt.h));
    }
  };

  const save = async () => {
    if (!items.length) return setError('Välj minst en funktion.');
    setBusy(true);
    setError('');
    try {
      await onSave({
        type,
        name: name.trim(),
        icon,
        color,
        w: Number(w),
        h: Number(h),
        hours: Number(hours) || 24,
        spark,
        items: items.map((x) => ({ iid: x.iid, fid: x.fid, ...(x.label.trim() ? { label: x.label.trim() } : {}) })),
      });
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  const srcIds = new Set(sources.map((s) => s.id));
  const others = installations.filter((i) => !srcIds.has(i.id));

  return (
    <Modal
      title={entry ? 'Ändra global widget' : 'Ny global widget'}
      onClose={onClose}
      footer={
        <>
          {entry && onRemove && (
            <button type="button" className="btn danger" onClick={onRemove} disabled={busy}>
              Ta bort widgeten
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
      }>
      <p className="muted small">Välj funktioner från en eller flera installationer. Widgeten sparas i den globala dashboardens layoutfil. Inget skrivs till installationerna eller funktionerna.</p>
      <Field label="Typ" help={t.help}>
        <div className="seg">
          {CUSTOM_TYPES.map((x) => (
            <button key={x.id} type="button" className={type === x.id ? 'on' : ''} onClick={() => changeType(x.id)}>
              {x.label}
            </button>
          ))}
        </div>
      </Field>
      <Field label="Namn" help={t.single ? 'Tomt = funktionens namn' : 'Tomt = typens namn'}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.single && items[0] && fnOf(items[0]) ? fnName(fnOf(items[0])) : t.label} />
      </Field>

      <div className="field">
        <span>{t.single ? 'Funktion' : `Funktioner (${items.length})`}</span>
        {!items.length ? (
          <small className="muted">Inga valda ännu. Välj nedan.</small>
        ) : (
          <ul className="g-items">
            {items.map((it, i) => {
              const f = fnOf(it);
              return (
                <li key={`${it.iid}:${it.fid}`}>
                  <span className="g-item-what small">
                    <strong>{nameOf(it.iid)}</strong> · {f ? fnName(f) : `funktion ${it.fid}`}
                  </span>
                  {!t.single && <input value={it.label} onChange={(e) => setLabel(i, e.target.value)} placeholder={`${nameOf(it.iid)} · ${f ? fnName(f) : it.fid}`} aria-label="Namn i widgeten" />}
                  {!t.single && (
                    <>
                      <button type="button" className="icon-btn g-up" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Flytta upp" title="Flytta upp">
                        <Icon name="back" size={14} />
                      </button>
                      <button type="button" className="icon-btn g-down" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Flytta ned" title="Flytta ned">
                        <Icon name="back" size={14} />
                      </button>
                    </>
                  )}
                  <button type="button" className="icon-btn" onClick={() => removeItem(i)} aria-label="Ta bort" title="Ta bort">
                    <Icon name="close" size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="g-picker">
        <div className="row gap wrap">
          <Field label="Installation">
            <select value={iid} onChange={(e) => (setIid(e.target.value), setQ(''))}>
              {sources.length > 0 && (
                <optgroup label="Källor">
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name || `Installation ${s.id}`}
                    </option>
                  ))}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label={sources.length ? 'Övriga installationer' : 'Installationer'}>
                  {others.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name || `Installation ${s.id}`}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </Field>
          <Field label="Sök">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Funktion, typ eller enhet" />
          </Field>
        </div>
        {pickErr ? (
          <div className="error-box">{pickErr.status === 401 || pickErr.status === 403 ? 'Ingen åtkomst till installationen.' : errText(pickErr)}</div>
        ) : !pickRaw ? (
          <p className="muted small">Hämtar enheter och funktioner…</p>
        ) : !groups.length ? (
          <p className="muted small">{q ? 'Inga funktioner matchar.' : 'Installationen har inga funktioner med topic_read.'}</p>
        ) : (
          <div className="g-tree">
            {groups.map((g) => (
              <details key={g.dev?.id || 0} open={!!q || groups.length <= 3}>
                <summary>
                  {g.dev ? devName(g.dev) : 'Utan enhet'} <span className="muted small">({g.fns.length})</span>
                </summary>
                <ul>
                  {g.fns.map((f) => {
                    const id = Number(iid);
                    const picked = has(id, Number(f.id));
                    return (
                      <li key={f.id} className="row gap">
                        <span className="grow">
                          {fnName(f)} <span className="muted small">{f.type}</span>
                        </span>
                        {!t.single && sources.length > 1 && (
                          <button type="button" className="btn small" disabled={sameBusy} onClick={() => addSame(f)} title="Lägg till funktionen med samma namn från alla källor">
                            Alla källor
                          </button>
                        )}
                        <button type="button" className="btn small" disabled={picked} onClick={() => add(id, Number(f.id))}>
                          {picked ? 'Vald' : t.single ? 'Välj' : 'Lägg till'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </details>
            ))}
          </div>
        )}
      </div>

      {(type === 'multichart' || type === 'compare' || (type === 'value' && spark)) && (
        <Field label="Timmar i grafen" help={type === 'multichart' ? 'Startfönstret. Tidsväljaren i widgeten ändrar det.' : 'Minigrafens tid.'}>
          <select value={hours} onChange={(e) => setHours(e.target.value)}>
            {[1, 6, 12, 24, 48, 168, 720].map((n) => (
              <option key={n} value={n}>
                {n < 48 ? `${n} h` : `${n / 24} d`}
              </option>
            ))}
          </select>
        </Field>
      )}
      {(type === 'value' || type === 'compare') && (
        <label className="check visible-check">
          <input type="checkbox" checked={spark} onChange={(e) => setSpark(e.target.checked)} />
          <span>Minigraf</span>
        </label>
      )}
      <Field label="Färg" help="Tomt = temats widgetfärg.">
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
            {WIDTH_OPTIONS.map(([n, lab]) => (
              <option key={n} value={n}>
                {lab}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Höjd (rader)">
          <select value={h} onChange={(e) => setH(e.target.value)}>
            {heightOptions(type).map(([n, lab]) => (
              <option key={n} value={n}>
                {lab}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {error && <div className="error-box">{error}</div>}
    </Modal>
  );
}
