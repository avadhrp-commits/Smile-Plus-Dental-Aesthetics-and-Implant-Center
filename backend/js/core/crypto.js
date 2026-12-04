// Small WebCrypto helpers: passphrase-based AES-GCM encryption and sign-in password hashing.
// Works in the browser and in Node 18+ (tests).

async function webcrypto() {
  return globalThis.crypto ?? (await import('node:crypto')).webcrypto;
}

export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function randomBytes(n) {
  const c = await webcrypto();
  return c.getRandomValues(new Uint8Array(n));
}

const importSecret = (c, secret) => c.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey', 'deriveBits']);
const aesKeyFrom = (c, base, salt, iterations, extractable, usages) =>
  c.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, extractable, usages);

export const KDF_ITERATIONS = 310000;

async function seal(c, key, plaintext) {
  const iv = c.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext)));
  return { iv: toB64(iv), ciphertext: toB64(ct) };
}

export async function encryptText(plaintext, passphrase, iterations = KDF_ITERATIONS) {
  const c = await webcrypto();
  const salt = c.getRandomValues(new Uint8Array(16));
  const key = await aesKeyFrom(c, await importSecret(c, passphrase), salt, iterations, false, ['encrypt']);
  return { kdf: 'PBKDF2-SHA256', iterations, salt: toB64(salt), ...(await seal(c, key, plaintext)) };
}

// Derive a key once and keep it (non-extractable) so later backups can be encrypted without
// asking for the passphrase. The salt travels with every file, so the passphrase alone restores it.
export async function deriveBackupKey(passphrase, iterations = KDF_ITERATIONS) {
  const c = await webcrypto();
  const salt = c.getRandomValues(new Uint8Array(16));
  const key = await aesKeyFrom(c, await importSecret(c, passphrase), salt, iterations, false, ['encrypt']);
  return { key, salt: toB64(salt), iterations };
}
export async function encryptWithKey(plaintext, { key, salt, iterations }) {
  const c = await webcrypto();
  return { kdf: 'PBKDF2-SHA256', iterations, salt, ...(await seal(c, key, plaintext)) };
}

export async function decryptText(envelope, passphrase) {
  const c = await webcrypto();
  try {
    const key = await aesKeyFrom(c, await importSecret(c, passphrase), fromB64(envelope.salt), envelope.iterations, false, ['decrypt']);
    const pt = await c.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(envelope.iv) }, key, fromB64(envelope.ciphertext));
    return new TextDecoder().decode(pt);
  } catch {
    throw new Error('Wrong passphrase, or the file is damaged.');
  }
}

// ---- cloud sync: one clinic key, every record sealed on the device before it is uploaded ----
// The key comes from a passphrase the clinic chooses (never sent anywhere) and a salt kept in the cloud, so every
// device derives the same key. Each ciphertext is bound to a label such as "patients/<id>" (AES-GCM additional data),
// so the server cannot swap one record's content into another record without detection.
export async function deriveSyncKey(passphrase, saltB64, iterations = KDF_ITERATIONS) {
  const c = await webcrypto();
  return aesKeyFrom(c, await importSecret(c, passphrase), fromB64(saltB64), iterations, false, ['encrypt', 'decrypt']);
}
export const newSyncSalt = async () => toB64(await randomBytes(16));

const labelBytes = label => new TextEncoder().encode(String(label));

// iv (12 bytes) followed by the ciphertext
export async function sealBytes(key, label, bytes) {
  const c = await webcrypto();
  const iv = c.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: labelBytes(label) }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return out;
}
export async function openBytes(key, label, data) {
  const c = await webcrypto();
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (buf.length < 29) throw new Error('DECRYPT');
  try {
    return new Uint8Array(await c.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12), additionalData: labelBytes(label) }, key, buf.subarray(12)));
  } catch {
    throw new Error('DECRYPT');
  }
}
export const sealJson = async (key, label, obj) => 'v1.' + toB64(await sealBytes(key, label, new TextEncoder().encode(JSON.stringify(obj))));
export async function openJson(key, label, text) {
  if (typeof text !== 'string' || !text.startsWith('v1.')) throw new Error('DECRYPT');
  return JSON.parse(new TextDecoder().decode(await openBytes(key, label, fromB64(text.slice(3)))));
}
// A small sealed value stored in the cloud so a device can tell at once whether the passphrase it was given is right.
export const makeKeyCheck = key => sealJson(key, 'keycheck', { smileplus: 1 });
export async function keyCheckOk(key, check) {
  try { return (await openJson(key, 'keycheck', check))?.smileplus === 1; } catch { return false; }
}

// A document file is sealed together with its type: [2-byte length][mime][bytes]
export function packFile(mime, data) {
  const m = new TextEncoder().encode(String(mime || 'application/octet-stream'));
  const body = data instanceof Uint8Array ? data : new Uint8Array(data);
  const out = new Uint8Array(2 + m.length + body.length);
  out[0] = m.length >> 8;
  out[1] = m.length & 255;
  out.set(m, 2);
  out.set(body, 2 + m.length);
  return out;
}
export function unpackFile(bytes) {
  const n = (bytes[0] << 8) | bytes[1];
  if (n === 0 || 2 + n > bytes.length) throw new Error('DECRYPT');
  const mime = new TextDecoder().decode(bytes.subarray(2, 2 + n));
  const data = bytes.slice(2 + n);
  return { mime, data: data.buffer };
}

// ---- sign-in password hashing (a screen gate, not disk encryption) ----
export const LOGIN_ITERATIONS = 150000;
export async function hashSecret(secret, saltB64, iterations = LOGIN_ITERATIONS) {
  const c = await webcrypto();
  const bits = await c.subtle.deriveBits({ name: 'PBKDF2', salt: fromB64(saltB64), iterations, hash: 'SHA-256' }, await importSecret(c, String(secret)), 256);
  return toB64(new Uint8Array(bits));
}
export async function newSecretRecord(secret) {
  const salt = toB64(await randomBytes(16));
  return { salt, hash: await hashSecret(secret, salt) };
}
// Always runs the full hash, even for an empty guess, so timing does not reveal anything.
export async function verifySecret(secret, { salt, hash } = {}) {
  if (!salt || !hash) return false;
  const got = fromB64(await hashSecret(secret, salt));
  const want = fromB64(hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

// ---- Google Sheets sign-in: what the app sends instead of the password ----
// The script (and the Sheet) only ever see this proof, never the password. It is slow to compute on purpose, so a leaked
// Sheet cannot be used to guess passwords quickly. The email is part of the salt.
export const PROOF_ITERATIONS = 200000;
export const loginProof = (email, password, iterations = PROOF_ITERATIONS) =>
  hashSecret(String(password ?? ''), toB64(new TextEncoder().encode('smileplus/proof/' + String(email ?? '').trim().toLowerCase())), iterations);
