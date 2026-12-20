import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.jsx';
import { Icon } from '../components/icons.jsx';
import { useEdgePresence } from '../lib/edgePresence.js';
import { EDGE_FILTERS, DASH_FILTERS, SORTS, filterInstallations, filterCounts, dashTitle, matches, toggleFavourite, pick } from '../lib/instList.js';
import { loadPrefs, savePrefs } from '../lib/instPrefs.js';
import { isGlobal } from '../lib/global.js';

/** Online / Offline for an installation with an edge client, as App Management shows it; nothing without one. */
function EdgeBadge({ state }) {
  if (state !== 'online' && state !== 'offline') return null;
  const on = state === 'online';
  return (
    <span className={`edge-state ${on ? 'ok' : 'crit'}`} title={on ? 'Edge clienten har kontakt med IoT Open' : 'Edge clienten har inte kontakt med IoT Open'}>
      <span className="dot" /> {on ? 'Online' : 'Offline'}
    </span>
  );
}

/** One installation: a link to its dashboard, its edge client's state and a star for the favourites. */
function Card({ inst, state, fav, onFav }) {
  const title = dashTitle(inst);
  const name = inst.name || `Installation ${inst.id}`;
  return (
    <div className="inst-wrap">
      <a className="inst" href={`#/i/${inst.id}`}>
        <Icon name="home" />
        <span className="grow">
          <strong>{name}</strong>
          {title && title !== name && <span className="inst-title small">{title}</span>}
          <span className="muted small">
            id {inst.id} · client_id {inst.client_id}
          </span>
        </span>
        <EdgeBadge state={state} />
      </a>
      <button type="button" className={`inst-fav${fav ? ' on' : ''}`} aria-pressed={fav} aria-label={fav ? `Ta bort ${name} från favoriter` : `Lägg till ${name} i favoriter`} title={fav ? 'Ta bort från favoriter' : 'Favorit'} onClick={() => onFav(inst.id)}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
        </svg>
      </button>
    </div>
  );
}

/** A group of buttons with the number each would show. */
function Chips({ label, options, value, counts, onChange }) {
  return (
    <span className="range-pick inst-chips" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" className={value === id ? 'on' : ''} aria-pressed={value === id} onClick={() => onChange(id)}>
          {text} <span className="inst-count">{counts[id] ?? 0}</span>
        </button>
      ))}
    </span>
  );
}

export default function Installations() {
  const { installations: all } = useApp();
  // global dashboards (dashboard.global = 1) get their own section; the filters are about the others
  const globals = all.filter((i) => isGlobal(i.meta));
  const installations = all.filter((i) => !isGlobal(i.meta));
  const presence = useEdgePresence(installations);
  const [prefs, setPrefs] = useState(loadPrefs);
  useEffect(() => savePrefs(prefs), [prefs]);
  const set = (k) => (v) => setPrefs((p) => ({ ...p, [k]: v }));

  // the dashboard filter needs the installations' metadata, which not every account gets
  const metaKnown = installations.some((i) => i.meta);
  const opts = { q: prefs.q, edge: prefs.edge, dash: metaKnown ? prefs.dash : 'all', sort: prefs.sort };
  const shown = filterInstallations(installations, opts, presence);
  const counts = filterCounts(installations, opts, presence);
  const filtered = !!prefs.q.trim() || opts.edge !== 'all' || opts.dash !== 'all';
  const favs = new Set(prefs.favs);
  const onFav = (id) => setPrefs((p) => ({ ...p, favs: toggleFavourite(p.favs, id) }));
  const favList = filtered ? [] : filterInstallations(pick(installations, prefs.favs), { sort: prefs.sort }, presence);
  const recent = filtered ? [] : pick(installations, prefs.recent).filter((i) => !favs.has(i.id));
  const many = installations.length > 1;
  const card = (i) => <Card key={i.id} inst={i} state={presence[i.client_id]} fav={favs.has(i.id)} onFav={onFav} />;
  const globalShown = globals.filter((i) => matches(i, prefs.q));

  return (
    <div className="page">
      <div className="page-head">
        <h1>Installationer</h1>
        {(all.length > 6 || prefs.q) && <input className="search" type="search" placeholder="Sök namn, titel eller id…" aria-label="Sök installation" value={prefs.q} onChange={(e) => set('q')(e.target.value)} />}
      </div>
      {!all.length && <p className="muted">Ditt konto har inga installationer i IoT Open.</p>}
      {globalShown.length > 0 && (
        <section className="inst-section">
          <h2>Globala dashboards</h2>
          <div className="inst-list">
            {globalShown.map((i) => (
              <a key={i.id} className="inst inst-global" href={`#/i/${i.id}`}>
                <Icon name="chart" />
                <span className="grow">
                  <strong>{dashTitle(i) || i.name || `Installation ${i.id}`}</strong>
                  <span className="muted small">Visar flera installationer · id {i.id}</span>
                </span>
              </a>
            ))}
          </div>
        </section>
      )}
      {many && (
        <div className="inst-tools">
          <Chips label="Edge-klient" options={EDGE_FILTERS} value={opts.edge} counts={counts.edge} onChange={set('edge')} />
          {metaKnown && <Chips label="Dashboard" options={DASH_FILTERS} value={opts.dash} counts={counts.dash} onChange={set('dash')} />}
          <label className="inst-sort small">
            Sortera{' '}
            <select value={prefs.sort} onChange={(e) => set('sort')(e.target.value)}>
              {SORTS.map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {favList.length > 0 && (
        <section className="inst-section">
          <h2>Favoriter</h2>
          <div className="inst-list">{favList.map(card)}</div>
        </section>
      )}
      {recent.length > 0 && (
        <section className="inst-section">
          <h2>Senast öppnade</h2>
          <div className="inst-list">{recent.map(card)}</div>
        </section>
      )}
      <section className="inst-section">
        {(favList.length > 0 || recent.length > 0 || globalShown.length > 0) && <h2>Alla installationer</h2>}
        {installations.length > 0 && !shown.length && <p className="muted">Inga installationer matchar sökningen och filtren.</p>}
        <div className="inst-list">{shown.map(card)}</div>
      </section>
    </div>
  );
}
