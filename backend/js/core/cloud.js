// Client for the clinic's own Supabase project (plain fetch, no SDK, no build step).
// The project holds: staff sign-in, the encrypted change log (sync_records), the shared invoice counters and the
// encrypted document files. See cloud/setup.sql. Nothing readable ever reaches it: records are sealed on the device.
import { SyncError } from './sync.js';

const TIMEOUT_MS = 30000;
const ID_OK = /^[A-Za-z0-9_-]{6,80}$/;
export const URL_OK = /^https:\/\/[a-z0-9-]{8,40}\.supabase\.co$/;

const b64urlJson = part => {
  try { return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))); } catch { return null; }
};

// Returns '' when the project address and public key look right, otherwise a message for the user.
// A secret ("service role") key would give every device full control of the project: refuse it outright.
export function validateConnection({ url, apiKey }) {
  const u = String(url || '').trim().replace(/\/+$/, '');
  const k = String(apiKey || '').trim();
  if (!URL_OK.test(u)) return 'The project address should look like https://abcdefgh.supabase.co';
  if (!k) return 'Paste the public key (called "anon" or "publishable") from Supabase > Project Settings > API.';
  if (/^sb_secret_/i.test(k)) return 'That is the SECRET key. Never put it in this app. Use the public one ("publishable" or "anon").';
  if (k.startsWith('eyJ')) {
    const role = b64urlJson(k.split('.')[1] || '')?.role;
    if (role === 'service_role') return 'That is the SECRET (service_role) key. Never put it in this app. Use the public "anon" key.';
    if (role && role !== 'anon') return 'That key is not the public "anon" key.';
  } else if (!/^sb_publishable_/i.test(k)) {
    return 'That does not look like a Supabase public key.';
  }
  return '';
}
export const cleanUrl = url => String(url || '').trim().replace(/\/+$/, '');

export function createRemote({ url, apiKey, session = null, onSession = () => {}, fetchFn = (...a) => globalThis.fetch(...a), now = () => Date.now() }) {
  const base = cleanUrl(url);
  let sess = session;
  let refreshing = null;

  const setSession = s => { sess = s; return onSession(s); };
  const fromTokenResponse = (j, email) => ({
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: now() + (Number(j.expires_in) || 3600) * 1000,
    email: email || j.user?.email || sess?.email || '',
  });

  async function send(path, { method = 'GET', headers = {}, body, token } = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    const h = { apikey: apiKey, ...headers };
    if (token) h.Authorization = 'Bearer ' + token;
    try {
      return await fetchFn(base + path, { method, headers: h, body, signal: ctl.signal, cache: 'no-store', credentials: 'omit' });
    } catch {
      throw new SyncError('OFFLINE', 'Cannot reach the clinic cloud. Check the internet connection.');
    } finally {
      clearTimeout(timer);
    }
  }

  async function failure(res) {
    let msg = '';
    let code = '';
    try {
      const j = await res.clone().json();
      msg = j.message || j.msg || j.error_description || j.error || '';
      code = String(j.code || j.error_code || j.statusCode || '');
    } catch { /* not JSON */ }
    if (/CLOCK/.test(msg)) return new SyncError('CLOCK', 'The date or time on this device is wrong. Correct it and try again.');
    if (res.status === 401 || code === '42501' || res.status === 403) return new SyncError('AUTH', 'Sign in to the clinic cloud again.');
    return new SyncError('SERVER', msg || `The clinic cloud answered with an error (${res.status}).`);
  }

  async function refresh() {
    if (!sess?.refresh_token) throw new SyncError('AUTH', 'Sign in to the clinic cloud again.');
    refreshing ??= (async () => {
      const res = await send('/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: sess.refresh_token }) });
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) await setSession(null);
        throw res.status >= 500 ? await failure(res) : new SyncError('AUTH', 'The clinic cloud session ended. Sign in again.');
      }
      await setSession(fromTokenResponse(await res.json()));
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  async function token() {
    if (!sess) throw new SyncError('AUTH', 'Sign in to the clinic cloud again.');
    if (sess.expires_at - 60000 <= now()) await refresh();
    return sess.access_token;
  }

  async function authed(path, opts = {}) {
    let res = await send(path, { ...opts, token: await token() });
    if (res.status === 401) { await refresh(); res = await send(path, { ...opts, token: sess.access_token }); }
    return res;
  }

  async function rpc(fn, args) {
    const res = await authed(`/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    if (!res.ok) throw await failure(res);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  const checkId = id => { if (!ID_OK.test(String(id))) throw new SyncError('SERVER', 'Unexpected file name.'); return id; };

  return {
    get session() { return sess; },

    async signIn(email, password) {
      const res = await send('/auth/v1/token?grant_type=password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: String(email).trim(), password }) });
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) throw new SyncError('LOGIN', 'The email or password is not right.');
        throw await failure(res);
      }
      await setSession(fromTokenResponse(await res.json(), String(email).trim()));
      return sess;
    },
    async signOut() {
      try { if (sess) await send('/auth/v1/logout', { method: 'POST', token: sess.access_token }); } catch { /* best effort */ }
      await setSession(null);
    },

    pull: (since, lim) => rpc('sync_pull', { since, lim }).then(r => r || []),
    head: () => rpc('sync_head', {}).then(n => Number(n) || 0),
    push: (rows, device) => rpc('sync_push', { rows, device_id: device }),
    nextCounter: (k, floorN) => rpc('next_counter', { k, floor_n: floorN }),
    getClinic: () => rpc('get_clinic', {}),
    initClinic: (salt, checkText) => rpc('init_clinic', { salt, check_text: checkText }),

    async putFile(id, bytes) {
      const res = await authed(`/storage/v1/object/docfiles/${checkId(id)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' }, body: bytes });
      if (!res.ok) throw await failure(res);
    },
    async getFile(id) {
      const res = await authed(`/storage/v1/object/authenticated/docfiles/${checkId(id)}`);
      if (res.status === 404) return null;
      if (!res.ok) {
        const err = await failure(res);
        if (/not found/i.test(err.message)) return null; // storage answers 400 "Object not found"
        throw err;
      }
      return new Uint8Array(await res.arrayBuffer());
    },
    async deleteFile(id) {
      const res = await authed(`/storage/v1/object/docfiles/${checkId(id)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw await failure(res);
    },
  };
}
