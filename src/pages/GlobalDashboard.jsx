import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext.jsx';
import { useInstallation } from '../context/useInstallation.js';
import { WIDGET_COMPONENTS } from '../components/widgets/Widgets.jsx';
import { InstallationSettings } from '../components/InstallationSettings.jsx';
import { GlobalSources } from '../components/GlobalSources.jsx';
import { GlobalAdd } from '../components/GlobalAdd.jsx';
import { GlobalWidgetEditor } from '../components/GlobalWidgetEditor.jsx';
import { GlobalSize } from '../components/GlobalSize.jsx';
import { useMixedCtx, MissingNote, customWidget, componentFor, silentOf } from '../components/GlobalWidget.jsx';
import { errText } from '../components/Modal.jsx';
import { Icon } from '../components/icons.jsx';
import { worstStatus, staleOf, staleDevice, statusOf } from '../lib/status.js';
import { isBridgeStatus, sinceText, widgetEdgeStale } from '../lib/edge.js';
import { INST_META, applyTheme, isAdmin, widgetFunctions } from '../lib/dashboard.js';
import { rememberOpened } from '../lib/instPrefs.js';
import { copyName } from '../lib/widgetCopy.js';
import { OVERVIEW_KEY, MAX_SOURCES, isGlobal, globalOf, sourcesOf, globalEntries, neededSources, summaryOf, moveEntry, globalKey, customType, nextCustomKey } from '../lib/global.js';

function useColumns() {
  const calc = () => (window.innerWidth < 640 ? 2 : window.innerWidth < 1000 ? 4 : window.innerWidth < 1400 ? 6 : 8);
  const [cols, setCols] = useState(calc);
  useEffect(() => {
    const on = () => setCols(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return cols;
}

/** Loads one source installation (structure, values and live updates) and reports it to the page. */
function SourceLoader({ iid, onCtx }) {
  const ctx = useInstallation(iid);
  useEffect(() => onCtx(iid, ctx), [ctx.inst, ctx.raw, ctx.layout, ctx.widgets, ctx.tick, ctx.edge, ctx.liveState, ctx.error, ctx.loading, ctx.dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onCtx(iid, null), [iid]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Why a source cannot be shown: no access, or another error; null while it is fine or still loading. */
function sourceProblem(ctx) {
  if (!ctx?.error || ctx.raw) return null;
  const s = ctx.error.status;
  return s === 401 || s === 403 || s === 404 ? 'Ingen åtkomst' : errText(ctx.error);
}

const EDGE_TEXT = { online: 'Online', offline: 'Offline' };
const edgeState = (ctx) => (ctx?.edge?.up === true ? 'online' : ctx?.edge?.up === false ? 'offline' : 'none');

/** Installationsöversikt: one row per source with its edge client, warnings, criticals and silent functions. */
function Overview({ sources, ctxs }) {
  if (!sources.length) return <div className="muted small">Inga källor. Välj installationer eller grupper under Källor.</div>;
  return (
    <ul className="g-overview">
      {sources.map((s) => {
        const ctx = ctxs.get(s.id);
        const problem = sourceProblem(ctx);
        const sum = ctx?.raw ? summaryOf(ctx.raw.functions, (f) => statusOf(f, ctx.valueOf(f)?.value), (f) => staleOf(f, ctx.raw)) : null;
        const edge = edgeState(ctx);
        const title = String(s.meta?.[INST_META.title] || '').trim();
        return (
          <li key={s.id} className="g-row">
            <a href={`#/i/${s.id}`} className="g-name" title="Öppna installationens dashboard">
              <strong>{s.name || `Installation ${s.id}`}</strong>
              {title && title !== s.name && <span className="small muted">{title}</span>}
            </a>
            <span className="g-facts small">
              {problem ? (
                <span className="g-chip crit">{problem}</span>
              ) : !sum ? (
                <span className="muted">Hämtar…</span>
              ) : (
                <>
                  {EDGE_TEXT[edge] && <span className={`g-chip ${edge === 'online' ? 'ok' : 'crit'}`}>{EDGE_TEXT[edge]}</span>}
                  {sum.critical > 0 && <span className="g-chip crit" title="Funktioner med status Critical">{sum.critical} {sum.critical === 1 ? 'kritisk' : 'kritiska'}</span>}
                  {sum.warning > 0 && <span className="g-chip warn" title="Funktioner med status Warning">{sum.warning} {sum.warning === 1 ? 'varning' : 'varningar'}</span>}
                  {sum.silent > 0 && <span className="g-chip mute" title="Funktioner som inte har rapporterat inom förväntad tid (metric_monitor)">{sum.silent} {sum.silent === 1 ? 'tyst' : 'tysta'}</span>}
                  {!sum.critical && !sum.warning && !sum.silent && <span className="g-chip ok">OK</span>}
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** A widget from another installation, as it looks on that installation's dashboard. */
function SourceTile({ entry, ctx, source, cols, editing, controls }) {
  const iid = entry.source.iid;
  const name = source?.name || ctx?.inst?.name || `Installation ${iid}`;
  const problem = !source ? 'Ingen åtkomst' : sourceProblem(ctx);
  const w0 = ctx?.widgets?.find((x) => x.key === entry.source.key) || null;
  const w = w0 ? { ...w0, layout: { ...w0.layout, w: entry.layout.w ?? w0.layout.w, h: entry.layout.h ?? w0.layout.h } } : null;
  const raw = ctx?.raw;
  let body;
  let st = null;
  let stale = null;
  if (problem) body = <div className="muted small">{problem === 'Ingen åtkomst' ? `Ingen åtkomst till ${name}.` : problem}</div>;
  else if (!raw) body = <div className="muted small">Hämtar…</div>;
  else if (!w) body = <div className="muted small">Widgeten finns inte längre på {name}s dashboard.</div>;
  else {
    const C = WIDGET_COMPONENTS[w.type];
    const silent = w.kind === 'function' ? staleOf(w.obj, raw) : w.kind === 'device' ? staleDevice(w.obj) : null;
    const edgeDown = ctx.liveState === 'live' && ctx.edge?.up === false;
    const offline = !silent && edgeDown && widgetEdgeStale(ctx.edge, widgetFunctions(w, raw).filter((f) => !isBridgeStatus(f)).map((f) => ctx.valueOf(f)))
      ? { text: `Edge clienten är offline sedan ${sinceText(ctx.edge)} - värdet kan vara gammalt`, offline: true }
      : null;
    stale = silent || offline;
    st = stale ? null : worstStatus(widgetFunctions(w, raw).filter((f) => !staleOf(f, raw)).map((f) => [f, ctx.valueOf(f)?.value]));
    body = C ? <C w={w} ctx={ctx} iid={iid} admin={false} viewOnly={false} /> : <div className="muted small">Okänd widgettyp "{w.type}".</div>;
  }
  const h = Number(w?.layout.h ?? entry.layout.h) || 1;
  const span = Number(w?.layout.w ?? entry.layout.w) || 2;
  return (
    <section
      className={`tile g-tile ${editing ? 'editing' : ''} ${st && st.level > 0 ? `status-${st.level}` : ''} ${stale ? 'stale' : ''} ${h < 1 ? 'half' : ''}`}
      style={{ gridColumn: `span ${Math.min(span, cols)}`, gridRow: `span ${Math.max(1, Math.round(h * 2))}`, '--tile-color': w?.color || undefined }}>
      <header>
        {w?.icon && <Icon name={w.icon} size={18} className="tile-icon" />}
        <h3 title={w ? `${w.name} - ${name}` : name}>
          {w ? w.name : entry.source.key}
          <span className="g-source">{name}</span>
        </h3>
        {stale && (
          <span className="stale-badge" title={stale.offline ? stale.text : `metric_monitor: ${stale.text}`}>
            {stale.offline ? 'Offline' : 'Tyst'}
          </span>
        )}
        {st && <span className={`status-badge s${st.level}`}>{st.text}</span>}
        {editing && controls}
      </header>
      <div className="tile-body">{body}</div>
    </section>
  );
}

/** A global widget of its own: functions from one or more installations, shown by the ordinary widget components. */
function CustomTile({ entry, ctxs, version, state, nameOf, cols, editing, controls }) {
  const t = customType(entry.layout.type);
  const { ctx, fns, missing } = useMixedCtx(entry.items, ctxs, version, { state, nameOf });
  const w = customWidget(entry, fns, t);
  const C = componentFor(w.type);
  const loading = missing.some((m) => m.reason === 'loading');
  const stale = fns.length ? silentOf(w, ctx.raw) : null;
  const st = stale ? null : worstStatus(fns.filter((f) => !staleOf(f, ctx.raw)).map((f) => [f, ctx.valueOf(f)?.value]));
  const h = Number(w.layout.h) || 1;
  const span = Number(w.layout.w) || 2;
  // one installation: its name under the title (the rows then leave it out)
  const insts = [...new Set(entry.items.map((i) => i.iid))];
  const where = insts.length === 1 ? nameOf(insts[0]) : '';
  let body;
  if (!entry.items.length) body = <div className="muted small">Inga funktioner valda. Ändra widgeten i redigeringsläget.</div>;
  else if (!fns.length) body = <div className="muted small">{loading ? 'Hämtar…' : <MissingNote missing={missing} nameOf={nameOf} />}</div>;
  else
    body = (
      <>
        {C ? <C w={w} ctx={ctx} iid={fns[0].__iid} admin={false} viewOnly /> : <div className="muted small">Okänd widgettyp "{w.type}".</div>}
        {!t.single && <MissingNote missing={missing} nameOf={nameOf} />}
      </>
    );
  return (
    <section
      className={`tile g-tile ${editing ? 'editing' : ''} ${st && st.level > 0 ? `status-${st.level}` : ''} ${stale ? 'stale' : ''} ${h < 1 ? 'half' : ''}`}
      style={{ gridColumn: `span ${Math.min(span, cols)}`, gridRow: `span ${Math.max(1, Math.round(h * 2))}`, '--tile-color': w.color || undefined }}>
      <header>
        {w.icon && <Icon name={w.icon} size={18} className="tile-icon" />}
        <h3 title={where ? `${w.name} - ${where}` : w.name}>
          {w.name}
          {where && <span className="g-source">{where}</span>}
        </h3>
        {stale && (
          <span className="stale-badge" title={`metric_monitor: ${stale.text}`}>
            Tyst
          </span>
        )}
        {st && <span className={`status-badge s${st.level}`}>{st.text}</span>}
        {editing && controls}
      </header>
      <div className={`tile-body ${w.type === 'compare' ? 'g-scroll' : ''}`}>{body}</div>
    </section>
  );
}

/**
 * A global dashboard: widgets from other installations of the same IoT Open instance, and an overview of them. Its
 * own installation (dashboard.global = 1) holds the layout, the title, the colours and the administrators.
 */
export default function GlobalDashboard({ iid, onMode }) {
  useEffect(() => rememberOpened(iid), [iid]);
  const { user, installations, setBrandLogo } = useApp();
  const holder = useInstallation(iid);
  const { inst, layout, updateLayout, layoutStatus, reloadLayout, logo, reloadLogo, error, loading, reload } = holder;
  const cols = useColumns();
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState(null); // 'sources' | 'add' | 'settings'
  const [saveError, setSaveError] = useState('');

  // the installation stopped being a global dashboard (or never was): the ordinary dashboard
  useEffect(() => {
    if (inst && !isGlobal(inst.meta)) onMode?.(false);
  }, [inst, onMode]);
  useEffect(() => (inst ? applyTheme(inst) : undefined), [inst?.meta]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setBrandLogo(logo);
    return () => setBrandLogo(null);
  }, [logo, setBrandLogo]);

  // the sources' live data, reported by their loaders
  const store = useRef(new Map());
  const [version, setVersion] = useState(0);
  const onCtx = useCallback((id, ctx) => {
    if (ctx) store.current.set(id, ctx);
    else store.current.delete(id);
    setVersion((v) => v + 1);
  }, []);

  const admin = inst && user ? isAdmin(user, inst) : false;
  const settings = globalOf(layout);
  const { list: sources, missing } = sourcesOf(installations, settings, iid);
  const entries = globalEntries(layout);
  const needed = neededSources(entries, sources);
  const byId = new Map(installations.map((i) => [i.id, i]));
  const title = String(inst?.meta?.[INST_META.title] || '').trim() || inst?.name || 'Global dashboard';
  // what a global widget of its own may pick from: every installation the viewer sees, except global dashboards
  const pickable = installations.filter((i) => i.id !== Number(iid) && !isGlobal(i.meta)).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'sv'));
  const nameOf = (id) => byId.get(id)?.name || store.current.get(id)?.inst?.name || `Installation ${id}`;
  /** 'ok', 'loading' or 'access' for an installation a widget of its own reads from. */
  const stateOf = (id) => {
    if (!byId.has(id)) return 'access';
    const c = store.current.get(id);
    if (c?.raw) return 'ok';
    if (c?.error) return 'access';
    return needed.ids.includes(id) ? 'loading' : 'access';
  };

  const edit = async (fn) => {
    setSaveError('');
    try {
      await updateLayout(fn);
    } catch (e) {
      setSaveError(`Kunde inte spara layouten: ${errText(e)}`);
    }
  };
  const setOrders = (orders) => edit((cur) => ({ ...cur, widgets: Object.fromEntries(Object.entries(cur.widgets || {}).map(([k, v]) => [k, orders[k] === undefined ? v : { ...v, order: orders[k] }])) }));
  const remove = (key) =>
    edit((cur) => {
      const widgets = { ...(cur.widgets || {}) };
      delete widgets[key];
      return { ...cur, widgets };
    });
  // size of the overview or of a copied widget (empty = the source's or the default)
  const setSize = (key, { w, h }) =>
    updateLayout((cur) => {
      const next = { ...(cur.widgets?.[key] || {}), w, h };
      if (w === undefined) delete next.w;
      if (h === undefined) delete next.h;
      return { ...cur, widgets: { ...cur.widgets, [key]: next } };
    });
  const add = (key, l) =>
    edit((cur) => {
      const max = Math.max(-1, ...Object.values(cur.widgets || {}).map((v) => Number(v?.order) || 0));
      return { ...cur, widgets: { ...(cur.widgets || {}), [key]: { order: max + 1, ...l } } };
    });
  const saveSources = (next) => edit((cur) => ({ ...cur, global: next }));
  // a widget of its own: a new key, or the same one with its order kept
  const saveCustom = (key, l) =>
    updateLayout((cur) => {
      const widgets = { ...(cur.widgets || {}) };
      const k = key || nextCustomKey(widgets);
      const max = Math.max(-1, ...Object.values(widgets).map((v) => Number(v?.order) || 0));
      widgets[k] = { ...l, order: widgets[k]?.order ?? max + 1 };
      return { ...cur, widgets };
    });

  // a copy of a widget of its own, right after it, then its editor
  const copyCustom = async (e) => {
    setSaveError('');
    try {
      let made = null;
      await updateLayout((cur) => {
        const widgets = { ...(cur.widgets || {}) };
        const key = nextCustomKey(widgets);
        const taken = Object.values(widgets).map((v) => String(v?.name || ''));
        const order = Number(e.layout.order) || 0;
        // everything after the original moves one step
        for (const [k, v] of Object.entries(widgets)) if (v && (Number(v.order) || 0) > order) widgets[k] = { ...v, order: (Number(v.order) || 0) + 1 };
        made = { key, layout: { ...e.layout, name: copyName(e.layout.name || customType(e.layout.type).label, taken), order: order + 1 } };
        widgets[key] = made.layout;
        return { ...cur, widgets };
      });
      if (made) setDialog({ edit: { ...made, items: e.items, source: null } });
    } catch (err) {
      setSaveError(`Kunde inte kopiera widgeten: ${errText(err)}`);
    }
  };

  const controls = (e) => {
    const i = entries.findIndex((x) => x.key === e.key);
    return (
      <span className="g-controls">
        <button type="button" className="icon-btn" disabled={i === 0} onClick={() => setOrders(moveEntry(entries, e.key, -1))} aria-label="Flytta tidigare" title="Flytta tidigare">
          <Icon name="back" size={16} />
        </button>
        <button type="button" className="icon-btn g-next" disabled={i === entries.length - 1} onClick={() => setOrders(moveEntry(entries, e.key, 1))} aria-label="Flytta senare" title="Flytta senare">
          <Icon name="back" size={16} />
        </button>
        <button type="button" className="icon-btn" onClick={() => remove(e.key)} aria-label="Ta bort" title="Ta bort från den globala dashboarden">
          <Icon name="close" size={16} />
        </button>
        {e.items && (
          <button type="button" className="icon-btn" onClick={() => copyCustom(e)} aria-label={`Kopiera ${e.layout.name || 'widgeten'}`} title="Kopiera">
            <Icon name="copy" size={16} />
          </button>
        )}
        <button type="button" className="icon-btn" onClick={() => setDialog(e.items ? { edit: e } : { size: e })} aria-label="Redigera" title={e.items ? 'Redigera' : 'Storlek'}>
          <Icon name="settings" size={16} />
        </button>
      </span>
    );
  };

  if (error && !inst) return <div className="page"><div className="error-box">Kunde inte läsa installationen: {errText(error)}</div></div>;

  return (
    <div className="page g-page">
      {needed.ids.map((id) => (
        <SourceLoader key={id} iid={id} onCtx={onCtx} />
      ))}
      <div className="page-head">
        <div>
          <a href="#/" className="back-link small">
            ← Installationer
          </a>
          <h1>{title}</h1>
          <span className="muted small">
            Global dashboard · {sources.length} {sources.length === 1 ? 'källa' : 'källor'}
            {settings.groups.length > 0 && ` · grupper: ${settings.groups.join(', ')}`}
          </span>
        </div>
        {admin && (
          <div className="row gap">
            {editing && (
              <>
                <button type="button" className="btn" onClick={() => setDialog('settings')}>
                  Inställningar
                </button>
                <button type="button" className="btn" onClick={() => setDialog('sources')} disabled={!layoutStatus.loaded}>
                  Källor
                </button>
                <button type="button" className="btn" onClick={() => setDialog('add')} disabled={!layoutStatus.loaded}>
                  <Icon name="plus" size={16} /> Lägg till widget
                </button>
              </>
            )}
            <button type="button" className={`btn ${editing ? 'primary' : ''}`} onClick={() => setEditing((x) => !x)}>
              {editing ? 'Klar' : 'Redigera'}
            </button>
          </div>
        )}
      </div>

      {layoutStatus.readError && (
        <div className="error-box row gap">
          <span className="grow">Layouten kunde inte läsas från IoT Open ({errText(layoutStatus.readError)}).</span>
          <button type="button" className="btn" onClick={reloadLayout}>
            Försök igen
          </button>
        </div>
      )}
      {saveError && <div className="error-box">{saveError}</div>}
      {missing.length > 0 && editing && <div className="warn-box">Du har inte åtkomst till {missing.length === 1 ? 'en vald installation' : `${missing.length} valda installationer`} (id {missing.join(', ')}). De visas inte.</div>}
      {needed.capped && <div className="warn-box">Fler än {MAX_SOURCES} installationer: bara de första {MAX_SOURCES} hämtas. Dela upp i flera globala dashboards eller använd färre källor.</div>}

      {loading && !inst ? (
        <p className="muted">Läser installationen…</p>
      ) : !entries.length ? (
        <div className="empty">
          <h2>Inga widgets ännu</h2>
          <p className="muted">
            En global dashboard visar widgets från andra installationer. Välj <strong>Källor</strong> (installationer, eller grupper med metadata <code>dashboard.group</code>) och lägg till en översikt eller kopior av källornas widgets, eller bygg egna widgets med funktioner från flera installationer.
          </p>
          {admin && layoutStatus.loaded && (
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setEditing(true);
                setDialog('add');
              }}>
              Lägg till widget
            </button>
          )}
        </div>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {entries.map((e) =>
            e.key === OVERVIEW_KEY ? (
              <section key={e.key} className={`tile g-tile ${editing ? 'editing' : ''}`} style={{ gridColumn: `span ${Math.min(Number(e.layout.w) || 8, cols)}`, gridRow: `span ${Math.max(1, Math.round((Number(e.layout.h) || 2) * 2))}` }}>
                <header>
                  <Icon name="home" size={18} className="tile-icon" />
                  <h3>{e.layout.label || 'Installationsöversikt'}</h3>
                  {editing && controls(e)}
                </header>
                <div className="tile-body g-scroll">
                  <Overview sources={sources.filter((s) => needed.ids.includes(s.id))} ctxs={store.current} />
                </div>
              </section>
            ) : e.items ? (
              <CustomTile key={e.key} entry={e} ctxs={store.current} version={version} state={stateOf} nameOf={nameOf} cols={cols} editing={editing} controls={controls(e)} />
            ) : (
              <SourceTile key={e.key} entry={e} ctx={store.current.get(e.source.iid)} source={byId.get(e.source.iid)} cols={cols} editing={editing} controls={controls(e)} />
            ),
          )}
        </div>
      )}

      {dialog === 'sources' && <GlobalSources installations={installations.filter((i) => i.id !== iid && !isGlobal(i.meta))} settings={settings} onClose={() => setDialog(null)} onSave={async (next) => (await saveSources(next), setDialog(null))} />}
      {dialog === 'add' && (
        <GlobalAdd
          sources={sources}
          ctxs={store.current}
          hasOverview={entries.some((e) => e.key === OVERVIEW_KEY)}
          shown={new Set(entries.map((e) => e.key))}
          onClose={() => setDialog(null)}
          onCustom={() => setDialog({ edit: null })}
          onAdd={async (key, l) => {
            await add(key, l);
            setDialog(null);
          }}
          globalKey={globalKey}
        />
      )}
      {dialog?.size && (
        <GlobalSize
          title={dialog.size.key === OVERVIEW_KEY ? 'Installationsöversikt' : 'Storlek'}
          layout={dialog.size.layout}
          sourceName={dialog.size.source ? nameOf(dialog.size.source.iid) : ''}
          sourceHref={dialog.size.source ? `#/i/${dialog.size.source.iid}` : ''}
          defaultText={dialog.size.source ? 'Som källan' : 'Standard'}
          onClose={() => setDialog(null)}
          onSave={async (size) => {
            await setSize(dialog.size.key, size);
            setDialog(null);
          }}
        />
      )}
      {dialog && typeof dialog === 'object' && 'edit' in dialog && (
        <GlobalWidgetEditor
          entry={dialog.edit}
          installations={pickable}
          sources={sources}
          ctxs={store.current}
          onClose={() => setDialog(null)}
          onRemove={
            dialog.edit &&
            (async () => {
              await remove(dialog.edit.key);
              setDialog(null);
            })
          }
          onSave={async (l) => {
            await saveCustom(dialog.edit?.key, l);
            setDialog(null);
          }}
        />
      )}
      {dialog === 'settings' && inst && (
        <InstallationSettings
          inst={inst}
          user={user}
          logo={logo}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null);
            await Promise.all([reload({ withLayout: false, quiet: true }), reloadLogo()]);
          }}
        />
      )}
    </div>
  );
}
