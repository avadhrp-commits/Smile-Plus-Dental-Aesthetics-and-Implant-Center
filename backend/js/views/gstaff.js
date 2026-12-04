// Settings > Cloud sync on the Google Sheets cloud: who has a login (owner only) and "change my password" (everyone).
import { h, btn, field, toast, clear, badge, confirmDialog } from '../core/ui.js';
import { cloudSync } from '../core/syncrunner.js';
import { MIN_CLOUD_PASSWORD } from './connect.js';

const card = (...kids) => h('div', { class: 'card stack' }, ...kids);

export function googleAccountCard() {
  const box = card();
  const err = h('small', { class: 'err', role: 'alert' });
  const f = { email: '', name: '', role: 'staff', password: '', oldPw: '', newPw: '', newPw2: '' };
  const input = (key, attrs) => h('input', { value: f[key], onInput: e => { f[key] = e.target.value; }, ...attrs });
  const remote = () => cloudSync.remote();
  const isOwner = () => remote()?.session?.role === 'owner';
  const run = async (work, ok) => {
    err.textContent = '';
    try { await work(); if (ok) toast(ok, { tone: 'ok' }); } catch (e) { err.textContent = e.message || String(e); }
    paint();
  };
  const checkPw = pw => { if (String(pw).length < MIN_CLOUD_PASSWORD) throw new Error(`The password needs at least ${MIN_CLOUD_PASSWORD} characters.`); };

  async function paint(loadUsers = true) {
    clear(box);
    box.append(h('h3', 'Logins and password'));
    const r = remote();
    if (!r) return;
    box.append(h('p', { class: 'small muted', style: { margin: 0 } }, 'Signed in as ', h('strong', r.session?.email || ''), r.session?.role === 'owner' ? ' (owner)' : ' (staff)'),
      h('div', { class: 'form-grid' },
        field('Current password', input('oldPw', { type: 'password', autocomplete: 'current-password' })),
        field('New password', input('newPw', { type: 'password', autocomplete: 'new-password' })),
        field('Repeat new password', input('newPw2', { type: 'password', autocomplete: 'new-password' }))),
      h('div', btn('Change my cloud password', () => run(async () => {
        checkPw(f.newPw);
        if (f.newPw !== f.newPw2) throw new Error('The two new passwords do not match.');
        await r.changePassword(f.oldPw, f.newPw);
        f.oldPw = f.newPw = f.newPw2 = '';
      }, 'Password changed. Other devices are asked to sign in again with the new password.'), { small: true })));
    if (isOwner()) {
      let users = [];
      try { users = loadUsers ? await r.listUsers() : []; } catch (e) { err.textContent = e.message; }
      box.append(h('h3', 'Who can use the clinic cloud'),
        h('div', { class: 'stack' }, ...users.map(u => h('div', { class: 'row', style: { alignItems: 'center' } },
          h('strong', u.email), h('span', { class: 'muted small' }, u.name || ''), badge(u.role, u.role === 'owner' ? 'blue' : 'grey'), badge(u.active ? 'active' : 'switched off', u.active ? 'green' : 'red'),
          h('span', { class: 'muted small' }, u.last_login ? 'last sign-in ' + new Date(u.last_login).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never signed in'),
          btn('Set a new password', () => {
            const pw = globalThis.prompt(`New password for ${u.email} (at least ${MIN_CLOUD_PASSWORD} characters). Tell them privately.`);
            if (pw) run(async () => { checkPw(pw); await r.resetUser(u.email, pw); }, 'Password set for ' + u.email);
          }, { small: true, kind: 'ghost' }),
          u.email !== r.session?.email && btn(u.active ? 'Switch off' : 'Switch on', async () => {
            if (u.active && !(await confirmDialog({ title: `Switch off ${u.email}?`, message: 'They can no longer sign in to the clinic cloud. Their devices keep the copy already downloaded and the local login on that device; clear the app\'s site data there if they should not see it.', confirmLabel: 'Switch off', danger: true }))) return;
            run(() => r.setActive(u.email, !u.active));
          }, { small: true, kind: 'ghost' })))),
        h('div', { class: 'form-grid' },
          field('Login ID', input('email', { type: 'text', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' })),
          field('Name', input('name', { type: 'text', autocomplete: 'off' })),
          field('Password (at least ' + MIN_CLOUD_PASSWORD + ' characters)', input('password', { type: 'text', autocomplete: 'off' }), { hint: 'Tell the person privately. They can change it afterwards.' })),
        h('div', btn('Add this login', () => run(async () => {
          checkPw(f.password);
          await r.addUser({ email: f.email, name: f.name, role: 'staff', password: f.password });
          f.email = f.name = f.password = '';
        }, 'Login added'), { small: true, kind: 'primary' })));
    }
    if (isOwner()) {
      const on = cloudSync.status().readable;
      box.append(h('h3', 'Readable copy in the Google Sheet'),
        h('p', { class: 'small', style: { margin: 0 } }, on
          ? 'ON. Every patient, appointment, bill, payment and so on is also written, readable, to its own tab of the Sheet (one row per record, with who changed it last). Amounts are in paise (100 paise = 1 rupee). The tabs are a read-only view: changes made there are not read back.'
          : 'OFF. The Sheet holds only encrypted text for the data, so nobody who opens it can read patient details. Switch on to get readable tabs you can filter and check in the Sheet.'),
        h('div', btn(on ? 'Switch off the readable copy' : 'Switch on the readable copy', () => run(async () => {
          if (!on && !(await confirmDialog({ title: 'Make the data readable in the Sheet?', message: 'Names, phone numbers, treatments, bills and payments will be readable by anyone who can open the Google Sheet (and by Google). Keep the Sheet private to the clinic. The encrypted sync keeps working. Switching it off later stops new copies but does not erase the tabs: delete them in the Sheet if needed.', confirmLabel: 'Switch on' }))) return;
          await cloudSync.setReadable(!on);
        }, on ? 'Readable copy switched off' : 'Readable copy is on: every record has been sent to the Sheet'), { small: true, kind: on ? 'ghost' : 'primary' })));
    }
    box.append(err);
  }
  paint();
  return box;
}
