import { h, btn, icon, field, optionEls, modal, toast, confirmDialog, tabs, badge, avatar, emptyState, clear, download, copyText } from '../core/ui.js';
import { store } from '../core/store.js';
import * as actions from '../core/actions.js';
import { todayStr, fmtDate, fmtTime12, fmtPhone, normalizePhone, fmtAge, monthsBetween, norm, toCsv, uid, waLink, firstName } from '../core/util.js';
import { patientLedger, ledgerIndex } from '../core/billing.js';
import { MEDICAL_FLAGS, REFERRAL_SOURCES } from '../core/defaults.js';
import { phoneFor, KIND_LABELS, messageText } from '../core/messages.js';
import { apptRow, money, section } from './shared.js';
import { openAppointmentForm, openApptDetail } from './appointments.js';
import { openInvoiceForm, openPaymentForm, invoicesTable, paymentsTable } from './billing.js';
import { openPlanForm, planCard } from './plans.js';
import { docsCard } from './documents.js';
import { docsFor } from '../core/docs.js';
import { go } from '../core/nav.js';

export const title = 'Patients';
const listUi = { q: '', filter: 'all', sort: 'name', limit: 100 };

// ------------------------------------------------------------------ derived data
function aggregates() {
  const today = todayStr();
  const last = new Map();
  const next = new Map();
  const visits = new Map();
  for (const a of store.list('appointments')) {
    if (a.status === 'completed') {
      visits.set(a.patientId, (visits.get(a.patientId) || 0) + 1);
      if (!last.has(a.patientId) || a.date > last.get(a.patientId)) last.set(a.patientId, a.date);
    } else if ((a.status === 'scheduled' || a.status === 'confirmed') && a.date >= today) {
      const k = a.date + ' ' + a.time;
      if (!next.has(a.patientId) || k < next.get(a.patientId).k) next.set(a.patientId, { k, date: a.date, time: a.time });
    }
  }
  return { last, next, visits, ledgers: ledgerIndex(store.list('invoices'), store.list('payments')) };
}

export const hasAlerts = p => !!(p.medical?.flags?.length || p.medical?.allergies);
export const alertChips = p => [...(p.medical?.flags || []).map(f => h('span', { class: 'chip alert' }, f)), p.medical?.allergies && h('span', { class: 'chip alert' }, 'Allergy: ' + p.medical.allergies)];

function ageText(p) {
  const a = fmtAge(p.dob);
  return a ? (p.dobApprox ? '~' : '') + a : '';
}

// ------------------------------------------------------------------ list
function renderList(root) {
  const agg = aggregates();
  const today = todayStr();
  const countEl = h('span', { class: 'muted small' });
  const tbody = h('tbody');
  const more = h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '.8rem' } });

  const matches = () => {
    const q = norm(listUi.q.trim());
    const digits = listUi.q.replace(/\D/g, '');
    let rows = store.list('patients').filter(p => (listUi.filter === 'archived' ? p.archived : !p.archived) && !p.erased);
    if (q) rows = rows.filter(p => norm(p.name).includes(q) || (digits.length >= 3 && String(p.phone || '').replace(/\D/g, '').includes(digits)) || norm(p.email).includes(q));
    const bal = p => agg.ledgers.get(p.id)?.balance || 0;
    if (listUi.filter === 'dues') rows = rows.filter(p => bal(p) > 0);
    if (listUi.filter === 'upcoming') rows = rows.filter(p => agg.next.has(p.id));
    if (listUi.filter === 'lapsed') rows = rows.filter(p => agg.last.has(p.id) && monthsBetween(agg.last.get(p.id), today) >= store.settings.reminders.recallMonths && !agg.next.has(p.id));
    if (listUi.filter === 'alerts') rows = rows.filter(hasAlerts);
    const sorters = {
      name: (a, b) => a.name.localeCompare(b.name),
      recent: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)),
      visit: (a, b) => (agg.last.get(b.id) || '').localeCompare(agg.last.get(a.id) || ''),
      balance: (a, b) => bal(b) - bal(a),
    };
    return rows.sort(sorters[listUi.sort]);
  };

  const paint = () => {
    const rows = matches();
    countEl.textContent = `${rows.length} patient${rows.length === 1 ? '' : 's'}`;
    clear(tbody);
    for (const p of rows.slice(0, listUi.limit)) {
      const bal = agg.ledgers.get(p.id)?.balance || 0;
      const nx = agg.next.get(p.id);
      tbody.append(h('tr', { class: 'clickable', onClick: () => go('patients/' + p.id) },
        h('td', h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, avatar(p.name, 32), h('div', h('strong', p.name), h('div', { class: 'small muted' }, [p.gender, ageText(p)].filter(Boolean).join(' · '))))),
        h('td', { class: 'nowrap' }, p.phone ? fmtPhone(normalizePhone(p.phone)) || p.phone : h('span', { class: 'muted' }, '-')),
        h('td', agg.last.has(p.id) ? fmtDate(agg.last.get(p.id)) : h('span', { class: 'muted' }, '-')),
        h('td', nx ? `${fmtDate(nx.date)}, ${fmtTime12(nx.time)}` : h('span', { class: 'muted' }, '-')),
        h('td', { class: 'num' }, bal > 0 ? h('strong', { class: 'neg' }, money(bal)) : bal < 0 ? h('span', { class: 'pos' }, money(-bal) + ' cr') : h('span', { class: 'muted' }, '-')),
        h('td', hasAlerts(p) ? badge('Medical alert', 'red') : p.doNotMessage ? badge('No messages', 'grey') : ''),
      ));
    }
    if (!rows.length) tbody.append(h('tr', h('td', { colspan: 6 }, emptyState('users', listUi.q || listUi.filter !== 'all' ? 'No patients match' : 'No patients yet', listUi.q || listUi.filter !== 'all' ? 'Try a different search or filter.' : 'Add your first patient to get started.'))));
    clear(more);
    if (rows.length > listUi.limit) more.append(btn(`Show more (${rows.length - listUi.limit} left)`, () => { listUi.limit += 200; paint(); }, { kind: 'secondary' }));
  };

  const exportCsv = async () => {
    if (!(await confirmDialog({ title: 'Export patient list?', message: 'The file will contain patients\' personal details in plain text. Keep it somewhere safe and delete it when you are done.', confirmLabel: 'Download CSV' }))) return;
    const rows = [['Name', 'Phone', 'Alternate phone', 'Email', 'Gender', 'Date of birth', 'Address', 'Area', 'Referral', 'Registered', 'Last visit', 'Balance due (INR)']];
    for (const p of store.list('patients').filter(x => !x.erased)) rows.push([p.name, p.phone, p.altPhone, p.email, p.gender, p.dob, p.address, p.area, p.referral, (p.createdAt || '').slice(0, 10), agg.last.get(p.id) || '', Math.max(0, (agg.ledgers.get(p.id)?.balance || 0)) / 100]);
    download(`smileplus-patients-${today}.csv`, toCsv(rows), 'text/csv');
  };

  const search = h('input', { type: 'search', placeholder: 'Search by name, phone or email', value: listUi.q, 'aria-label': 'Search patients', autofocus: true, onInput: e => { listUi.q = e.target.value; listUi.limit = 100; paint(); } });
  root.append(
    h('div', { class: 'toolbar' },
      h('div', { class: 'search' }, search),
      h('select', { style: { width: 'auto' }, 'aria-label': 'Filter', onChange: e => { listUi.filter = e.target.value; paint(); } }, optionEls([['all', 'All patients'], ['dues', 'With dues'], ['upcoming', 'Has upcoming visit'], ['lapsed', 'Due for check-up'], ['alerts', 'Medical alerts'], ['archived', 'Archived']], listUi.filter)),
      h('select', { style: { width: 'auto' }, 'aria-label': 'Sort', onChange: e => { listUi.sort = e.target.value; paint(); } }, optionEls([['name', 'Sort: Name'], ['recent', 'Sort: Newest'], ['visit', 'Sort: Last visit'], ['balance', 'Sort: Balance due']], listUi.sort)),
      countEl, h('div', { class: 'grow' }),
      btn('Export CSV', exportCsv, { kind: 'ghost', ico: 'download' }),
      btn('New patient', () => openPatientForm({ onSaved: p => go('patients/' + p.id) }), { kind: 'primary', ico: 'plus' }),
    ),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', h('tr', ['Patient', 'Phone', 'Last visit', 'Next appointment', 'Balance', ''].map((t, i) => h('th', { class: i === 4 ? 'num' : '' }, t)))), tbody)),
    more,
  );
  paint();
}

// ------------------------------------------------------------------ profile
function renderProfile(root, id, params) {
  const p = store.get('patients', id);
  if (!p) return root.append(emptyState('users', 'Patient not found', 'They may have been erased.', btn('Back to patients', () => go('patients'), { kind: 'primary' })));
  const tab = params.get('tab') || 'overview';
  const today = todayStr();
  const appts = store.list('appointments').filter(a => a.patientId === id).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const upcoming = appts.filter(a => (a.status === 'scheduled' || a.status === 'confirmed') && a.date >= today).reverse();
  const visits = store.list('visits').filter(v => v.patientId === id).sort((a, b) => b.date.localeCompare(a.date));
  const plans = store.list('plans').filter(x => x.patientId === id);
  const invoices = store.list('invoices').filter(i => i.patientId === id).sort((a, b) => b.date.localeCompare(a.date) || String(b.number).localeCompare(String(a.number)));
  const payments = store.list('payments').filter(x => x.patientId === id).sort((a, b) => b.date.localeCompare(a.date));
  const messages = store.list('messages').filter(m => m.patientId === id && m.channel !== 'skipped').sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  const ledger = patientLedger(id, invoices, payments);
  const done = appts.filter(a => a.status === 'completed');
  const waNumber = phoneFor(p);

  const header = h('div', { class: 'card' },
    h('div', { class: 'row', style: { alignItems: 'flex-start', flexWrap: 'nowrap', gap: '1rem' } },
      avatar(p.name, 64),
      h('div', { class: 'grow', style: { minWidth: 0 } },
        h('div', { class: 'row' }, h('h1', p.name), p.archived && badge('Archived', 'grey'), p.doNotMessage && badge('No messages', 'grey')),
        h('div', { class: 'muted' }, [p.gender, ageText(p), p.area].filter(Boolean).join(' · ')),
        h('div', { class: 'row', style: { marginTop: '.5rem' } },
          p.phone && h('a', { class: 'btn btn-secondary btn-sm', href: 'tel:+' + normalizePhone(p.phone) }, icon('phone', 15), fmtPhone(normalizePhone(p.phone)) || p.phone),
          waNumber && !p.doNotMessage && btn('Message', () => openMessageComposer(p), { kind: 'secondary', small: true, ico: 'whatsapp' }),
          p.email && h('span', { class: 'small muted' }, p.email),
        ),
        hasAlerts(p) && h('div', { class: 'chips', style: { marginTop: '.6rem' } }, alertChips(p)),
      ),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
        btn('Book', () => openAppointmentForm({ patientId: id }), { kind: 'primary', ico: 'calendar' }),
        btn('Invoice', () => openInvoiceForm({ patientId: id }), { ico: 'receipt' }),
        btn('Edit', () => openPatientForm({ patient: p }), { ico: 'edit' }),
      ),
    ),
  );

  const stats = h('div', { class: 'cards', style: { margin: '1rem 0' } },
    [['Balance due', ledger.due > 0 ? money(ledger.due) : ledger.credit > 0 ? money(ledger.credit) + ' credit' : '₹0', ledger.due > 0 ? 'neg' : ''], ['Total billed', money(ledger.billed)], ['Total paid', money(ledger.received)], ['Visits', String(done.length)], ['Last visit', done.length ? fmtDate(done[0].date) : 'Never']].map(([l, v, cls]) =>
      h('div', { class: 'card stat' }, h('span', { class: 'label' }, l), h('span', { class: 'value ' + (cls || ''), style: { fontSize: '1.4rem' } }, v))));

  const t = tabs([['overview', 'Overview'], ['appointments', 'Appointments', appts.length], ['notes', 'Clinical notes', visits.length], ['plans', 'Treatment plans', plans.length], ['billing', 'Billing', invoices.length], ['documents', 'Documents', docsFor(store.list('documents'), { patientId: id }).length || null], ['messages', 'Messages', messages.length]], tab, k => go(`patients/${id}?tab=${k}`));

  let content;
  if (tab === 'appointments') {
    content = appts.length ? section('All appointments', {}, h('div', { class: 'list' }, appts.map(a => apptRow(a, { showDate: true, onOpen: x => openApptDetail(x.id) })))) : emptyState('calendar', 'No appointments yet', '', btn('Book one', () => openAppointmentForm({ patientId: id }), { kind: 'primary' }));
  } else if (tab === 'notes') {
    content = notesTab(p, visits, appts);
  } else if (tab === 'plans') {
    content = h('div', { class: 'stack' }, h('div', { class: 'row' }, btn('New treatment plan', () => openPlanForm({ patientId: id }), { kind: 'primary', ico: 'plus' })), plans.length ? plans.map(pl => planCard(pl)) : emptyState('plan', 'No treatment plans', 'Plans break a longer treatment (like an implant) into stages you can schedule and bill one by one.'));
  } else if (tab === 'billing') {
    content = h('div', { class: 'stack' },
      h('div', { class: 'row' }, btn('New invoice', () => openInvoiceForm({ patientId: id }), { kind: 'primary', ico: 'plus' }), btn('Record payment / advance', () => openPaymentForm({ patientId: id }), { ico: 'rupee' })),
      section('Invoices', {}, invoices.length ? invoicesTable(invoices, { showPatient: false }) : h('p', { class: 'muted' }, 'No invoices yet.')),
      section('Payments', {}, payments.length ? paymentsTable(payments, { showPatient: false }) : h('p', { class: 'muted' }, 'No payments yet.')),
    );
  } else if (tab === 'documents') {
    content = docsCard({ heading: 'Documents & screenshots', query: { patientId: id }, link: { patientId: id }, category: 'patient', empty: 'X-rays, reports, consent forms and the patient\'s payment screenshots can be kept here.' });
  } else if (tab === 'messages') {
    content = section('WhatsApp history', { right: waNumber && !p.doNotMessage && btn('Compose message', () => openMessageComposer(p), { kind: 'primary', small: true, ico: 'whatsapp' }) },
      messages.length ? h('div', { class: 'list' }, messages.map(m => h('div', { class: 'list-item' }, h('div', { class: 'body' }, h('span', { class: 'title' }, kindLabel(m.kind)), h('small', `Opened in WhatsApp on ${fmtDate(m.sentDate)}`), h('div', { class: 'small', style: { whiteSpace: 'pre-line', marginTop: '.3rem' } }, m.text)), btn('', () => copyText(m.text), { kind: 'ghost', ico: 'copy', small: true, title: 'Copy text' })))) : h('p', { class: 'muted' }, 'No messages sent yet.'),
      h('p', { class: 'small muted', style: { marginTop: '.6rem' } }, '"Opened in WhatsApp" means the message was opened for sending; WhatsApp does not tell this app whether it was actually delivered.'));
  } else {
    content = h('div', { class: 'grid-main' },
      h('div', { class: 'stack' },
        section('Upcoming appointments', { right: btn('Book', () => openAppointmentForm({ patientId: id }), { small: true, kind: 'ghost', ico: 'plus' }) }, upcoming.length ? h('div', { class: 'list' }, upcoming.map(a => apptRow(a, { showDate: true, onOpen: x => openApptDetail(x.id) }))) : h('p', { class: 'muted' }, 'Nothing booked.')),
        section('Recent notes', { right: btn('All notes', () => go(`patients/${id}?tab=notes`), { small: true, kind: 'ghost' }) }, visits.length ? visits.slice(0, 3).map(visitCard) : h('p', { class: 'muted' }, 'No clinical notes yet.')),
      ),
      h('div', { class: 'stack' },
        section('Details', {}, h('dl', { class: 'kv' },
          h('dt', 'Phone'), h('dd', p.phone || '-'),
          p.altPhone && h('dt', 'Alt. phone'), p.altPhone && h('dd', p.altPhone),
          h('dt', 'Date of birth'), h('dd', p.dob ? (p.dobApprox ? 'Approx. ' : '') + fmtDate(p.dob) : '-'),
          h('dt', 'Address'), h('dd', p.address || '-'),
          h('dt', 'Found us via'), h('dd', p.referral || '-'),
          h('dt', 'Registered'), h('dd', fmtDate((p.createdAt || '').slice(0, 10))),
          p.medical?.medications && h('dt', 'Medication'), p.medical?.medications && h('dd', p.medical.medications),
          p.medical?.notes && h('dt', 'Medical notes'), p.medical?.notes && h('dd', p.medical.notes),
          p.notes && h('dt', 'Notes'), p.notes && h('dd', p.notes),
        )),
        section('Treatment plans', {}, plans.length ? plans.map(pl => planCard(pl, { compact: true })) : h('p', { class: 'muted' }, 'No plans.')),
        section('Record', {}, h('div', { class: 'row' },
          btn(p.archived ? 'Restore patient' : 'Archive', async () => { await actions.archivePatient(id, !p.archived); toast(p.archived ? 'Patient restored' : 'Patient archived'); }, { small: true, ico: 'undo' }),
          btn('Erase personal data', () => erasePatientFlow(p), { small: true, kind: 'danger', ico: 'trash' }),
        )),
      ),
    );
  }
  root.append(h('div', { style: { marginBottom: '.6rem' } }, btn('All patients', () => go('patients'), { kind: 'ghost', small: true, ico: 'left' })), header, stats, t, content);
}

const kindLabel = kind => (kind.startsWith('manual:') ? 'Message: ' + (store.settings.templates[kind.slice(7)]?.label || 'custom') : KIND_LABELS[kind] || kind);

async function erasePatientFlow(p) {
  const ok = await confirmDialog({
    title: 'Erase personal data?', danger: true, confirmLabel: 'Erase permanently',
    message: `This removes ${p.name}'s name, contact details, medical history, clinical notes and message history. It cannot be undone.\n\nTheir invoices and payments stay (without a name) so your accounts still add up.\n\nIf you need to keep a copy, make a backup first.`,
  });
  if (!ok) return;
  await actions.erasePatient(p.id);
  toast('Personal data erased', { tone: 'ok' });
  go('patients');
}

// ------------------------------------------------------------------ clinical notes
function visitCard(v) {
  const row = (label, text) => text && h('div', { style: { marginTop: '.3rem' } }, h('strong', { class: 'small' }, label + ': '), h('span', { style: { whiteSpace: 'pre-line' } }, text));
  return h('div', { class: 'list-item', style: { alignItems: 'flex-start' } },
    h('div', { class: 'time-col' }, fmtDate(v.date)),
    h('div', { class: 'body' }, row('Complaint', v.complaint), row('Diagnosis', v.diagnosis), row('Treatment', v.treatment), row('Teeth / area', v.teeth), row('Prescription', v.prescription), row('Next steps', v.nextSteps)),
    h('div', { class: 'row' }, btn('', () => openVisitForm({ visit: v }), { kind: 'ghost', small: true, ico: 'edit', title: 'Edit' }), btn('', async () => { if (await confirmDialog({ title: 'Delete this note?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true })) store.remove('visits', v.id); }, { kind: 'ghost', small: true, ico: 'trash', title: 'Delete' })),
  );
}

function notesTab(p, visits) {
  return section('Clinical notes', { right: btn('Add note', () => openVisitForm({ patientId: p.id }), { kind: 'primary', small: true, ico: 'plus' }) },
    visits.length ? h('div', { class: 'list' }, visits.map(visitCard)) : emptyState('plan', 'No clinical notes yet', 'Record complaints, diagnosis and treatment done at each visit.'));
}

function openVisitForm({ visit, patientId }) {
  const f = { date: todayStr(), complaint: '', diagnosis: '', treatment: '', teeth: '', prescription: '', nextSteps: '', ...(visit || {}), patientId: visit?.patientId || patientId };
  const ta = (key, label, ph, wide = true) => field(label, h('textarea', { rows: 2, placeholder: ph, onInput: e => (f[key] = e.target.value) }, f[key] || ''), { wide });
  const err = h('small', { class: 'err' });
  const m = modal({
    title: visit ? 'Edit clinical note' : 'Add clinical note', size: 'lg',
    body: h('div', { class: 'form-grid' },
      field('Date', h('input', { type: 'date', value: f.date, onInput: e => (f.date = e.target.value) })),
      field('Teeth / area (FDI numbers)', h('input', { type: 'text', value: f.teeth, placeholder: 'e.g. 36, 37', onInput: e => (f.teeth = e.target.value) })),
      ta('complaint', 'Chief complaint', 'Why did the patient come in?'), ta('diagnosis', 'Diagnosis / findings', ''), ta('treatment', 'Treatment done', ''), ta('prescription', 'Prescription', 'Medicines and instructions'), ta('nextSteps', 'Next steps', 'Follow-up, review date…'), err,
    ),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn('Save note', async () => { try { await actions.saveVisit({ ...(visit || {}), ...f }); m.close(); toast('Note saved', { tone: 'ok' }); } catch (e) { err.textContent = e.message; } }, { kind: 'primary', ico: 'check' })],
  });
}

// ------------------------------------------------------------------ manual WhatsApp message
export function openMessageComposer(p, { apptId } = {}) {
  const appt = apptId ? store.get('appointments', apptId) : null;
  const keys = Object.keys(store.settings.templates);
  let key = '';
  const sel = h('select', { onChange: e => { key = e.target.value; fill(); } }, optionEls([['', 'Write my own'], ...keys.map(k => [k, store.settings.templates[k].label])], ''));
  const text = h('textarea', { rows: 9, placeholder: 'Type a message…', onInput: refresh });
  const link = h('a', { class: 'btn btn-wa', target: '_blank', rel: 'noopener noreferrer' }, icon('whatsapp', 16), h('span', 'Open in WhatsApp'));
  const fill = () => { text.value = key ? messageText(key, { patient: p, appt, settings: store.settings, extra: { balance: patientLedger(p.id, store.list('invoices'), store.list('payments')).due } }) : ''; refresh(); };
  function refresh() { link.href = waLink(phoneFor(p), text.value.trim()) || '#'; link.classList.toggle('disabled', !text.value.trim()); }
  link.addEventListener('click', () => {
    if (!text.value.trim()) return;
    actions.logSent({ kind: 'manual:' + (key || 'custom'), refId: uid(), patientId: p.id }, text.value.trim());
    m.close();
  });
  const m = modal({
    title: `Message ${firstName(p.name)} on WhatsApp`, size: 'md',
    body: h('div', { class: 'stack' }, field('Template', sel), field('Message', text, { hint: 'You can edit the text before sending. Nothing is sent until you press Send in WhatsApp.' })),
    footer: [btn('Copy text', () => copyText(text.value), { ico: 'copy' }), link],
  });
  sel.value = '';
  refresh();
}

// ------------------------------------------------------------------ patient form
export function openPatientForm({ patient, name = '', onSaved } = {}) {
  const f = { gender: '', referral: '', doNotMessage: false, ...(patient || {}), name: patient?.name ?? name, medical: { flags: [], allergies: '', medications: '', notes: '', ...(patient?.medical || {}) } };
  let ageInput = '';
  const err = h('small', { class: 'err' });
  const dupBox = h('div', { class: 'warn-list' });
  const text = (key, props = {}) => h('input', { type: 'text', value: f[key] || '', onInput: e => { f[key] = e.target.value; if (key === 'phone') checkDup(); }, ...props });
  const flagBoxes = MEDICAL_FLAGS.map(flag => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.medical.flags.includes(flag), onChange: e => { f.medical.flags = e.target.checked ? [...f.medical.flags, flag] : f.medical.flags.filter(x => x !== flag); } }), flag));
  const dob = h('input', { type: 'date', value: f.dobApprox ? '' : f.dob || '', max: todayStr(), onInput: e => { f.dob = e.target.value; f.dobApprox = false; } });
  const age = h('input', { type: 'number', min: 0, max: 120, placeholder: f.dobApprox && f.dob ? String(new Date().getFullYear() - Number(f.dob.slice(0, 4))) : 'years', onInput: e => (ageInput = e.target.value) });

  function checkDup() {
    clear(dupBox);
    const dups = actions.findPatientsByPhone(f.phone, patient?.id);
    for (const d of dups) dupBox.append(h('div', { class: 'warn' }, icon('alert', 16), h('span', ['A patient with this number already exists: ', h('a', { href: '#/patients/' + d.id, onClick: () => m.close() }, d.name)])));
  }

  const save = async () => {
    err.textContent = '';
    try {
      const out = { ...f };
      if (ageInput !== '' && (!out.dob || out.dobApprox)) {
        if (!(Number(ageInput) >= 0 && Number(ageInput) <= 120)) throw new Error('Age must be between 0 and 120.');
        out.dob = `${new Date().getFullYear() - Number(ageInput)}-01-01`;
        out.dobApprox = true;
      } else if (out.dob && !out.dobApprox) out.dobApprox = false;
      if (!patient && actions.findPatientsByPhone(out.phone).length && !(await confirmDialog({ title: 'Possible duplicate', message: 'Someone with this phone number is already registered (they may be a family member sharing a number). Save as a separate patient?', confirmLabel: 'Save anyway' }))) return;
      const saved = await actions.savePatient(out);
      m.close(saved);
      onSaved?.(saved);
      toast(patient ? 'Patient updated' : `${saved.name} added`, { tone: 'ok' });
    } catch (e) {
      err.textContent = e.message;
    }
  };

  const m = modal({
    title: patient ? 'Edit patient' : 'New patient', size: 'lg',
    body: h('form', { onSubmit: e => { e.preventDefault(); save(); } },
      h('div', { class: 'form-grid' },
        field('Full name', text('name', { autofocus: true, placeholder: 'e.g. Asha Patel' }), { required: true, wide: true }),
        field('Mobile number', text('phone', { type: 'tel', placeholder: '10-digit number', inputmode: 'tel' }), { required: true, hint: 'Used for WhatsApp. +91 is assumed if you leave out the country code.' }),
        field('Alternate number', text('altPhone', { type: 'tel' })),
        field('Gender', h('select', { onChange: e => (f.gender = e.target.value) }, optionEls([['', '-'], 'Female', 'Male', 'Other'], f.gender))),
        field('Date of birth', dob), field('…or age (if DOB unknown)', age),
        field('Email', text('email', { type: 'email' })), field('Locality / area', text('area', { placeholder: 'e.g. Ghatlodia' })),
        field('Address', text('address'), { wide: true }),
        field('How did they find us?', h('select', { onChange: e => (f.referral = e.target.value) }, optionEls([['', '-'], ...REFERRAL_SOURCES], f.referral))),
        h('label', { class: 'check', style: { alignSelf: 'end', paddingBottom: '.5rem' } }, h('input', { type: 'checkbox', checked: f.doNotMessage, onChange: e => (f.doNotMessage = e.target.checked) }), 'Do not send WhatsApp messages'),
      ),
      dupBox,
      h('h3', { style: { margin: '1.2rem 0 .5rem' } }, 'Medical history'),
      h('div', { class: 'form-grid' }, flagBoxes),
      h('div', { class: 'form-grid', style: { marginTop: '.8rem' } },
        field('Allergies', h('input', { type: 'text', value: f.medical.allergies, placeholder: 'e.g. Penicillin, latex', onInput: e => (f.medical.allergies = e.target.value) })),
        field('Current medication', h('input', { type: 'text', value: f.medical.medications, onInput: e => (f.medical.medications = e.target.value) })),
        field('Other medical notes', h('textarea', { rows: 2, onInput: e => (f.medical.notes = e.target.value) }, f.medical.notes), { wide: true }),
        field('Notes', h('textarea', { rows: 2, placeholder: 'Preferences, anxiety, anything useful', onInput: e => (f.notes = e.target.value) }, f.notes || ''), { wide: true }),
      ),
      err,
    ),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn(patient ? 'Save changes' : 'Add patient', save, { kind: 'primary', ico: 'check' })],
  });
  checkDup();
  return m;
}

// ------------------------------------------------------------------ entry
export function render({ root, id, params }) {
  return id ? renderProfile(root, id, params) : renderList(root);
}
