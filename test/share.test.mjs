import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= { location: { href: 'http://localhost/', hash: '', pathname: '/', search: '' } };
const S = await import('../src/lib/share.js');

test('random ids are 16 lowercase letters and differ', () => {
  const a = S.randomId();
  assert.match(a, /^[a-z]{16}$/);
  assert.notEqual(a, S.randomId());
  // bytes 234-255 are skipped, so every letter is equally likely
  let calls = 0;
  const fill = (arr) => (calls++ ? arr.fill(0) : arr.fill(250));
  assert.equal(S.randomId(4, fill), 'aaaa');
});

test('the e-mail template needs one {id} in an address', () => {
  assert.equal(S.shareEmail('dashboard+{id}@example.com', 'abc'), 'dashboard+abc@example.com');
  assert.equal(S.shareEmail(' dashboard.{id}@mail.example.org ', 'xyz'), 'dashboard.xyz@mail.example.org');
  for (const t of ['', 'dashboard@example.com', '{id}{id}@example.com', 'a b{id}@example.com', 'x{id}@localhost', undefined]) assert.equal(S.shareEmail(t, 'a'), null, String(t));
});

test('a share is read from its user, for its own installation only', () => {
  const user = { meta: { [S.SHARE_META]: S.shareValue({ installation: 1001, profile: 'barn', name: ' Barnen ', level: 'control', created: 5, by: 1 }) } };
  assert.deepEqual(S.shareOf(user, 1001), { installation: 1001, profile: 'barn', name: 'Barnen', level: 'control', created: 5, by: 1 });
  assert.equal(S.shareOf(user, 1002), null);
  assert.equal(S.shareOf({ meta: {} }, 1001), null);
  assert.equal(S.shareOf({ meta: { [S.SHARE_META]: '{bad' } }, 1001), null);
  // anything but control is view
  assert.equal(S.parseShare({ installation: 1, level: 'admin' }).level, 'view');
});

test('profiles: cleaned up, free ids, pages in order', () => {
  const lay = { profiles: [{ id: 'barn', name: 'Barn', pages: ['b', 'a'], control: 'some', controls: ['f:1'] }, { id: '' }, null, { id: 'gast', control: 'odd' }] };
  const list = S.profilesOf(lay);
  assert.equal(list.length, 2);
  assert.equal(list[1].control, 'none');
  assert.equal(list[1].name, 'gast');
  assert.equal(S.newProfileId(list, 'Barn'), 'barn-2');
  assert.equal(S.newProfileId(list, 'Gäst över'), 'gast-over');
  assert.equal(S.newProfileId([], '!!'), 'profil');
  const pages = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(S.profilePages(pages, list[0]).map((p) => p.id), ['a', 'b']);
  assert.deepEqual(S.profilePages(pages, { pages: [] }).map((p) => p.id), ['a', 'b', 'c']);
  assert.deepEqual(S.profilePages(pages, { pages: ['gone'] }).map((p) => p.id), ['a'], 'removed pages: the first one');
});

test('what a share may control', () => {
  const sw = { key: 'f:1', type: 'switch' };
  const other = { key: 'f:2', type: 'switch' };
  const chart = { key: 'f:3', type: 'chart' };
  const some = { control: 'some', controls: ['f:1'] };
  assert.equal(S.canControl(sw, null, null), true, 'not a share');
  assert.equal(S.canControl(chart, { level: 'view' }, null), true, 'not a control');
  assert.equal(S.canControl(sw, { level: 'view' }, { control: 'all' }), false, 'view never controls');
  assert.equal(S.canControl(sw, { level: 'control' }, null), false, 'profile gone');
  assert.equal(S.canControl(sw, { level: 'control' }, some), true);
  assert.equal(S.canControl(other, { level: 'control' }, some), false);
  assert.equal(S.canControl(other, { level: 'control' }, { control: 'all' }), true);
  assert.equal(S.canControl(other, { level: 'control' }, { control: 'none' }), false);
});

test('links keep the key after the #, and times', () => {
  assert.equal(S.shareLink('https://dash.example.com/d/#/i/1/p/x', 1001, 'k.e+y'), 'https://dash.example.com/d/#/i/1001?token=k.e%2By&share=1');
  assert.match(S.shareLink('https://dash.example.com/', 1, 'k', 'https://lynx.example.org'), /&server=https%3A%2F%2Flynx\.example\.org$/);
  assert.equal(S.expiresAt('7d', 1000), 1000 + 7 * 86400);
  assert.equal(S.expiresAt('none', 1000), 0);
  assert.equal(S.dateText(0), '-');
});

test('old sign-ins: login tokens unused for 30 days, never API keys or the one in use', () => {
  const now = 100 * 86400;
  const t = [
    { id: 1, type: 'login', last_used: now - 31 * 86400 },
    { id: 2, type: 'login', last_used: now - 2 * 86400 },
    { id: 3, type: 'user_created', last_used: now - 90 * 86400 },
    { id: 4, type: 'login', current: true, last_used: now - 90 * 86400 },
    { id: 5, type: 'login', last_used: 0, created: now - 40 * 86400 },
  ];
  assert.deepEqual(S.staleLogins(t, now).map((x) => x.id), [1, 5]);
  assert.equal(S.agentLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1'), 'Safari på iPhone');
  assert.equal(S.agentLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0'), 'Edge på Windows');
  assert.equal(S.agentLabel(''), 'Okänd');
});
