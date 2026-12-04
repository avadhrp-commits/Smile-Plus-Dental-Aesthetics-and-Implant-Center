// Keeps this device in step with the clinic cloud: connecting, background syncing and a status the screen can show.
// The engine (sync.js) moves the data; this file decides WHEN, and what to tell the people using the app.
//
// Connecting takes two steps so the screen can ask the right question: begin() signs in and finds out whether the
// clinic already has a passphrase; finish() creates it (first device) or checks it (every other device).
import { DATA_STORES } from './backup.js';
import { createRemote, validateConnection, cleanUrl } from './cloud.js';
import { createGoogleRemote, validateGoogleUrl, cleanGoogleUrl } from './gscloud.js';
import { createSync, localFromStore, SyncError } from './sync.js';
import { deriveSyncKey, newSyncSalt, makeKeyCheck, keyCheckOk, KDF_ITERATIONS } from './crypto.js';
import { uid } from './util.js';
import { store } from './store.js';

export const MIN_PASSPHRASE = 10;
const COUNTER_WAIT_MS = 6000;   // never keep someone waiting at the desk for an invoice number
// "Live": while the screen is open and in use the cloud is checked every few seconds, so a change made on another device
// shows up within about 10 seconds with nobody tapping anything. It slows down when nobody has touched the screen for a
// while, after a failure, and stops while the tab is hidden (the browser pauses hidden tabs anyway; the moment it is shown
// again it syncs at once). Google limits how often a script may run, so do not make this much faster.
const LIVE_EVERY_MS = 8000;
const RELAXED_EVERY_MS = 30000;
const ACTIVE_WINDOW_MS = 10 * 60 * 1000;
const AFTER_CHANGE_MS = 1200;

function withTimeout(promise, ms) {
  let t;
  const late = new Promise((_, reject) => { t = setTimeout(() => reject(new SyncError('OFFLINE', 'timed out')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(t));
}

// status.state: off | syncing | synced | offline | signin | key | error
export function createSyncRunner({ store, fetchFn, iterations = KDF_ITERATIONS, counterWaitMs = COUNTER_WAIT_MS, proofIterations } = {}) {
  let remote = null;
  let engine = null;
  let clinicKey = null;
  let verified = false;     // the clinic key was checked against the cloud since this page opened
  let readable = false;     // the cloud keeps a readable copy of every record too (Google Sheets; the owner's choice)
  let pending = null;       // between begin() and finish()
  let running = null;
  let again = false;
  let halted = false;       // sign-in or passphrase problems: retrying cannot help until the person fixes it
  let timer = null;
  let ticker = null;
  let started = false;
  let stopped = false;
  const st = { state: 'off', message: '', lastSyncAt: null, pending: 0 };
  const listeners = new Set();
  const set = patch => {
    Object.assign(st, patch);
    for (const fn of listeners) { try { fn({ ...st }); } catch (e) { console.error(e); } }
  };
  const conf = () => store.getMeta('cloud') || {};
  const connected = () => !!conf().connected;
  const countPending = async () => (await store.outbox()).length;

  // provider: 'supabase' (default, also for devices connected before Google existed) or 'google' (Sheets + Apps Script)
  function makeRemote(c, onSession) {
    if (c.provider === 'google') return createGoogleRemote({ url: c.url, session: c.session || null, fetchFn, onSession, proofIterations });
    return createRemote({ url: c.url, apiKey: c.apiKey, session: c.session || null, fetchFn, onSession });
  }

  function wire(c, k) {
    clinicKey = k;
    verified = false;
    remote = makeRemote(c, s => store.setMeta('cloud', { session: s }));
    engine = k ? createSync({ local: localFromStore(store), remote, key: k, device: c.device, mirror: () => readable, onMirror: v => { readable = v; } }) : null;
    store.setCounterHook(engine ? (name, floor) => withTimeout(remote.nextCounter(name, floor), counterWaitMs) : null);
    store.setFileFetcher(engine ? id => engine.fetchFile(id) : null);
  }

  function failed(e) {
    const code = e instanceof SyncError ? e.code : 'ERROR';
    const message = e?.message || 'Syncing failed.';
    if (code === 'OFFLINE') return set({ state: 'offline', message: 'No connection to the clinic cloud. Changes are kept on this device and sent when it is back.' });
    if (code === 'AUTH') { halted = true; return set({ state: 'signin', message: 'The clinic cloud needs you to sign in again.' }); }
    if (code === 'KEY') { halted = true; return set({ state: 'key', message }); }
    if (code !== 'CLOCK' && code !== 'SERVER') console.error('sync failed', e);
    return set({ state: 'error', message });
  }

  // Once per page load: the cloud must still know this clinic's passphrase. If the cloud database was reset it is
  // registered again (the salt was kept when this device connected); if another passphrase is in place, stop.
  async function verifyClinic() {
    const clinic = await remote.getClinic();
    if (!clinic) {
      const salt = conf().salt;
      if (!salt) throw new SyncError('ERROR', 'The clinic cloud has been reset. Disconnect this device and connect it again.');
      await remote.initClinic(salt, await makeKeyCheck(clinicKey));
      return;
    }
    if (!(await keyCheckOk(clinicKey, clinic.key_check))) throw new SyncError('KEY', 'The clinic passphrase on this device does not match the one the cloud uses now. Enter the current clinic passphrase.');
    readable = clinic.readable === true;
  }

  async function syncNow() {
    if (!connected()) return { ...st };
    if (!engine || halted) return { ...st };
    if (running) { again = true; return running; }
    running = (async () => {
      set({ state: 'syncing', message: '' });
      try {
        if (!verified) { await verifyClinic(); verified = true; }
        const res = await engine.run();
        const lastSyncAt = new Date().toISOString();
        if (res.pulled || res.sent) await store.setMeta('cloud', { lastSyncAt });
        set({
          state: 'synced', lastSyncAt, pending: await countPending(),
          message: res.rewound ? 'The clinic cloud had gone back to an older state (restored from a backup, or reset). This device sent its newer records again, so nothing was lost.' : res.undecryptable ? `${res.undecryptable} record${res.undecryptable === 1 ? '' : 's'} from the cloud could not be opened with this passphrase and were skipped.` : '',
        });
      } catch (e) {
        failed(e);
        set({ pending: await countPending() });
        again = false;
      } finally {
        running = null;
      }
      if (again) { again = false; return syncNow(); }
      return { ...st };
    })();
    return running;
  }

  const schedule = ms => { clearTimeout(timer); timer = setTimeout(() => { syncNow(); }, ms); };

  function listenForWork() {
    if (started) return;
    started = true;
    store.on((changed, info) => {
      if (!connected() || info?.remote) return;
      if (!changed.some(n => DATA_STORES.includes(n) || n === 'settings')) return;
      countPending().then(n => set({ pending: n }));
      schedule(AFTER_CHANGE_MS);
    });
    let lastTouch = Date.now();
    for (const ev of ['pointerdown', 'keydown', 'scroll']) globalThis.addEventListener?.(ev, () => { lastTouch = Date.now(); }, { passive: true });
    const nextIn = () => (st.state === 'synced' || st.state === 'syncing') && Date.now() - lastTouch < ACTIVE_WINDOW_MS ? LIVE_EVERY_MS : RELAXED_EVERY_MS;
    const tick = () => {
      if (stopped) return;
      ticker = setTimeout(async () => {
        if (!globalThis.document?.hidden) await syncNow();
        tick();
      }, nextIn());
      ticker.unref?.();
    };
    tick();
    globalThis.addEventListener?.('online', () => syncNow());
    globalThis.document?.addEventListener?.('visibilitychange', () => { if (!document.hidden) syncNow(); });
  }

  const api = {
    status: () => ({ ...st, connected: connected(), provider: conf().provider || 'supabase', readable, email: conf().email || '', url: conf().url || '', device: conf().device || '', lastSyncAt: st.lastSyncAt || conf().lastSyncAt || null }),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    syncNow,

    // Called once when the app opens.
    async start() {
      listenForWork();
      if (!connected()) return set({ state: 'off' });
      const c = conf();
      let key = store.getMeta('cloudKey')?.key || null;
      if (!key && c.managed && c.session) { // hosted copy: the script keeps the key, so a lost one is simply fetched again
        try {
          const r = makeRemote(c, s => store.setMeta('cloud', { session: s }));
          const clinic = await r.getClinic();
          const candidate = clinic && await deriveSyncKey(await r.managedKey(), clinic.kdf_salt, iterations);
          if (candidate && await keyCheckOk(candidate, clinic.key_check)) { key = candidate; await store.setMeta('cloudKey', { key }); }
        } catch { /* offline or signed out: the normal prompts below take over */ }
      }
      wire(c, key);
      set({ pending: await countPending(), lastSyncAt: c.lastSyncAt || null });
      if (!key) { halted = true; return set({ state: 'key', message: 'Enter the clinic passphrase to sync this device.' }); }
      if (!c.session) { halted = true; return set({ state: 'signin', message: 'The clinic cloud needs you to sign in again.' }); }
      halted = false;
      return syncNow();
    },

    // Step 1: sign in. Resolves to { newClinic } - true when no passphrase has been chosen yet.
    // provider 'google': url is the Web app address; setupCode (first time only) creates the owner login from the Sheet.
    // managed (hosted copy): the script keeps the key that seals the data, so there is no passphrase to type.
    async begin({ provider = 'supabase', url, apiKey, email, password, name, setupCode, managed = false }) {
      const google = provider === 'google';
      const bad = google ? validateGoogleUrl(url) : validateConnection({ url, apiKey });
      if (bad) throw new SyncError('INPUT', bad);
      if (!String(email || '').trim() || !password) throw new SyncError('INPUT', google ? 'Enter your email and password for the clinic cloud.' : 'Enter the email and password of your clinic cloud account.');
      let session = null;
      const onSession = s => { session = s; };
      const r = google ? createGoogleRemote({ url, fetchFn, onSession, proofIterations }) : createRemote({ url, apiKey, fetchFn, onSession });
      if (google) {
        const info = await r.status();
        if (info?.app !== 'smileplus-clinic') throw new SyncError('INPUT', 'That address is not the Smile+ clinic script.');
        if (String(setupCode || '').trim()) await r.bootstrap({ email, name, password, setupCode });
        else if (info.setup) throw new SyncError('INPUT', 'This clinic cloud has no logins yet. In the Google Sheet open the "Smile+ Clinic" menu > Show setup code, and enter that code here to create the first (owner) login.');
        else await r.signIn(email, password);
      } else {
        await r.signIn(email, password);
      }
      let clinic;
      try {
        clinic = await r.getClinic();
      } catch (e) {
        if (e.code === 'AUTH' && !google) throw new SyncError('AUTH', 'That account can sign in, but it is not on the clinic\'s staff list. Add it in Supabase and run the last statement of the setup SQL again (see cloud/SETUP.md).');
        throw e;
      }
      const managedPass = google && managed ? await r.managedKey() : '';
      pending = { r, clinic, managedPass, provider: google ? 'google' : 'supabase', url: google ? cleanGoogleUrl(url) : cleanUrl(url), apiKey: google ? '' : String(apiKey).trim(), email: String(email).trim(), session: () => session };
      return { newClinic: !clinic };
    },

    // Step 2: the clinic passphrase. Creates it on the first device, checks it everywhere else, then starts syncing.
    async finish({ passphrase, device } = {}) {
      if (!pending) throw new SyncError('INPUT', 'Sign in first.');
      const pass = String(passphrase || pending.managedPass || '');
      if (pass.length < MIN_PASSPHRASE) throw new SyncError('INPUT', `The clinic passphrase needs at least ${MIN_PASSPHRASE} characters. A few ordinary words work well.`);
      const { r } = pending;
      let clinic = pending.clinic;
      let key = null;
      if (!clinic) {
        const salt = await newSyncSalt();
        key = await deriveSyncKey(pass, salt, iterations);
        clinic = await r.initClinic(salt, await makeKeyCheck(key), !!pending.managedPass);
        if (clinic.kdf_salt !== salt) key = null; // another desk got there first: its passphrase decides
      }
      if (!key) {
        key = await deriveSyncKey(pass, clinic.kdf_salt, iterations);
        if (!(await keyCheckOk(key, clinic.key_check))) throw new SyncError('KEY', pending.managedPass
          ? 'This clinic cloud was set up with a typed passphrase, so this website copy cannot open it. Connect with the office copy (Settings > Cloud sync), or use a Sheet that has not been set up yet.'
          : 'That is not the clinic passphrase. Use the one chosen when the first device was connected.');
      }
      const c = { connected: true, provider: pending.provider, managed: !!pending.managedPass, url: pending.url, apiKey: pending.apiKey, email: pending.email, salt: clinic.kdf_salt, session: pending.session(), device: device || conf().device || uid(), cursor: 0, high: 0, lastSyncAt: null };
      pending = null;
      await store.setMeta('cloudKey', { key });
      await store.setMeta('cloud', c);   // from here on every change is queued for upload
      await store.queueAll();            // and everything already on this device goes up once
      wire(store.getMeta('cloud'), key);
      halted = false;
      listenForWork();
      set({ state: 'syncing', message: '', pending: await countPending() });
      return syncNow();
    },

    // The cloud session ended (long time offline, password changed): sign in again without losing anything.
    async resignIn(password) {
      const c = conf();
      if (!c.connected) throw new SyncError('INPUT', 'This device is not connected.');
      remote ||= makeRemote(c, s => store.setMeta('cloud', { session: s }));
      await remote.signIn(c.email, password);
      wire(store.getMeta('cloud'), store.getMeta('cloudKey')?.key || null);
      halted = !engine;
      if (!engine) return set({ state: 'key', message: 'Enter the clinic passphrase to sync this device.' });
      return syncNow();
    },

    // The key is gone from this device, or it was changed elsewhere: enter the passphrase again.
    async enterPassphrase(passphrase) {
      const c = conf();
      if (!c.connected) throw new SyncError('INPUT', 'This device is not connected.');
      remote ||= makeRemote(c, s => store.setMeta('cloud', { session: s }));
      const clinic = await remote.getClinic();
      if (!clinic) throw new SyncError('SERVER', 'The clinic cloud has no passphrase yet.');
      const key = await deriveSyncKey(String(passphrase || ''), clinic.kdf_salt, iterations);
      if (!(await keyCheckOk(key, clinic.key_check))) throw new SyncError('KEY', 'That is not the clinic passphrase.');
      await store.setMeta('cloudKey', { key });
      await store.setMeta('cloud', { salt: clinic.kdf_salt });
      wire(store.getMeta('cloud'), key);
      halted = false;
      return syncNow();
    },

    // "Check and resend everything": queue every record on this device again and read the cloud from its beginning.
    // Safe to repeat (the newest edit of each record wins); the repair after the cloud was restored or something looks off.
    async resyncAll() {
      if (!connected()) throw new SyncError('INPUT', 'This device is not connected.');
      await store.setMeta('cloud', { cursor: 0, high: 0 });
      await store.queueAll();
      set({ pending: await countPending() });
      return syncNow();
    },

    // Owner only (Google): keep a readable copy of every record in the Sheet, or stop. Turning it on sends everything once more.
    async setReadable(on) {
      const r = api.remote();
      if (!r?.setReadable) throw new SyncError('INPUT', 'This cloud has no readable copy.');
      readable = await r.setReadable(!!on);
      return readable ? api.resyncAll() : { ...st };
    },

    // The connected cloud client (staff list and change password on Google). null when this device is not connected.
    remote: () => (connected() ? (remote ||= makeRemote(conf(), s => store.setMeta('cloud', { session: s }))) : null),

    // Stop syncing on this device. Its own copy of the data stays; the cloud keeps the shared copy.
    async disconnect() {
      clearTimeout(timer);
      await running;                     // let a round that is in progress finish first
      try { await remote?.signOut(); } catch { /* best effort */ }
      await store.clearOutbox();
      await store.deleteMeta('cloud');
      await store.deleteMeta('cloudKey');
      remote = null;
      engine = null;
      clinicKey = null;
      readable = false;
      pending = null;
      halted = false;
      store.setCounterHook(null);
      store.setFileFetcher(null);
      set({ state: 'off', message: '', pending: 0, lastSyncAt: null });
    },

    stop() { stopped = true; clearTimeout(timer); clearTimeout(ticker); },
  };
  return api;
}

// The one runner the app uses (tests make their own).
export const cloudSync = createSyncRunner({ store });
