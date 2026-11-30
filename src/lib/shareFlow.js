// Creating and removing shares in IoT Open (see share.js). Needs an account that may create users and keys for
// them (the IoT Open role admin); the steps undo themselves when one fails half-way.

import { lynx } from '../api/lynx.js';
import { READ_PERMISSIONS, SHARE_META, expiresAt, parseShare, randomId, shareEmail, shareValue } from './share.js';

const SHARE_ROLE = 'user';

/** Whether the signed-in account may create shares: { ok, reason }. */
export async function canShare(me) {
  try {
    const roles = (await lynx.roles()) || [];
    const mine = roles.find((r) => r.id === me?.role);
    if (mine && mine.permissions?.['user/create_delete'] && mine.permissions?.['user/security/token/create/other']) return { ok: true };
    if (!roles.some((r) => r.name === SHARE_ROLE)) return { ok: false, reason: 'IoT Open har ingen roll som heter "user" att ge delningen.' };
    return { ok: false, reason: 'Ditt konto får inte skapa användare i IoT Open. Det kräver rollen admin.' };
  } catch (e) {
    return { ok: false, reason: e.status === 403 || e.status === 401 ? 'Ditt konto får inte läsa rollerna i IoT Open. Delning kräver rollen admin.' : `Kunde inte läsa rollerna: ${e.message}` };
  }
}

/** The shares of an installation: [{ user, share }], newest first. */
export async function listShares(iid) {
  const users = (await lynx.users()) || [];
  return users
    .map((user) => ({ user, share: parseShare(user.meta?.[SHARE_META]) }))
    .filter((x) => x.share && x.share.installation === Number(iid))
    .sort((a, b) => b.share.created - a.share.created);
}

/** Adds (or removes) a user in the installation's list of users. */
async function setAssigned(iid, uid, on) {
  const inst = await lynx.installation(iid);
  const users = (inst.users || []).filter((x) => x !== uid);
  if (on) users.push(uid);
  await lynx.putInstallation(iid, { ...inst, users });
}

/** A new key for a share's user (read-only for level view). */
export const shareKey = (uid, share, expires) =>
  lynx.createToken(uid, { name: `Dashboard-delning ${share.name}`.slice(0, 60), expires, ...(share.level === 'view' ? { permissions: READ_PERMISSIONS } : {}) });

/**
 * Creates a share: an IoT Open user (role user) assigned to the installation, with the share on its metadata,
 * and its key. Returns { user, share, token }. emailTemplate = SHARE_EMAIL.
 */
export async function createShare({ me, inst, emailTemplate, name, profile, level, duration }) {
  const email = shareEmail(emailTemplate, randomId());
  if (!email) throw new Error('SHARE_EMAIL på servern är inte en giltig adressmall.');
  const roles = (await lynx.roles()) || [];
  const role = roles.find((r) => r.name === SHARE_ROLE);
  if (!role) throw new Error('IoT Open har ingen roll som heter "user".');
  const expire = expiresAt(duration);
  const share = { installation: inst.id, profile, name, level, created: Math.floor(Date.now() / 1000), by: me?.id ?? null };
  const password = `${randomId(12)}${randomId(12).toUpperCase()}-${Math.floor(Math.random() * 90 + 10)}`;
  const user = await lynx.createUser({
    email,
    // IoT Open accepts letters only in the names; the share's own name is in its metadata
    first_name: 'Dashboard',
    last_name: 'Delning',
    role: role.id,
    organisations: [inst.organization_id],
    password,
    expire_at: expire,
    meta: { [SHARE_META]: shareValue(share) },
    address: { address: '', city: '', zip: '', country: me?.address?.country || 'sweden' },
  });
  try {
    await setAssigned(inst.id, user.id, true);
    const key = await shareKey(user.id, share, expire);
    if (!key?.token) throw new Error('IoT Open gav ingen nyckel.');
    return { user, share, token: key.token };
  } catch (e) {
    await removeShare(inst.id, user.id).catch(() => {});
    throw e;
  }
}

/** A new link for a share: its old keys stop working, a new one is made. */
export async function renewShare(user, share) {
  const old = (await lynx.tokens(user.id).catch(() => [])) || [];
  const key = await shareKey(user.id, share, user.expire_at || 0);
  await Promise.all(old.filter((t) => t.id !== key.id).map((t) => lynx.deleteToken(user.id, t.id).catch(() => {})));
  return key.token;
}

/** Removes a share: off the installation, and the user deleted (its keys stop at once). */
export async function removeShare(iid, uid) {
  await setAssigned(iid, uid, false).catch(() => {});
  await lynx.deleteUser(uid);
}
