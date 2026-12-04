import { h, btn, icon, tabs, badge, emptyState, toast, waButton, copyText, confirmDialog, avatar } from '../core/ui.js';
import { store } from '../core/store.js';
import * as actions from '../core/actions.js';
import { currentQueue } from '../core/queue.js';
import { templateVars, tidyMessage, KIND_LABELS } from '../core/messages.js';
import { DEFAULT_TEMPLATES } from '../core/defaults.js';
import { waLink, renderTemplate, templateKeys, fmtDate, fmtTime12, addDays, todayStr, normalizePhone } from '../core/util.js';
import { patientLink, markSent, qrTools } from './shared.js';
import { go } from '../core/nav.js';

export const title = 'WhatsApp';
const TONE = { confirmation: 'green', reminder: 'blue', sameday: 'purple', postvisit: 'grey', recall: 'gold', due: 'red' };
const PLACEHOLDERS = {
  patientName: 'Full name', firstName: 'First name', clinicName: 'Clinic name', clinicPhone: 'Clinic phone', address: 'Clinic address', mapsLink: 'Google Maps link', reviewLink: 'Google review link', website: 'Website',
  doctor: 'Doctor', date: 'Date (5 Dec 2026)', dateLong: 'Date (Saturday, 5 December 2026)', weekday: 'Weekday', time: 'Time', service: 'Treatment', balance: 'Balance due', months: 'Months since last visit', invoiceNo: 'Invoice number',
  payInfo: 'How to pay (UPI ID and link from Settings > UPI & QR)', upiId: 'UPI ID', payLink: 'Payment link',
  nextVisit: 'Next visit sentence (prescription message only)',
};
const edits = new Map(); // queue item key -> edited text (kept while the screen re-renders)
const editing = new Set();
const logState = { limit: 100 };
const queueState = { limit: 40 }; // how many ready messages are drawn; a big clinic can have thousands (recalls), which would freeze the page

export const kindLabel = kind => (kind.startsWith('manual:') ? 'Message: ' + (store.settings.templates[kind.slice(7)]?.label || 'custom') : KIND_LABELS[kind] || kind);

// ------------------------------------------------------------------ queue
function queueCard(item) {
  const key = item.key;
  const textOf = () => edits.get(key) ?? item.text;
  const send = waButton('Send on WhatsApp', waLink(item.phone, textOf()), () => markSent(item, textOf()), { small: true });
  const bubble = h('div', { class: 'bubble' }, textOf());
  const editor = h('textarea', { rows: 6, 'aria-label': 'Message text', onInput: e => { edits.set(key, e.target.value); bubble.textContent = e.target.value; send.href = waLink(item.phone, e.target.value); } }, textOf());
  const toggle = btn(editing.has(key) ? 'Done editing' : 'Edit text', () => {
    if (editing.has(key)) editing.delete(key); else editing.add(key);
    const on = editing.has(key);
    editor.hidden = !on; bubble.hidden = on;
    toggle.querySelector('span').textContent = on ? 'Done editing' : 'Edit text';
  }, { small: true, kind: 'ghost', ico: 'edit' });
  editor.hidden = !editing.has(key);
  bubble.hidden = editing.has(key);
  return h('div', { class: 'card queue-card' },
    h('div', { class: 'row between', style: { alignItems: 'flex-start' } },
      h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, avatar(item.patientName, 40), h('div', h('strong', patientLink(item.patientId)), h('div', { class: 'small muted' }, [item.date ? `${fmtDate(item.date)}${item.time ? ', ' + fmtTime12(item.time) : ''}` : '', item.note && item.date ? ' · ' : '', item.note]))),
      badge(item.label, TONE[item.kind] || 'grey')),
    item.whatsappWarning && h('div', { class: 'warn', style: { marginTop: '.6rem' } }, icon('alert', 16), 'This does not look like an Indian mobile number, so WhatsApp may not reach the patient.'),
    h('div', { style: { margin: '.7rem 0' } }, bubble, editor),
    h('div', { class: 'row' }, send, item.kind === 'due' && qrTools({ amount: item.amount }), toggle,
      btn('Copy', () => copyText(textOf()), { small: true, kind: 'ghost', ico: 'copy' }),
      btn('Skip', async () => { await actions.logSkipped({ ...item, text: textOf() }); edits.delete(key); toast('Skipped. It will not be suggested again for this appointment.', { tone: 'ok' }); }, { small: true, kind: 'ghost', ico: 'x', title: 'Do not send this one' })),
  );
}

function queueTab(root) {
  const { items, skipped } = currentQueue();
  const wrap = h('div', { class: 'stack' });
  const perm = 'Notification' in window ? Notification.permission : 'denied';
  root.append(wrap);
  wrap.append(h('div', { class: 'card', style: { background: 'var(--ivory-200)', boxShadow: 'none' } },
    h('div', { class: 'row between' },
      h('div', h('strong', 'How sending works'), h('p', { class: 'small muted', style: { margin: '.2rem 0 0' } }, 'Press Send and WhatsApp opens with the message ready for that patient; you just press send in WhatsApp. The app cannot send by itself, and it cannot tell whether a message was delivered or read.')),
      perm === 'default' ? btn('Alert me when messages are due', async () => { const r = await Notification.requestPermission(); toast(r === 'granted' ? 'Alerts on while this app is open' : 'Alerts not enabled', { tone: r === 'granted' ? 'ok' : 'info' }); go('messages'); }, { small: true, ico: 'bell' }) : null)));
  if (!items.length) {
    wrap.append(emptyState('check', 'All caught up', 'Nothing is waiting to be sent right now. Booking an appointment, a reminder day or an unpaid balance will add messages here.'));
  } else {
    wrap.append(h('div', { class: 'row between' }, h('h2', `${items.length} message${items.length === 1 ? '' : 's'} ready`),
      btn('Open next in WhatsApp', () => { const it = items[0]; const text = edits.get(it.key) ?? it.text; window.open(waLink(it.phone, text), '_blank', 'noopener'); markSent(it, text); }, { kind: 'primary', ico: 'whatsapp', title: 'Opens the first message and marks it as sent' })));
    wrap.append(h('div', { class: 'grid-2' }, items.slice(0, queueState.limit).map(queueCard)));
    if (items.length > queueState.limit) wrap.append(h('div', { class: 'row', style: { justifyContent: 'center' } }, btn(`Show more (${items.length - queueState.limit} more waiting)`, () => { queueState.limit += 40; go('messages?tab=queue'); })));
  }
  if (skipped.length) {
    wrap.append(h('section', { class: 'card' }, h('h3', { style: { marginBottom: '.5rem' } }, `Cannot be messaged (${skipped.length})`),
      h('div', { class: 'list' }, skipped.slice(0, 50).map(s => h('div', { class: 'list-item' }, h('div', { class: 'body' }, h('span', { class: 'title' }, patientLink(s.patientId)), h('small', s.reason)), btn('Fix', () => go('patients/' + s.patientId), { small: true, kind: 'ghost' })))),
      skipped.length > 50 && h('p', { class: 'small muted', style: { margin: '.6rem 0 0' } }, `Showing the first 50 of ${skipped.length}.`)));
  }
}

// ------------------------------------------------------------------ sent log
function logTab(root) {
  const all = store.list('messages').sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  if (!all.length) return root.append(emptyState('chat', 'No messages yet', 'Messages you send from here, from an appointment or from a patient profile are listed here.'));
  const rows = all.slice(0, logState.limit).map(m => {
    const p = store.get('patients', m.patientId);
    const phone = p?.phone && !p.erased ? waLink(normalizePhone(p.phone), m.text) : '';
    return h('div', { class: 'list-item', style: { alignItems: 'flex-start' } },
      h('div', { class: 'time-col' }, fmtDate(m.sentDate)),
      h('div', { class: 'body' }, h('div', { class: 'row' }, h('strong', patientLink(m.patientId)), badge(kindLabel(m.kind), TONE[m.kind] || 'grey'), m.channel === 'skipped' && badge('Skipped', 'grey')), h('div', { class: 'small', style: { whiteSpace: 'pre-line', marginTop: '.25rem', color: 'var(--muted)' } }, m.text.length > 220 ? m.text.slice(0, 220) + '…' : m.text)),
      h('div', { class: 'row', style: { flexWrap: 'nowrap', gap: '.1rem' } },
        m.channel !== 'skipped' && phone && h('a', { class: 'btn btn-ghost btn-sm', href: phone, target: '_blank', rel: 'noopener noreferrer', title: 'Open the same message in WhatsApp again (not logged again)' }, icon('whatsapp', 15)),
        btn('', () => copyText(m.text), { small: true, kind: 'ghost', ico: 'copy', title: 'Copy text' }),
        btn('', async () => { if (await confirmDialog({ title: 'Remove this entry?', message: m.channel === 'skipped' ? 'The message will be suggested again.' : 'It will be removed from the history, and the message may be suggested again.', confirmLabel: 'Remove' })) { await actions.unlogSent(m.id); toast('Entry removed'); } }, { small: true, kind: 'ghost', ico: 'trash', title: 'Remove entry' })));
  });
  root.append(h('section', { class: 'card' }, h('div', { class: 'list' }, rows), all.length > logState.limit ? h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '.8rem' } }, btn(`Show more (${all.length - logState.limit} left)`, () => { logState.limit += 100; go('messages?tab=log'); })) : null,
    h('p', { class: 'small muted', style: { marginTop: '.8rem' } }, '"Sent" means it was opened in WhatsApp for sending. WhatsApp does not report delivery back to this app.')));
}

// ------------------------------------------------------------------ templates
function sampleVars(settings) {
  return templateVars({
    patient: { name: 'Asha Shah' }, settings,
    appt: { date: addDays(todayStr(), 1), time: '11:30', doctorId: settings.doctors[0]?.id, title: 'Root canal treatment' },
    extra: { balance: 250000, months: 7, invoiceNo: 'INV/2627/0012' },
  });
}

function templateCard(key, tpl) {
  const settings = store.settings;
  const vars = sampleVars(settings);
  const area = h('textarea', { rows: 7, 'aria-label': tpl.label }, tpl.text);
  const preview = h('div', { class: 'bubble' });
  const warn = h('div', { class: 'small neg' });
  const dirty = h('span', { class: 'small muted' });
  const paint = () => {
    preview.textContent = tidyMessage(renderTemplate(area.value, vars));
    const unknown = templateKeys(area.value).filter(k => !(k in PLACEHOLDERS));
    warn.textContent = unknown.length ? `Unknown placeholder${unknown.length > 1 ? 's' : ''}: ${unknown.map(k => '{' + k + '}').join(', ')} (it would be sent as blank).` : '';
    dirty.textContent = area.value !== tpl.text ? 'Unsaved changes' : '';
  };
  area.addEventListener('input', paint);
  const insert = k => {
    const s = area.selectionStart ?? area.value.length;
    area.setRangeText(`{${k}}`, s, area.selectionEnd ?? s, 'end');
    area.focus();
    paint();
  };
  const save = async () => {
    await store.updateSettings(s => { s.templates[key].text = area.value; });
    toast('Template saved', { tone: 'ok' });
  };
  const reset = async () => {
    const def = DEFAULT_TEMPLATES[key];
    if (!def) return;
    if (!(await confirmDialog({ title: 'Restore the original wording?', message: 'Your edits to this template will be replaced.', confirmLabel: 'Restore' }))) return;
    await store.updateSettings(s => { s.templates[key].text = def.text; });
  };
  paint();
  return h('div', { class: 'card stack', style: { gap: '.7rem' } },
    h('div', { class: 'row between' }, h('h3', tpl.label), dirty),
    area,
    h('div', { class: 'chips' }, Object.entries(PLACEHOLDERS).map(([k, label]) => h('button', { type: 'button', class: 'chip chip-btn', title: label, onClick: () => insert(k) }, `{${k}}`))),
    warn,
    h('div', h('small', { class: 'muted' }, 'Preview with sample data'), preview),
    h('div', { class: 'row' }, btn('Save', save, { kind: 'primary', small: true, ico: 'check' }), DEFAULT_TEMPLATES[key] && btn('Restore original', reset, { kind: 'ghost', small: true, ico: 'undo' })),
  );
}

function templatesTab(root) {
  root.append(h('div', { class: 'stack' },
    h('p', { class: 'muted', style: { margin: 0 } }, 'These are the messages the app fills in for each patient. Keep wording factual and polite. When messages are suggested (how many days before, recall months, etc.) is set in ', h('a', { href: '#/settings?section=reminders' }, 'Settings'), '.'),
    h('div', { class: 'grid-2' }, Object.entries(store.settings.templates).map(([k, t]) => templateCard(k, t)))));
}

export function render({ root, params }) {
  const tab = params.get('tab') || 'queue';
  const count = currentQueue().items.length;
  root.append(tabs([['queue', 'Ready to send', count], ['log', 'Sent history'], ['templates', 'Message templates']], tab, k => go('messages?tab=' + k)));
  if (tab === 'log') logTab(root);
  else if (tab === 'templates') templatesTab(root);
  else queueTab(root);
}
