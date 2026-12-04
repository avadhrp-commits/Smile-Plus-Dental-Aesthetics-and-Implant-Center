import { h, btn, icon, field, optionEls, modal, toast, confirmDialog, promptDialog, tabs, clear, download, pickFile, badge, copyText } from '../core/ui.js';
import { store } from '../core/store.js';
import { cloudSync, MIN_PASSPHRASE } from '../core/syncrunner.js';
import { checkLogin, saveLogin, loginRecord, usingDefaultLogin, MIN_PASSWORD } from '../core/login.js';
import { startSession, loginStamp } from '../core/session.js';
import { messageText, payLinkFor } from '../core/messages.js';
import { imageToDataUrl } from '../core/files.js';
import * as docs from '../core/docs.js';
import { showQr } from './shared.js';
import { countsOf, openBackup } from '../core/backup.js';
import * as ab from '../core/autobackup.js';
import { normalizePhone, fmtPhone, toPaise, paiseToInput, uid, todayStr, fmtDate, isDateStr, timeToMin, WEEKDAYS } from '../core/util.js';
import { EXPENSE_CATEGORIES } from '../core/defaults.js';
import { go } from '../core/nav.js';
import { HOSTED } from '../core/deploy.js';
import { googleAccountCard } from './gstaff.js';

export const title = 'Settings';
const SECTIONS = [['clinic', 'Clinic'], ['doctors', 'Doctors'], ['hours', 'Hours & holidays'], ['services', 'Services & prices'], ['reminders', 'Reminders'], ['billing', 'Billing'], ['upi', 'UPI & QR'], ['security', 'Security'], ['cloud', 'Cloud sync'], ['backup', 'Backup & data']];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const card = (...kids) => h('div', { class: 'card stack' }, ...kids);
const note = text => h('p', { class: 'muted small', style: { margin: 0 } }, text);
async function commit(mutator, msg = 'Settings saved') {
  await store.updateSettings(mutator);
  toast(msg, { tone: 'ok' });
}
const textInput = (obj, key, extra = {}) => h('input', { type: 'text', value: obj[key] ?? '', onInput: e => (obj[key] = e.target.value), ...extra });
const numInput = (obj, key, extra = {}) => h('input', { type: 'number', value: obj[key] ?? '', onInput: e => (obj[key] = e.target.value === '' ? '' : Number(e.target.value)), ...extra });
const check = (obj, key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!obj[key], onChange: e => (obj[key] = e.target.checked) }), label);

// ------------------------------------------------------------------ clinic
function clinicSection(body) {
  const d = { ...store.settings.clinic };
  const save = async () => {
    const wa = String(d.whatsapp || '').trim();
    if (wa && !normalizePhone(wa)) return toast('The WhatsApp number looks invalid. Use digits with country code, e.g. 917069831919.', { tone: 'bad', duration: 7000 });
    if (!String(d.name || '').trim()) return toast('The clinic needs a name.', { tone: 'bad' });
    await commit(s => { Object.assign(s.clinic, d, { name: d.name.trim(), whatsapp: wa ? normalizePhone(wa) : '' }); });
  };
  body.append(card(
    h('h2', 'Clinic details'), note('These appear on invoices, receipts and in every WhatsApp message.'),
    h('div', { class: 'form-grid' },
      field('Clinic name', textInput(d, 'name'), { required: true, wide: true }),
      field('Phone (shown to patients)', textInput(d, 'phone')),
      field('WhatsApp number', textInput(d, 'whatsapp', { placeholder: '917069831919' }), { hint: d.whatsapp ? `Shown as ${fmtPhone(normalizePhone(d.whatsapp)) || d.whatsapp}` : 'Digits with country code' }),
      field('Email', textInput(d, 'email')), field('Website', textInput(d, 'website')),
      field('Address', textInput(d, 'address'), { wide: true }),
      field('Google Maps link', textInput(d, 'mapsLink'), { wide: true }),
      field('Google review link', textInput(d, 'reviewLink', { placeholder: 'https://g.page/r/...' }), { wide: true, hint: 'Used by the review-request message. Leave blank until you have it.' }),
      field('Registration no. (optional)', textInput(d, 'regNo'), { hint: 'Printed on invoices if filled in.' })),
    h('div', btn('Save', save, { kind: 'primary', ico: 'check' }))));
}

// ------------------------------------------------------------------ doctors
function doctorsSection(body) {
  const docs = structuredClone(store.settings.doctors);
  const used = new Set(store.list('appointments').map(a => a.doctorId));
  const list = h('div', { class: 'stack' });
  const paint = () => clear(list).append(...docs.map((d, i) => h('div', { class: 'row', style: { gap: '.8rem' } },
    h('input', { type: 'text', value: d.name, 'aria-label': 'Doctor name', style: { flex: '1', minWidth: '200px' }, onInput: e => (d.name = e.target.value) }),
    h('input', { type: 'color', value: d.color || '#8C5A3C', 'aria-label': 'Calendar colour', style: { width: '48px', padding: '2px' }, onInput: e => (d.color = e.target.value) }),
    check(d, 'active', 'Active'),
    used.has(d.id) ? h('small', { class: 'muted' }, 'has appointments') : btn('', () => { docs.splice(i, 1); paint(); }, { kind: 'ghost', small: true, ico: 'trash', title: 'Remove' }))));
  const save = async () => {
    if (docs.some(d => !String(d.name || '').trim())) return toast('Every doctor needs a name.', { tone: 'bad' });
    if (!docs.some(d => d.active !== false)) return toast('Keep at least one active doctor.', { tone: 'bad' });
    await commit(s => { s.doctors = docs.map(d => ({ ...d, name: d.name.trim() })); });
  };
  body.append(card(h('h2', 'Doctors'), note('Each doctor gets their own column in the day calendar. A doctor who has appointments can be made inactive but not removed.'), list,
    h('div', { class: 'row' }, btn('Add doctor', () => { docs.push({ id: uid(), name: '', color: '#2B6CB0', active: true }); paint(); }, { ico: 'plus' }), btn('Save', save, { kind: 'primary', ico: 'check' }))));
  paint();
}

// ------------------------------------------------------------------ hours & holidays
function hoursSection(body) {
  const s0 = store.settings;
  const hours = structuredClone(s0.hours);
  const holidays = structuredClone(s0.holidays || []);
  const f = { slotMin: s0.slotMin };
  const days = h('div', { class: 'stack' });
  const hol = h('div', { class: 'stack' });
  const paintDays = () => clear(days).append(...DAY_ORDER.map(k => {
    const sessions = hours[k] || (hours[k] = []);
    return h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '1rem' } },
      h('strong', { style: { width: '95px', paddingTop: '.5rem' } }, WEEKDAYS[k]),
      h('div', { class: 'stack', style: { gap: '.4rem', flex: '1' } },
        !sessions.length && h('span', { class: 'muted', style: { paddingTop: '.5rem' } }, 'Closed'),
        ...sessions.map((ss, i) => h('div', { class: 'row' },
          h('input', { type: 'time', value: ss[0], style: { width: '130px' }, 'aria-label': 'Opens', onInput: e => (ss[0] = e.target.value) }), h('span', 'to'),
          h('input', { type: 'time', value: ss[1], style: { width: '130px' }, 'aria-label': 'Closes', onInput: e => (ss[1] = e.target.value) }),
          btn('', () => { sessions.splice(i, 1); paintDays(); }, { kind: 'ghost', small: true, ico: 'x', title: 'Remove session' }))),
        h('div', btn(sessions.length ? 'Add another session' : 'Open this day', () => { sessions.push(sessions.length ? ['15:00', '19:00'] : ['10:00', '13:00']); paintDays(); }, { small: true, kind: 'ghost', ico: 'plus' }))));
  }));
  const paintHol = () => clear(hol).append(...(holidays.length ? holidays : [{ _none: true }]).map((x, i) => x._none ? h('span', { class: 'muted' }, 'No holidays added.') : h('div', { class: 'row' },
    h('input', { type: 'date', value: x.date, style: { width: '170px' }, onInput: e => (x.date = e.target.value) }), h('input', { type: 'text', value: x.label || '', placeholder: 'e.g. Diwali', style: { flex: '1', minWidth: '160px' }, onInput: e => (x.label = e.target.value) }),
    btn('', () => { holidays.splice(i, 1); paintHol(); }, { kind: 'ghost', small: true, ico: 'trash', title: 'Remove holiday' }))));
  const save = async () => {
    for (const k of DAY_ORDER) for (const [a, b] of hours[k] || []) if (!(timeToMin(a) < timeToMin(b))) return toast(`${WEEKDAYS[k]}: a session must end after it starts.`, { tone: 'bad' });
    if (holidays.some(x => !isDateStr(x.date))) return toast('Every holiday needs a valid date.', { tone: 'bad' });
    await commit(s => { s.hours = hours; s.holidays = holidays.sort((a, b) => a.date.localeCompare(b.date)); s.slotMin = Number(f.slotMin) || 15; });
  };
  body.append(card(h('h2', 'Opening hours'), note('The calendar shades closed time and warns when a booking falls outside these hours. It never blocks you.'), days,
    field('Booking slot length', h('select', { style: { width: 'auto' }, onChange: e => (f.slotMin = Number(e.target.value)) }, optionEls([[5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [20, '20 minutes'], [30, '30 minutes']], f.slotMin)))),
  card(h('h2', 'Holidays & closures'), hol, h('div', btn('Add holiday', () => { holidays.push({ date: todayStr(), label: '' }); paintHol(); }, { small: true, ico: 'plus' }))),
  h('div', btn('Save hours & holidays', save, { kind: 'primary', ico: 'check' })));
  paintDays();
  paintHol();
}

// ------------------------------------------------------------------ services
function servicesSection(body) {
  const rows = store.settings.services.map(s => ({ ...s, _price: s.price ? paiseToInput(s.price) : '' }));
  const list = h('tbody');
  const paint = () => clear(list).append(...rows.map((r, i) => h('tr', null,
    h('td', h('input', { type: 'text', value: r.name, 'aria-label': 'Service', onInput: e => (r.name = e.target.value) })),
    h('td', h('input', { type: 'number', min: 5, step: 5, value: r.durationMin, 'aria-label': 'Minutes', style: { width: '90px' }, onInput: e => (r.durationMin = Number(e.target.value)) })),
    h('td', h('input', { type: 'text', inputmode: 'decimal', value: r._price, placeholder: '0', 'aria-label': 'Price', style: { width: '120px' }, onInput: e => (r._price = e.target.value) })),
    h('td', btn('', () => { rows.splice(i, 1); paint(); }, { kind: 'ghost', small: true, ico: 'trash', title: 'Remove' })))));
  const save = async () => {
    const out = [];
    for (const r of rows) {
      const name = String(r.name || '').trim();
      if (!name) continue;
      const price = toPaise(r._price);
      if (Number.isNaN(price) || price < 0) return toast(`"${name}" has an invalid price.`, { tone: 'bad' });
      if (!(r.durationMin >= 5)) return toast(`"${name}" needs a duration of at least 5 minutes.`, { tone: 'bad' });
      if (out.some(x => x.name.toLowerCase() === name.toLowerCase())) return toast(`"${name}" is listed twice.`, { tone: 'bad' });
      out.push({ name, durationMin: r.durationMin, price });
    }
    if (!out.length) return toast('Keep at least one service.', { tone: 'bad' });
    await commit(s => { s.services = out; });
  };
  body.append(card(h('h2', 'Services & prices'),
    note('Prices fill in automatically on invoices and treatment plans (you can always change them per bill). They start empty - add your own. Amounts are in rupees.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', h('tr', ['Service', 'Minutes', 'Price (₹)', ''].map(t => h('th', t)))), list)),
    h('div', { class: 'row' }, btn('Add service', () => { rows.push({ name: '', durationMin: 30, _price: '' }); paint(); }, { ico: 'plus' }), btn('Save', save, { kind: 'primary', ico: 'check' }))));
  paint();
}

// ------------------------------------------------------------------ reminders
function remindersSection(body) {
  const r = { ...store.settings.reminders };
  const f = { dueOn: r.dueAfterDays >= 0 };
  const save = async () => {
    await commit(s => {
      Object.assign(s.reminders, {
        confirmationOnBooking: !!r.confirmationOnBooking, sameDay: !!r.sameDay, postVisit: !!r.postVisit,
        reminderDaysBefore: Math.max(0, Math.round(Number(r.reminderDaysBefore) || 0)), recallMonths: Math.max(0, Math.round(Number(r.recallMonths) || 0)),
        recallCooldownDays: Math.max(1, Math.round(Number(r.recallCooldownDays) || 90)), dueAfterDays: f.dueOn ? Math.max(0, Math.round(Number(r.dueAfterDays) || 0)) : -1,
        dueCooldownDays: Math.max(1, Math.round(Number(r.dueCooldownDays) || 7)),
      });
    });
  };
  body.append(card(h('h2', 'When should the app suggest a message?'),
    note('Suggestions appear under WhatsApp > Ready to send. You decide what is actually sent, one tap per message.'),
    check(r, 'confirmationOnBooking', 'Suggest a confirmation message when an appointment is booked'),
    h('div', { class: 'form-grid' }, field('Reminder before the appointment (days)', numInput(r, 'reminderDaysBefore', { min: 0, max: 14 }), { hint: '1 = the day before. 0 = no reminders.' })),
    check(r, 'sameDay', 'Suggest a same-day "see you today" message'),
    check(r, 'postVisit', 'Suggest a thank-you / after-care message after a completed visit'),
    h('hr'),
    h('div', { class: 'form-grid' },
      field('Check-up recall after (months)', numInput(r, 'recallMonths', { min: 0, max: 36 }), { hint: 'Patients with no visit booked since then. 0 = off.' }),
      field('Do not repeat a recall for (days)', numInput(r, 'recallCooldownDays', { min: 1 }))),
    h('hr'),
    check(f, 'dueOn', 'Suggest a payment reminder for unpaid balances'),
    h('div', { class: 'form-grid' },
      field('Start when the oldest unpaid invoice is (days old)', numInput(r, 'dueAfterDays', { min: 0 })),
      field('Do not repeat for (days)', numInput(r, 'dueCooldownDays', { min: 1 }))),
    h('div', btn('Save', save, { kind: 'primary', ico: 'check' })),
    h('p', { class: 'small muted', style: { margin: 0 } }, ['Edit the wording on the ', h('a', { href: '#/messages?tab=templates' }, 'message templates'), ' page.'])));
}

// ------------------------------------------------------------------ billing
function billingSection(body) {
  const b = { ...store.settings.billing };
  const cats = { text: store.settings.expenseCategories.join('\n') };
  const catArea = h('textarea', { rows: 8, onInput: e => (cats.text = e.target.value) }, cats.text);
  const save = async () => {
    const inv = String(b.invoicePrefix || '').trim().toUpperCase();
    const rcp = String(b.receiptPrefix || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{1,8}$/.test(inv) || !/^[A-Z0-9]{1,8}$/.test(rcp)) return toast('Prefixes use 1-8 letters or digits.', { tone: 'bad' });
    if (inv === rcp) return toast('Invoices and receipts need different prefixes.', { tone: 'bad' });
    const tax = Number(b.taxPct);
    if (!(tax >= 0 && tax <= 100)) return toast('Tax must be between 0 and 100.', { tone: 'bad' });
    const list = [...new Set(cats.text.split('\n').map(x => x.trim()).filter(Boolean))];
    if (!list.length) return toast('Keep at least one expense category.', { tone: 'bad' });
    await commit(s => { Object.assign(s.billing, { invoicePrefix: inv, receiptPrefix: rcp, taxPct: tax, bankDetails: String(b.bankDetails || '').trim(), footerNote: String(b.footerNote || '').trim() }); s.expenseCategories = list; });
  };
  body.append(card(h('h2', 'Billing'),
    h('div', { class: 'form-grid' },
      field('Invoice number prefix', textInput(b, 'invoicePrefix'), { hint: 'Numbers look like INV/2627/0001 and restart every April 1.' }),
      field('Receipt number prefix', textInput(b, 'receiptPrefix')),
      field('Default tax %', numInput(b, 'taxPct', { min: 0, max: 100, step: '0.5' }), { hint: 'Left at 0 on purpose. Confirm with your CA before charging tax on dental services.' }),
      field('Bank details (printed on unpaid invoices)', h('textarea', { rows: 3, onInput: e => (b.bankDetails = e.target.value) }, b.bankDetails || ''), { wide: true }),
      field('Footer note on invoices', textInput(b, 'footerNote'), { wide: true }),
      field('Expense categories (one per line)', catArea, { wide: true, hint: 'Existing expenses keep their category even if you remove it here.' })),
    h('div', { class: 'row' }, btn('Save', save, { kind: 'primary', ico: 'check' }), btn('Reset categories to the suggested list', () => { catArea.value = cats.text = EXPENSE_CATEGORIES.join('\n'); }, { small: true, kind: 'ghost' })),
    h('p', { class: 'small muted', style: { margin: 0 } }, ['UPI ID, payment link and QR code are on the ', h('a', { href: '#/settings?section=upi' }, 'UPI & QR'), ' tab.'])));
}

// ------------------------------------------------------------------ UPI & QR (how patients pay)
const UPI_ID = /^[A-Za-z0-9._+-]{2,}@[A-Za-z][A-Za-z0-9.-]{1,}$/;
function upiSection(body) {
  const cur = store.settings.billing;
  const b = { upiId: cur.upiId || '', payeeName: cur.payeeName || '', payLink: cur.payLink || '' };
  const preview = h('div', { class: 'bubble' });
  const linkNote = h('small', { class: 'muted' });
  const sample = () => messageText('due', { patient: { name: 'Asha Shah' }, settings: { ...store.settings, billing: { ...store.settings.billing, ...b } }, extra: { balance: 350000, invoiceNo: 'INV/2627/0012' } });
  const paint = () => {
    preview.textContent = sample();
    const link = payLinkFor({ ...cur, ...b }, { amount: 350000, invoiceNo: 'INV/2627/0012' });
    linkNote.textContent = b.payLink.trim() ? (link ? 'Example link for a Rs 3,500 balance is shown in the message below.' : 'This is not a usable link: it must start with https://') : '';
  };
  const text = (key, extra) => h('input', { type: 'text', value: b[key], onInput: e => { b[key] = e.target.value; paint(); }, ...extra });
  const save = async () => {
    const upi = b.upiId.trim();
    const link = b.payLink.trim();
    if (upi && !UPI_ID.test(upi)) return toast('The UPI ID should look like name@bank.', { tone: 'bad' });
    if (link && !/^https:\/\//i.test(link)) return toast('The payment link must start with https://', { tone: 'bad' });
    await commit(s => { Object.assign(s.billing, { upiId: upi, payeeName: b.payeeName.trim(), payLink: link }); }, 'UPI details saved');
    paint();
  };

  const qrBox = h('div', { class: 'row', style: { alignItems: 'center', gap: '1rem' } });
  const paintQr = () => {
    const qr = store.settings.billing.upiQr;
    clear(qrBox).append(...[
      qr ? h('img', { class: 'qr-thumb', src: qr, alt: 'Your UPI QR code' }) : h('div', { class: 'qr-thumb', style: { display: 'grid', placeItems: 'center', color: 'var(--muted)' } }, icon('qr', 34)),
      h('div', { class: 'stack', style: { gap: '.4rem' } },
        h('div', { class: 'row' },
          btn(qr ? 'Replace QR image' : 'Upload your QR image', async () => {
            const file = await pickFile('image/*');
            if (!file) return;
            try { const url = await imageToDataUrl(file); await commit(s => { s.billing.upiQr = url; }, 'QR saved'); paintQr(); } catch (e) { toast(e.message, { tone: 'bad', duration: 7000 }); }
          }, { kind: 'primary', small: true, ico: 'upload' }),
          qr && btn('Show', () => showQr(), { small: true, ico: 'eye' }),
          qr && btn('Remove', async () => { if (await confirmDialog({ title: 'Remove the QR image?', message: 'It will no longer be printed on invoices or offered on payment reminders.', confirmLabel: 'Remove', danger: true })) { await commit(s => { s.billing.upiQr = ''; }, 'QR removed'); paintQr(); } }, { small: true, kind: 'ghost', ico: 'trash' })),
        h('small', { class: 'muted' }, qr ? 'Printed on invoices and receipts that have a balance.' : 'A screenshot or photo of the QR from your UPI app or bank is fine.')),
    ]);
  };

  body.append(
    card(h('h2', 'How patients pay you'),
      note('This is added to payment reminders and to the invoice summary you send on WhatsApp, and asks the patient to reply with a screenshot of the payment.'),
      h('div', { class: 'form-grid' },
        field('UPI ID', text('upiId', { placeholder: 'clinic@bank', autocapitalize: 'none', spellcheck: 'false' }), { hint: 'Patients can pay this ID from any UPI app.' }),
        field('Name shown in UPI apps (optional)', text('payeeName', { placeholder: 'Smile+ Dental' })),
        field('Payment link (optional)', text('payLink', { placeholder: 'https://...' }), { wide: true, hint: 'Paste a collect-payment link from your bank or payment provider. It can contain {amount}, {invoice}, {upi} and {name}, which are filled in for each patient. Must start with https://.' })),
      linkNote,
      h('div', btn('Save', save, { kind: 'primary', ico: 'check' })),
      h('div', { class: 'stack', style: { gap: '.4rem' } }, h('strong', 'Preview of a payment reminder'), preview)),
    card(h('h2', 'Your UPI QR code'), note('WhatsApp links cannot attach a picture by themselves. On a payment reminder press Copy QR, then paste it into the WhatsApp chat with Ctrl + V. Or press Show QR and let the patient scan it on screen.'), qrBox),
  );
  paint();
  paintQr();
}

// ------------------------------------------------------------------ security
function securitySection(body) {
  const p = store.settings.privacy; // only the idle timeout lives here; the login is its own record (core/login.js)
  const rec = loginRecord(store);
  const who = h('strong', rec.user);
  const startWarn = usingDefaultLogin(store)
    ? h('div', { class: 'warn' }, icon('shield', 16), 'This is still the starting password. Anyone who has seen it can sign in, so change it below to something only your team knows.')
    : null;
  const cur = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Current password' });
  const newUser = h('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', value: rec.user, maxlength: 40, 'aria-label': 'User ID' });
  const pw1 = h('input', { type: 'password', autocomplete: 'new-password', 'aria-label': 'New password' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password', 'aria-label': 'Repeat new password' });
  const changeLogin = async () => {
    const now = loginRecord(store);
    if (!(await checkLogin(now.user, cur.value, now))) return toast('The current password is not right.', { tone: 'bad' });
    if (pw1.value !== pw2.value) return toast('The two new passwords do not match.', { tone: 'bad' });
    try { await saveLogin(store, newUser.value, pw1.value); } catch (e) { return toast(e.message, { tone: 'bad' }); }
    who.textContent = loginRecord(store).user;
    // this device stays signed in with the new details; every other remembered sign-in is now out of date and asks again
    try { startSession(window.localStorage, { user: loginRecord(store).user, stamp: loginStamp(loginRecord(store)) }, p.autoLockMin); } catch { /* storage blocked: next open asks */ }
    startWarn?.remove();
    for (const el of [cur, pw1, pw2]) el.value = '';
    toast('Sign-in details changed. Use them the next time you sign in.', { tone: 'ok', duration: 6000 });
  };
  const signInCard = card(h('h2', 'Sign-in'),
    h('p', { style: { margin: 0 } }, 'The whole clinic shares one login. It is asked for after Sign out, and when the app is opened after being away longer than the time below (refreshing the page or re-opening the app within that time does not ask again). Current User ID: ', who, '.'),
    startWarn,
    h('div', { class: 'warn' }, icon('shield', 16), 'The sign-in keeps casual visitors out. It is not encryption: someone with access to this computer\'s user account could still reach the data. Use a Windows password and disk encryption (BitLocker) for real protection.'),
    h('div', { class: 'form-grid' },
      field('Current password', cur, { wide: true }),
      field('User ID', newUser, { hint: 'Not case-sensitive.' }),
      field(`New password (at least ${MIN_PASSWORD} characters)`, pw1, { hint: 'Case-sensitive.' }),
      field('Repeat the new password', pw2)),
    h('div', btn('Change sign-in details', changeLogin, { kind: 'primary', ico: 'check' })),
    field('Stay signed in until away for', h('select', { style: { width: 'auto', maxWidth: '100%' }, onChange: e => commit(s => { s.privacy.autoLockMin = Number(e.target.value); }, 'Saved') }, optionEls([[1, '1 minute (ask almost every time)'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour (recommended)'], [120, '2 hours'], [240, '4 hours'], [480, '8 hours'], [0, 'Until 24 hours away']], p.autoLockMin)),
      { hint: 'Counted from the last time the app was used on this device. Working normally keeps you signed in; Sign out always asks again next time. "Until 24 hours away" never signs out while you keep using it. Use a shorter time on a shared or front-desk computer.' }),
    note('If the password is forgotten there is no reset by email. Clear this app\'s site data in the browser (that erases the local data, so keep backups) and restore a backup file; the app then opens with the login it was handed over with. Backup files never contain the password.'));
  const storage = card(h('h2', 'Where your data lives'), h('p', { style: { margin: 0 } }, store.getMeta('cloud')?.connected
    ? 'A copy is stored inside this browser, on this device, so the app works without internet. The same records are also kept in your clinic cloud (your own Supabase project), encrypted on the device before they are sent, so other devices can use them. Nothing is sent anywhere else.'
    : 'Everything is stored inside this browser, on this computer. Nothing is uploaded anywhere and the app makes no network requests for patient data. To use the data on a phone, a tablet or another desk, turn on Cloud sync.'));
  const line = h('p', { class: 'small muted', style: { margin: 0 } }, 'Checking storage...');
  storage.append(line);
  (async () => {
    const parts = [];
    try { const persisted = await navigator.storage?.persisted?.(); parts.push(persisted ? 'Storage is marked persistent (the browser will not clear it automatically).' : 'Storage is not marked persistent. Keep backups turned on.'); } catch { /* ignore */ }
    try { const e = await navigator.storage?.estimate?.(); if (e?.usage != null) parts.push(`Using ${(e.usage / 1048576).toFixed(1)} MB.`); } catch { /* ignore */ }
    line.textContent = parts.join(' ') || 'Storage details are not available in this browser.';
  })();
  body.append(signInCard, storage);
}

// ------------------------------------------------------------------ cloud sync (phone, tablet, every desk)
const SYNC_WORDS = {
  off: ['Not connected', 'grey'], syncing: ['Syncing', 'blue'], synced: ['Up to date', 'green'], offline: ['Offline', 'gold'],
  signin: ['Needs sign-in', 'gold'], key: ['Needs the passphrase', 'gold'], error: ['Problem', 'red'],
};
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const clockText = iso => `${fmtDate(todayStr(new Date(iso)))} at ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

async function copySetupSql() {
  try {
    const res = await fetch('cloud/setup.sql', { cache: 'no-store' });
    if (!res.ok) throw new Error('missing');
    await copyText(await res.text());
    toast('Setup SQL copied. Paste it into the Supabase SQL Editor and press Run.', { tone: 'ok', duration: 7000 });
  } catch {
    toast('The setup file could not be loaded. It is in the app folder: cloud/setup.sql - open it and copy everything.', { tone: 'bad', duration: 9000 });
  }
}

async function copyAppsScript() {
  try {
    const res = await fetch('cloud/google/Code.gs', { cache: 'no-store' });
    if (!res.ok) throw new Error('missing');
    await copyText(await res.text());
    toast('Apps Script code copied. Paste it into the Apps Script editor of your Google Sheet (replace everything there) and save.', { tone: 'ok', duration: 8000 });
  } catch {
    toast('The script file could not be loaded. It is in the app folder: cloud/google/Code.gs - open it and copy everything.', { tone: 'bad', duration: 9000 });
  }
}

function cloudSection(body, params) {
  const f = { provider: store.getMeta('cloud')?.provider || (params.get('key') ? 'supabase' : 'google'), url: params.get('url') || '', key: params.get('key') || '', email: '', password: '', pass: '', pass2: '', name: '', setupCode: '' };
  const google = () => f.provider === 'google';
  let step = 1;
  let newClinic = false;
  let busy = false;
  let shown = '';
  const err = h('small', { class: 'err', role: 'alert' });
  const statusBox = h('div', { class: 'stack' });
  const formBox = h('div', { class: 'stack' });
  const buttons = on => formBox.querySelectorAll('button').forEach(b => { b.disabled = !on; });
  const guard = async work => {
    if (busy) return;
    busy = true;
    err.textContent = '';
    buttons(false);
    try { await work(); } catch (e) { err.textContent = e.message || String(e); } finally {
      busy = false;
      buttons(true);
      paintStatus();
      if (formKey() !== shown) paintForm(); // e.g. now connected: swap the sign-in form for the status view
    }
  };
  const input = (key, attrs) => h('input', { value: f[key], onInput: e => { f[key] = e.target.value; }, ...attrs });

  const accountBox = h('div', { class: 'stack' });
  const paintAccount = () => { clear(accountBox); if (cloudSync.status().connected && cloudSync.status().provider === 'google' && cloudSync.status().state !== 'signin') accountBox.append(googleAccountCard()); };

  const copyLink = () => {
    const c = store.getMeta('cloud') || {};
    if (['localhost', '127.0.0.1'].includes(location.hostname)) return toast('This address only works on this computer. Put the app online first (step 7 of the setup), open it from there, and copy the link again.', { tone: 'warn', duration: 9000 });
    copyText(`${location.origin}${location.pathname}#/settings?section=cloud&url=${encodeURIComponent(c.url)}&key=${encodeURIComponent(c.apiKey)}`)
      .then(() => toast('Link copied. It holds only the project address and the public key; staff still need their own email, password and the clinic passphrase.', { tone: 'ok', duration: 8000 }))
      .catch(() => toast('Could not copy. Copy the address from the browser bar and add the details by hand.', { tone: 'bad' }));
  };

  const paintStatus = () => {
    const s = cloudSync.status();
    const [word, tone] = SYNC_WORDS[s.state] || SYNC_WORDS.off;
    clear(statusBox);
    if (!s.connected) return statusBox.append(h('p', { style: { margin: 0 } }, 'This device is not connected yet. It keeps its own copy of the data, as before.'));
    statusBox.append(...[
      h('div', { class: 'cloud-status' }, badge(word, tone),
        h('span', s.lastSyncAt ? `Last synced ${clockText(s.lastSyncAt)}` : 'Not synced yet'),
        s.pending > 0 && h('span', { class: 'muted' }, `${plural(s.pending, 'change')} waiting to be sent`)),
      s.message && h('p', { class: 'small', style: { margin: 0 } }, s.message),
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Signed in as ', h('strong', s.email), ' on ', h('span', { class: 'mono' }, s.url.replace('https://', ''))),
      h('div', { class: 'row' },
        btn('Sync now', async () => {
          const r = await cloudSync.syncNow();
          toast(r.state === 'synced' ? 'Up to date' : r.message || 'Could not sync', { tone: r.state === 'synced' ? 'ok' : 'warn', duration: 6000 });
        }, { kind: 'primary', small: true, ico: 'cloud' }),
        s.provider !== 'google' && btn('Copy a setup link for another device', copyLink, { small: true, ico: 'link' }),
        btn('Check and resend everything', async () => {
          toast('Checking everything against the cloud...', { tone: 'info' });
          const r = await cloudSync.resyncAll();
          toast(r.state === 'synced' ? 'Everything on this device is in the cloud, and the cloud is in step with this device.' : r.message || 'Could not finish', { tone: r.state === 'synced' ? 'ok' : 'warn', duration: 7000 });
        }, { small: true, kind: 'ghost', title: 'A safe repair: sends every record on this device again and reads the cloud from the start. Use it after the cloud was restored from a backup, or if two devices do not seem to agree.' }),
        btn('Disconnect this device', async () => {
          const waiting = cloudSync.status().pending;
          if (!(await confirmDialog({ title: 'Disconnect this device?', message: `This device keeps its own copy of the data but stops sending and receiving changes. Your other devices are not affected.${waiting ? ` ${plural(waiting, 'change')} that were not sent yet will stay only on this device.` : ''}`, confirmLabel: 'Disconnect', danger: true }))) return;
          await cloudSync.disconnect();
          step = 1;
          toast('This device is no longer synced', { tone: 'ok' });
          paintForm();
        }, { small: true, kind: 'ghost' })),
    ].filter(Boolean));
  };

  // the card around the form is only there while there is a form (nothing to fill in when connected and in step)
  const formCard = card(formBox);
  function paintForm() {
    paintFormInner();
    formCard.hidden = !formBox.hasChildNodes();
  }
  function paintFormInner() {
    const s = cloudSync.status();
    shown = formKey();
    clear(formBox);
    paintAccount();
    if (stepsG) { stepsG.hidden = !google() || HOSTED; stepsS.hidden = google() || HOSTED; }
    if (s.connected) {
      if (s.state === 'signin') {
        return formBox.append(h('h3', 'Sign in again'), h('p', { class: 'small', style: { margin: 0 } }, `The cloud session for ${s.email} ended. Enter the password to carry on. Nothing on this device is lost.`),
          field('Password', input('password', { type: 'password', autocomplete: 'current-password' })), err,
          h('div', btn('Sign in', () => guard(async () => { await cloudSync.resignIn(f.password); f.password = ''; toast('Signed in', { tone: 'ok' }); }), { kind: 'primary', ico: 'lock' })));
      }
      if (s.state === 'key') {
        return formBox.append(h('h3', 'Enter the clinic passphrase'), h('p', { class: 'small', style: { margin: 0 } }, 'This device does not have the clinic passphrase (or it was cleared). Enter it to start syncing again.'),
          field('Clinic passphrase', input('pass', { type: 'password', autocomplete: 'off' })), err,
          h('div', btn('Unlock', () => guard(async () => { await cloudSync.enterPassphrase(f.pass); f.pass = ''; toast('Syncing again', { tone: 'ok' }); }), { kind: 'primary', ico: 'lock' })));
      }
      return;
    }
    const local = store.count('patients') + store.count('invoices') + store.count('appointments');
    if (step === 1) {
      if (google()) {
        return formBox.append(h('h3', 'Connect this device'),
          !HOSTED && h('div', { class: 'form-grid' }, field('Cloud type', h('select', { onChange: e => { f.provider = e.target.value; paintForm(); } }, optionEls([['google', 'Google Sheets (recommended)'], ['supabase', 'Supabase']], f.provider)))),
          h('div', { class: 'form-grid' },
            field('Web app address', input('url', { type: 'text', placeholder: 'https://script.google.com/macros/s/.../exec', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' }), { wide: true, hint: 'From Apps Script: Deploy > Manage deployments > Web app URL (ends with /exec).' }),
            field('Login ID', input('email', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' })),
            field('Password', input('password', { type: 'password', autocomplete: 'current-password' }))),
          h('details', { class: 'card' }, h('summary', { style: { cursor: 'pointer' } }, 'First time? Create the owner login with the setup code'),
            h('p', { class: 'small muted' }, 'In the Google Sheet open the "Smile+ Clinic" menu > Show setup code. Enter your name and the code, plus your email and a new password (at least 8 characters) above.'),
            h('div', { class: 'form-grid' }, field('Your name', input('name', { type: 'text', autocomplete: 'name' })), field('Setup code', input('setupCode', { type: 'text', autocapitalize: 'characters', spellcheck: 'false', autocomplete: 'off' })))),
          err,
          h('div', btn('Sign in', () => guard(async () => {
            if (f.setupCode.trim() && f.password.length < 8) throw new Error('Choose a password of at least 8 characters for the owner login.');
            const r = await cloudSync.begin({ provider: 'google', url: f.url, email: f.email, password: f.password, name: f.name, setupCode: f.setupCode });
            newClinic = r.newClinic; step = 2; paintForm();
          }), { kind: 'primary', ico: 'lock' })));
      }
      return formBox.append(h('h3', 'Connect this device'),
        h('div', { class: 'form-grid' }, field('Cloud type', h('select', { onChange: e => { f.provider = e.target.value; paintForm(); } }, optionEls([['google', 'Google Sheets (recommended)'], ['supabase', 'Supabase']], f.provider)))),
        h('div', { class: 'form-grid' },
          field('Project address', input('url', { type: 'text', placeholder: 'https://abcdefgh.supabase.co', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' }), { wide: true, hint: 'From Supabase: Project Settings > API > Project URL.' }),
          field('Public key', input('key', { type: 'text', placeholder: 'sb_publishable_... or the long "anon" key', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' }), { wide: true, hint: 'The "publishable" or "anon" key. Never the secret / service_role key.' }),
          field('Staff email', input('email', { type: 'email', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' })),
          field('Password', input('password', { type: 'password', autocomplete: 'current-password' }))),
        params.get('url') && h('p', { class: 'small', style: { margin: 0 } }, 'The address was filled in from a link. Check it is your own clinic\'s project before you type a password, and only use links you made yourself.'),
        err,
        h('div', btn('Sign in', () => guard(async () => { const r = await cloudSync.begin({ url: f.url, apiKey: f.key, email: f.email, password: f.password }); newClinic = r.newClinic; step = 2; paintForm(); }), { kind: 'primary', ico: 'lock' })));
    }
    formBox.append(h('h3', newClinic ? 'Choose the clinic passphrase' : 'Enter the clinic passphrase'),
      newClinic
        ? h('div', { class: 'warn' }, icon('alert', 16), `You are the first to connect, so you choose the passphrase (at least ${MIN_PASSPHRASE} characters - a few ordinary words are good). It encrypts everything before it leaves your device. WRITE IT DOWN and keep it safe: if it is lost, the data in the cloud can never be opened again, and nobody can recover it.`)
        : h('p', { class: 'small', style: { margin: 0 } }, 'Use the passphrase that was chosen when the first device was connected.'),
      local > 0 && h('p', { class: 'small muted', style: { margin: 0 } }, `This device already holds ${plural(store.count('patients'), 'patient')}, ${plural(store.count('invoices'), 'invoice')} and ${plural(store.count('appointments'), 'appointment')}. They are added to the clinic's shared data; nothing is deleted. Where the same record exists on both sides, the newest edit is kept.`),
      field('Clinic passphrase', input('pass', { type: 'password', autocomplete: 'off' })),
      newClinic && field('Repeat the passphrase', input('pass2', { type: 'password', autocomplete: 'off' })),
      err,
      h('div', { class: 'row' },
        btn('Start syncing', () => guard(async () => {
          if (newClinic && f.pass !== f.pass2) throw new Error('The two passphrases do not match.');
          await cloudSync.finish({ passphrase: f.pass });
          f.password = f.pass = f.pass2 = '';
          toast('Syncing is on for this device', { tone: 'ok', duration: 6000 });
        }), { kind: 'primary', ico: 'cloud' }),
        btn('Back', () => { step = 1; err.textContent = ''; paintForm(); }, { kind: 'ghost' })));
  }
  const formKey = () => {
    const s = cloudSync.status();
    return s.connected ? 'on:' + (['signin', 'key'].includes(s.state) ? s.state : 'ok') : 'off';
  };

  const stepsG = (() => {
    const li = (...kids) => h('li', ...kids);
    return h('details', { class: 'card', open: !store.getMeta('cloud')?.connected },
      h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, 'First time? Set up the clinic cloud with Google Sheets (once, about 10 minutes)'),
      h('ol', { class: 'steps' },
        li('Create a new ', h('strong', 'Google Sheet'), ' with the Google account that owns the clinic (for example "Smile+ Clinic Cloud"). Keep it private: do not share it with anyone who should not see the clinic\'s data.'),
        li('In the Sheet open ', h('strong', 'Extensions > Apps Script'), '. Delete the sample code, then press ', btn('Copy the Apps Script code', copyAppsScript, { small: true, ico: 'copy' }), ' and paste it in. Press ', h('strong', 'Save'), '.'),
        li('Press ', h('strong', 'Deploy > New deployment'), ', the gear next to "Select type" > ', h('strong', 'Web app'), '. Set ', h('strong', 'Execute as: Me'), ' and ', h('strong', 'Who has access: Anyone'), ', press Deploy and allow access when Google asks (it may say the app is unverified: choose Advanced > Go to the project - it is your own script).'),
        li('Copy the ', h('strong', 'Web app URL'), ' (ends with /exec).'),
        li('Reload the Sheet. A ', h('strong', 'Smile+ Clinic'), ' menu appears: choose ', h('strong', 'Show setup code'), ' (it asks for permission the first time).'),
        li('Fill in the form below: the Web app URL, your email, a new password, and under "First time?" your name and the setup code. Then choose the clinic passphrase and write it down.'),
        li('Add reception, the doctor and other staff under "Logins and password" once connected. Each person signs in on their own phone, tablet or desk with their own email and password.')),
      h('p', { class: 'small muted', style: { margin: 0 } }, '"Anyone" only lets people call the script; nothing is returned without a login. Google limits how fast a script can answer, so syncing takes a few seconds and a very busy clinic with many desks may hit the daily quota. If you edit the script later, use Deploy > Manage deployments > edit > New version so the address stays the same.'));
  })();

  const stepsS = (() => {
    const li = (...kids) => h('li', ...kids);
    return h('details', { class: 'card', open: !store.getMeta('cloud')?.connected },
      h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, 'First time? Set up the clinic cloud (once, about 15 minutes)'),
      h('ol', { class: 'steps' },
        li('Create a free account at ', h('strong', 'supabase.com'), ' and press ', h('strong', 'New project'), '. Choose the region ', h('strong', 'Mumbai (ap-south-1)'), ' so data stays in India, and set a long database password (keep it somewhere safe; this app never needs it).'),
        li('In the project open ', h('strong', 'Authentication > Sign In / Providers'), ' and turn ', h('strong', 'OFF'), ' "Allow new users to sign up". Then nobody can create an account on their own.'),
        li('Open ', h('strong', 'Authentication > Users > Add user'), ' and add each person who may use the data (email + password, tick "Auto Confirm User"). Give the reception desk, the doctor and any phone user their own account.'),
        li('Open ', h('strong', 'SQL Editor > New query'), ', paste the setup SQL and press ', h('strong', 'Run'), '. ', btn('Copy the setup SQL', copySetupSql, { small: true, ico: 'copy' })),
        li('Open ', h('strong', 'Project Settings > API'), ' and copy the ', h('strong', 'Project URL'), ' and the ', h('strong', 'public key'), ' ("publishable" or "anon"). Never copy the secret / service_role key.'),
        li('Come back to this page and fill in the form below on the first device. Choose the clinic passphrase when asked and write it down.'),
        li('To use it on a phone or tablet, the app must be online at an https:// address (the free Cloudflare Pages or Netlify work well; see cloud/SETUP.md). Open that address on the phone, go to Settings > Cloud sync and sign in with the same details. The address is: ', h('span', { class: 'mono' }, location.origin),
          ['localhost', '127.0.0.1'].includes(location.hostname) ? ' - this only works on this computer, so put the app online first.' : '.')),
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Later, when someone new joins: add them under Authentication > Users, then run just the last statement of the setup SQL again (the one that ends with "on conflict (user_id) do nothing").'));
  })();

  const protect = card(h('h3', 'How the data is protected'),
    h('ul', { class: 'steps', style: { listStyle: 'disc' } },
      h('li', h('strong', 'Encrypted before it leaves the device. '), 'Records and pictures are sealed with AES-256 using a key made from the clinic passphrase. The cloud only holds unreadable text, so even its owner cannot see names, phone numbers, amounts or notes.'),
      h('li', h('strong', 'Staff only. '), 'Sign-ups are off. Only the accounts you add can read or write, and every request is checked on the server.'),
      h('li', h('strong', 'Works without internet. '), 'Each device keeps its own copy. Changes made offline are sent later. If two people change the same record, the newest edit wins.'),
      h('li', h('strong', 'Invoice and receipt numbers '), 'come from the cloud so two desks never issue the same number. A desk that is offline uses its own counter; a clash is found afterwards and fixed in Billing.'),
      h('li', h('strong', 'Syncing is not a backup. '), 'A record deleted by mistake is deleted everywhere. Keep making backup files (Backup & data), and consider Supabase\'s paid plan, which adds daily database backups.'),
      h('li', h('strong', 'A lost passphrase cannot be recovered. '), 'Keep it written down in a safe place. If a staff member leaves, delete their account in Supabase; they can no longer reach the cloud.')));

  body.append(card(h('h2', 'Sync across phone, tablet and every desk'),
    note('Keep the same patients, appointments, bills and documents on every device. It updates by itself every few seconds while the screen is open: there is nothing to press.'),
    statusBox), stepsG, stepsS, formCard, accountBox, protect);
  paintStatus();
  paintForm();
  const off = cloudSync.onChange(() => {
    paintStatus();
    if (formKey() !== shown && !busy) paintForm(); // never rebuild the form under someone who is typing
  });
  return off;
}

// ------------------------------------------------------------------ backup & data
const COUNT_LABELS = [['patients', 'patients'], ['appointments', 'appointments'], ['plans', 'treatment plans'], ['invoices', 'invoices'], ['payments', 'payments'], ['expenses', 'expenses'], ['documents', 'documents']];
const describe = counts => COUNT_LABELS.map(([k, l]) => `${counts[k] || 0} ${l}`).join(', ');

async function safetyCopy() {
  const f = await ab.makeBackupFile();
  download('before-change-' + f.name, f.text, 'application/json');
}

async function restoreFlow() {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  const text = await file.text();
  let obj;
  let pass;
  for (;;) {
    try { obj = await openBackup(text, pass); break; } catch (e) {
      if (e.message === 'PASSPHRASE_REQUIRED' || /Wrong passphrase/.test(e.message)) {
        if (pass !== undefined) toast(e.message, { tone: 'bad' });
        pass = await promptDialog({ title: 'This backup is encrypted', label: 'Backup passphrase', type: 'password', confirmLabel: 'Open backup' });
        if (!pass) return;
      } else { toast(e.message, { tone: 'bad', duration: 8000 }); return; }
    }
  }
  const counts = countsOf(obj.data);
  const synced = !!store.getMeta('cloud')?.connected;
  const m = modal({
    title: 'Restore this backup?', size: 'md',
    body: h('div', { class: 'stack' }, h('p', { style: { margin: 0 } }, `Backup made ${fmtDate(String(obj.createdAt).slice(0, 10))}: ${describe(counts)}.`),
      h('p', { class: 'small muted', style: { margin: 0 } }, 'A copy of what is on this computer now is downloaded first, so you can undo this.'),
      h('div', { class: 'stack' },
        // On a synced device "replace" cannot work: whatever the backup lacks would simply download again from the cloud.
        synced
          ? h('p', { class: 'small', style: { margin: 0 } }, 'This device is synced with the clinic cloud, so the backup is merged in: records that are new or newer are added and then shared with your other devices. Records that are not in the backup are not removed.')
          : btn('Replace everything with this backup', async () => { m.close(); await safetyCopy(); await store.importSnapshot(obj.data, 'replace'); toast('Backup restored', { tone: 'ok' }); go('dashboard'); }, { kind: 'danger' }),
        btn('Merge: add records that are new or newer', async () => { m.close(); await safetyCopy(); await store.importSnapshot(obj.data, 'merge'); toast('Backup merged in', { tone: 'ok' }); go('dashboard'); }, { kind: 'primary' }))),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' })],
  });
}

function wipeFlow() {
  const keep = { settings: true };
  const synced = !!store.getMeta('cloud')?.connected;
  const confirmInput = h('input', { type: 'text', placeholder: 'Type ERASE', 'aria-label': 'Type ERASE to confirm', autocomplete: 'off' });
  const go1 = btn(synced ? 'Clear this device' : 'Erase everything', async () => {
    if (confirmInput.value.trim() !== 'ERASE') return toast('Type ERASE (in capitals) to confirm.', { tone: 'bad' });
    m.close();
    await safetyCopy();
    const saved = store.snapshot().settings;
    await store.wipe();
    if (synced) { // the data (and the clinic settings) come back from the cloud
      toast('This device was cleared. Downloading the clinic data again...', { tone: 'ok' });
      await cloudSync.syncNow();
    } else {
      if (keep.settings) await store.updateSettings(s => { Object.assign(s, saved, { counters: {} }); });
      toast('All patient and accounting data erased', { tone: 'ok' });
    }
    go('dashboard');
  }, { kind: 'danger', ico: 'trash' });
  const m = modal({
    title: synced ? 'Clear this device?' : 'Erase all data?', size: 'sm',
    body: h('div', { class: 'stack' },
      synced
        ? h('p', { style: { margin: 0 } }, 'This clears the copy on this device only. It is still connected to the clinic cloud, so everything downloads again right away. It does NOT delete anything for your other devices. To remove the clinic data for good, disconnect first in Cloud sync, then delete the project in Supabase. A backup file is downloaded first.')
        : h('p', { style: { margin: 0 } }, 'This permanently deletes every patient, appointment, invoice, payment and expense on this computer. A backup file is downloaded first.'),
      !synced && check(keep, 'settings', 'Keep my clinic details, services and templates'), confirmInput),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), go1],
  });
}

function backupSection(body) {
  const status = h('p', { style: { margin: 0 } });
  const folderBox = h('div', { class: 'stack' });
  const passBox = h('div', { class: 'stack' });
  const paintStatus = () => {
    const last = store.getMeta('app')?.lastBackupAt;
    const where = store.getMeta('app')?.lastBackupWhere;
    status.textContent = last ? `Last backup: ${fmtDate(todayStr(new Date(last)))} at ${new Date(last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${where ? ' - ' + where : ''}.` : 'No backup has been made yet.';
  };
  const paintFolder = async () => {
    paintDocs(); // the document buttons depend on the folder's state too
    const st = await ab.folderState();
    clear(folderBox);
    if (!ab.supported()) return folderBox.append(note('Automatic folder backup needs Chrome or Edge on a computer. You can still download backup files by hand below.'));
    if (!st.hasFolder) {
      return folderBox.append(note('Pick a folder once (for example one that Google Drive or OneDrive syncs) and a dated backup file is saved there automatically after changes and each morning.'),
        h('div', btn('Choose backup folder', async () => { try { await ab.chooseFolder(); await ab.writeFolderBackup(); toast('Folder set and first backup saved', { tone: 'ok' }); } catch (e) { if (e.name !== 'AbortError') toast(e.message || String(e), { tone: 'bad' }); } paintFolder(); paintStatus(); }, { kind: 'primary', ico: 'link' })));
    }
    folderBox.append(h('p', { style: { margin: 0 } }, ['Folder: ', h('strong', st.name), ' - ', st.permission === 'granted' ? 'automatic backups are on.' : 'access is paused until you allow it again.']),
      h('div', { class: 'row' },
        st.permission !== 'granted' && btn('Allow access', async () => { if (await ab.reauthorizeFolder()) { toast('Access allowed', { tone: 'ok' }); } paintFolder(); }, { kind: 'primary', small: true }),
        btn('Back up now', async () => { try { await ab.writeFolderBackup(); toast('Backup saved to the folder', { tone: 'ok' }); } catch (e) { toast(e.message === 'PERMISSION' ? 'Allow access to the folder first.' : e.message, { tone: 'bad' }); } paintStatus(); paintFolder(); }, { small: true, ico: 'download' }),
        btn('Choose a different folder', async () => { try { await ab.chooseFolder(); toast('Folder changed', { tone: 'ok' }); } catch { /* cancelled */ } paintFolder(); }, { small: true, kind: 'ghost' }),
        btn('Stop using this folder', async () => { await ab.forgetFolder(); paintFolder(); }, { small: true, kind: 'ghost' })));
  };
  const paintPass = () => {
    clear(passBox);
    if (ab.hasBackupKey()) {
      passBox.append(h('p', { style: { margin: 0 } }, 'Backups are encrypted with your passphrase.'), note('If you forget the passphrase the encrypted backups cannot be opened, and nobody can recover it for you.'),
        h('div', btn('Remove the passphrase (backups become readable by anyone)', async () => { if (await confirmDialog({ title: 'Stop encrypting backups?', message: 'New backup files will contain patient details in plain text.', confirmLabel: 'Stop encrypting', danger: true })) { await ab.clearBackupPassphrase(); paintPass(); } }, { small: true, kind: 'ghost' })));
    } else {
      passBox.append(h('p', { style: { margin: 0 } }, 'Backups are not encrypted. Anyone who gets a backup file can read patient details.'),
        h('div', btn('Set a backup passphrase', async () => {
          const a = await promptDialog({ title: 'Backup passphrase', label: 'Choose a passphrase (at least 6 characters). Write it down somewhere safe.', type: 'password', confirmLabel: 'Next' });
          if (!a) return;
          const b = await promptDialog({ title: 'Repeat the passphrase', label: 'Type it again to be sure', type: 'password', confirmLabel: 'Encrypt backups' });
          if (b !== a) return toast('The passphrases did not match.', { tone: 'bad' });
          try { await ab.setBackupPassphrase(a); toast('Backups will now be encrypted', { tone: 'ok' }); paintPass(); } catch (e) { toast(e.message, { tone: 'bad' }); }
        }, { small: true, ico: 'lock' })));
    }
  };
  // Bills, screenshots and other document files are kept in this browser and copied into the backup folder as ordinary files.
  const docBox = h('div', { class: 'stack' });
  const paintDocs = async () => {
    const sum = docs.summarize(store.list('documents'));
    const missing = (await docs.documentsMissingFiles()).length;
    const st = await ab.folderState();
    const usable = st.hasFolder && st.permission === 'granted';
    const run = async (work, done) => {
      try { toast(await work().then(done), { tone: 'ok', duration: 6000 }); } catch (e) { toast(e.message === 'PERMISSION' ? 'Allow access to the backup folder first.' : e.message || String(e), { tone: 'bad', duration: 7000 }); }
      paintDocs();
    };
    clear(docBox).append(...[
      h('p', { style: { margin: 0 } }, sum.count ? `${sum.count} document${sum.count === 1 ? '' : 's'} stored, ${docs.fmtBytes(sum.bytes)}.` : 'No documents stored yet. Add bills, payment screenshots and salary slips from the Documents page.'),
      missing > 0 && (store.getMeta('cloud')?.connected
        ? h('p', { class: 'small muted', style: { margin: 0 } }, `${missing} document${missing === 1 ? ' is' : 's are'} not downloaded to this device yet. ${missing === 1 ? 'It is' : 'They are'} fetched from the clinic cloud when opened.`)
        : h('p', { class: 'small', style: { margin: 0, color: 'var(--warn, #b45309)' } }, `${missing} document${missing === 1 ? ' has' : 's have'} no file in this browser (for example after restoring a backup on a new computer). Restore them from the backup folder below.`)),
      ab.supported() ? h('div', { class: 'row' },
        btn('Copy document files to the backup folder now', () => run(() => ab.copyDocumentsNow(), n => (n ? `${n} document file${n === 1 ? '' : 's'} copied` : 'Every document file is already in the backup folder')), { small: true, ico: 'download', disabled: !usable, title: usable ? '' : 'Choose and allow a backup folder first' }),
        btn('Restore document files from the backup folder', () => run(() => ab.restoreDocumentsFromFolder(), r => `${r.restored} restored${r.missing ? `, ${r.missing} not found in the folder` : ''}`), { small: true, ico: 'upload', disabled: !usable || !missing, title: missing ? '' : 'Nothing to restore' })) : null,
      note('Document files are saved in a "documents" folder next to the backup file, as ordinary pictures and PDFs. They are not covered by the backup passphrase, so keep that folder private. Downloaded backup files hold the document list only, not the pictures.'),
    ].filter(Boolean)); // native append() would print "false" / "null"
  };
  const synced = !!store.getMeta('cloud')?.connected;
  const empty = !synced && !store.count('patients') && !store.count('invoices') && !store.count('appointments');
  body.append(
    card(h('h2', 'Backups'), status, h('div', { class: 'row' },
      btn('Download a backup file', async () => { const f = await ab.makeBackupFile(); download(f.name, f.text, 'application/json'); await ab.markBackedUp('downloaded file' + (f.encrypted ? ' (encrypted)' : '')); paintStatus(); toast(f.encrypted ? 'Encrypted backup downloaded' : 'Backup downloaded - keep it somewhere safe', { tone: 'ok' }); }, { kind: 'primary', ico: 'download' }),
      btn('Restore from a backup file', restoreFlow, { ico: 'upload' }))),
    card(h('h3', 'Automatic backup to a folder'), folderBox),
    card(h('h3', 'Backup encryption'), passBox),
    card(h('h3', 'Documents (bills, screenshots)'), docBox),
    card(h('h3', 'Your data'), h('p', { style: { margin: 0 } }, describe(Object.fromEntries(COUNT_LABELS.map(([k]) => [k, store.count(k)])))),
      h('div', { class: 'row' },
        btn('Load demo data', async () => { const { loadDemoData } = await import('../demo.js'); await loadDemoData(); toast('Demo data loaded - it is fictional', { tone: 'ok' }); go('dashboard'); }, { ico: 'tooth', disabled: !empty, title: empty ? 'Fill the app with fictional patients to try it out' : 'Demo data can only be loaded into an empty app' }),
        btn(synced ? 'Clear this device' : 'Erase all data', wipeFlow, { kind: 'danger', ico: 'trash' })),
      !empty && note(synced ? 'Demo data is switched off while this device is synced, so fictional records can never reach the clinic cloud.' : 'Demo data can only be loaded when the app is empty, so it never mixes with real records.')),
  );
  paintStatus();
  paintFolder();
  paintPass();
}

export function render({ root, params }) {
  const section = SECTIONS.some(([k]) => k === params.get('section')) ? params.get('section') : 'clinic';
  const body = h('div', { class: 'stack', style: { maxWidth: '900px' } });
  root.append(tabs(SECTIONS, section, k => go('settings?section=' + k)), body);
  const sections = { clinic: clinicSection, doctors: doctorsSection, hours: hoursSection, services: servicesSection, reminders: remindersSection, billing: billingSection, upi: upiSection, security: securitySection, cloud: cloudSection, backup: backupSection };
  return sections[section](body, params); // the cloud section hands back a cleanup function
}
