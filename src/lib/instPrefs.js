// The list of installations' settings in this browser: search, filters, sorting, favourites and the recently
// opened, per server. Only a convenience: without storage (private mode) the list works with the defaults.

import { serverId } from '../api/lynx.js';
import { pushRecent } from './instList.js';

const KEY = 'iotopen-dashboard.list';
const DEFAULTS = { q: '', edge: 'all', dash: 'all', sort: 'name', favs: [], recent: [] };
const keyOf = () => `${KEY}:${serverId() || 'default'}`;

export function loadPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(keyOf()) || 'null');
    return v && typeof v === 'object' ? { ...DEFAULTS, ...v, favs: Array.isArray(v.favs) ? v.favs.map(Number) : [], recent: Array.isArray(v.recent) ? v.recent.map(Number) : [] } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePrefs(p) {
  try {
    localStorage.setItem(keyOf(), JSON.stringify(p));
  } catch {
    // storage blocked: the settings last as long as the page
  }
}

/** Remembers that an installation was opened (for "Senast öppnade"). */
export function rememberOpened(iid) {
  if (!Number.isFinite(Number(iid))) return;
  const p = loadPrefs();
  savePrefs({ ...p, recent: pushRecent(p.recent, iid) });
}
