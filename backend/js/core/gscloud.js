// Client for the clinic cloud kept in Google Sheets (an Apps Script web app the owner deploys from their own Sheet).
// It offers the same calls as cloud.js (pull, push, counters, key check, files) so the sync engine does not care which
// cloud it talks to. Requests are plain-text POSTs: that is the one kind a web page may send to Apps Script without the
// browser asking permission first (the script cannot answer such "preflight" questions).
// The password never leaves the device: only a slow PBKDF2 "proof" of it is sent (see loginProof in crypto.js).
import { SyncError } from './sync.js';
import { toB64, fromB64, loginProof, PROOF_ITERATIONS } from './crypto.js';

const TIMEOUT_MS = 60000;          // Apps Script can take many seconds to wake up
const RENEW_WHEN_MS = 24 * 3600 * 1000;
const ID_OK = /^[A-Za-z0-9_-]{6,80}$/;
export const GOOGLE_URL_OK = /^https:\/\/script\.google\.com\/(?:a\/macros\/[a-z0-9.-]+|macros)\/s\/[A-Za-z0-9_-]{20,}\/exec$/i;

export const cleanGoogleUrl = url => String(url || '').trim().split(/[?#]/)[0].replace(/\/+$/, '');

// '' when the address looks right, otherwise a message for the user.
export function validateGoogleUrl(url) {
  const u = cleanGoogleUrl(url);
  if (/\/dev$/.test(u)) return 'That is the test address (ends with /dev). Use the Web app address that ends with /exec.';
  if (!GOOGLE_URL_OK.test(u)) return 'The Web app address should look like https://script.google.com/macros/s/.../exec (copy it after Deploy > New deployment > Web app).';
  return '';
}

const CODES = { AUTH: 'AUTH', LOGIN: 'LOGIN', LOCKED: 'LOGIN', CLOCK: 'CLOCK', SETUP_CODE: 'INPUT', BAD: 'SERVER', BUSY: 'SERVER' };
const toError = j => new SyncError(CODES[j.code] || 'SERVER', j.message || 'The clinic script reported an error.');

export function createGoogleRemote({ url, session = null, onSession = () => {}, fetchFn = (...a) => globalThis.fetch(...a), now = () => Date.now(), proofIterations = PROOF_ITERATIONS }) {
  const base = cleanGoogleUrl(url);
  let sess = session;
  const setSession = s => { sess = s; return onSession(s); };

  async function call(action, args = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetchFn(base, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, ...args }), signal: ctl.signal, cache: 'no-store', credentials: 'omit', redirect: 'follow' });
    } catch {
      throw new SyncError('OFFLINE', 'Cannot reach the clinic cloud. Check the internet connection.');
    } finally {
      clearTimeout(timer);
    }
    let j;
    try { j = await res.json(); } catch {
      throw new SyncError('SERVER', 'The Google script did not answer as expected. Check that it is deployed as a Web app with access for "Anyone", and that you used the address ending /exec.');
    }
    if (!j || j.ok !== true) throw toError(j || {});
    return j.data;
  }

  async function renewIfDue() {
    if (!sess?.token) throw new SyncError('AUTH', 'Sign in to the clinic cloud again.');
    if (sess.expires_at - RENEW_WHEN_MS > now()) return;
    try {
      await setSession(await call('renew', { token: sess.token }));
    } catch (e) {
      if (e.code === 'AUTH') { await setSession(null); throw e; }
      // offline or a hiccup: the old token may still be good
    }
  }

  async function authed(action, args = {}) {
    await renewIfDue();
    try {
      return await call(action, { ...args, token: sess.token });
    } catch (e) {
      if (e.code === 'AUTH') await setSession(null);
      throw e;
    }
  }

  const checkId = id => { if (!ID_OK.test(String(id))) throw new SyncError('SERVER', 'Unexpected file name.'); return id; };
  const proof = (email, password) => loginProof(email, password, proofIterations);

  return {
    get session() { return sess; },
    status: () => call('status'),

    async signIn(email, password) {
      const e = String(email).trim();
      await setSession(await call('login', { email: e, proof: await proof(e, password) }));
      return sess;
    },
    // First owner: the one-time code comes from the Sheet's "Smile+ Clinic" menu.
    async bootstrap({ email, name, password, setupCode }) {
      const e = String(email).trim();
      await setSession(await call('bootstrap', { email: e, name: name || '', proof: await proof(e, password), setupCode: String(setupCode || '').trim() }));
      return sess;
    },
    async signOut() { await setSession(null); },

    async pull(since, lim) {
      let next = since;
      let rows = [];
      let more = false;
      let head = 0;
      do { // entries that were replaced by a newer edit are skipped by the script; keep reading until something real turns up
        const r = await authed('pull', { since: next, lim });
        rows = r.rows; next = r.next; more = r.more; head = Number(r.head) || 0;
      } while (!rows.length && more);
      rows.next = next;
      rows.more = more;
      rows.head = head; // the cloud's newest position, so an idle check is one request instead of two
      return rows;
    },
    head: () => authed('head').then(r => Number(r.head) || 0),
    push: (rows, device) => authed('push', { rows, device_id: device }),
    nextCounter: (k, floorN) => authed('counter', { k, floor: floorN }).then(r => r.n),
    getClinic: () => authed('getClinic').then(r => r.clinic),
    initClinic: (salt, checkText, managed = false) => authed('initClinic', { salt, check_text: checkText, managed: !!managed }).then(r => r.clinic),
    managedKey: () => authed('managedKey').then(r => r.passphrase),

    putFile: async (id, bytes) => { await authed('putFile', { id: checkId(id), data: toB64(bytes) }); },
    async getFile(id) {
      const r = await authed('getFile', { id: checkId(id) });
      return r.data ? fromB64(r.data) : null;
    },
    deleteFile: async id => { await authed('deleteFile', { id: checkId(id) }); },

    // Owner only: also keep a readable copy of every record in the Sheet (see Code.gs). Devices learn the setting from getClinic/push.
    setReadable: on => authed('setReadable', { readable: !!on }).then(r => !!r.readable),

    // Staff (owner only, except changePassword)
    listUsers: () => authed('listUsers'),
    addUser: async ({ email, name, role, password }) => authed('addUser', { email, name, role, proof: await proof(email, password) }),
    resetUser: async (email, password) => authed('resetUser', { email, proof: await proof(email, password) }),
    setActive: (email, active) => authed('setActive', { email, active }),
    async changePassword(oldPassword, newPassword) {
      const email = sess?.email || '';
      await setSession(await authed('changePassword', { proof: await proof(email, oldPassword), newProof: await proof(email, newPassword) }));
      return sess;
    },
  };
}
