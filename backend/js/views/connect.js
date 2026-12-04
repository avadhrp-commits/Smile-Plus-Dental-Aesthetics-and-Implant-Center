// First screen of the hosted app (thesmileplus.in/backend): just a login ID and a password. Everything else is preset by
// the build (the address of the clinic's Google Sheet script) or handled by the script (the key that seals the data).
// The login ID and password are the ones kept in the Sheet's Users tab; after the first successful sign-in a local login with
// the same details is saved on this device, so the next visit signs in at once and the data syncs in the background.
import { h, btn, field } from '../core/ui.js';
import { store } from '../core/store.js';
import { cloudSync } from '../core/syncrunner.js';
import { saveLogin } from '../core/login.js';
import { CLOUD_URL } from '../core/deploy.js';

export const MIN_CLOUD_PASSWORD = 8;

export function showConnect(onDone) {
  const f = { url: CLOUD_URL, email: '', name: '', password: '', setupCode: '' };
  let busy = false;
  const err = h('small', { class: 'err login-msg', role: 'alert' });
  const form = h('form', { class: 'lock-card login-card', onSubmit: e => { e.preventDefault(); signIn(); } });
  const overlay = h('div', { class: 'lock' }, form);
  const input = (key, attrs) => h('input', { value: f[key], onInput: e => { f[key] = e.target.value; }, ...attrs });
  const submit = btn('Sign in', null, { kind: 'primary', type: 'submit' });

  async function signIn() {
    if (busy) return;
    busy = true;
    err.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Signing in...';
    try {
      const id = f.email.trim().toLowerCase();
      if (f.setupCode.trim() && f.password.length < MIN_CLOUD_PASSWORD) throw new Error(`Choose a password of at least ${MIN_CLOUD_PASSWORD} characters for the owner login.`);
      await cloudSync.begin({ provider: 'google', managed: true, url: f.url, email: id, name: f.name, password: f.password, setupCode: f.setupCode });
      await cloudSync.finish({});
      await saveLogin(store, id, f.password);
      overlay.remove();
      onDone(id);
    } catch (e) {
      err.textContent = e.message || String(e);
      f.password = '';
      password.value = '';
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = 'Sign in';
    }
  }

  const password = input('password', { type: 'password', name: 'password', autocomplete: 'current-password', 'aria-label': 'Password' });
  form.append(
    h('img', { src: 'assets/icon-192.png', alt: '' }),
    h('strong', 'Smile+ Clinic Manager'),
    h('span', { class: 'muted small' }, 'Sign in to continue'),
    h('div', { class: 'login-fields' },
      !CLOUD_URL && field('Web app address', input('url', { type: 'text', placeholder: 'https://script.google.com/macros/s/.../exec', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' })),
      field('Login ID', input('email', { type: 'text', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Login ID' })),
      field('Password', password)),
    h('details', { class: 'login-help' }, h('summary', 'First time setting up?'),
      h('p', 'Only the clinic owner does this, once. In the Google Sheet open the "Smile+ Clinic" menu > Show setup code, then enter your name, the code, and the login ID and a new password (8+ characters) above. Everyone else is added afterwards in Settings.'),
      h('div', { class: 'login-fields' }, field('Your name', input('name', { type: 'text', autocomplete: 'name' })), field('Setup code', input('setupCode', { type: 'text', autocapitalize: 'characters', spellcheck: 'false', autocomplete: 'off' })))),
    err,
    submit);
  document.body.append(overlay);
  setTimeout(() => overlay.querySelector('input')?.focus(), 30);
}
