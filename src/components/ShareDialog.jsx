import { useEffect, useState } from 'react';
import { Modal, Field, errText } from './Modal.jsx';
import { QrCode, qrPng } from './QrCode.jsx';
import { config } from '../api/config.js';
import { serverId } from '../api/lynx.js';
import { CONTROL_TYPES, SHARE_DURATIONS, SHARE_LEVELS, dateText, newProfileId, profilesOf, shareLink, validEmailTemplate } from '../lib/share.js';
import { canShare, createShare, listShares, removeShare, renewShare } from '../lib/shareFlow.js';

const levelLabel = (id) => SHARE_LEVELS.find(([l]) => l === id)?.[1] || id;

/**
 * Sharing the dashboard: shares (an IoT Open user per share, with a link and QR code) and the profiles they use
 * (pages and what may be controlled). Profiles are in the layout file; shares are users in IoT Open.
 */
export function ShareDialog({ me, inst, layout, pages, widgets, editLayout, onClose }) {
  const [tab, setTab] = useState(profilesOf(layout).length ? 'shares' : 'profiles');
  return (
    <Modal title="Dela dashboarden" onClose={onClose}>
      <div className="seg small share-tabs" role="tablist">
        {[
          ['shares', 'Delningar'],
          ['profiles', 'Profiler'],
        ].map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'shares' ? (
        <Shares me={me} inst={inst} profiles={profilesOf(layout)} onProfiles={() => setTab('profiles')} />
      ) : (
        <Profiles layout={layout} pages={pages} widgets={widgets} editLayout={editLayout} />
      )}
    </Modal>
  );
}

// ---- shares -----------------------------------------------------------------------------------------------------

function Shares({ me, inst, profiles, onProfiles }) {
  const template = config.shareEmail || '';
  const enabled = validEmailTemplate(template);
  const [allowed, setAllowed] = useState(null); // { ok, reason }
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { name, link }
  const [form, setForm] = useState({ name: '', profile: profiles[0]?.id || '', level: 'view', duration: '7d' });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const reload = () =>
    listShares(inst.id)
      .then(setList)
      .catch((e) => setError(`Kunde inte läsa delningarna: ${errText(e)}`));
  useEffect(() => {
    if (!enabled) return;
    canShare(me).then((a) => {
      setAllowed(a);
      if (a.ok) reload();
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const linkFor = (token) => shareLink(window.location.href, inst.id, token, serverId());

  const create = async () => {
    setError('');
    if (!form.name.trim()) return setError('Ge delningen ett namn, t.ex. Barnen eller Gäst Anna.');
    if (!form.profile) return setError('Välj en profil.');
    setBusy(true);
    try {
      const { share, token } = await createShare({ me, inst, emailTemplate: template, ...form, name: form.name.trim() });
      setResult({ name: share.name, link: linkFor(token) });
      set({ name: '' });
      reload();
    } catch (e) {
      setError(`Delningen skapades inte: ${errText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const renew = async ({ user, share }) => {
    if (!window.confirm(`Skapa en ny länk för "${share.name}"? Den gamla länken och QR-koden slutar fungera.`)) return;
    setError('');
    try {
      setResult({ name: share.name, link: linkFor(await renewShare(user, share)) });
    } catch (e) {
      setError(`Ingen ny länk: ${errText(e)}`);
    }
  };
  const remove = async ({ user, share }) => {
    if (!window.confirm(`Ta bort delningen "${share.name}"? Länken slutar fungera direkt.`)) return;
    setError('');
    try {
      await removeShare(inst.id, user.id);
      setResult(null);
      reload();
    } catch (e) {
      setError(`Delningen togs inte bort: ${errText(e)}`);
    }
  };

  if (!enabled)
    return (
      <div className="info-box">
        Delning är avstängd på den här servern. Den slås på med miljövariabeln <code>SHARE_EMAIL</code>, en adressmall som <code>dashboard+{'{id}'}@example.com</code> för de
        användare som delningarna skapar i IoT Open.
      </div>
    );
  if (!allowed) return <p className="muted">Kontrollerar behörighet…</p>;
  if (!allowed.ok) return <div className="warn-box">{allowed.reason}</div>;

  const profileName = (id) => profiles.find((p) => p.id === id)?.name || <span className="crit-text">profilen finns inte</span>;
  return (
    <div className="share">
      {result && <ShareResult {...result} onClose={() => setResult(null)} />}
      {error && <div className="error-box">{error}</div>}

      <h3>Ny delning</h3>
      {!profiles.length ? (
        <div className="info-box">
          Skapa först en profil som säger vilka sidor delningen ser och vad den får styra.{' '}
          <button type="button" className="btn small" onClick={onProfiles}>
            Till profilerna
          </button>
        </div>
      ) : (
        <>
          <div className="row gap wrap">
            <Field label="Namn">
              <input value={form.name} maxLength={40} placeholder="T.ex. Barnen" onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field label="Profil">
              <select value={form.profile} onChange={(e) => set({ profile: e.target.value })}>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Choice label="Behörighet" value={form.level} options={SHARE_LEVELS.map(([id, label]) => [id, label])} onChange={(level) => set({ level })} />
          <p className="small muted">{SHARE_LEVELS.find(([id]) => id === form.level)?.[2]}</p>
          <Choice label="Giltig i" value={form.duration} options={SHARE_DURATIONS.map(([id, label]) => [id, label])} onChange={(duration) => set({ duration })} />
          <button type="button" className="btn primary" onClick={create} disabled={busy}>
            {busy ? 'Skapar…' : 'Skapa delning'}
          </button>
        </>
      )}

      <h3>Delningar</h3>
      {!list ? (
        <p className="muted">Läser…</p>
      ) : !list.length ? (
        <p className="muted small">Inga delningar ännu.</p>
      ) : (
        <ul className="share-list">
          {list.map((x) => (
            <li key={x.user.id}>
              <div className="grow">
                <strong>{x.share.name}</strong>
                <div className="small muted">
                  {profileName(x.share.profile)} · {levelLabel(x.share.level)} · skapad {dateText(x.share.created)} · {x.user.expire_at ? `gäller till ${dateText(x.user.expire_at)}` : 'tills vidare'}
                  {x.user.expire_at && x.user.expire_at < Date.now() / 1000 ? <span className="crit-text"> · har gått ut</span> : null}
                </div>
              </div>
              <button type="button" className="btn small" onClick={() => renew(x)}>
                Ny länk
              </button>
              <button type="button" className="btn small danger" onClick={() => remove(x)}>
                Ta bort
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="small muted">
        Varje delning är en egen användare i IoT Open med rollen user, kopplad bara till den här installationen. Ta bort stänger den direkt. Länken visas bara när den skapas: tappas den bort
        gör du en ny.
      </p>
    </div>
  );
}

function Choice({ label, value, options, onChange }) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="seg small">
        {options.map(([id, text]) => (
          <button key={id} type="button" aria-pressed={value === id} className={value === id ? 'on' : ''} onClick={() => onChange(id)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function ShareResult({ name, link, onClose }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  const download = async () => {
    const blob = await qrPng(link);
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `dashboard-${name.toLowerCase().replace(/[^a-z0-9åäö]+/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="share-result">
      <QrCode text={link} label={`QR-kod för ${name}`} />
      <div className="grow">
        <h3>{name}</h3>
        <p className="small">Skanna koden med mobilen eller skicka länken. Enheten som öppnar den förblir inloggad tills delningen tas bort, går ut eller någon loggar ut.</p>
        <input className="share-link" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Länk" />
        <div className="row gap wrap">
          <button type="button" className="btn" onClick={copy}>
            {copied ? 'Kopierad' : 'Kopiera länk'}
          </button>
          <button type="button" className="btn" onClick={download}>
            Ladda ner QR-kod
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Klar
          </button>
        </div>
        <div className="warn-box small">Den som har länken eller en bild av koden kommer in. Länken visas bara nu.</div>
      </div>
    </div>
  );
}

// ---- profiles ---------------------------------------------------------------------------------------------------

function Profiles({ layout, pages, widgets, editLayout }) {
  const profiles = profilesOf(layout);
  const [editId, setEditId] = useState(profiles[0]?.id ?? null); // null = new
  const [savedId, setSavedId] = useState(null); // the profile just saved (the form is new after creating one)
  const current = profiles.find((p) => p.id === editId);
  return (
    <div className="profiles">
      <p className="small muted">
        En profil väljer vilka sidor en delning ser och vilka reglage den får använda. Profilerna sparas i layoutfilen. Med behörigheten Titta går inget att styra, oavsett profil.
      </p>
      <div className="seg small" role="tablist" aria-label="Profiler">
        {profiles.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={p.id === editId} className={p.id === editId ? 'on' : ''} onClick={() => (setEditId(p.id), setSavedId(null))}>
            {p.name}
          </button>
        ))}
        <button type="button" role="tab" aria-selected={editId === null} className={editId === null ? 'on' : ''} onClick={() => (setEditId(null), setSavedId(null))}>
          + Ny profil
        </button>
      </div>
      <ProfileForm
        key={editId ?? 'new'}
        profile={current}
        pages={pages}
        widgets={widgets}
        saved={savedId !== null && savedId === editId}
        onChange={() => setSavedId(null)}
        onSave={async (values) => {
          const id = current?.id || newProfileId(profiles, values.name);
          await editLayout((lay) => {
            const list = profilesOf(lay);
            const next = { id, ...values };
            return { ...lay, profiles: list.some((p) => p.id === id) ? list.map((p) => (p.id === id ? next : p)) : [...list, next] };
          });
          setEditId(id);
          setSavedId(id);
        }}
        onRemove={
          current &&
          (async () => {
            if (!window.confirm(`Ta bort profilen "${current.name}"? Delningar som använder den ser då bara första sidan och kan inte styra något.`)) return;
            await editLayout((lay) => ({ ...lay, profiles: profilesOf(lay).filter((p) => p.id !== current.id) }));
            setEditId(null);
          })
        }
      />
    </div>
  );
}

function ProfileForm({ profile, pages, widgets, saved, onChange, onSave, onRemove }) {
  const [name, setName] = useState(profile?.name || '');
  const [chosen, setChosen] = useState(() => new Set(profile?.pages || []));
  const [control, setControl] = useState(profile?.control || 'none');
  const [controls, setControls] = useState(() => new Set(profile?.controls || []));
  const [error, setError] = useState('');
  const setSaved = () => onChange();
  const shownPages = chosen.size ? pages.filter((p) => chosen.has(p.id)) : pages;
  const pageTitle = (id) => pages.find((p) => p.id === id)?.title || '';
  const controllable = widgets.filter((w) => CONTROL_TYPES.has(w.type) && shownPages.some((p) => p.id === w.page));
  const toggle = (set, setter, id) => {
    const next = new Set(set);
    next.has(id) ? next.delete(id) : next.add(id);
    setter(next);
    setSaved(false);
  };
  const save = async () => {
    setError('');
    if (!name.trim()) return setError('Ge profilen ett namn.');
    try {
      await onSave({
        name: name.trim(),
        pages: pages.filter((p) => chosen.has(p.id)).map((p) => p.id),
        control,
        controls: control === 'some' ? controllable.filter((w) => controls.has(w.key)).map((w) => w.key) : [],
      });
    } catch (e) {
      setError(`Profilen sparades inte: ${errText(e)}`);
    }
  };
  return (
    <div className="profile-form">
      <Field label="Namn">
        <input value={name} maxLength={40} placeholder="T.ex. Barn eller Gäst" onChange={(e) => (setName(e.target.value), setSaved(false))} />
      </Field>
      <div className="field" role="group" aria-label="Sidor">
        <span>Sidor</span>
        {pages.length > 1 ? (
          <ul className="check-list">
            {pages.map((p) => (
              <li key={p.id}>
                <label className="check">
                  <input type="checkbox" checked={chosen.has(p.id)} onChange={() => toggle(chosen, setChosen, p.id)} />
                  <span>{p.title}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <span className="small muted">Dashboarden har en sida.</span>
        )}
        {pages.length > 1 && <span className="small muted">{chosen.size ? `${chosen.size} av ${pages.length} sidor.` : 'Ingen vald = alla sidor.'}</span>}
      </div>
      <Choice
        label="Styrning (med behörigheten Styra)"
        value={control}
        options={[
          ['none', 'Inget'],
          ['some', 'Valda reglage'],
          ['all', 'Allt på sidorna'],
        ]}
        onChange={(v) => (setControl(v), setSaved(false))}
      />
      {control === 'some' &&
        (controllable.length ? (
          <ul className="check-list">
            {controllable.map((w) => (
              <li key={w.key}>
                <label className="check">
                  <input type="checkbox" checked={controls.has(w.key)} onChange={() => toggle(controls, setControls, w.key)} />
                  <span>
                    {w.name} <span className="small muted">· {pageTitle(w.page)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">Det finns inga reglage (strömbrytare, knappar, termostater …) på de valda sidorna.</p>
        ))}
      {error && <div className="error-box">{error}</div>}
      <div className="row gap">
        <button type="button" className="btn primary" onClick={save}>
          {profile ? 'Spara profilen' : 'Skapa profilen'}
        </button>
        {saved && <span className="small muted">Sparad</span>}
        <span className="grow" />
        {onRemove && (
          <button type="button" className="btn danger" onClick={onRemove}>
            Ta bort
          </button>
        )}
      </div>
    </div>
  );
}
