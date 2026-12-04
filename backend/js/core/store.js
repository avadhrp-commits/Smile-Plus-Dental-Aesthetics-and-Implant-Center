// In-memory store with write-through to IndexedDB. Views read from memory (fast, synchronous)
// and every change is persisted before the promise resolves.
//
// Cloud sync (see sync.js): while a device is connected, every local change is also queued in the 'outbox'
// store, and changes arriving from other devices are written with applyRemote().
import * as idb from './db.js';
import { DATA_STORES } from './backup.js';
import { defaultSettings, migrateSettings } from './defaults.js';
import { uid, nowIso, stampOf } from './util.js';

const FINANCIAL = new Set(['invoices', 'payments', 'expenses']);
// Patients and money records are never hard-deleted: use archive / erase / void instead.
const NO_DELETE = new Set(['patients', 'invoices', 'payments', 'expenses', 'audit']);

function fillDefaults(target, defs) {
  for (const [k, v] of Object.entries(defs)) {
    if (target[k] === undefined) target[k] = structuredClone(v);
    else if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object') fillDefaults(target[k], v);
  }
  return target;
}

const changedKeys = (a, b) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => k !== 'updatedAt' && JSON.stringify(a[k]) !== JSON.stringify(b[k]));

export { stampOf };

// A timestamp that is always later than the previous one for the same record, even if this
// device's clock runs slow. Last-writer-wins sync depends on that.
export function nextStamp(prev = '') {
  const now = nowIso();
  return now > prev ? now : new Date(Date.parse(prev) + 1).toISOString();
}

// A stable text form (keys sorted) to compare two records by content.
export const canon = v => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

export const maxCounters = (a = {}, b = {}) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] || 0, v || 0);
  return out;
};

// One instance per database. The app uses the shared `store` below; tests create several to play different devices.
export function createStore() {
  let db = idb; // swapped for an in-memory backend in tests
  let conn = null;
  const maps = {};
  const caches = {};
  const metaMap = new Map();
  let settings = defaultSettings();
  const listeners = new Set();
  let version = 0; // goes up on every change, so a screen can reuse an expensive result until the data actually changes
  let tracking = false; // true while connected to the cloud: changes are queued for upload
  let counterHook = null; // (key, floor) => Promise<number|null>  - the cloud's invoice/receipt counter
  let fileFetcher = null; // (id) => Promise<{mime,data}|null>      - downloads a document file on demand

  function emit(changed, info = {}) {
    version++;
    for (const fn of listeners) {
      try {
        fn(changed, info);
      } catch (e) {
        console.error('store listener failed', e);
      }
    }
  }

  const myDevice = () => String(metaMap.get('cloud')?.device || '');

  async function queue(name, id, stamp, deleted = false) {
    if (!tracking) return;
    await db.put(conn, 'outbox', { id: `${name}:${id}`, store: name, recId: id, updatedAt: stamp, deleted });
  }

  async function loadFromDb() {
    version++;
    for (const s of DATA_STORES) {
      maps[s] = new Map((await db.getAll(conn, s)).map(r => [r.id, r]));
      delete caches[s];
    }
    metaMap.clear();
    for (const r of await db.getAll(conn, 'meta')) metaMap.set(r.id, r);
    tracking = !!metaMap.get('cloud')?.connected;
    const stored = metaMap.get('settings');
    const upgraded = stored ? migrateSettings(structuredClone(stored)) : null;
    settings = fillDefaults(upgraded || defaultSettings(), defaultSettings());
    if (!stored || upgraded.templatesRev !== stored.templatesRev) { // first run, or default wording was upgraded
      await db.put(conn, 'meta', settings);
      metaMap.set('settings', settings);
    }
    if (!metaMap.has('app')) {
      const app = { id: 'app', createdAt: nowIso(), schema: 1, lastBackupAt: null };
      metaMap.set('app', app);
      await db.put(conn, 'meta', app);
    }
  }

  const store = {
    async init(backend = idb) {
      db = backend;
      conn = await db.openDb();
      await loadFromDb();
      db.requestPersistence();
      return this;
    },

    // ---- records
    list(name) {
      return (caches[name] ??= [...maps[name].values()]);
    },
    get(name, id) {
      return maps[name].get(id) || null;
    },
    count(name) {
      return maps[name].size;
    },

    async save(name, rec, { label = '' } = {}) {
      const existing = rec.id ? maps[name].get(rec.id) : null;
      const now = nextStamp(existing?.updatedAt);
      const out = structuredClone(rec);
      if (!out.id) out.id = uid();
      out.createdAt = existing?.createdAt ?? out.createdAt ?? now;
      out.updatedAt = now;
      await db.put(conn, name, out);
      await queue(name, out.id, now);
      maps[name].set(out.id, out);
      delete caches[name];
      const changed = [name];
      if (FINANCIAL.has(name)) {
        const entry = {
          id: uid(), ts: now, store: name, recId: out.id, label,
          action: existing ? 'update' : 'create',
          summary: existing ? 'changed: ' + (changedKeys(existing, out).join(', ') || 'nothing') : 'created',
        };
        await db.put(conn, 'audit', entry);
        await queue('audit', entry.id, entry.ts);
        maps.audit.set(entry.id, entry);
        delete caches.audit;
        changed.push('audit');
      }
      emit(changed);
      return out;
    },

    async saveMany(name, recs) {
      const out = [];
      for (const r of recs) out.push(await this.save(name, r));
      return out;
    },

    async remove(name, id) {
      if (NO_DELETE.has(name)) throw new Error(`${name} cannot be deleted. Archive, erase or void it instead.`);
      const prev = maps[name].get(id);
      await db.del(conn, name, id);
      await queue(name, id, nextStamp(prev?.updatedAt), true);
      maps[name].delete(id);
      delete caches[name];
      emit([name]);
    },

    get version() {
      return version;
    },

    // ---- settings & meta
    get settings() {
      return settings;
    },
    async updateSettings(mutator) {
      const next = structuredClone(settings);
      mutator(next);
      next.id = 'settings';
      next.updatedAt = nextStamp(settings.updatedAt);
      await db.put(conn, 'meta', next);
      await queue('settings', 'settings', next.updatedAt);
      settings = next;
      metaMap.set('settings', next);
      emit(['settings']);
      return next;
    },
    getMeta(id) {
      return metaMap.get(id) || null;
    },
    async setMeta(id, patch) {
      const next = { ...(metaMap.get(id) || {}), ...patch, id };
      await db.put(conn, 'meta', next);
      metaMap.set(id, next);
      if (id === 'cloud') tracking = !!next.connected;
      emit(['meta']);
      return next;
    },
    async deleteMeta(id) {
      await db.del(conn, 'meta', id);
      metaMap.delete(id);
      if (id === 'cloud') tracking = false;
      emit(['meta']);
    },

    // ---- document files (bytes live outside memory; the 'documents' records describe them)
    async putDocFile(id, mime, data, { fromCloud = false } = {}) {
      await db.put(conn, 'docfiles', { id, mime, data });
      if (!fromCloud) await queue('docfiles', id, nowIso());
    },
    async getDocFile(id) {
      const local = await db.getOne(conn, 'docfiles', id);
      if (local || !fileFetcher) return local;
      try {
        const got = await fileFetcher(id); // not on this device yet: fetch it from the cloud
        if (got) await this.putDocFile(id, got.mime, got.data, { fromCloud: true });
        return got ? { id, mime: got.mime, data: got.data } : null;
      } catch (e) {
        console.warn('document file could not be downloaded', e);
        return null;
      }
    },
    async docFileIds() {
      return new Set(await db.keys(conn, 'docfiles'));
    },
    async deleteDocFile(id, { fromCloud = false } = {}) {
      await db.del(conn, 'docfiles', id);
      if (!fromCloud) await queue('docfiles', id, nowIso(), true);
    },

    // ---- cloud sync plumbing
    get tracking() {
      return tracking;
    },
    setCounterHook(fn) {
      counterHook = fn;
    },
    setFileFetcher(fn) {
      fileFetcher = fn;
    },
    // The next invoice / receipt number. The cloud hands out numbers atomically so two desks never issue the same one;
    // without a connection the local counter is used (duplicates are detected later, see billing.findDuplicateNumbers).
    async nextCounter(key) {
      const local = settings.counters[key] || 0;
      let n = null;
      if (tracking && counterHook) {
        try { n = await counterHook(key, local); } catch (e) { console.warn('cloud counter unavailable, using the local one', e); }
      }
      const value = Number.isInteger(n) && n > local ? n : local + 1;
      // Counters stay on this device (the cloud keeps the shared count), so issuing a number is not a settings edit:
      // it must not change the settings' edit time or be queued, or it could overwrite another desk's settings.
      const next = { ...settings, counters: { ...settings.counters, [key]: Math.max(settings.counters[key] || 0, value) } };
      await db.put(conn, 'meta', next);
      settings = next;
      metaMap.set('settings', next);
      return value;
    },
    outbox() {
      return db.getAll(conn, 'outbox');
    },
    async clearOutbox() {
      for (const id of await db.keys(conn, 'outbox')) await db.del(conn, 'outbox', id);
    },
    // Forget queued changes that were uploaded - unless the record changed again in the meantime.
    async outboxDone(sent) {
      for (const e of sent) {
        const cur = await db.getOne(conn, 'outbox', e.id);
        if (cur && cur.updatedAt === e.updatedAt) await db.del(conn, 'outbox', e.id);
      }
    },
    // Queue everything this device has (first connection, or after restoring a backup).
    async queueAll() {
      const rows = [];
      for (const n of DATA_STORES) for (const r of maps[n].values()) rows.push({ id: `${n}:${r.id}`, store: n, recId: r.id, updatedAt: stampOf(r), deleted: false });
      // Settings that were never edited are just defaults: they must not overwrite the clinic's real settings in the cloud.
      if (settings.updatedAt) rows.push({ id: 'settings:settings', store: 'settings', recId: 'settings', updatedAt: settings.updatedAt, deleted: false });
      for (const id of await db.keys(conn, 'docfiles')) rows.push({ id: `docfiles:${id}`, store: 'docfiles', recId: id, updatedAt: nowIso(), deleted: false });
      await db.putMany(conn, 'outbox', rows);
      return rows.length;
    },
    async readForSync(name, id) {
      if (name === 'settings') return settings.updatedAt ? structuredClone(settings) : null;
      if (name === 'docfiles') return db.getOne(conn, 'docfiles', id);
      return maps[name]?.has(id) ? structuredClone(maps[name].get(id)) : null;
    },

    // Changes that arrived from the cloud: [{ store, id, updatedAt, deleted, record, force }].
    // The newer edit wins; equal or older changes are ignored (unless the cloud said our copy lost: force).
    async applyRemote(changes) {
      const changed = new Set();
      for (const c of changes) {
        if (c.store === 'settings') {
          if (await this._mergeSettings(c)) changed.add('settings');
          continue;
        }
        if (!maps[c.store]) continue; // a store from a newer version of the app: not understood here, left alone
        const cur = maps[c.store].get(c.id);
        if (!c.force && cur) {
          const have = stampOf(cur);
          if (have > c.updatedAt) continue;
          if (have === c.updatedAt) {
            // Two edits at the very same millisecond. The same content is nothing new. Different content: the cloud's
            // rule is "higher device id wins", so a change we have queued ourselves only gives way to a higher id;
            // a copy we merely received earlier was already settled by the cloud and is replaced.
            if (!c.deleted && canon(cur) === canon(c.record)) continue;
            const queued = await db.getOne(conn, 'outbox', `${c.store}:${c.id}`);
            if (queued && !(String(c.device || '') > myDevice())) continue;
          }
        }
        if (!c.force && !cur) { // we may have deleted it ourselves a moment ago, and not told the cloud yet
          const queued = await db.getOne(conn, 'outbox', `${c.store}:${c.id}`);
          if (queued?.deleted && queued.updatedAt >= c.updatedAt) continue;
        }
        if (c.deleted) {
          if (!cur) continue;
          await db.del(conn, c.store, c.id);
          maps[c.store].delete(c.id);
          if (c.store === 'documents') await this.deleteDocFile(c.id, { fromCloud: true });
        } else {
          await db.put(conn, c.store, c.record);
          maps[c.store].set(c.id, c.record);
        }
        delete caches[c.store];
        await db.del(conn, 'outbox', `${c.store}:${c.id}`); // our older queued copy is obsolete
        changed.add(c.store);
      }
      if (changed.size) emit([...changed], { remote: true });
      return [...changed];
    },

    // Settings: the newest edit wins (same rules as records). Two things never travel between devices: this
    // device's invoice/receipt counters (the cloud keeps the shared count) and its privacy options (auto-lock).
    async _mergeSettings({ record, updatedAt, device, force }) {
      const shared = s => canon({ ...s, counters: null, privacy: null, id: null, updatedAt: null });
      const mine = String(settings.updatedAt || '');
      let remoteWins = force || mine < updatedAt;
      if (!remoteWins && mine === updatedAt && shared(settings) !== shared(record)) {
        const queued = await db.getOne(conn, 'outbox', 'settings:settings');
        remoteWins = !queued || String(device || '') > myDevice();
      }
      if (!remoteWins) return false;
      const next = fillDefaults(migrateSettings(structuredClone(record)), defaultSettings());
      next.id = 'settings';
      next.counters = structuredClone(settings.counters);
      next.privacy = structuredClone(settings.privacy);
      next.updatedAt = updatedAt;
      await db.del(conn, 'outbox', 'settings:settings'); // our older queued copy is obsolete
      await db.put(conn, 'meta', next);
      settings = next;
      metaMap.set('settings', next);
      return true;
    },

    // ---- change notifications
    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    // ---- whole-database operations (backup / restore)
    snapshot() {
      const s = { settings: structuredClone(settings) };
      for (const n of DATA_STORES) s[n] = structuredClone(this.list(n));
      return s;
    },

    async importSnapshot(data, mode = 'replace') {
      if (mode === 'replace') {
        const contents = {};
        for (const n of DATA_STORES) contents[n] = data[n] || [];
        const keep = [...metaMap.values()].filter(r => r.id !== 'settings');
        const incoming = fillDefaults(migrateSettings(structuredClone(data.settings)), defaultSettings());
        incoming.id = 'settings';
        contents.meta = [incoming, ...keep];
        await db.replaceStores(conn, contents);
      } else {
        // merge: newest edit wins per record; invoice/receipt counters keep the higher value
        for (const n of DATA_STORES) {
          const incoming = (data[n] || []).filter(r => {
            const cur = maps[n].get(r.id);
            return !cur || String(r.updatedAt || '') > String(cur.updatedAt || '');
          });
          if (incoming.length) await db.putMany(conn, n, incoming);
        }
        const counters = maxCounters(settings.counters, data.settings?.counters);
        await db.put(conn, 'meta', { ...settings, counters, id: 'settings' });
      }
      await loadFromDb();
      if (tracking) { // a restored backup becomes part of the shared data; everything is re-sent and re-checked against the cloud
        await this.queueAll();
        const cloud = metaMap.get('cloud');
        if (mode === 'replace' && cloud) await this.setMeta('cloud', { cursor: 0 });
      }
      emit([...DATA_STORES, 'settings', 'meta']);
    },

    async wipe() {
      // keep the chosen backup folder, the sign-in and the cloud connection: erasing patient data on this
      // device must not reset the password or disconnect it. A connected device simply downloads its data again.
      const keep = ['backupHandle', 'login', 'cloud', 'cloudKey'].map(id => metaMap.get(id)).filter(Boolean).map(r => (r.id === 'cloud' ? { ...r, cursor: 0 } : r));
      await db.clearAll(conn);
      for (const r of keep) await db.put(conn, 'meta', r);
      await loadFromDb();
      emit([...DATA_STORES, 'settings', 'meta']);
    },
  };
  return store;
}

export const store = createStore();

export const patientName = id => store.get('patients', id)?.name || 'Unknown patient';
