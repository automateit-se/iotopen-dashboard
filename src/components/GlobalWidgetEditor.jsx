import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { Icon, ICON_NAMES } from './icons.jsx';
import { ColorPicker } from './ColorPicker.jsx';
import { lynx } from '../api/lynx.js';
import { WIDTH_OPTIONS, heightOptions, fnName, devName } from '../lib/dashboard.js';
import { CUSTOM_TYPES, MAX_SOURCES, customType, itemsOf, parseQuery, matchFunction } from '../lib/global.js';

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
  const [scope, setScope] = useState('one'); // where the picker searches: 'one' installation, 'sources' or 'all'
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
  const unpick = (id, fid) => setItems((cur) => cur.filter((x) => !(x.iid === id && x.fid === fid)));
  const removeMany = (list) => setItems((cur) => cur.filter((x) => !list.some((y) => y.iid === x.iid && y.fid === x.fid)));
  const setLabel = (i, v) => setItems((cur) => cur.map((x, n) => (n === i ? { ...x, label: v } : x)));
  const move = (i, step) =>
    setItems((cur) => {
      const next = [...cur];
      const j = i + step;
      if (j < 0 || j >= next.length) return cur;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const addMany = (list) => setItems((cur) => [...cur, ...list.filter((x) => !cur.some((c) => c.iid === x.iid && c.fid === x.fid)).map((x) => ({ ...x, label: '' }))]);

  // the installations the picker searches in, at most MAX_SOURCES at a time
  const scopeAll = scope === 'one' ? [Number(iid)].filter(Boolean) : (scope === 'sources' ? sources : installations).map((i) => i.id);
  const searchIds = scopeAll.slice(0, MAX_SOURCES);
  const idsKey = searchIds.join(',');
  useEffect(() => {
    for (const id of searchIds) load(id).catch(() => {});
  }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const terms = parseQuery(q);
  const multi = scope !== 'one';
  /** Per installation: its matching functions per device, each with the metadata that matched. */
  const results = searchIds.map((id) => {
    const raw = rawOf(id);
    const err = cache.current.get(id)?.error;
    if (err) return { id, error: err };
    if (!raw) return { id, loading: true };
    const byDev = new Map();
    let count = 0;
    for (const f of (raw.functions || []).filter(hasTopic)) {
      const d = (raw.devices || []).find((x) => String(x.id) === String(f.meta?.device_id)) || null;
      const m = matchFunction(f, d, terms, { fn: fnName(f), dev: d ? devName(d) : '' });
      if (!m.ok) continue;
      const k = d ? d.id : 0;
      if (!byDev.has(k)) byDev.set(k, { dev: d, fns: [] });
      byDev.get(k).fns.push({ f, hits: m.hits });
      count += 1;
    }
    const groups = [...byDev.values()];
    for (const g of groups) g.fns.sort((x, y) => fnName(x.f).localeCompare(fnName(y.f), 'sv'));
    groups.sort((x, y) => (x.dev ? devName(x.dev) : '\uffff').localeCompare(y.dev ? devName(y.dev) : '\uffff', 'sv'));
    return { id, groups, count };
  });
  const showList = !multi || terms.length > 0;
  const allHits = showList ? results.flatMap((r) => (r.groups || []).flatMap((g) => g.fns.map(({ f }) => ({ iid: r.id, fid: Number(f.id) })))) : [];
  const newHits = allHits.filter((x) => !has(x.iid, x.fid));
  const loadingCount = results.filter((r) => r.loading).length;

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
      <div className="field">
        <span>Typ</span>
        <div className="seg">
          {CUSTOM_TYPES.map((x) => (
            <button key={x.id} type="button" className={type === x.id ? 'on' : ''} onClick={() => changeType(x.id)}>
              {x.label}
            </button>
          ))}
        </div>
        <small className="muted">{t.help}</small>
      </div>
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
                  {!t.single && <input value={it.label} onChange={(e) => setLabel(i, e.target.value)} placeholder={new Set(items.map((x) => x.iid)).size > 1 ? `${nameOf(it.iid)} · ${f ? fnName(f) : it.fid}` : f ? fnName(f) : String(it.fid)} aria-label="Namn i widgeten" />}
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
        <div className="field">
          <span>Sök i</span>
          <div className="seg">
            <button type="button" className={scope === 'one' ? 'on' : ''} onClick={() => setScope('one')}>
              En installation
            </button>
            {sources.length > 0 && (
              <button type="button" className={scope === 'sources' ? 'on' : ''} onClick={() => setScope('sources')}>
                Alla källor ({sources.length})
              </button>
            )}
            <button type="button" className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>
              Alla installationer ({installations.length})
            </button>
          </div>
        </div>
        <div className="row gap wrap">
          {!multi && (
            <Field label="Installation">
              <select value={iid} onChange={(e) => setIid(e.target.value)}>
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
          )}
          <Field label="Sök" help="Namn, typ, enhet eller metadata, t.ex. konferensrum. Exakt nyckel: room=kök, floor=plan3. Flera ord = alla måste stämma.">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={multi ? 'T.ex. konferensrum eller floor=plan3' : 'Funktion, typ, enhet eller metadata'} />
          </Field>
        </div>
        {scopeAll.length > MAX_SOURCES && <div className="warn-box small">Söker i de första {MAX_SOURCES} av {scopeAll.length} installationer.</div>}
        {multi && loadingCount > 0 && <p className="muted small">Hämtar enheter och funktioner från {loadingCount} {loadingCount === 1 ? 'installation' : 'installationer'}…</p>}
        {!showList ? (
          <p className="muted small">Skriv något att söka efter i {scope === 'sources' ? 'källorna' : 'alla installationer'}.</p>
        ) : (
          <>
            {!t.single && allHits.length > 1 && (
              <div className="row gap g-add-all">
                <span className="grow small muted">
                  {allHits.length} träffar{multi ? ` i ${results.filter((r) => r.count).length} installationer` : ''}
                </span>
                {newHits.length > 0 ? (
                  <button type="button" className="btn small" onClick={() => addMany(newHits)}>
                    Lägg till alla träffar ({newHits.length})
                  </button>
                ) : (
                  <button type="button" className="btn small" onClick={() => removeMany(allHits)}>
                    Ta bort alla träffar ({allHits.length})
                  </button>
                )}
              </div>
            )}
            <div className="g-tree">
              {results.map((r) => {
                if (!multi && r.error) return <div key={r.id} className="error-box">{r.error.status === 401 || r.error.status === 403 ? 'Ingen åtkomst till installationen.' : errText(r.error)}</div>;
                if (!multi && r.loading) return <p key={r.id} className="muted small">Hämtar enheter och funktioner…</p>;
                if (!multi && !r.count) return <p key={r.id} className="muted small">{q ? 'Inga funktioner matchar.' : 'Installationen har inga funktioner med topic_read.'}</p>;
                if (multi && !r.count) return null;
                const tree = r.groups.map((g) => (
                  <details key={g.dev?.id || 0} open={!!q || r.groups.length <= 3}>
                    <summary>
                      {g.dev ? devName(g.dev) : 'Utan enhet'} <span className="muted small">({g.fns.length})</span>
                    </summary>
                    <ul>
                      {g.fns.map(({ f, hits }) => {
                        const picked = has(r.id, Number(f.id));
                        return (
                          <li key={f.id} className="row gap">
                            <span className="grow">
                              {fnName(f)} <span className="muted small">{f.type}</span>
                              {hits.length > 0 && (
                                <span className="g-hits">
                                  {hits.map((x) => (
                                    <span key={x} className="g-hit small" title={x}>
                                      {x.length > 40 ? `${x.slice(0, 39)}…` : x}
                                    </span>
                                  ))}
                                </span>
                              )}
                            </span>
                            <button
                              type="button"
                              className={`btn small ${picked ? 'g-picked' : ''}`}
                              aria-pressed={picked}
                              title={picked ? 'Vald. Klicka för att ta bort den ur widgeten.' : undefined}
                              onClick={() => (picked ? unpick(r.id, Number(f.id)) : add(r.id, Number(f.id)))}>
                              {picked ? '✓ Vald' : t.single ? 'Välj' : 'Lägg till'}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                ));
                return multi ? (
                  <section key={r.id} className="g-tree-inst">
                    <h4>
                      {nameOf(r.id)} <span className="muted small">({r.count})</span>
                    </h4>
                    {tree}
                  </section>
                ) : (
                  <div key={r.id} className="g-tree-one">
                    {tree}
                  </div>
                );
              })}
              {multi && !loadingCount && !allHits.length && <p className="muted small">Inga funktioner matchar.</p>}
              {multi && results.some((r) => r.error) && <p className="muted small">Ingen åtkomst till {results.filter((r) => r.error).map((r) => nameOf(r.id)).join(', ')}.</p>}
            </div>
          </>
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
