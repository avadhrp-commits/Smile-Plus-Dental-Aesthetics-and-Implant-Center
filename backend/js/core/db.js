// IndexedDB wrapper (browser only). The data lives in the browser's own database on this device.
import { DATA_STORES } from './backup.js';

export const DB_NAME = 'smileplus-clinic';
// v2 adds 'documents' (metadata, part of DATA_STORES) and 'docfiles' (the file bytes, kept out of memory).
// v3 adds 'outbox': changes made on this device that the cloud has not received yet.
export const DB_VERSION = 3;
export const STORE_NAMES = [...DATA_STORES, 'meta', 'docfiles', 'outbox'];

export function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORE_NAMES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('The database is open in another window. Close other Clinic Manager windows and reload.'));
  });
}

const txDone = tx =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Database transaction aborted'));
  });

export const getAll = (db, store) =>
  new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export const getOne = (db, store, id) =>
  new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });

export const keys = (db, store) =>
  new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAllKeys();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export function put(db, store, rec) {
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(rec);
  return txDone(tx);
}

export function putMany(db, store, recs) {
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const r of recs) os.put(r);
  return txDone(tx);
}

export function del(db, store, id) {
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(id);
  return txDone(tx);
}

// Replace the contents of several stores in one atomic transaction.
export function replaceStores(db, contents) {
  const names = Object.keys(contents);
  const tx = db.transaction(names, 'readwrite');
  for (const n of names) {
    const os = tx.objectStore(n);
    os.clear();
    for (const r of contents[n]) os.put(r);
  }
  return txDone(tx);
}

export function clearAll(db) {
  const tx = db.transaction(STORE_NAMES, 'readwrite');
  for (const n of STORE_NAMES) tx.objectStore(n).clear();
  return txDone(tx);
}

// Ask the browser not to evict our data under storage pressure.
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch { /* not supported */ }
  return false;
}
