// Backups from the browser. Automatic backups write a dated file into a folder you pick once
// (for example a Google Drive / OneDrive synced folder) using the File System Access API (Chrome / Edge).
// If a backup passphrase is set, every file is encrypted before it leaves the app.
import { store } from './store.js';
import { buildBackup, backupFileName, encryptBackupWithKey, DATA_STORES } from './backup.js';
import { deriveBackupKey } from './crypto.js';
import { mirrorDocuments, restoreDocumentFiles } from './docs.js';
import { todayStr, debounce } from './util.js';

export const supported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;
export const hasBackupKey = () => !!store.getMeta('backupKey')?.key;

export async function folderState() {
  const rec = store.getMeta('backupHandle');
  if (!rec?.handle) return { supported: supported(), hasFolder: false, permission: 'none', name: '' };
  let permission = 'prompt';
  try {
    permission = await rec.handle.queryPermission({ mode: 'readwrite' });
  } catch { /* handle no longer valid */ }
  return { supported: true, hasFolder: true, name: rec.handle.name, permission };
}

export async function chooseFolder() {
  const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'smileplus-backups' });
  await store.setMeta('backupHandle', { handle });
  return handle;
}
export async function reauthorizeFolder() {
  const rec = store.getMeta('backupHandle');
  if (!rec?.handle) return false;
  return (await rec.handle.requestPermission({ mode: 'readwrite' })) === 'granted';
}
export const forgetFolder = () => store.setMeta('backupHandle', { handle: null });

export async function setBackupPassphrase(passphrase) {
  if (!passphrase || passphrase.length < 6) throw new Error('Use a passphrase of at least 6 characters.');
  const rec = await deriveBackupKey(passphrase);
  await store.setMeta('backupKey', rec);
}
export const clearBackupPassphrase = () => store.setMeta('backupKey', { key: null, salt: null, iterations: null });

// The file content for "right now": encrypted if a backup passphrase has been set.
export async function makeBackupFile() {
  const obj = buildBackup(store.snapshot());
  const keyRec = store.getMeta('backupKey');
  if (keyRec?.key) return { text: JSON.stringify(await encryptBackupWithKey(obj, keyRec)), name: backupFileName(todayStr(), true), encrypted: true };
  return { text: JSON.stringify(obj), name: backupFileName(todayStr(), false), encrypted: false };
}

export const markBackedUp = where => store.setMeta('app', { lastBackupAt: new Date().toISOString(), lastBackupWhere: where });

async function pruneOld(dir, keepDays = 30) {
  const files = [];
  for await (const [name, handle] of dir.entries()) {
    const m = handle.kind === 'file' && name.match(/^smileplus-backup-(\d{4}-\d{2}-\d{2})(\.enc)?\.json$/);
    if (m) files.push({ name, date: m[1] });
  }
  const dates = [...new Set(files.map(f => f.date))].sort().reverse();
  const drop = new Set(dates.slice(keepDays));
  for (const f of files) if (drop.has(f.date)) await dir.removeEntry(f.name).catch(() => {});
}

export async function writeFolderBackup() {
  const rec = store.getMeta('backupHandle');
  if (!rec?.handle) throw new Error('No backup folder chosen.');
  if ((await rec.handle.queryPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('PERMISSION');
  const { text, name, encrypted } = await makeBackupFile();
  const fh = await rec.handle.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
  await pruneOld(rec.handle);
  // document files (screenshots, bills) go next to it as ordinary files; a problem here must not fail the data backup
  let docNote = '';
  try { const n = await mirrorDocuments(rec.handle); if (n) docNote = `, ${n} new document file${n === 1 ? '' : 's'}`; } catch (e) { docNote = ', document files could not be copied'; console.error(e); }
  await markBackedUp(`folder "${rec.handle.name}"${encrypted ? ' (encrypted)' : ''}${docNote}`);
  return name;
}

async function grantedFolder() {
  const rec = store.getMeta('backupHandle');
  if (!rec?.handle) throw new Error('No backup folder chosen.');
  if ((await rec.handle.queryPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('PERMISSION');
  return rec.handle;
}
export const copyDocumentsNow = async () => mirrorDocuments(await grantedFolder());
export async function restoreDocumentsFromFolder() {
  const handle = await grantedFolder();
  try { return await restoreDocumentFiles(handle); } catch (e) {
    if (e?.name === 'NotFoundError') throw new Error('This folder has no "documents" folder yet.');
    throw e;
  }
}

// How worried should the user be about their backups?
export async function backupHealth() {
  if (!store.count('patients') && !store.count('invoices')) return { level: 'ok', message: '' };
  const last = store.getMeta('app')?.lastBackupAt;
  const folder = await folderState();
  if (folder.hasFolder && folder.permission !== 'granted') {
    return { level: 'warn', message: `Automatic backup to "${folder.name}" is paused until you allow access again.`, action: 'reauthorize' };
  }
  // A device connected to the clinic cloud has a second copy elsewhere, so this is calmer. Syncing is not a backup though:
  // a record deleted by mistake is deleted on every device, so an occasional backup file is still the way back.
  const shared = !!store.getMeta('cloud')?.connected;
  if (!last) {
    return shared
      ? { level: 'warn', message: 'Your data is shared through the clinic cloud, which keeps your devices in step but is not a backup: a record deleted by mistake disappears everywhere. Save a backup file now and then.', action: 'settings' }
      : { level: 'bad', message: 'No backup has been made yet. If this browser\'s data is cleared, everything is lost.', action: 'settings' };
  }
  const days = Math.floor((Date.now() - new Date(last).getTime()) / 86400000);
  if (days >= (shared ? 14 : 3)) return { level: 'warn', message: `Your last backup was ${days} days ago.`, action: 'settings' };
  return { level: 'ok', message: '' };
}

// Debounced backup after changes, plus one at the first launch of each day.
export function startAutoBackup(onResult) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await writeFolderBackup();
      onResult?.({ ok: true });
    } catch (e) {
      onResult?.({ ok: false, error: e });
    } finally {
      running = false;
    }
  };
  const later = debounce(run, 45000);
  store.on(changed => {
    if (changed.some(n => DATA_STORES.includes(n) && n !== 'audit') || changed.includes('settings')) later();
  });
  (async () => {
    const st = await folderState();
    if (st.hasFolder && st.permission === 'granted') {
      const last = store.getMeta('app')?.lastBackupAt;
      if (!last || todayStr(new Date(last)) !== todayStr()) run();
    }
  })();
  return { runNow: run };
}
