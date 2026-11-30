// Sharing a dashboard: profiles (what a shared sign-in sees and may control) and shares (an IoT Open user of
// its own per share, with a key behind a link / QR code).
//
// A share is a real IoT Open user with the role "user", assigned to this installation only. Its key is either
// read-only (permissions limited to reading, so IoT Open itself refuses control) or full (the profile's control
// limits are then a convenience in the dashboard, not a lock). The account can expire (expire_at), and removing
// the share deletes the user, which stops the key at once.

/** User metadata that marks an IoT Open user as a dashboard share. */
export const SHARE_META = 'dashboard.share';

/** How long a share lasts: [id, label, seconds] (0 = until removed). */
export const SHARE_DURATIONS = [
  ['24h', '24 h', 86400],
  ['7d', '7 d', 7 * 86400],
  ['30d', '30 d', 30 * 86400],
  ['1y', '1 år', 365 * 86400],
  ['none', 'Tills vidare', 0],
];

/** What a share may do: look only (enforced by IoT Open) or also control what its profile allows. */
export const SHARE_LEVELS = [
  ['view', 'Titta', 'Nyckeln får bara läsa. IoT Open stoppar all styrning.'],
  ['control', 'Styra', 'Nyckeln får styra hela installationen. Profilen begränsar vad som går att styra i dashboarden, men är ingen spärr mot den som använder nyckeln på annat sätt.'],
];

/** The permissions of a read-only share key: reading the assigned installation, nothing else. */
export const READ_PERMISSIONS = [
  'installation/list/assigned',
  'functionx/list/assigned',
  'devicex/list/assigned',
  'file/list/assigned',
  'file/download/assigned',
  'mqtt/subscribe/assigned',
  'status/read/assigned',
  'log/read/assigned',
];

/** Widget types that send something: in a share they only work where the profile allows control. */
export const CONTROL_TYPES = new Set(['switch', 'number', 'button', 'mode', 'media', 'thermostat']);

/** A random id of lowercase letters (a-z), for the share's e-mail address: not guessable, no counting. */
export function randomId(n = 16, fill = (a) => crypto.getRandomValues(a)) {
  const out = [];
  while (out.length < n) {
    const bytes = fill(new Uint8Array(n * 2));
    // 26 * 9 = 234: bytes above are skipped so every letter is equally likely
    for (const b of bytes) if (b < 234 && out.length < n) out.push(String.fromCharCode(97 + (b % 26)));
  }
  return out.join('');
}

/** Whether SHARE_EMAIL is a usable template: one {id}, an address around it, e.g. dashboard+{id}@example.com. */
export function validEmailTemplate(t) {
  const s = String(t || '').trim();
  return s.split('{id}').length === 2 && /^[A-Za-z0-9._+-]*\{id\}[A-Za-z0-9._+-]*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(s);
}

/** The share's e-mail address from the template, or null when the template is not usable. */
export const shareEmail = (template, id) => (validEmailTemplate(template) ? String(template).trim().replace('{id}', id) : null);

/** A share as stored on its user: { installation, profile, name, level, created, by }, or null. */
export function parseShare(value) {
  let s;
  try {
    s = typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    return null;
  }
  if (!s || typeof s !== 'object' || !Number.isFinite(Number(s.installation))) return null;
  return {
    installation: Number(s.installation),
    profile: String(s.profile || ''),
    name: String(s.name || '').trim() || 'Delning',
    level: s.level === 'control' ? 'control' : 'view',
    created: Number(s.created) || 0,
    by: s.by ?? null,
  };
}

/** The share a signed-in user is, for this installation (null for an ordinary user). */
export function shareOf(user, iid) {
  const s = parseShare(user?.meta?.[SHARE_META]);
  return s && (iid === undefined || s.installation === Number(iid)) ? s : null;
}

/** The value stored on the share's user. */
export const shareValue = ({ installation, profile, name, level, created, by }) =>
  JSON.stringify({ installation: Number(installation), profile, name: String(name || '').trim(), level, created, by });

// ---- profiles (layout file: "profiles") -----------------------------------------------------------------------

/**
 * The profiles in the layout: [{ id, name, pages: [page id], control: 'all' | 'none' | 'some', controls: [key] }].
 * pages = [] means every page.
 */
export function profilesOf(layout) {
  return (Array.isArray(layout?.profiles) ? layout.profiles : [])
    .filter((p) => p && typeof p.id === 'string' && p.id)
    .map((p) => ({
      id: p.id,
      name: String(p.name || p.id),
      pages: Array.isArray(p.pages) ? p.pages.map(String) : [],
      control: ['all', 'none', 'some'].includes(p.control) ? p.control : 'none',
      controls: Array.isArray(p.controls) ? p.controls.map(String) : [],
    }));
}

/** A free id for a new profile, from its name: "Barn" -> "barn", "barn-2" … */
export function newProfileId(profiles, name) {
  const base =
    String(name || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'profil';
  const taken = new Set((profiles || []).map((p) => p.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** The pages a profile shows, in the dashboard's order (all of them when it lists none, or none exist any more). */
export function profilePages(pages, profile) {
  if (!profile || !profile.pages.length) return pages;
  const shown = pages.filter((p) => profile.pages.includes(p.id));
  return shown.length ? shown : pages.slice(0, 1);
}

/** Whether a widget can be controlled in a share (true for everything outside a share). */
export function canControl(w, share, profile) {
  if (!share) return true;
  if (!CONTROL_TYPES.has(w.type)) return true;
  if (share.level !== 'control' || !profile) return false;
  if (profile.control === 'all') return true;
  return profile.control === 'some' && profile.controls.includes(w.key);
}

// ---- links, times ----------------------------------------------------------------------------------------------

/**
 * The link of a share: the dashboard's address with the installation, the key and share=1 (remembered on the
 * device it is opened on). The key stays after the # so it never reaches a server's logs. server = '' for the
 * container's own server, else the origin of the server the dashboard talks to.
 */
export function shareLink(base, iid, token, server = '') {
  const q = new URLSearchParams({ token, share: '1' });
  if (server) q.set('server', server);
  return `${String(base).split('#')[0]}#/i/${iid}?${q.toString()}`;
}

/** When a share ends, from now and a SHARE_DURATIONS id: unix seconds, 0 = never. */
export function expiresAt(durationId, now = Date.now() / 1000) {
  const d = SHARE_DURATIONS.find(([id]) => id === durationId);
  return d && d[2] ? Math.floor(now) + d[2] : 0;
}

/** A date and time in Swedish, e.g. "3 dec. 2026 14:05"; "-" for 0. */
export function dateText(ts) {
  if (!ts) return '-';
  return new Date(ts * 1000).toLocaleString('sv-SE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ---- sign-ins (login tokens) -------------------------------------------------------------------------------

/** The user's password sign-ins (type login) not used for `days` days, never the one in use. */
export function staleLogins(tokens, now = Date.now() / 1000, days = 30) {
  return (tokens || []).filter((t) => t.type === 'login' && !t.current && now - (t.last_used || t.created || 0) > days * 86400);
}

/** A short description of a browser from its user agent: "Chrome på Windows", "Safari på iPhone" … */
export function agentLabel(ua) {
  const s = String(ua || '');
  if (!s) return 'Okänd';
  const browser = /Edg\//.test(s) ? 'Edge' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : /curl|python|node|Go-http/i.test(s) ? 'Program' : 'Webbläsare';
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  return os ? `${browser} på ${os}` : browser;
}
