// Sync engine: moves changes between this device and the clinic cloud. No DOM and no network code of its own -
// it talks to a `remote` (cloud.js, or a fake in tests) and a `local` adapter (the store).
//
// How it stays safe:
//  * Every record is sealed (AES-GCM) with the clinic key before it leaves the device; the cloud only sees ciphertext,
//    record ids, the kind of record and the time of the last edit.
//  * Conflicts: the newest edit of a record wins (the cloud and every device apply the same rule, so they converge).
//    Deleted records are kept as tombstones so a delete reaches every device.
//  * Pull first, then push. A push the cloud refuses because its copy is newer returns that copy, which is applied.
import { sealJson, openJson, sealBytes, openBytes, packFile, unpackFile } from './crypto.js';
import { stampOf } from './util.js';

export const PULL_PAGE = 300;
export const PUSH_BATCH = 40;

// codes: KEY (cannot decrypt: wrong passphrase) | CLOCK (this device's clock is wrong) | AUTH (sign in again)
//        OFFLINE | SERVER
export class SyncError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

const label = (store, id) => `${store}/${id}`;

// The engine's view of a device's store (the app's store, or one made for a test).
export const localFromStore = store => ({
  cursor: async () => store.getMeta('cloud')?.cursor || 0,
  setCursor: n => store.setMeta('cloud', { cursor: n }),
  outbox: () => store.outbox(),
  outboxDone: entries => store.outboxDone(entries),
  read: (name, id) => store.readForSync(name, id),
  readFile: id => store.readForSync('docfiles', id),
  apply: changes => store.applyRemote(changes),
  // The cloud went back in time: start over from its beginning and queue everything this device has.
  rewind: async () => { await store.setMeta('cloud', { cursor: 0, high: 0 }); await store.queueAll(); },
  // The highest change position this device has seen the cloud reach (by reading or by its own uploads).
  high: async () => Math.max(store.getMeta('cloud')?.high || 0, store.getMeta('cloud')?.cursor || 0),
  noteHead: async n => { if (n > (store.getMeta('cloud')?.high || 0)) await store.setMeta('cloud', { high: n }); },
});

// mirror() says whether the cloud keeps a readable copy of every record (Google Sheets, owner's choice); onMirror(bool) is
// told what the cloud answered. The sealed log stays the source of truth either way.
export function createSync({ local, remote, key, device, mirror = () => false, onMirror = () => {} }) {
  // Turn rows from the cloud into changes the store understands. Rows that cannot be opened are counted, not fatal.
  async function decode(rows, force = false) {
    const changes = [];
    let bad = 0;
    for (const row of rows) {
      const base = { store: row.store, id: row.id, updatedAt: row.updated_at, device: row.device, force };
      if (row.deleted) { changes.push({ ...base, deleted: true }); continue; }
      try {
        changes.push({ ...base, deleted: false, record: await openJson(key, label(row.store, row.id), row.payload) });
      } catch (e) {
        if (e.message !== 'DECRYPT') throw e;
        bad++;
      }
    }
    if (rows.length && bad === rows.filter(r => !r.deleted).length && bad > 0 && !changes.length) {
      throw new SyncError('KEY', 'The clinic passphrase on this device does not match the data in the cloud.');
    }
    return { changes, bad };
  }

  async function pull() {
    let total = 0;
    let bad = 0;
    let lastHead;
    for (;;) {
      const cur = await local.cursor();
      const rows = await remote.pull(cur, PULL_PAGE);
      lastHead = rows.head;
      // a cloud that skips replaced entries (Google Sheets) says how far it read (rows.next) and whether more is waiting
      const next = Math.max(Number(rows.next) || 0, rows.reduce((m, r) => Math.max(m, r.seq), 0));
      if (!rows.length) { if (next > cur) await local.setCursor(next); break; }
      const decoded = await decode(rows);
      bad += decoded.bad;
      await local.apply(decoded.changes);
      await local.setCursor(next);
      total += rows.length;
      if (rows.length < PULL_PAGE && !rows.more) break;
    }
    // Nothing new. Make sure that is because we are up to date, and not because the cloud was restored from an older
    // backup (or reset) and is now "behind" what this device remembers. If so, send everything again.
    let rewound = false;
    if (!total && remote.head && local.rewind) {
      const mine = await local.high();
      const theirs = Number.isFinite(lastHead) ? lastHead : await remote.head();
      if (mine > 0 && theirs < mine) { await local.rewind(); rewound = true; }
    }
    return { total, bad, rewound };
  }

  async function push() {
    const entries = await local.outbox();
    let sent = 0;
    // document files first, so another device never sees a document whose file is not there yet
    for (const e of entries.filter(x => x.store === 'docfiles')) {
      if (e.deleted) await remote.deleteFile(e.recId);
      else {
        const file = await local.readFile(e.recId);
        if (file) await remote.putFile(e.recId, await sealBytes(key, `docfile/${e.recId}`, packFile(file.mime, file.data)));
      }
      await local.outboxDone([e]);
      sent++;
    }
    const recs = entries.filter(x => x.store !== 'docfiles');
    for (let i = 0; i < recs.length; i += PUSH_BATCH) {
      const batch = recs.slice(i, i + PUSH_BATCH);
      const rows = [];
      for (const e of batch) {
        if (e.deleted) { rows.push({ store: e.store, id: e.recId, updated_at: e.updatedAt, deleted: true, payload: null }); continue; }
        const rec = await local.read(e.store, e.recId);
        if (!rec) continue; // gone in the meantime
        const row = { store: e.store, id: e.recId, updated_at: stampOf(rec), deleted: false, payload: await sealJson(key, label(e.store, e.recId), rec) };
        if (mirror()) row.plain = rec;
        rows.push(row);
      }
      if (rows.length) {
        const res = await remote.push(rows, device);
        if (res?.head) await local.noteHead?.(Number(res.head));
        if (typeof res?.readable === 'boolean') onMirror(res.readable);
        if (res?.rejected?.length) await local.apply((await decode(res.rejected, true)).changes); // the cloud has a newer copy: take it
        sent += rows.length;
      }
      await local.outboxDone(batch);
    }
    return sent;
  }

  async function fetchFile(id) {
    const sealed = await remote.getFile(id);
    if (!sealed) return null;
    return unpackFile(await openBytes(key, `docfile/${id}`, sealed));
  }

  return {
    // One full round. Throws SyncError.
    async run() {
      const p = await pull();
      const sent = await push();
      if (p.rewound) { const again = await pull(); p.total += again.total; p.bad += again.bad; }
      return { pulled: p.total, undecryptable: p.bad, sent, rewound: !!p.rewound };
    },
    fetchFile,
  };
}
