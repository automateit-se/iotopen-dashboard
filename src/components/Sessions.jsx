import { useEffect, useState } from 'react';
import { Modal, errText } from './Modal.jsx';
import { lynx } from '../api/lynx.js';
import { agentLabel, dateText, staleLogins } from '../lib/share.js';

/**
 * The signed-in user's sign-ins: every password sign-in in a browser (the dashboard, App Management, IoT Open's own
 * pages) is a key that lasts a year from its last use, and only signing out removes it. Old ones can be signed out
 * here. API keys made in IoT Open are listed but never touched.
 */
export function Sessions({ onClose }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () =>
    lynx
      .tokens('me')
      .then((t) => setList((t || []).sort((a, b) => (b.last_used || b.created) - (a.last_used || a.created))))
      .catch((e) => setError(`Kunde inte läsa inloggningarna: ${errText(e)}`));
  useEffect(() => {
    load();
  }, []);

  const logins = (list || []).filter((t) => t.type === 'login');
  const keys = (list || []).filter((t) => t.type !== 'login');
  const stale = staleLogins(list);
  const drop = async (tokens) => {
    setBusy(true);
    setError('');
    const failed = [];
    for (const t of tokens) await lynx.deleteToken('me', t.id).catch(() => failed.push(t));
    if (failed.length) setError(`${failed.length} inloggningar kunde inte loggas ut.`);
    setBusy(false);
    load();
  };

  return (
    <Modal title="Inloggningar" onClose={onClose}>
      <p className="small muted">
        Varje inloggning med lösenord i en webbläsare gäller i ett år från senaste användning och försvinner bara när man loggar ut. Inloggningar som inte används längre kan loggas ut här.
      </p>
      {error && <div className="error-box">{error}</div>}
      {!list ? (
        <p className="muted">Läser…</p>
      ) : (
        <>
          <div className="row gap wrap">
            <strong>{logins.length === 1 ? '1 inloggning' : `${logins.length} inloggningar`}</strong>
            <span className="grow" />
            {stale.length > 0 ? (
              <button type="button" className="btn" disabled={busy} onClick={() => drop(stale)}>
                Logga ut {stale.length === 1 ? 'den som' : `de ${stale.length} som`} inte använts på 30 dagar
              </button>
            ) : (
              <span className="small muted">Alla har använts de senaste 30 dagarna.</span>
            )}
          </div>
          <ul className="share-list">
            {logins.map((t) => (
              <li key={t.id}>
                <div className="grow">
                  <strong>{agentLabel(t.creator_agent)}</strong>
                  {t.current && <span className="badge">den här</span>}
                  <div className="small muted">
                    inloggad {dateText(t.created)} · senast använd {dateText(t.last_used || t.created)}
                  </div>
                </div>
                {!t.current && (
                  <button type="button" className="btn small" disabled={busy} onClick={() => drop([t])}>
                    Logga ut
                  </button>
                )}
              </li>
            ))}
          </ul>
          {keys.length > 0 && (
            <p className="small muted">
              Dessutom {keys.length === 1 ? '1 API-nyckel' : `${keys.length} API-nycklar`} som skapats i IoT Open. De rörs inte här, utan hanteras under Säkerhet i IoT Open.
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
