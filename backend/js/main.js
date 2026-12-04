// App bootstrap: database, sign-in screen, sidebar shell, hash router, reminder ticker.
import './core/compat.js'; // first: older phones need these fill-ins before any other file runs
import { store } from './core/store.js';
import { h, $, clear, icon, toast, modal, btn, field, closeAllModals, avatar } from './core/ui.js';
import { checkLogin, loginRecord } from './core/login.js';
import { loginStamp, startSession, touchSession, readSession, endSession, canResume, lockoutLeftMs, recordFailure, clearFailures } from './core/session.js';
import { currentQueue } from './core/queue.js';
import { backupHealth, startAutoBackup, reauthorizeFolder } from './core/autobackup.js';
import { norm, debounce } from './core/util.js';
import { go } from './core/nav.js';
import { cloudSync } from './core/syncrunner.js';

// The app must never run inside another site's page (clickjacking: invisible frame, real clicks). The hosting used here cannot
// send an X-Frame-Options header, so the page refuses by itself and breaks out when it can.
if (window.top !== window.self) {
  try { window.top.location.href = window.location.href; } catch { /* a sandboxed frame is not allowed to move its parent */ }
  throw new Error('Smile+ Clinic Manager does not run inside another page.');
}

const ROUTES = {
  dashboard: { title: 'Dashboard', icon: 'home', load: () => import('./views/dashboard.js') },
  appointments: { title: 'Appointments', icon: 'calendar', load: () => import('./views/appointments.js') },
  patients: { title: 'Patients', icon: 'users', load: () => import('./views/patients.js') },
  plans: { title: 'Treatment plans', icon: 'plan', load: () => import('./views/plans.js') },
  visit: { title: 'Visit & prescription', icon: 'pill', hidden: true, load: () => import('./views/visit.js') }, // opened from an appointment, not from the menu
  medicines: { title: 'Medicines', icon: 'pill', load: () => import('./views/medicines.js') },
  billing: { title: 'Billing', icon: 'receipt', load: () => import('./views/billing.js') },
  expenses: { title: 'Expenses', icon: 'wallet', load: () => import('./views/expenses.js') },
  documents: { title: 'Documents', icon: 'folder', load: () => import('./views/documents.js') },
  reports: { title: 'Reports', icon: 'chart', load: () => import('./views/reports.js') },
  messages: { title: 'WhatsApp', icon: 'chat', load: () => import('./views/messages.js') },
  settings: { title: 'Settings', icon: 'gear', load: () => import('./views/settings.js') },
  help: { title: 'Help', icon: 'help', load: () => import('./views/help.js') },
};

// `locked` starts true: nothing is rendered until someone has signed in.
const state = { cleanup: null, route: null, token: 0, locked: true, lastQueueCount: 0, lastUser: '', autoBackup: null, sessionStored: false };
let armIdle = () => {};
let recheckSession = () => {};
const memory = () => { try { return window.localStorage; } catch { return null; } }; // null when the browser blocks site storage

// ------------------------------------------------------------------ routing
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const [route = 'dashboard', id = ''] = path.split('/').filter(Boolean).concat(['', '']).slice(0, 2);
  return { route: route || 'dashboard', id: decodeURIComponent(id), params: new URLSearchParams(query) };
}
const collectScroll = root => new Map([...root.querySelectorAll('[data-scroll-key]')].map(el => [el.dataset.scrollKey, [el.scrollTop, el.scrollLeft]]));
function restoreScroll(root, saved) {
  for (const el of root.querySelectorAll('[data-scroll-key]')) {
    const pos = saved.get(el.dataset.scrollKey);
    if (pos) [el.scrollTop, el.scrollLeft] = pos;
  }
}

async function renderRoute(preserve = false) {
  if (state.locked) return;
  const token = ++state.token;
  const { route, id, params } = parseHash();
  const key = ROUTES[route] ? route : 'dashboard';
  let mod;
  try {
    mod = await ROUTES[key].load();
  } catch (e) { // typically a weak mobile signal: the page's file did not arrive. Say so instead of leaving a blank screen.
    console.error(e);
    if (token !== state.token) return;
    state.cleanup?.();
    state.cleanup = null;
    clear($('#page')).append(h('div', { class: 'card stack' }, h('h2', 'This page could not be loaded'),
      h('p', { class: 'muted' }, 'The connection dropped while the page was loading. Your data is safe. Check the signal and try again.'),
      h('div', { class: 'row' }, btn('Try again', () => renderRoute(), { kind: 'primary' }), btn('Reload the app', () => location.reload(), { kind: 'secondary' }))));
    $('#page-title').textContent = ROUTES[key].title;
    return;
  }
  if (token !== state.token) return;
  const page = $('#page');
  const saved = collectScroll(page);
  const winY = preserve && state.route === key ? window.scrollY : 0;
  state.cleanup?.();
  state.cleanup = null;
  clear(page);
  try {
    state.cleanup = mod.render({ root: page, id, params, go, refresh: () => renderRoute(true) }) || null;
  } catch (e) {
    console.error(e);
    page.append(h('div', { class: 'card' }, h('h2', 'Something went wrong'), h('p', { class: 'muted' }, String(e.message || e)), btn('Back to dashboard', () => go('dashboard'), { kind: 'primary' })));
  }
  restoreScroll(page, saved);
  window.scrollTo(0, winY);
  state.route = key;
  $('#page-title').textContent = ROUTES[key].title;
  document.title = `${ROUTES[key].title} - Smile+ Clinic Manager`;
  const lit = key === 'visit' ? 'appointments' : key; // the visit page belongs to Appointments in the menu
  for (const a of document.querySelectorAll('.nav a')) a.classList.toggle('active', a.dataset.route === lit);
  document.getElementById('app').classList.remove('nav-open');
}

// ------------------------------------------------------------------ shell
async function quickAdd() {
  const m = modal({
    title: 'Create new', size: 'sm',
    body: h('div', { class: 'stack' }, [
      ['calendar', 'Appointment', async () => (await import('./views/appointments.js')).openAppointmentForm({})],
      ['users', 'Patient', async () => (await import('./views/patients.js')).openPatientForm({})],
      ['receipt', 'Invoice', async () => (await import('./views/billing.js')).openInvoiceForm({})],
      ['rupee', 'Record a payment', async () => (await import('./views/billing.js')).openPaymentForm({})],
      ['wallet', 'Expense', async () => (await import('./views/expenses.js')).openExpenseForm({})],
    ].map(([ico, label, fn]) => btn(label, () => { m.close(); fn(); }, { kind: 'secondary', ico }))),
  });
}

function globalSearch() {
  const input = h('input', { type: 'search', placeholder: 'Search patients - name or phone  ( / )', 'aria-label': 'Search patients', autocomplete: 'off' });
  const results = h('div', { class: 'search-results', hidden: true });
  const open = id => { results.hidden = true; input.value = ''; go('patients/' + id); };
  const update = () => {
    const q = norm(input.value);
    const digits = input.value.replace(/\D/g, '');
    if (!q) { results.hidden = true; return; }
    const found = store.list('patients')
      .filter(p => !p.erased && (norm(p.name).includes(q) || (digits.length >= 3 && String(p.phone || '').replace(/\D/g, '').includes(digits))))
      .slice(0, 7);
    clear(results);
    if (!found.length) results.append(h('div', { class: 'empty small' }, 'No patients found'));
    for (const p of found) results.append(h('button', { type: 'button', class: 'picker-item', onMousedown: e => { e.preventDefault(); open(p.id); } }, avatar(p.name, 26), h('span', h('strong', p.name), h('small', p.phone || 'no phone'))));
    results.hidden = false;
  };
  input.addEventListener('input', update);
  input.addEventListener('blur', () => setTimeout(() => (results.hidden = true), 120));
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') results.querySelector('.picker-item')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    if (e.key === 'Escape') { input.value = ''; results.hidden = true; input.blur(); }
  });
  return { el: h('div', { class: 'search-box' }, icon('search', 16), input, results), input };
}

const fmtTime = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// The little cloud button in the top bar: whether this device is in step with the others.
const SYNC_LOOK = {
  off: ['Not synced', 'grey'], syncing: ['Syncing...', 'ok'], synced: ['Live', 'ok'], offline: ['Offline', 'warn'],
  signin: ['Sign in to sync', 'warn'], key: ['Passphrase needed', 'warn'], error: ['Sync problem', 'bad'],
};
function syncChip() {
  const el = h('button', { class: 'sync-chip', type: 'button', onClick: () => go('settings?section=cloud') });
  const paint = s => {
    const [label, tone] = SYNC_LOOK[s.state] || SYNC_LOOK.off;
    const waiting = s.pending > 0 && s.state !== 'off' && s.state !== 'syncing' ? ` - ${s.pending} waiting` : '';
    const when = s.lastSyncAt ? `Last synced ${fmtTime(s.lastSyncAt)}. ` : '';
    el.className = `sync-chip ${tone === 'grey' ? '' : 'tone-' + tone}${s.state === 'syncing' ? ' busy' : ''}`;
    el.replaceChildren(icon('cloud', 16), h('span', label + waiting));
    el.title = s.state === 'off' ? 'This device keeps its own copy only. Click to sync with your other devices.' : `${when}${s.message || ''}`.trim() || 'Live: changes on any device appear here within a few seconds, with nothing to tap.';
    const foot = $('#where-data');
    if (foot) foot.textContent = s.state === 'off' ? 'Data stays on this device' : 'Synced across your devices';
  };
  cloudSync.onChange(() => paint(cloudSync.status()));
  paint(cloudSync.status());
  return el;
}

function buildShell() {
  const app = $('#app');
  const search = globalSearch();
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, Object.entries(ROUTES).filter(([k, r]) => k !== 'help' && k !== 'settings' && !r.hidden).map(([k, r]) =>
    h('a', { href: '#/' + k, 'data-route': k }, icon(r.icon, 19), h('span', r.title), k === 'messages' && h('b', { class: 'count', id: 'msg-count', hidden: true }, '0')),
  ));
  const foot = h('div', { class: 'sidebar-foot' },
    h('nav', { class: 'nav' }, ['settings', 'help'].map(k => h('a', { href: '#/' + k, 'data-route': k }, icon(ROUTES[k].icon, 19), h('span', ROUTES[k].title)))),
    h('div', btn('Sign out', () => lock(), { kind: 'secondary', ico: 'lock', small: true })),
    h('span', { class: 'small', id: 'where-data' }, 'Data stays on this device'),
  );
  clear(app).append(
    h('aside', { class: 'sidebar' }, h('div', { class: 'brand' }, h('img', { src: 'assets/icon-192.png', alt: '' }), h('div', h('strong', 'Smile+'), h('span', 'Clinic Manager'))), nav, foot),
    h('div', { class: 'nav-scrim', onClick: () => app.classList.remove('nav-open') }),
    h('div', { class: 'main' },
      h('header', { class: 'topbar' },
        h('button', { class: 'icon-btn menu-btn', type: 'button', 'aria-label': 'Menu', onClick: () => app.classList.toggle('nav-open') }, icon('menu', 22)),
        h('h1', { id: 'page-title' }, ''),
        search.el,
        syncChip(),
        btn('New', quickAdd, { kind: 'primary', ico: 'plus' }),
      ),
      h('div', { class: 'page' }, h('div', { id: 'banners' }), h('main', { id: 'page' })),
    ),
  );
  document.addEventListener('keydown', e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if ((e.key === '/' && !typing) || (e.key === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); search.input.focus(); }
  });
}

async function renderBanners() {
  const box = $('#banners');
  if (!box) return;
  clear(box);
  const sync = cloudSync.status();
  if (sync.connected && ['signin', 'key', 'error'].includes(sync.state)) {
    box.append(h('div', { class: 'banner' + (sync.state === 'error' ? ' red' : '') }, icon('cloud', 20), h('div', { class: 'grow' }, sync.message || 'Syncing with the clinic cloud is not working.', sync.pending ? ` ${sync.pending} change${sync.pending === 1 ? ' is' : 's are'} waiting on this device, nothing is lost.` : ''),
      btn(sync.state === 'error' ? 'Details' : 'Fix it', () => go('settings?section=cloud'), { kind: 'primary', small: true })));
  }
  const health = await backupHealth();
  if (health.level !== 'ok') {
    const action = health.action === 'reauthorize'
      ? btn('Allow access', async () => { if (await reauthorizeFolder()) { toast('Automatic backup resumed', { tone: 'ok' }); state.autoBackup?.runNow(); renderBanners(); } }, { kind: 'primary', small: true })
      : btn('Back up now', () => go('settings?section=backup'), { kind: 'primary', small: true });
    box.append(h('div', { class: 'banner ' + (health.level === 'bad' ? 'red' : '') }, icon('shield', 20), h('div', { class: 'grow' }, health.message), action));
  }
}

function updateQueueBadge() {
  const badge = $('#msg-count');
  if (!badge) return;
  const { items } = currentQueue();
  badge.hidden = items.length === 0;
  badge.textContent = items.length;
  if (items.length > state.lastQueueCount && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    new Notification('Smile+ Clinic Manager', { body: `${items.length} WhatsApp message${items.length === 1 ? '' : 's'} ready to send`, icon: 'assets/icon-192.png' });
  }
  state.lastQueueCount = items.length;
}

// ------------------------------------------------------------------ sign-in (a screen gate, not encryption)
// One shared login for the clinic. It is asked for when the app opens after being away longer than the "stay signed in"
// time (1 hour by default, see core/session.js), after "Sign out" and after the idle timeout. Nothing is rendered while
// signed out.
function lock(info = '') {
  if (state.locked) return;
  endSession(memory());
  state.sessionStored = false;
  state.locked = true;
  closeAllModals();
  state.cleanup?.();
  state.cleanup = null;
  clear($('#page')); // do not leave patient details sitting in the hidden page
  state.route = null;
  document.title = 'Sign in - Smile+ Clinic Manager';
  $('#app').hidden = true;
  showLogin(info);
}

// On a phone the tables turn into cards (see the small-screen rules in app.css). Each cell then needs its column's
// name, which is copied from the table head into data-label whenever a page draws a table.
function labelTables() {
  const page = $('#page');
  if (!page) return;
  const run = () => {
    for (const t of page.querySelectorAll('table.table')) {
      const heads = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
      if (!heads.length) continue;
      for (const tr of t.querySelectorAll('tr')) {
        let col = 0;
        for (const td of tr.children) {
          if (td.tagName === 'TD' && td.dataset.label === undefined) td.dataset.label = td.colSpan > 1 ? '' : heads[col] || '';
          col += td.colSpan || 1;
        }
      }
    }
  };
  let queued = false;
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; run(); }); } }).observe(page, { childList: true, subtree: true });
  run();
}

// Opens the app for a person who has just signed in, or whose earlier sign-in is still within the "stay signed in" time.
async function enterApp(record) {
  state.lastUser = record.user;
  state.locked = false;
  state.sessionStored = startSession(memory(), { user: record.user, stamp: loginStamp(record) }, store.settings.privacy.autoLockMin);
  $('#app').hidden = false;
  armIdle();
  await renderRoute();
  updateQueueBadge();
  renderBanners();
}

function showLogin(info = '') {
  const record = loginRecord(store);
  if (!record) { // hosted copy, first time on this device: connect to the clinic Google Sheet, which also creates the local login
    import('./views/connect.js').then(m => m.showConnect(email => { state.lastUser = email; showLogin('Connected. Sign in with the same email and password.'); }));
    return;
  }
  const user = h('input', { type: 'text', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', value: state.lastUser, 'aria-label': 'User ID' });
  const pass = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', 'aria-label': 'Password' });
  const msg = h('small', { class: 'err login-msg', role: 'alert' });
  const submit = btn('Sign in', null, { kind: 'primary', type: 'submit' });
  const form = h('form', { class: 'lock-card login-card', onSubmit: async e => {
    e.preventDefault();
    const wait = Math.ceil(lockoutLeftMs(memory()) / 1000); // kept in storage, so refreshing the page does not reset it
    if (wait > 0) { msg.textContent = `Too many attempts. Try again in ${wait} seconds.`; return; }
    msg.textContent = '';
    submit.disabled = true;
    let ok = false;
    try { ok = await checkLogin(user.value, pass.value, record); } finally { submit.disabled = false; }
    if (ok) {
      clearFailures(memory());
      overlay.remove();
      await enterApp(record);
      return;
    }
    pass.value = '';
    msg.textContent = recordFailure(memory()).locked ? 'Too many attempts. Wait 30 seconds and try again.' : 'The User ID or password is not right.';
    (user.value ? pass : user).focus();
  } },
  h('img', { src: 'assets/icon-192.png', alt: '' }),
  h('strong', 'Smile+ Clinic Manager'),
  h('span', { class: 'muted small' }, info || 'Sign in to continue'),
  h('div', { class: 'login-fields' }, field('User ID', user), field('Password', pass)),
  msg,
  submit,
  h('details', { class: 'login-help' }, h('summary', 'Forgot the password?'),
    h('p', 'There is no email reset because everything stays on this computer. To start over, clear this app\'s site data in the browser (this erases the local data, so restore a backup file afterwards). A fresh copy of the app opens with the login it was handed over with.')));
  const overlay = h('div', { class: 'lock' }, form);
  document.body.append(overlay);
  setTimeout(() => (user.value ? pass : user).focus(), 30);
}

const idleText = mins => (mins >= 60 && mins % 60 === 0 ? `${mins / 60} hour${mins === 60 ? '' : 's'}` : `${mins} minute${mins === 1 ? '' : 's'}`);

// Signs out after the chosen time without activity, and keeps the remembered sign-in (see core/session.js) fresh while the
// app is in use. Timers can be late or frozen on a phone, so the saved time is checked again whenever the page comes back.
function startIdleLock() {
  let timer;
  let lastTouch = 0;
  const mins = () => store.settings.privacy.autoLockMin;
  armIdle = () => {
    clearTimeout(timer);
    if (state.locked) return;
    const now = Date.now();
    if (now - lastTouch > 15000) { lastTouch = now; touchSession(memory(), mins(), now); }
    if (mins() > 0) timer = setTimeout(() => lock(`Signed out after ${idleText(mins())} without activity.`), mins() * 60000);
  };
  recheckSession = () => {
    if (state.locked || !state.sessionStored) return;
    if (!readSession(memory())) lock(mins() > 0 ? `Signed out after ${idleText(mins())} without activity.` : 'Signed out after a day away. Sign in to continue.');
  };
  for (const ev of ['pointerdown', 'keydown', 'scroll']) window.addEventListener(ev, armIdle, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (!state.locked) touchSession(memory(), mins()); } // the away time starts now
    else recheckSession();
  });
  window.addEventListener('pageshow', e => { if (e.persisted) recheckSession(); });
  store.on(changed => { if (changed.includes('settings')) armIdle(); });
}

// ------------------------------------------------------------------ start
async function start() {
  const msg = $('#boot-msg');
  try {
    await store.init();
  } catch (e) {
    console.error(e);
    msg.textContent = 'The local database could not be opened: ' + (e.message || e);
    bootCard()?.append(btn('Try again', () => location.reload(), { kind: 'secondary' }));
    return;
  }
  // debugging hook, only when the address ends in ?debug on localhost (it hands out the whole store)
  if (location.hostname === 'localhost' && new URLSearchParams(location.search).has('debug')) window.__clinic = { store, go };
  buildShell();
  labelTables();
  startIdleLock();
  const rerender = debounce(() => { if (!state.locked) { renderRoute(true); updateQueueBadge(); renderBanners(); } }, 40);
  // 'meta'-only changes (last-backup time, backup folder) must not rebuild the page under someone who is typing
  // Changes arriving from another device wait until nobody is typing in a form or has a dialog open.
  const typingNow = () => !!document.querySelector('.modal-backdrop') || (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && !!$('#page')?.contains(document.activeElement));
  const rerenderRemote = debounce(() => {
    if (state.locked) return;
    if (typingNow()) { rerenderRemote(); return; }
    rerender();
  }, 1500);
  store.on((changed, info) => {
    if (changed.some(n => n !== 'audit' && n !== 'meta')) (info?.remote ? rerenderRemote : rerender)();
    else if (changed.includes('meta')) renderBanners();
  });
  let lastSyncState = '';
  cloudSync.onChange(s => { if (s.state !== lastSyncState) { lastSyncState = s.state; renderBanners(); } });
  window.addEventListener('hashchange', () => renderRoute());
  state.autoBackup = startAutoBackup(() => renderBanners());
  cloudSync.start();
  $('#boot').remove();
  // Signed in recently on this device (within the "stay signed in" time)? Then open straight away; otherwise ask first.
  // Nothing is rendered until one of the two has happened.
  setInterval(() => { if (!state.locked) { updateQueueBadge(); renderBanners(); } }, 60000);
  if ('serviceWorker' in navigator && (['localhost', '127.0.0.1'].includes(location.hostname) || location.protocol === 'https:')) {
    const hadController = !!navigator.serviceWorker.controller;
    // A new version replaced the one this page started with: files fetched from now on may not match the ones already
    // loaded, so ask for a reload (never forced: someone may be in the middle of typing).
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) toast('A new version of the app is ready.', { tone: 'ok', duration: 30000, action: { label: 'Reload now', onClick: () => location.reload() } });
    });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  const record = loginRecord(store);
  if (canResume(memory(), record)) {
    try { await enterApp(record); } catch (e) { console.error(e); state.locked = true; $('#app').hidden = true; showLogin(); }
  } else showLogin();
}

// Only one window may use the database at a time, or two copies of the app could overwrite each other's changes.
const LOCK_NAME = 'smileplus-clinic-manager';
const bootCard = () => $('#boot')?.querySelector('.lock-card');
const bodyMessage = (title, text, ...extra) => document.body.replaceChildren(h('div', { class: 'lock' }, h('div', { class: 'lock-card stack' }, h('strong', title), h('p', { class: 'muted' }, text), ...extra)));

function showBlocked() {
  // A phone can keep a frozen copy of the app alive in the background (an installed app plus a browser tab, or a tab that
  // was never really closed), and that copy still holds the lock. Offer to take over instead of leaving the app unusable.
  bootCard().replaceChildren(h('strong', 'Already open'),
    h('p', { class: 'muted' }, 'Smile+ Clinic Manager is already open in another tab or window. Close that one and reload this page, so your data is never overwritten.'),
    h('p', { class: 'muted small' }, 'Cannot find the other window (for example on a phone)? Use this window instead. The other one will stop.'),
    btn('Use this window instead', () => acquire(true), { kind: 'primary' }),
    btn('Reload', () => location.reload(), { kind: 'secondary' }));
}

function acquire(steal = false) {
  navigator.locks.request(LOCK_NAME, steal ? { steal: true } : { ifAvailable: true }, async lockObj => {
    if (!lockObj) return showBlocked();
    if (steal) { location.reload(); return new Promise(() => {}); } // restart on a clean page; the lock is held until the reload replaces this one
    await start();
    await new Promise(() => {}); // hold the lock until this tab closes
  }).catch(e => {
    if (e?.name !== 'AbortError') return console.error(e);
    // another window took over (see showBlocked): stop using this one so two copies never write at the same time
    bodyMessage('This window was closed', 'Smile+ Clinic Manager was opened in another window, so this one has stopped. You can close this tab.', btn('Use this window again', () => location.reload(), { kind: 'secondary' }));
  });
}

if (navigator.locks) acquire();
else start();
