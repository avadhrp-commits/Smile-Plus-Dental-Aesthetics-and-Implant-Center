// Backup file format (pure). A backup is the whole database as JSON, optionally encrypted
// with a passphrase (AES-GCM). Patient data should only ever leave the device in this form.
import { encryptText, decryptText, encryptWithKey } from './crypto.js';

export const BACKUP_FORMAT = 'smileplus-clinic-backup';
export const BACKUP_VERSION = 1;
// 'documents' holds only the details of each attachment (title, category, links). The files themselves
// live in the separate 'docfiles' store and are copied to the backup folder as real files (see docs.js).
export const DATA_STORES = ['patients', 'appointments', 'visits', 'plans', 'invoices', 'payments', 'expenses', 'documents', 'messages', 'audit'];

export function countsOf(data) {
  const c = {};
  for (const s of DATA_STORES) c[s] = (data[s] || []).length;
  return c;
}

export function buildBackup(snapshot, createdAt = new Date().toISOString()) {
  const data = { settings: snapshot.settings };
  for (const s of DATA_STORES) data[s] = snapshot[s] || [];
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt, counts: countsOf(data), data };
}

export function validateBackup(obj) {
  if (!obj || obj.format !== BACKUP_FORMAT) throw new Error('This is not a Smile+ Clinic Manager backup file.');
  if (obj.version > BACKUP_VERSION) throw new Error('This backup was made by a newer version of the app.');
  const d = obj.data;
  if (!d || typeof d !== 'object' || !d.settings) throw new Error('The backup is missing its data.');
  for (const s of DATA_STORES) {
    if (d[s] !== undefined && !Array.isArray(d[s])) throw new Error(`The backup is damaged (${s}).`);
    for (const rec of d[s] || []) if (!rec || typeof rec.id !== 'string') throw new Error(`The backup is damaged (${s} has a record without an id).`);
  }
  return countsOf(d);
}

export async function encryptBackup(backupObj, passphrase) {
  if (!passphrase || passphrase.length < 6) throw new Error('Use a passphrase of at least 6 characters.');
  const env = await encryptText(JSON.stringify(backupObj), passphrase);
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, encrypted: true, createdAt: backupObj.createdAt, ...env };
}

// Encrypt with a key derived earlier (see deriveBackupKey) - used for automatic backups.
export async function encryptBackupWithKey(backupObj, keyRecord) {
  const env = await encryptWithKey(JSON.stringify(backupObj), keyRecord);
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, encrypted: true, createdAt: backupObj.createdAt, ...env };
}

export function isEncrypted(obj) {
  return !!obj && obj.format === BACKUP_FORMAT && obj.encrypted === true;
}

export async function openBackup(text, passphrase) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error('That file is not a valid backup.');
  }
  if (isEncrypted(obj)) {
    if (!passphrase) throw new Error('PASSPHRASE_REQUIRED');
    obj = JSON.parse(await decryptText(obj, passphrase));
  }
  validateBackup(obj);
  return obj;
}

export function backupFileName(date, encrypted) {
  return `smileplus-backup-${date}${encrypted ? '.enc' : ''}.json`;
}
