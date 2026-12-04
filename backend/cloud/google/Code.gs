/**
 * Smile+ Clinic Manager - clinic cloud on Google Sheets (Apps Script).
 *
 * HOW TO USE (the app shows the same steps under Settings > Cloud sync):
 *   1. Create a new Google Sheet. Extensions > Apps Script. Paste ALL of this file, save.
 *   2. Deploy > New deployment > type "Web app": Execute as = Me, Who has access = Anyone. Deploy and allow access.
 *   3. Copy the Web app URL (ends with /exec). Reload the Sheet; a "Smile+ Clinic" menu appears: "Show setup code".
 *   4. In the app: Settings > Cloud sync > Google Sheets: paste the URL, choose your email + password, enter the setup code.
 *
 * WHAT IS STORED (all in this Sheet and one private Drive folder, owned by you):
 *   Users     staff logins. Only a salted hash of a hash of the password - never the password itself.
 *   Log       the change log. Every record is ENCRYPTED in the app before it is uploaded: this sheet holds unreadable text
 *             next to a record id, the kind of record, the time of the edit, the device and WHO (login email) made it.
 *   Patients, Appointments, Invoices ... (only if the owner switches on "Readable copy" in the app) one tab per kind of
 *             record, one row per record, one column per field, readable and filterable. Read-only: edits there are not read back.
 *   Index     the newest version of each record (used to settle conflicts).
 *   Counters  invoice / receipt numbers, so two desks never issue the same one.
 *   Meta      the clinic key check (a sealed test value, lets a device verify the clinic passphrase).
 *   Drive     a private folder "Smile+ Clinic Files" with the encrypted document pictures.
 *
 * "Anyone" access only means anyone may CALL the web app. Nothing is returned without a valid staff login.
 * Do not edit the Log, Index, Counters or Meta sheets by hand.
 */

const APP_NAME = 'smileplus-clinic';
const API_VERSION = 1;
const STORES = ['patients', 'appointments', 'visits', 'plans', 'invoices', 'payments', 'expenses', 'documents', 'messages', 'audit', 'settings'];
const SHEET_LOG = 'Log';
const SHEET_INDEX = 'Index';
const SHEET_USERS = 'Users';
const SHEET_COUNTERS = 'Counters';
const SHEET_META = 'Meta';
const LOG_HEAD = ['seq', 'store', 'id', 'updated_at', 'deleted', 'device', 'by', 'chunks', 'payload (encrypted, in pieces) ->'];
const INDEX_HEAD = ['key', 'updated_at', 'device', 'seq', 'deleted', 'payload_hash'];
const USERS_HEAD = ['email', 'name', 'role', 'salt', 'hash', 'active', 'version', 'created', 'last_login'];
const MIRROR_HEAD = ['id', 'updated_at', 'deleted', 'by'];
const LOG_FIXED = 8;              // columns before the payload pieces
const CHUNK = 45000;              // a cell holds 50,000 characters at most
const MAX_PAYLOAD = 1500000;      // characters per record
const MAX_FILE = 14000000;        // characters per document file (base64)
const MAX_PUSH_ROWS = 200;
const TOKEN_MS = 7 * 24 * 3600 * 1000;
const RENEW_WHEN_MS = 24 * 3600 * 1000;
const MAX_FAILS = 5;
const LOCK_SECONDS = 900;
const CODE_VALID_MS = 24 * 3600 * 1000;

class Fail extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

// ------------------------------------------------------------------------------------------------ entry points
function doGet() {
  return out_({ ok: true, data: { app: APP_NAME, version: API_VERSION, setup: usersCount_() === 0 } });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return out_({ ok: false, code: 'BAD', message: 'The request was not understood.' });
  }
  try {
    return out_({ ok: true, data: dispatch_(req) });
  } catch (err) {
    if (err instanceof Fail) return out_({ ok: false, code: err.code, message: err.message });
    console.error(err && err.stack ? err.stack : err);
    return out_({ ok: false, code: 'SERVER', message: 'The clinic script hit an error: ' + (err && err.message ? err.message : err) });
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function dispatch_(req) {
  const action = String(req.action || '');
  switch (action) {
    case 'status': return { app: APP_NAME, version: API_VERSION, setup: usersCount_() === 0 };
    case 'login': return login_(req);
    case 'bootstrap': return bootstrap_(req);
    case 'renew': return renew_(req);
  }
  const user = authed_(req.token);
  switch (action) {
    case 'pull': return pull_(req);
    case 'head': return { head: head_() };
    case 'push': return withLock_(() => push_(user, req));
    case 'setReadable': owner_(user); return withLock_(() => setReadable_(req));
    case 'counter': return withLock_(() => counter_(req));
    case 'getClinic': return getClinic_();
    case 'managedKey': return withLock_(managedKey_);
    case 'initClinic': return withLock_(() => initClinic_(req));
    case 'putFile': return putFile_(req);
    case 'getFile': return getFile_(req);
    case 'deleteFile': return deleteFile_(req);
    case 'changePassword': return withLock_(() => changePassword_(user, req));
    case 'listUsers': owner_(user); return listUsers_();
    case 'addUser': owner_(user); return withLock_(() => addUser_(req));
    case 'resetUser': owner_(user); return withLock_(() => resetUser_(req));
    case 'setActive': owner_(user); return withLock_(() => setActive_(user, req));
  }
  throw new Fail('BAD', 'Unknown request.');
}

// ------------------------------------------------------------------------------------------------ menu inside the Sheet
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Smile+ Clinic')
    .addItem('Show setup code', 'showSetupCode')
    .addItem('Check that everything is in place', 'selfCheck')
    .addToUi();
}

// A one-time code (valid 24 hours) that lets the owner create the first login in the app, or a new owner login if the
// old one is lost. Only people who can open this Sheet can get it.
function showSetupCode() {
  const code = randomCode_(10);
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SETUP_HASH', sha256_('setup:' + code));
  props.setProperty('SETUP_EXPIRES', String(Date.now() + CODE_VALID_MS));
  SpreadsheetApp.getUi().alert('Setup code', 'Enter this code in the app (Settings > Cloud sync):\n\n' + code + '\n\nIt works once and for 24 hours. Anyone who has it can create an owner login, so keep it private.', SpreadsheetApp.getUi().ButtonSet.OK);
  return code;
}

function selfCheck() {
  ensureAll_();
  const msg = 'Logins: ' + usersCount_() + '\nChanges stored: ' + head_() + '\nFiles folder: ' + filesFolder_().getName();
  SpreadsheetApp.getUi().alert('Smile+ Clinic cloud', msg + '\n\nIf the numbers show, the script is working.', SpreadsheetApp.getUi().ButtonSet.OK);
  return msg;
}

// ------------------------------------------------------------------------------------------------ small helpers
function clamp_(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
function nowIso_() { return new Date().toISOString(); }
function toHex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join(''); }
function sha256_(text) { return toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)); }
function md5_(text) { return toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8)); }
function same_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function randomCode_(n) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const raw = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  let s = '';
  for (let i = 0; i < n; i++) s += alphabet[parseInt(raw.substr(i * 2, 2), 16) % alphabet.length];
  return s;
}
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  try { lock.waitLock(25000); } catch (e) { throw new Fail('BUSY', 'The clinic cloud is busy. Try again in a moment.'); }
  try { return fn(); } finally { lock.releaseLock(); }
}

// ------------------------------------------------------------------------------------------------ sheets
function ensureSheet_(name, head) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    // plain text everywhere, otherwise Sheets turns "2026-12-04T10:15:00.123Z" into a date and long digit strings into numbers
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat('@');
    sh.getRange(1, 1, 1, head.length).setValues([head]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function ensureAll_() {
  ensureSheet_(SHEET_USERS, USERS_HEAD);
  ensureSheet_(SHEET_LOG, LOG_HEAD);
  ensureSheet_(SHEET_INDEX, INDEX_HEAD);
  ensureSheet_(SHEET_COUNTERS, ['key', 'n']);
  ensureSheet_(SHEET_META, ['key', 'value']);
}
function fit_(sh, rows, cols) {
  if (rows > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), Math.max(rows - sh.getMaxRows(), 1000));
  if (cols > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), cols - sh.getMaxColumns());
}
// Write a block of text cells starting at (row, 1).
function writeBlock_(sh, row, values) {
  if (!values.length) return;
  const width = values.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
  const padded = values.map(function (r) { const c = r.slice(); while (c.length < width) c.push(''); return c; });
  fit_(sh, row + padded.length - 1, width);
  sh.getRange(row, 1, padded.length, width).setNumberFormat('@').setValues(padded);
}
function readBlock_(sh, row, count, width) {
  if (count <= 0) return [];
  return sh.getRange(row, 1, count, width).getDisplayValues();
}
function table_(name, head) {
  const sh = ensureSheet_(name, head);
  const last = sh.getLastRow();
  return { sh: sh, rows: last > 1 ? readBlock_(sh, 2, last - 1, head.length) : [] };
}

// ------------------------------------------------------------------------------------------------ users and sign-in
// The app never sends the password. It sends "proof" = PBKDF2(password) computed on the device; this script only stores a
// salted hash of the proof, so even this Sheet does not hold anything that can be used to guess the password quickly.
function usersCount_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_USERS);
  return sh ? Math.max(0, sh.getLastRow() - 1) : 0;
}
function normEmail_(email) {
  const e = String(email || '').trim().toLowerCase();
  // a login ID: an email, or a short ID such as "Smile+" (letters, numbers and . _ @ + -)
  if (!/^[a-z0-9][a-z0-9._@+-]{1,63}$/.test(e)) throw new Fail('BAD', 'The login ID can use letters, numbers and . _ @ + - (2 to 64 characters, no spaces).');
  return e;
}
function checkProof_(proof) {
  const p = String(proof || '');
  if (!/^[A-Za-z0-9+/=]{40,64}$/.test(p)) throw new Fail('BAD', 'The password could not be read. Update the app and try again.');
  return p;
}
function userRows_() {
  const t = table_(SHEET_USERS, USERS_HEAD);
  return t.rows.map(function (r, i) {
    return { row: i + 2, email: r[0], name: r[1], role: r[2], salt: r[3], hash: r[4], active: r[5] === '1', version: Number(r[6]) || 1, created: r[7], last_login: r[8] };
  }).filter(function (u) { return u.email; });
}
function findUser_(email) {
  const list = userRows_();
  for (let i = 0; i < list.length; i++) if (list[i].email === email) return list[i];
  return null;
}
function saveUser_(u) {
  const sh = ensureSheet_(SHEET_USERS, USERS_HEAD);
  const vals = [[u.email, u.name || '', u.role, u.salt, u.hash, u.active ? '1' : '0', String(u.version), u.created || nowIso_()]];
  if (u.last_login !== undefined) vals[0].push(u.last_login); // otherwise the last-login cell is left as it is
  writeBlock_(sh, u.row || sh.getLastRow() + 1, vals);
}
function touchLogin_(u) {
  const sh = ensureSheet_(SHEET_USERS, USERS_HEAD);
  fit_(sh, u.row, USERS_HEAD.length);
  sh.getRange(u.row, 9, 1, 1).setNumberFormat('@').setValues([[nowIso_()]]);
}
function passHash_(salt, proof) { return sha256_(salt + ':' + proof); }

function secret_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('TOKEN_SECRET');
  if (!s) {
    s = (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('TOKEN_SECRET', s);
  }
  return s;
}
function makeToken_(user) {
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ u: user.email, v: user.version, e: Date.now() + TOKEN_MS }));
  const sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, secret_()));
  return payload + '.' + sig;
}
function session_(user) {
  const token = makeToken_(user);
  return { token: token, expires_at: Date.now() + TOKEN_MS, email: user.email, name: user.name || '', role: user.role };
}
function authed_(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) throw new Fail('AUTH', 'Sign in again.');
  const sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(parts[0], secret_()));
  if (!same_(sig, parts[1])) throw new Fail('AUTH', 'Sign in again.');
  let p;
  try { p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()); } catch (e) { throw new Fail('AUTH', 'Sign in again.'); }
  if (!p || !p.e || p.e < Date.now()) throw new Fail('AUTH', 'Sign in again.');
  const user = findUser_(p.u);
  if (!user || !user.active || user.version !== p.v) throw new Fail('AUTH', 'Sign in again.');
  return user;
}
function owner_(user) {
  if (user.role !== 'owner') throw new Fail('FORBIDDEN', 'Only the owner can do that.');
}

function throttled_(email) {
  const cache = CacheService.getScriptCache();
  return Number(cache.get('fail:' + email) || 0) >= MAX_FAILS;
}
function noteFailure_(email) {
  const cache = CacheService.getScriptCache();
  cache.put('fail:' + email, String(Number(cache.get('fail:' + email) || 0) + 1), LOCK_SECONDS);
  Utilities.sleep(400); // slows guessing
}

function login_(req) {
  const email = normEmail_(req.email);
  const proof = checkProof_(req.proof);
  if (throttled_(email)) throw new Fail('LOCKED', 'Too many wrong attempts. Wait 15 minutes and try again.');
  const user = findUser_(email);
  const ok = user && user.active && same_(user.hash, passHash_(user.salt, proof));
  if (!ok) { noteFailure_(email); throw new Fail('LOGIN', 'The email or password is not right.'); }
  CacheService.getScriptCache().remove('fail:' + email);
  try { touchLogin_(user); } catch (e) { /* only a convenience for the owner's overview */ }
  return session_(user);
}

function renew_(req) {
  const user = authed_(req.token);
  return session_(user);
}

function bootstrap_(req) {
  const email = normEmail_(req.email);
  const proof = checkProof_(req.proof);
  const props = PropertiesService.getScriptProperties();
  const expires = Number(props.getProperty('SETUP_EXPIRES') || 0);
  const hash = props.getProperty('SETUP_HASH');
  if (throttled_('setup')) throw new Fail('LOCKED', 'Too many wrong attempts. Wait 15 minutes and try again.');
  if (!hash || expires < Date.now()) throw new Fail('SETUP_CODE', 'There is no valid setup code. In the Google Sheet open the "Smile+ Clinic" menu > Show setup code.');
  if (!same_(hash, sha256_('setup:' + String(req.setupCode || '').trim().toUpperCase()))) { noteFailure_('setup'); throw new Fail('SETUP_CODE', 'That setup code is not right.'); }
  return withLock_(function () {
    ensureAll_();
    const existing = findUser_(email);
    const salt = Utilities.getUuid();
    const user = { row: existing && existing.row, email: email, name: String(req.name || '').slice(0, 80), role: 'owner', salt: salt, hash: passHash_(salt, proof), active: true, version: (existing ? existing.version : 0) + 1, created: existing && existing.created };
    saveUser_(user);
    props.deleteProperty('SETUP_HASH');
    props.deleteProperty('SETUP_EXPIRES');
    const made = findUser_(email);
    try { touchLogin_(made); } catch (e) { /* convenience only */ }
    return session_(made);
  });
}

function listUsers_() {
  return userRows_().map(function (u) { return { email: u.email, name: u.name, role: u.role, active: u.active, last_login: u.last_login || '' }; });
}
function addUser_(req) {
  const email = normEmail_(req.email);
  const proof = checkProof_(req.proof);
  if (findUser_(email)) throw new Fail('EXISTS', 'That email already has a login.');
  const salt = Utilities.getUuid();
  saveUser_({ email: email, name: String(req.name || '').slice(0, 80), role: req.role === 'owner' ? 'owner' : 'staff', salt: salt, hash: passHash_(salt, proof), active: true, version: 1 });
  return { email: email };
}
function resetUser_(req) {
  const email = normEmail_(req.email);
  const proof = checkProof_(req.proof);
  const u = findUser_(email);
  if (!u) throw new Fail('NOT_FOUND', 'No login for that email.');
  const salt = Utilities.getUuid();
  saveUser_({ row: u.row, email: u.email, name: u.name, role: u.role, salt: salt, hash: passHash_(salt, proof), active: true, version: u.version + 1, created: u.created });
  CacheService.getScriptCache().remove('fail:' + email);
  return { email: email };
}
function setActive_(me, req) {
  const email = normEmail_(req.email);
  const u = findUser_(email);
  if (!u) throw new Fail('NOT_FOUND', 'No login for that email.');
  if (u.email === me.email) throw new Fail('BAD', 'You cannot switch off your own login.');
  saveUser_({ row: u.row, email: u.email, name: u.name, role: u.role, salt: u.salt, hash: u.hash, active: !!req.active, version: u.version + 1, created: u.created });
  return { email: email, active: !!req.active };
}
function changePassword_(user, req) {
  const oldProof = checkProof_(req.proof);
  const newProof = checkProof_(req.newProof);
  if (!same_(user.hash, passHash_(user.salt, oldProof))) throw new Fail('LOGIN', 'The current password is not right.');
  const salt = Utilities.getUuid();
  saveUser_({ row: user.row, email: user.email, name: user.name, role: user.role, salt: salt, hash: passHash_(salt, newProof), active: true, version: user.version + 1, created: user.created });
  return session_(findUser_(user.email));
}

// ------------------------------------------------------------------------------------------------ the change log
// Log row r holds change number r-1. New changes are only ever appended, so a device that remembers "I have everything up to
// number N" reads straight from row N+2 onwards. The Index sheet remembers the newest change of every record.
function head_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_LOG);
  return sh ? Math.max(0, sh.getLastRow() - 1) : 0;
}
function loadIndex_() {
  const t = table_(SHEET_INDEX, INDEX_HEAD);
  const map = {};
  t.rows.forEach(function (r, i) {
    if (r[0]) map[r[0]] = { row: i + 2, updated_at: r[1], device: r[2], seq: Number(r[3]) || 0, deleted: r[4] === '1', hash: r[5] };
  });
  return map;
}
function logRowToRecord_(v, seq) {
  const n = Number(v[7]) || 0;
  const deleted = v[4] === '1';
  let payload = null;
  if (!deleted) {
    payload = '';
    for (let i = 0; i < n; i++) payload += v[LOG_FIXED + i];
  }
  return { store: v[1], id: v[2], updated_at: v[3], deleted: deleted, payload: payload, device: v[5], by: v[6], seq: seq };
}

function pull_(req) {
  const since = Math.max(0, Math.floor(Number(req.since) || 0));
  const lim = clamp_(Math.floor(Number(req.lim) || 300), 1, 500);
  const head = head_();
  if (since >= head) return { rows: [], next: since, more: false, head: head };
  const log = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_LOG);
  const count = Math.min(lim, head - since);
  const width = log.getLastColumn();
  const block = readBlock_(log, since + 2, count, width);
  const index = loadIndex_();
  const rows = [];
  block.forEach(function (v, i) {
    const seq = since + 1 + i;
    const cur = index[v[1] + '/' + v[2]];
    if (cur && cur.seq === seq) rows.push(logRowToRecord_(v, seq)); // older versions of a record are skipped
  });
  return { rows: rows, next: since + count, more: since + count < head, head: head };
}

function validRow_(r, horizon) {
  const store = String(r.store || '');
  const id = String(r.id || '');
  const ua = String(r.updated_at || '');
  const deleted = r.deleted === true;
  const payload = r.payload == null ? null : String(r.payload);
  if (STORES.indexOf(store) < 0) throw new Fail('BAD', 'Unknown kind of record.');
  if (id.length < 1 || id.length > 80) throw new Fail('BAD', 'Bad record id.');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(ua)) throw new Fail('BAD', 'Bad time.');
  if (ua > horizon) throw new Fail('CLOCK', 'The date or time on this device is wrong.');
  if (payload !== null && payload.length > MAX_PAYLOAD) throw new Fail('BAD', 'The record is too large.');
  if (!deleted && payload === null) throw new Fail('BAD', 'Missing content.');
  const plain = r.plain && typeof r.plain === 'object' && !Array.isArray(r.plain) ? r.plain : null;
  return { store: store, id: id, ua: ua, deleted: deleted, payload: deleted ? '' : payload, plain: plain };
}

function push_(user, req) {
  const rows = req.rows;
  const device = String(req.device_id || '').slice(0, 80);
  if (!Array.isArray(rows) || rows.length > MAX_PUSH_ROWS) throw new Fail('BAD', 'Bad request.');
  ensureAll_();
  const horizon = new Date(Date.now() + 3600 * 1000).toISOString();
  const clean = rows.map(function (r) { return validRow_(r, horizon); }); // all-or-nothing: nothing is written if one row is bad
  const index = loadIndex_();
  const log = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_LOG);
  let seq = head_();
  const logRows = [];
  const dirty = {};
  const rejected = [];
  let accepted = 0;
  clean.forEach(function (r) {
    const key = r.store + '/' + r.id;
    const cur = index[key];
    const hash = r.deleted ? '' : md5_(r.payload);
    let take = false;
    if (!cur) take = true;
    else if (r.store === 'audit') take = false; // the audit log is append-only
    else if (r.ua === cur.updated_at && device === cur.device && hash === cur.hash) take = false; // the same upload again
    else if (r.ua > cur.updated_at || (r.ua === cur.updated_at && device >= cur.device)) take = true; // newer wins; a tie goes to the higher device id
    else rejected.push(key);
    if (!take) return;
    seq += 1;
    const pieces = [];
    for (let i = 0; i < r.payload.length; i += CHUNK) pieces.push(r.payload.substr(i, CHUNK));
    logRows.push([String(seq), r.store, r.id, r.ua, r.deleted ? '1' : '0', device, user.email, String(pieces.length)].concat(pieces));
    const entry = { row: cur ? cur.row : null, key: key, updated_at: r.ua, device: device, seq: seq, deleted: r.deleted, hash: hash };
    index[key] = entry;
    dirty[key] = entry;
    accepted += 1;
  });
  if (logRows.length) {
    writeBlock_(log, head_() + 2, logRows);
    writeIndex_(index, dirty);
  }
  const rejectedRows = rejected.map(function (key) {
    const cur = index[key];
    return logRowToRecord_(readBlock_(log, cur.seq + 1, 1, log.getLastColumn())[0], cur.seq);
  });
  const readable = metaGet_('readable') === '1';
  if (readable) {
    // The readable copy is only a convenience view, derived from what devices send. It never takes part in syncing,
    // so a problem here must not stop a push; "Check and resend everything" in the app repairs it.
    try { mirror_(clean, user.email); } catch (err) { console.error('mirror: ' + (err && err.stack ? err.stack : err)); }
  }
  return { accepted: accepted, rejected: rejectedRows, head: head_(), readable: readable };
}

// ------------------------------------------------------------------------------------------------ readable copy (optional)
// When the owner switches it on, devices also send each record as plain fields, and every kind of record gets its own tab
// (Patients, Appointments, Invoices ...): one row per record, one column per field, plus who changed it last. Money is in
// paise (1/100 rupee), as in the app. The copy is read-only for people: edits made in these tabs are never read back.
function mirrorCell_(v) {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > CHUNK ? s.substr(0, CHUNK) : s;
}
function mirror_(rows, by) {
  const groups = {};
  rows.forEach(function (r) { if (r.deleted || r.plain) (groups[r.store] = groups[r.store] || []).push(r); });
  Object.keys(groups).forEach(function (store) {
    const sh = ensureSheet_(store.charAt(0).toUpperCase() + store.slice(1), MIRROR_HEAD);
    let head = readBlock_(sh, 1, 1, Math.max(sh.getLastColumn(), MIRROR_HEAD.length))[0].filter(function (c) { return c !== ''; });
    const last = sh.getLastRow();
    const where = {};
    (last > 1 ? readBlock_(sh, 2, last - 1, 2) : []).forEach(function (r, i) { where[r[0]] = { row: i + 2, ua: r[1] }; });
    const fresh = [];
    groups[store].forEach(function (r) {
      const cur = where[r.id];
      if (cur && cur.ua > r.ua) return;                 // the copy already holds a newer edit
      if (r.deleted) {
        if (cur) writeBlock_(sh, cur.row, [[r.id, r.ua, '1', by]]);
        return;
      }
      Object.keys(r.plain).forEach(function (k) { if (k !== 'id' && head.indexOf(k) < 0) head.push(k); });
      const line = head.map(function (col, i) {
        if (i === 0) return r.id;
        if (i === 1) return r.ua;
        if (i === 2) return '0';
        if (i === 3) return by;
        return mirrorCell_(r.plain[col]);
      });
      if (cur) writeBlock_(sh, cur.row, [line]);
      else fresh.push(line);
    });
    if (head.length > MIRROR_HEAD.length) writeBlock_(sh, 1, [head]);
    if (fresh.length) {
      const width = head.length;
      writeBlock_(sh, sh.getLastRow() + 1, fresh.map(function (l) { while (l.length < width) l.push(''); return l; }));
    }
  });
}
function setReadable_(req) {
  ensureAll_();
  metaSet_('readable', req.readable === true ? '1' : '0');
  return { readable: req.readable === true };
}

function writeIndex_(index, dirty) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_INDEX);
  const keys = Object.keys(dirty);
  let next = sh.getLastRow() + 1;
  const appended = [];
  keys.forEach(function (key) {
    const e = dirty[key];
    const line = [key, e.updated_at, e.device, String(e.seq), e.deleted ? '1' : '0', e.hash];
    if (e.row) writeBlock_(sh, e.row, [line]);
    else { e.row = next++; appended.push(line); }
  });
  if (appended.length) writeBlock_(sh, next - appended.length, appended);
}

// ------------------------------------------------------------------------------------------------ invoice / receipt counters
function counter_(req) {
  const key = String(req.k || '');
  if (!/^[A-Za-z0-9_.\/-]{1,40}$/.test(key)) throw new Fail('BAD', 'Bad counter.');
  const floor = clamp_(Math.floor(Number(req.floor) || 0), 0, 100000000);
  const t = table_(SHEET_COUNTERS, ['key', 'n']);
  let row = 0;
  let cur = 0;
  t.rows.forEach(function (r, i) { if (r[0] === key) { row = i + 2; cur = Number(r[1]) || 0; } });
  const n = Math.max(cur, floor) + 1;
  writeBlock_(t.sh, row || t.sh.getLastRow() + 1, [[key, String(n)]]);
  return { n: n };
}

// ------------------------------------------------------------------------------------------------ the clinic key check
function metaGet_(key) {
  const t = table_(SHEET_META, ['key', 'value']);
  for (let i = 0; i < t.rows.length; i++) if (t.rows[i][0] === key) return t.rows[i][1];
  return null;
}
function metaSet_(key, value) {
  const t = table_(SHEET_META, ['key', 'value']);
  let row = 0;
  t.rows.forEach(function (r, i) { if (r[0] === key) row = i + 2; });
  writeBlock_(t.sh, row || t.sh.getLastRow() + 1, [[key, value]]);
}
function getClinic_() {
  ensureAll_();
  const salt = metaGet_('kdf_salt');
  if (!salt) return { clinic: null };
  return { clinic: { kdf_salt: salt, key_check: metaGet_('key_check'), readable: metaGet_('readable') === '1' } };
}
// The hosted app has nothing to type: the key that seals the data is made once by the script, kept in its private
// properties, and handed to anyone who has signed in. (The Sheet alone does not hold it; whoever can open this Sheet's
// Apps Script project - the owner - can read it.)
function managedKey_() {
  const props = PropertiesService.getScriptProperties();
  let pass = props.getProperty('CLINIC_PASS');
  if (!pass) {
    pass = (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('CLINIC_PASS', pass);
  }
  return { passphrase: pass };
}
function initClinic_(req) {
  ensureAll_();
  const salt = String(req.salt || '');
  const check = String(req.check_text || '');
  if (salt.length < 16 || salt.length > 64 || check.length < 1 || check.length > 2000) throw new Fail('BAD', 'Bad request.');
  if (!metaGet_('kdf_salt')) {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_META);
    writeBlock_(sh, sh.getLastRow() + 1, [['kdf_salt', salt], ['key_check', check], ['created', nowIso_()]]);
    if (req.managed === true) metaSet_('readable', '1'); // hosted setup: the readable tabs start switched on (the owner can switch them off)
  }
  return getClinic_(); // whoever got there first decides
}

// ------------------------------------------------------------------------------------------------ document files (private Drive folder)
function filesFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FILES_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* recreate below */ } }
  const folder = DriveApp.createFolder('Smile+ Clinic Files');
  props.setProperty('FILES_FOLDER', folder.getId());
  return folder;
}
function fileId_(id) {
  const s = String(id || '');
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(s)) throw new Fail('BAD', 'Unexpected file name.');
  return s;
}
function putFile_(req) {
  const id = fileId_(req.id);
  const data = String(req.data || '');
  if (!data || data.length > MAX_FILE) throw new Fail('BAD', 'The file is empty or too large.');
  const folder = filesFolder_();
  const found = folder.getFilesByName(id);
  if (found.hasNext()) found.next().setContent(data);
  else folder.createFile(id, data, 'text/plain');
  return { ok: true };
}
function getFile_(req) {
  const found = filesFolder_().getFilesByName(fileId_(req.id));
  if (!found.hasNext()) return { data: null };
  return { data: found.next().getBlob().getDataAsString() };
}
function deleteFile_(req) {
  const found = filesFolder_().getFilesByName(fileId_(req.id));
  while (found.hasNext()) found.next().setTrashed(true);
  return { ok: true };
}
