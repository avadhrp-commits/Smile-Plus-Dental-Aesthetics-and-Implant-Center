// Service worker: lets the app open without internet and on a weak mobile signal.
// Strategy: ask the network first so updates show up straight away, but never make a person wait for a bad connection:
// when a saved copy exists and the network has not answered within NETWORK_WAIT_MS, the saved copy is used (the network
// answer, if it arrives, refreshes the saved copy for next time). Patient data is not stored here - it lives in IndexedDB.
const CACHE = 'smileplus-clinic-v12';
const NETWORK_WAIT_MS = 3500;
const CORE = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'assets/icon-192.png', 'assets/icon-512.png',
  'js/main.js', 'js/demo.js',
  'js/core/util.js', 'js/core/defaults.js', 'js/core/schedule.js', 'js/core/billing.js', 'js/core/messages.js', 'js/core/crypto.js', 'js/core/login.js', 'js/core/session.js', 'js/core/compat.js', 'js/core/docs.js', 'js/core/files.js', 'js/core/backup.js',
  'js/core/db.js', 'js/core/store.js', 'js/core/actions.js', 'js/core/ui.js', 'js/core/autobackup.js', 'js/core/sync.js', 'js/core/cloud.js', 'js/core/gscloud.js', 'js/core/deploy.js', 'js/core/defaultlogin.js', 'cloud/google/Code.gs', 'js/views/connect.js', 'js/views/gstaff.js', 'js/core/syncrunner.js', 'cloud/setup.sql', 'js/core/queue.js', 'js/core/nav.js', 'js/core/rx.js', 'js/core/rxdoc.js', 'js/core/pdf.js', 'js/core/rxpdf.js',
  'js/views/shared.js', 'js/views/dashboard.js', 'js/views/appointments.js', 'js/views/patients.js', 'js/views/plans.js', 'js/views/billing.js',
  'js/views/expenses.js', 'js/views/documents.js', 'js/views/reports.js', 'js/views/messages.js', 'js/views/settings.js', 'js/views/help.js', 'js/views/print.js', 'js/views/visit.js', 'js/views/medicines.js', 'js/views/rxshare.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function answer(e, req) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(req);
  const network = fetch(req, { cache: 'no-cache' }).then(res => {
    if (res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  if (!saved) {
    try { return await network; } catch (err) {
      // offline and never seen: a page load gets the app shell, anything else (a script, a picture) fails honestly
      // instead of being answered with HTML that the browser cannot use
      if (req.mode === 'navigate') return (await cache.match('index.html', { ignoreSearch: true })) || Response.error();
      return Response.error();
    }
  }
  e.waitUntil(network.catch(() => {})); // let a slow answer finish refreshing the saved copy
  const timer = new Promise(resolve => setTimeout(() => resolve(saved), NETWORK_WAIT_MS));
  try {
    const first = await Promise.race([network, timer]);
    return first.status >= 500 ? saved : first; // a broken server answer is worse than the copy we already have
  } catch { return saved; }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(answer(e, req));
});
