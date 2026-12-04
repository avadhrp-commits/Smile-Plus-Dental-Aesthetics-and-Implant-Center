// The single shared sign-in for the clinic computer.
// It is a gate against casual access (a patient walking past the desk, a colleague at the wrong PC),
// not disk encryption: anyone with access to this browser profile could still read the database.
//
// The login lives in its own `meta` record (id 'login'), deliberately NOT inside `settings`:
//  - backup files never contain the password hash, so a leaked backup cannot be used to guess it,
//  - restoring a backup never changes who can sign in,
//  - until someone changes it in Settings > Security, the built-in starting login below is used.
import { newSecretRecord, verifySecret } from './crypto.js';
import { DEFAULT_LOGIN } from './defaultlogin.js';

// Starting login: User ID "Smile+". The password is stored only as a salted PBKDF2 hash (see defaultlogin.js).
// In the hosted build it is null: until the device is connected to the clinic Sheet there is no login at all.
export { DEFAULT_LOGIN };

export const MIN_PASSWORD = 4;
export const normUser = s => String(s ?? '').trim().toLowerCase();

export const loginRecord = store => store.getMeta('login') || DEFAULT_LOGIN;
export const usingDefaultLogin = store => !store.getMeta('login');

// User ID is not case-sensitive; the password is. The password hash is always computed so a wrong
// User ID takes as long as a wrong password.
export async function checkLogin(userId, password, rec) {
  if (!rec) return false;
  const passwordOk = await verifySecret(password, rec);
  return passwordOk && normUser(userId) === normUser(rec.user);
}

export async function saveLogin(store, userId, password) {
  const user = String(userId ?? '').trim();
  if (!user) throw new Error('The User ID cannot be empty.');
  if (user.length > 40) throw new Error('The User ID is too long (40 characters at most).');
  if (String(password ?? '').length < MIN_PASSWORD) throw new Error(`The password must be at least ${MIN_PASSWORD} characters.`);
  const rec = await newSecretRecord(password);
  return store.setMeta('login', { user, salt: rec.salt, hash: rec.hash, changedAt: new Date().toISOString() });
}
