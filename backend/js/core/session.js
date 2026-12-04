// "Stay signed in": remembers a successful sign-in on this device so a page refresh, or closing and re-opening the app,
// does not ask for the User ID and password again until the person has been away for the chosen time (default 1 hour).
//
// Only a small marker is kept (who, until when, a stamp of the login record). The password is never stored. The marker
// is renewed while the app is being used, so working all day never signs anyone out; Sign out, the idle timeout and
// changing the password all remove it. Like the sign-in itself this is a screen gate for the clinic computer, not
// encryption (see login.js): someone who can open this browser's developer tools could forge the marker, but the same
// person could already read the database directly.
//
// `storage` is the browser's localStorage (injected so the rules can be tested in Node). Every call survives a storage
// that is missing or refuses to write (private windows, blocked site data): the person is then simply asked to sign in.
import { normUser } from './login.js';

export const SESSION_KEY = 'smileplus.session';
export const FAIL_KEY = 'smileplus.loginfail';
export const NEVER_WINDOW_MIN = 24 * 60; // "Never sign out" still asks again after a day away from the app
export const MAX_WINDOW_MS = NEVER_WINDOW_MIN * 60000;

export const windowMs = autoLockMin => (Number(autoLockMin) > 0 ? Number(autoLockMin) : NEVER_WINDOW_MIN) * 60000;

// A short fingerprint of the login record, so changing the User ID or password ends every remembered session.
export function loginStamp(rec) {
  if (!rec) return '';
  const src = `${rec.user}|${rec.changedAt || ''}|${rec.salt || ''}|${rec.hash || ''}`;
  let a = 0x811c9dc5, b = 0x01000193; // two FNV-style passes: not a security hash, just a change detector
  for (let i = 0; i < src.length; i++) { a = Math.imul(a ^ src.charCodeAt(i), 0x01000193) >>> 0; b = Math.imul(b + src.charCodeAt(i), 0x85ebca6b) >>> 0; }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

function read(storage, key) {
  try { const raw = storage?.getItem(key); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function write(storage, key, value) {
  try { storage?.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
function remove(storage, key) {
  try { storage?.removeItem(key); } catch { /* nothing to do */ }
}

// The remembered sign-in, or null when there is none, it ran out, or it looks tampered with.
export function readSession(storage, now = Date.now()) {
  const s = read(storage, SESSION_KEY);
  if (!s || typeof s.user !== 'string' || typeof s.stamp !== 'string' || !Number.isFinite(s.exp)) return null;
  if (s.exp <= now) return null;
  if (s.exp - now > MAX_WINDOW_MS + 60000) return null; // further ahead than any setting allows: the clock was changed or the value edited
  return s;
}

export function startSession(storage, { user, stamp }, autoLockMin, now = Date.now()) {
  return write(storage, SESSION_KEY, { user: normUser(user), stamp, exp: now + windowMs(autoLockMin), at: now });
}

// Pushes the end of a valid session forward. Called while the app is in use, so it is cheap and does nothing otherwise.
export function touchSession(storage, autoLockMin, now = Date.now()) {
  const s = readSession(storage, now);
  if (!s) return false;
  return write(storage, SESSION_KEY, { ...s, exp: now + windowMs(autoLockMin), at: now });
}

export const endSession = storage => remove(storage, SESSION_KEY);

// True when this device may open the app without asking: a live marker for the same login record that is saved now.
export function canResume(storage, record, now = Date.now()) {
  if (!record) return false;
  const s = readSession(storage, now);
  return !!s && s.user === normUser(record.user) && s.stamp === loginStamp(record);
}

// ---- wrong-password counter that survives a page refresh (otherwise reloading would reset the 5-tries limit) ----
export const FAIL_LIMIT = 5;
export const LOCKOUT_MS = 30000;

export function lockoutLeftMs(storage, now = Date.now()) {
  const f = read(storage, FAIL_KEY);
  return f && Number.isFinite(f.until) ? Math.max(0, f.until - now) : 0;
}

// Records a wrong attempt; returns { locked: boolean, left: attemptsRemaining }.
export function recordFailure(storage, now = Date.now()) {
  const f = read(storage, FAIL_KEY) || {};
  const recent = Number.isFinite(f.at) && now - f.at < 10 * 60000; // old failures are forgotten
  const count = (recent && Number.isFinite(f.count) ? f.count : 0) + 1;
  if (count >= FAIL_LIMIT) { write(storage, FAIL_KEY, { count: 0, at: now, until: now + LOCKOUT_MS }); return { locked: true, left: 0 }; }
  write(storage, FAIL_KEY, { count, at: now, until: 0 });
  return { locked: false, left: FAIL_LIMIT - count };
}
export const clearFailures = storage => remove(storage, FAIL_KEY);
