import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext.jsx';
import { lynx } from '../api/lynx.js';
import { isGlobal } from '../lib/global.js';
import Dashboard from './Dashboard.jsx';
import GlobalDashboard from './GlobalDashboard.jsx';

/**
 * An installation's page: its ordinary dashboard, or a global dashboard when its metadata has dashboard.global = 1.
 * The list of installations usually knows the metadata already; else the installation is read first. Each page
 * switches to the other when the installation's metadata changes.
 */
export default function InstallationPage({ iid, pageId }) {
  const { installations } = useApp();
  const known = installations.find((i) => i.id === iid)?.meta;
  const [global, setGlobal] = useState(known ? isGlobal(known) : null);
  useEffect(() => {
    if (global !== null) return undefined;
    let alive = true;
    lynx
      .installation(iid)
      .then((i) => alive && setGlobal(isGlobal(i?.meta)))
      .catch(() => alive && setGlobal(false));
    return () => {
      alive = false;
    };
  }, [iid, global]);
  if (global === null) return <div className="page muted">Laddar…</div>;
  return global ? <GlobalDashboard iid={iid} onMode={setGlobal} /> : <Dashboard iid={iid} pageId={pageId} onMode={setGlobal} />;
}
