import { h, btn, icon, field, optionEls, modal, toast, promptDialog, tabs, badge, emptyState, clear, patientPicker, waButton, download } from '../core/ui.js';
import { store, patientName } from '../core/store.js';
import * as actions from '../core/actions.js';
import { invoiceTotals, lineTotal, paidIndex, dueFromIndex, invoiceStatus, paidFor, invoiceDue, patientLedger, outstandingByPatient, agingBuckets, findDuplicateNumbers } from '../core/billing.js';
import { canMessage, phoneFor, compose, payInfoText } from '../core/messages.js';
import { todayStr, fmtDate, toPaise, paiseToInput, uid, norm, sum, toCsv, waLink, firstName, diffDays } from '../core/util.js';
import { PAYMENT_MODES } from '../core/defaults.js';
import { money, patientLink, markSent, section, qrTools } from './shared.js';
import { attachPicker, saveAttachments, docsCard, clipButton } from './documents.js';
import { openPatientForm } from './patients.js';
import { printInvoice, printReceipt, printStatement } from './print.js';
import { go } from '../core/nav.js';

export const title = 'Billing';
const view = { q: '', status: 'all', month: '', pq: '', pfilter: 'all' };
const PAGE = 150;
const STATUS_BADGE = { paid: ['Paid', 'green'], partial: ['Part paid', 'gold'], unpaid: ['Unpaid', 'red'], overpaid: ['Credit', 'blue'], void: ['Void', 'grey'] };
export const invoiceBadge = (inv, paid) => badge(...(STATUS_BADGE[invoiceStatus(inv, paid)] || ['?', 'grey']));

async function attempt(fn, okMessage) {
  try {
    const r = await fn();
    if (okMessage) toast(okMessage, { tone: 'ok' });
    return r;
  } catch (e) {
    toast(e.message || String(e), { tone: 'bad', duration: 7000 });
    return undefined;
  }
}
const th = (t, right) => h('th', { class: right ? 'num' : '' }, t);

// ------------------------------------------------------------------ shared tables
export function invoicesTable(list, { showPatient = true } = {}) {
  const idx = paidIndex(store.list('payments'));
  const rows = [...list].sort((a, b) => b.date.localeCompare(a.date) || String(b.number).localeCompare(String(a.number))).map(inv => {
    const paid = idx.get(inv.id) || 0;
    return h('tr', { class: 'clickable' + (inv.voided ? ' voided' : ''), onClick: () => go('billing/' + inv.id) },
      h('td', { class: 'nowrap' }, h('strong', inv.number)), h('td', { class: 'nowrap' }, fmtDate(inv.date)), showPatient && h('td', patientLink(inv.patientId)),
      h('td', { class: 'num' }, money(invoiceTotals(inv).total)), h('td', { class: 'num' }, money(paid)), h('td', { class: 'num' }, money(dueFromIndex(inv, idx))),
      h('td', invoiceBadge(inv, paid)));
  });
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', h('tr', th('Invoice'), th('Date'), showPatient && th('Patient'), th('Total', 1), th('Paid', 1), th('Due', 1), th('Status'))), h('tbody', rows)));
}

async function voidPaymentFlow(p) {
  const reason = await promptDialog({ title: `Void ${p.receiptNo}?`, label: 'Reason (kept in the audit log)', required: true, confirmLabel: 'Void payment', danger: true });
  if (reason) await attempt(() => actions.voidPayment(p.id, reason), 'Payment voided');
}

export function paymentsTable(list, { showPatient = true } = {}) {
  const rows = [...list].sort((a, b) => b.date.localeCompare(a.date) || String(b.receiptNo).localeCompare(String(a.receiptNo))).map(p => {
    const inv = p.invoiceId ? store.get('invoices', p.invoiceId) : null;
    return h('tr', { class: p.voided ? 'voided' : '' },
      h('td', { class: 'nowrap' }, fmtDate(p.date)), h('td', { class: 'nowrap' }, h('strong', p.receiptNo || '-'), p.voided && h('div', { class: 'small' }, 'void: ' + (p.voidReason || ''))),
      showPatient && h('td', patientLink(p.patientId)),
      h('td', inv ? h('a', { href: '#/billing/' + inv.id }, inv.number) : badge('Advance', 'blue')),
      h('td', p.mode + (p.ref ? ` · ${p.ref}` : '')),
      h('td', { class: 'num' + (p.kind === 'refund' ? ' neg' : '') }, (p.kind === 'refund' ? '-' : '') + money(p.amount)),
      h('td', h('div', { class: 'row', style: { justifyContent: 'flex-end', flexWrap: 'nowrap', gap: '.1rem' } },
        clipButton({ heading: `Screenshots and papers for ${p.receiptNo}`, query: { paymentIds: [p.id] }, link: { paymentId: p.id, patientId: p.patientId, invoiceId: p.invoiceId || '' }, category: 'payment' }),
        btn('Receipt', () => printReceipt(p.id), { small: true, kind: 'ghost', ico: 'print' }), !p.voided && btn('Void', () => voidPaymentFlow(p), { small: true, kind: 'ghost', ico: 'x' }))));
  });
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', h('tr', th('Date'), th('Receipt'), showPatient && th('Patient'), th('Towards'), th('Mode'), th('Amount', 1), th(''))), h('tbody', rows)));
}

// ------------------------------------------------------------------ list screens
function moreButton(shown, total, onMore) {
  return total > shown ? h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '.8rem' } }, btn(`Show more (${total - shown} left)`, onMore)) : null;
}

function invoicesTab(root) {
  const box = h('div');
  let limit = PAGE;
  const patientsById = new Map(store.list('patients').map(p => [p.id, p]));
  const q = h('input', { class: 'search', type: 'search', placeholder: 'Search invoice no. or patient', value: view.q, 'aria-label': 'Search invoices' });
  const status = h('select', { 'aria-label': 'Status', style: { width: 'auto' } }, optionEls([['all', 'All statuses'], ['open', 'Unpaid / part paid'], ['paid', 'Paid'], ['void', 'Void']], view.status));
  const month = h('input', { type: 'month', value: view.month, 'aria-label': 'Month', style: { width: 'auto' } });
  const filtered = () => {
    const idx = paidIndex(store.list('payments'));
    const needle = norm(view.q);
    return store.list('invoices').filter(i => {
      if (view.month && !i.date.startsWith(view.month)) return false;
      if (needle && !(norm(i.number).includes(needle) || norm(patientsById.get(i.patientId)?.name).includes(needle))) return false;
      if (view.status === 'void') return !!i.voided;
      if (i.voided) return view.status === 'all';
      if (view.status === 'open') return dueFromIndex(i, idx) > 0;
      if (view.status === 'paid') return dueFromIndex(i, idx) === 0;
      return true;
    });
  };
  const paint = () => {
    const list = filtered();
    const live = list.filter(i => !i.voided);
    const idx = paidIndex(store.list('payments'));
    const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date) || String(b.number).localeCompare(String(a.number)));
    clear(box).append(
      h('div', { class: 'cards', style: { marginBottom: '1rem' } },
        h('div', { class: 'card stat' }, h('span', { class: 'label' }, 'Billed (shown)'), h('span', { class: 'value' }, money(sum(live, i => invoiceTotals(i).total))), h('span', { class: 'sub' }, `${live.length} invoice${live.length === 1 ? '' : 's'}`)),
        h('div', { class: 'card stat' }, h('span', { class: 'label' }, 'Still to collect'), h('span', { class: 'value' }, money(sum(live, i => dueFromIndex(i, idx)))), h('span', { class: 'sub' }, 'on these invoices'))),
      list.length ? h('div', [invoicesTable(sorted.slice(0, limit)), moreButton(Math.min(limit, list.length), list.length, () => { limit += PAGE; paint(); })]) : emptyState('receipt', 'No invoices found', store.list('invoices').length ? 'Try a different search or filter.' : 'Create an invoice after a visit, or straight from an appointment.', store.list('invoices').length ? null : btn('New invoice', () => openInvoiceForm({}), { kind: 'primary', ico: 'plus' })),
    );
    box.dataset.count = list.length;
  };
  q.addEventListener('input', () => { view.q = q.value; limit = PAGE; paint(); });
  status.addEventListener('change', () => { view.status = status.value; limit = PAGE; paint(); });
  month.addEventListener('change', () => { view.month = month.value; limit = PAGE; paint(); });
  const exportCsv = () => {
    const idx = paidIndex(store.list('payments'));
    const rows = filtered().map(i => [i.number, i.date, patientName(i.patientId), invoiceTotals(i).total / 100, (idx.get(i.id) || 0) / 100, dueFromIndex(i, idx) / 100, i.voided ? 'void' : 'active']);
    download(`invoices-${todayStr()}.csv`, '﻿' + toCsv([['Invoice', 'Date', 'Patient', 'Total', 'Paid', 'Due', 'State'], ...rows]), 'text/csv');
  };
  root.append(h('div', { class: 'toolbar' }, q, status, month, h('div', { class: 'grow' }), btn('Export CSV', exportCsv, { ico: 'download' }), btn('New invoice', () => openInvoiceForm({}), { kind: 'primary', ico: 'plus' })), box);
  paint();
}

function paymentsTab(root) {
  const box = h('div');
  let limit = PAGE;
  const q = h('input', { class: 'search', type: 'search', placeholder: 'Search receipt no. or patient', value: view.pq, 'aria-label': 'Search payments' });
  const filter = h('select', { 'aria-label': 'Type', style: { width: 'auto' } }, optionEls([['all', 'All payments'], ['advance', 'Unallocated advances'], ['refund', 'Refunds'], ['void', 'Voided']], view.pfilter));
  const filtered = () => {
    const needle = norm(view.pq);
    return store.list('payments').filter(p => {
      if (needle && !(norm(p.receiptNo).includes(needle) || norm(patientName(p.patientId)).includes(needle))) return false;
      switch (view.pfilter) {
        case 'advance': return !p.voided && !p.invoiceId && p.kind !== 'refund';
        case 'refund': return p.kind === 'refund';
        case 'void': return !!p.voided;
        default: return true;
      }
    });
  };
  const paint = () => {
    const list = filtered().sort((a, b) => b.date.localeCompare(a.date));
    clear(box).append(list.length ? h('div', [paymentsTable(list.slice(0, limit)), moreButton(Math.min(limit, list.length), list.length, () => { limit += PAGE; paint(); })]) : emptyState('rupee', 'No payments found', store.list('payments').length ? 'Try a different search or filter.' : 'Payments you record will appear here.', store.list('payments').length ? null : btn('Record a payment', () => openPaymentForm({}), { kind: 'primary', ico: 'plus' })));
  };
  q.addEventListener('input', () => { view.pq = q.value; limit = PAGE; paint(); });
  filter.addEventListener('change', () => { view.pfilter = filter.value; limit = PAGE; paint(); });
  root.append(h('div', { class: 'toolbar' }, q, filter, h('div', { class: 'grow' }), btn('Record payment / advance', () => openPaymentForm({}), { kind: 'primary', ico: 'plus' })), box);
  paint();
}

function duesTab(root) {
  const today = todayStr();
  const invoices = store.list('invoices');
  const payments = store.list('payments');
  const patients = store.list('patients');
  const byId = new Map(patients.map(p => [p.id, p]));
  const rows = outstandingByPatient(patients, invoices, payments);
  const buckets = agingBuckets(invoices, payments, today);
  const idx = paidIndex(payments);
  const openByPatient = new Map();
  for (const i of invoices) if (dueFromIndex(i, idx) > 0) (openByPatient.get(i.patientId) || openByPatient.set(i.patientId, []).get(i.patientId)).push(i);
  const total = sum(rows, r => r.due);
  const bucket = (label, v) => h('div', { class: 'card stat' }, h('span', { class: 'label' }, label), h('span', { class: 'value' }, money(v)));

  root.append(
    h('div', { class: 'cards', style: { marginBottom: '1rem' } }, h('div', { class: 'card stat' }, h('span', { class: 'label' }, 'Total outstanding'), h('span', { class: 'value neg' }, money(total)), h('span', { class: 'sub' }, `${rows.length} patient${rows.length === 1 ? '' : 's'}`)),
      bucket('0-30 days', buckets.current), bucket('31-60 days', buckets.d30), bucket('61-90 days', buckets.d60), bucket('Over 90 days', buckets.d90)),
    rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', h('tr', th('Patient'), th('Open invoices', 1), th('Oldest invoice'), th('Due', 1), th(''))),
      h('tbody', rows.map(r => {
        const p = byId.get(r.patientId);
        const open = (openByPatient.get(r.patientId) || []).sort((a, b) => a.date.localeCompare(b.date));
        const age = r.oldest ? diffDays(r.oldest, today) : 0;
        let remind;
        if (canMessage(p)) {
          const { text, url } = compose('due', { patient: p, settings: store.settings, extra: { balance: r.due, invoiceNo: open[0]?.number } });
          remind = waButton('Remind', url, () => markSent({ kind: 'due', refId: p.id, patientId: p.id, text }, text), { small: true, title: 'Open WhatsApp with a payment reminder' });
        } else remind = btn('No WhatsApp', null, { small: true, kind: 'ghost', disabled: true, title: p?.doNotMessage ? 'Opted out of messages' : 'No valid phone number' });
        return h('tr', null,
          h('td', patientLink(r.patientId)), h('td', { class: 'num' }, r.openInvoices),
          h('td', r.oldest ? `${fmtDate(r.oldest)} (${age} day${age === 1 ? '' : 's'})` : '-'),
          h('td', { class: 'num neg' }, h('strong', money(r.due))),
          h('td', h('div', { class: 'row', style: { justifyContent: 'flex-end', flexWrap: 'nowrap', gap: '.3rem' } }, remind, btn('Receive', () => openPaymentForm({ patientId: r.patientId, invoiceId: open[0]?.id }), { small: true, kind: 'primary', ico: 'rupee' }), qrTools({ amount: r.due }).slice(0, 1), btn('Statement', () => printStatement(r.patientId), { small: true, kind: 'ghost', ico: 'print' }))));
      })))) : emptyState('check', 'Nobody owes anything', 'Outstanding balances will show up here as soon as an invoice is not fully paid.'),
  );
}

// ------------------------------------------------------------------ invoice detail
function invoiceMessage(inv) {
  const s = store.settings;
  const t = invoiceTotals(inv);
  const payments = store.list('payments');
  const paid = paidFor(inv.id, payments);
  const due = invoiceDue(inv, payments);
  const p = store.get('patients', inv.patientId);
  const lines = [
    `Hello ${firstName(p?.name) || 'there'},`, `Thank you for visiting ${s.clinic.name}.`, '',
    `Invoice ${inv.number} (${fmtDate(inv.date)})`, `Total: ${money(t.total)}`, paid ? `Paid: ${money(paid)}` : null, `Balance: ${money(due)}`,
  ];
  const how = due > 0 ? payInfoText(s, { amount: due, invoiceNo: inv.number }) : '';
  if (how) lines.push('', how, '', 'After paying, please send us a screenshot of the payment here.');
  if (s.clinic.phone) lines.push('', `Questions? Call ${s.clinic.phone}`);
  return lines.filter(l => l !== null).join('\n');
}

async function applyAdvances(invoiceId) {
  let applied = 0;
  const inv = store.get('invoices', invoiceId);
  const advances = store.list('payments').filter(x => x.patientId === inv.patientId && !x.invoiceId && !x.voided && x.kind !== 'refund').sort((a, b) => a.date.localeCompare(b.date));
  for (const a of advances) {
    const due = invoiceDue(store.get('invoices', invoiceId), store.list('payments'));
    if (due <= 0) break;
    await actions.allocateAdvance(a.id, invoiceId);
    applied += Math.min(a.amount, due);
  }
  toast(applied ? `Applied ${money(applied)} from the patient's advance` : 'Nothing to apply', { tone: applied ? 'ok' : 'info' });
}

function renderDetail(root, id) {
  const inv = store.get('invoices', id);
  if (!inv) return root.append(emptyState('receipt', 'Invoice not found', '', btn('All invoices', () => go('billing'), { kind: 'primary' })));
  const payments = store.list('payments');
  const p = store.get('patients', inv.patientId);
  const t = invoiceTotals(inv);
  const paid = paidFor(id, payments);
  const due = invoiceDue(inv, payments);
  const mine = payments.filter(x => x.invoiceId === id);
  const advHeld = sum(payments.filter(x => x.patientId === inv.patientId && !x.invoiceId && !x.voided && x.kind !== 'refund'), x => x.amount);
  const appt = inv.source?.apptId ? store.get('appointments', inv.source.apptId) : null;
  const plan = inv.source?.planId ? store.get('plans', inv.source.planId) : null;
  const line = (label, value, cls = '') => h('div', { class: 'row between' }, h('span', { class: 'muted' }, label), h('strong', { class: cls }, value));

  let wa;
  if (canMessage(p)) {
    const text = invoiceMessage(inv);
    wa = waButton('Send on WhatsApp', waLink(phoneFor(p), text), () => markSent({ kind: 'manual:invoice', refId: inv.id, patientId: p.id, text }, text), { title: 'Open WhatsApp with this invoice summary' });
  }

  root.append(
    h('div', { style: { marginBottom: '.6rem' } }, btn('All invoices', () => go('billing'), { kind: 'ghost', small: true, ico: 'left' })),
    h('div', { class: 'grid-main' },
      h('div', { class: 'stack' },
        h('div', { class: 'card' },
          h('div', { class: 'row between', style: { alignItems: 'flex-start' } },
            h('div', h('div', { class: 'row' }, h('h1', inv.number), invoiceBadge(inv, paid)), h('div', { class: 'muted' }, [fmtDate(inv.date), ' · ', patientLink(inv.patientId)])),
            h('div', { class: 'row' }, btn('Print', () => printInvoice(id), { ico: 'print' }), !inv.voided && btn('Edit', () => openInvoiceForm({ id }), { ico: 'edit' }))),
          inv.voided && h('div', { class: 'warn bad', style: { marginTop: '.8rem' } }, icon('alert', 16), `Voided on ${fmtDate((inv.voidedAt || '').slice(0, 10))}: ${inv.voidReason || ''}`),
          (appt || plan) && h('div', { class: 'small muted', style: { marginTop: '.6rem' } }, appt && `From the appointment on ${fmtDate(appt.date)}. `, plan && h('a', { href: '#/plans/' + plan.id }, 'Treatment plan: ' + plan.title)),
          h('div', { class: 'table-wrap', style: { marginTop: '1rem' } }, h('table', { class: 'table' },
            h('thead', h('tr', th('Item'), th('Qty', 1), th('Rate', 1), th('Discount', 1), th('Amount', 1))),
            h('tbody', (inv.items || []).map(it => h('tr', null, h('td', it.desc), h('td', { class: 'num' }, it.qty), h('td', { class: 'num' }, money(it.rate)), h('td', { class: 'num' }, it.discount ? money(it.discount) : '-'), h('td', { class: 'num' }, money(lineTotal(it)))))))),
          inv.notes && h('p', { class: 'muted', style: { marginTop: '.8rem', whiteSpace: 'pre-line' } }, inv.notes),
        ),
        section('Payments on this invoice', { right: !inv.voided && due > 0 ? btn('Record payment', () => openPaymentForm({ patientId: inv.patientId, invoiceId: id }), { small: true, kind: 'primary', ico: 'rupee' }) : null },
          mine.length ? paymentsTable(mine, { showPatient: false }) : h('p', { class: 'muted' }, 'No payments recorded against this invoice yet.')),
      ),
      h('div', { class: 'stack' },
        h('div', { class: 'card stack', style: { gap: '.55rem' } },
          line('Subtotal', money(t.subtotal)), t.discount > 0 && line('Discount', '-' + money(t.discount)), t.tax > 0 && line(`Tax (${inv.taxPct}%)`, money(t.tax)),
          h('hr', { style: { margin: '.3rem 0' } }),
          line('Total', money(t.total)), line('Paid', money(paid), 'pos'),
          h('div', { class: 'row between' }, h('span', { class: 'muted' }, 'Balance due'), h('span', { class: 'value ' + (due > 0 ? 'neg' : 'pos'), style: { fontFamily: 'Georgia,serif', fontSize: '1.7rem', fontWeight: 600 } }, money(due))),
          paid > t.total && h('small', { class: 'muted' }, `Overpaid by ${money(paid - t.total)} - consider a refund or leave it as credit.`),
        ),
        !inv.voided && h('div', { class: 'card stack', style: { gap: '.6rem' } },
          due > 0 && btn(`Receive ${money(due)}`, () => openPaymentForm({ patientId: inv.patientId, invoiceId: id }), { kind: 'primary', ico: 'rupee' }),
          due > 0 && advHeld > 0 && btn(`Use patient's advance (${money(advHeld)})`, () => attempt(() => applyAdvances(id)), { ico: 'wallet' }),
          wa, !wa && h('small', { class: 'muted' }, 'No WhatsApp: the patient has no valid phone number or opted out.'),
          due > 0 && wa && h('div', { class: 'row' }, qrTools({ amount: due, small: true })),
          btn('Void invoice', async () => {
            const reason = await promptDialog({ title: `Void ${inv.number}?`, label: 'Reason (kept in the audit log)', confirmLabel: 'Void invoice', danger: true });
            if (reason && (await attempt(() => actions.voidInvoice(id, reason), 'Invoice voided'))) go('billing/' + id);
          }, { kind: 'ghost', ico: 'trash' }),
        ),
        docsCard({ heading: 'Screenshots & papers', query: { invoiceId: id, paymentIds: mine.map(x => x.id) }, link: { invoiceId: id, patientId: inv.patientId }, category: 'payment', empty: 'Attach the patient\'s payment screenshot or a scanned bill.' }),
      ),
    ),
  );
}

// ------------------------------------------------------------------ invoice form
const blankItem = () => ({ id: uid(), desc: '', qty: 1, rate: 0, discount: 0 });

export function openInvoiceForm(draft = {}) {
  const editing = draft.id ? store.get('invoices', draft.id) : null;
  if (editing?.voided) return toast('A voided invoice cannot be edited', { tone: 'warn' });
  const f = structuredClone(editing || {
    patientId: draft.patientId || '', date: draft.date || todayStr(), discount: draft.discount || 0, taxPct: draft.taxPct ?? store.settings.billing.taxPct ?? 0,
    notes: draft.notes || '', source: draft.source || null, items: draft.items?.length ? draft.items : [blankItem()],
  });
  f.items = f.items.map(it => ({ ...it, id: it.id || uid() }));
  const paidAlready = editing ? paidFor(editing.id, store.list('payments')) : 0;
  const err = h('small', { class: 'err' });
  const itemsBox = h('div', { class: 'table-wrap' });
  const totalsBox = h('div', { class: 'stack', style: { gap: '.3rem', marginLeft: 'auto', width: 'min(340px,100%)' } });
  const picker = patientPicker({ patients: () => store.list('patients'), value: f.patientId, onChange: id => (f.patientId = id), onNew: (typed, done) => openPatientForm({ name: typed, onSaved: pt => done(pt.id) }) });
  const svc = h('datalist', { id: 'inv-svc' }, store.settings.services.map(s => h('option', { value: s.name })));

  function paintTotals() {
    const t = invoiceTotals(f);
    const row = (a, b, strong) => h('div', { class: 'row between' }, h('span', { class: strong ? '' : 'muted' }, a), h(strong ? 'strong' : 'span', b));
    clear(totalsBox).append(...[row('Subtotal', money(t.subtotal)), t.discount > 0 && row('Discount', '-' + money(t.discount)), t.tax > 0 && row(`Tax (${f.taxPct}%)`, money(t.tax)), h('hr', { style: { margin: '.2rem 0' } }), row('Total', money(t.total), true),
      editing && paidAlready > t.total && h('small', { class: 'err' }, `Total is ${money(paidAlready - t.total)} less than what was already paid - the patient will show a credit.`)].filter(Boolean));
  }
  function itemRow(it, i) {
    const amt = h('td', { class: 'num' }, money(lineTotal(it)));
    const refresh = () => { amt.textContent = money(lineTotal(it)); paintTotals(); };
    const rate = h('input', { type: 'text', inputmode: 'decimal', value: it.rate ? paiseToInput(it.rate) : '', placeholder: '0', 'aria-label': 'Rate', style: { width: '110px' }, onInput: e => { const v = toPaise(e.target.value); it.rate = Number.isNaN(v) ? 0 : v; refresh(); } });
    const desc = h('input', { type: 'text', list: 'inv-svc', value: it.desc, placeholder: 'Treatment / item', 'aria-label': 'Description', onInput: e => { it.desc = e.target.value; },
      onChange: e => { const s = store.settings.services.find(x => x.name === e.target.value); if (s?.price && !it.rate) { it.rate = s.price; rate.value = paiseToInput(s.price); refresh(); } } });
    return h('tr', null,
      h('td', { style: { minWidth: '210px' } }, desc),
      h('td', h('input', { type: 'number', min: 0, step: 'any', value: it.qty, 'aria-label': 'Quantity', style: { width: '70px' }, onInput: e => { it.qty = Number(e.target.value) || 0; refresh(); } })),
      h('td', rate),
      h('td', h('input', { type: 'text', inputmode: 'decimal', value: it.discount ? paiseToInput(it.discount) : '', placeholder: '0', 'aria-label': 'Line discount', style: { width: '100px' }, onInput: e => { const v = toPaise(e.target.value); it.discount = Number.isNaN(v) ? 0 : v; refresh(); } })),
      amt,
      h('td', btn('', () => { f.items.splice(i, 1); if (!f.items.length) f.items.push(blankItem()); paintItems(); }, { kind: 'ghost', small: true, ico: 'x', title: 'Remove line' })));
  }
  function paintItems() {
    clear(itemsBox).append(h('table', { class: 'table' }, h('thead', h('tr', th('Description'), th('Qty'), th('Rate (₹)'), th('Discount (₹)'), th('Amount', 1), th(''))), h('tbody', f.items.map(itemRow))));
    paintTotals();
  }
  const discountInput = h('input', { type: 'text', inputmode: 'decimal', value: f.discount ? paiseToInput(f.discount) : '', placeholder: '0', onInput: e => { const v = toPaise(e.target.value); f.discount = Number.isNaN(v) ? 0 : v; paintTotals(); } });
  const taxInput = h('input', { type: 'number', min: 0, max: 100, step: '0.5', value: f.taxPct || 0, onInput: e => { f.taxPct = Number(e.target.value) || 0; paintTotals(); } });

  const save = async () => {
    err.textContent = '';
    try {
      const saved = await actions.saveInvoice({ ...f });
      m.close(saved);
      draft.onSaved?.(saved);
      toast(editing ? `${saved.number} updated` : `Invoice ${saved.number} created`, { tone: 'ok', duration: 9000, action: editing ? undefined : { label: 'Record payment', onClick: () => openPaymentForm({ patientId: saved.patientId, invoiceId: saved.id }) } });
      if (!editing && !location.hash.startsWith('#/billing')) go('billing/' + saved.id);
    } catch (e) { err.textContent = e.message; }
  };
  const m = modal({
    title: editing ? `Edit ${editing.number}` : 'New invoice', size: 'xl',
    body: h('form', { class: 'stack', onSubmit: e => { e.preventDefault(); save(); } },
      h('div', { class: 'form-grid' },
        field('Patient', picker.el, { required: true }),
        field('Invoice date', h('input', { type: 'date', value: f.date, onInput: e => (f.date = e.target.value) }), { required: true })),
      itemsBox,
      h('div', null, btn('Add line', () => { f.items.push(blankItem()); paintItems(); }, { small: true, ico: 'plus' })),
      h('div', { class: 'form-grid three' }, field('Overall discount (₹)', discountInput), field('Tax %', taxInput, { hint: 'Leave at 0 unless your CA advises otherwise.' }), field('Notes (printed on the invoice)', h('input', { type: 'text', value: f.notes || '', onInput: e => (f.notes = e.target.value) }))),
      totalsBox, err, svc),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn(editing ? 'Save changes' : 'Create invoice', save, { kind: 'primary', ico: 'check' })],
  });
  paintItems();
  return m;
}

// ------------------------------------------------------------------ payment form
export function openPaymentForm(opts = {}) {
  const f = { patientId: opts.patientId || '', invoiceId: opts.invoiceId || '', date: todayStr(), mode: PAYMENT_MODES[0], ref: '', note: '', kind: opts.kind === 'refund' ? 'refund' : 'payment' };
  if (f.invoiceId && !f.patientId) f.patientId = store.get('invoices', f.invoiceId)?.patientId || '';
  let touched = false;
  const err = h('small', { class: 'err' });
  const hint = h('div', { class: 'small muted' });
  const ledgerLine = h('div', { class: 'small' });
  const amount = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0', autofocus: true, 'aria-label': 'Amount', onInput: () => { touched = true; paintHint(); } });
  const invSel = h('select', { 'aria-label': 'Invoice', onChange: e => { f.invoiceId = e.target.value; touched = false; autoAmount(); paintHint(); } });
  const picker = patientPicker({ patients: () => store.list('patients'), value: f.patientId, onChange: id => { f.patientId = id; f.invoiceId = ''; touched = false; paintInvoices(); autoAmount(); paintHint(); }, onNew: (typed, done) => openPatientForm({ name: typed, onSaved: pt => done(pt.id) }) });

  const candidates = () => {
    const payments = store.list('payments');
    return store.list('invoices').filter(i => i.patientId === f.patientId && !i.voided && (f.kind === 'refund' ? paidFor(i.id, payments) > 0 : invoiceDue(i, payments) > 0)).sort((a, b) => a.date.localeCompare(b.date));
  };
  const selected = () => (f.invoiceId ? store.get('invoices', f.invoiceId) : null);
  const target = inv => { const pays = store.list('payments'); return f.kind === 'refund' ? paidFor(inv.id, pays) : invoiceDue(inv, pays); };
  function paintInvoices() {
    const list = candidates();
    if (!list.some(i => i.id === f.invoiceId)) f.invoiceId = '';
    clear(invSel).append(...optionEls([['', f.kind === 'refund' ? 'Not tied to an invoice' : 'Advance - not for a specific invoice'], ...list.map(i => [i.id, `${i.number} - ${f.kind === 'refund' ? 'paid' : 'due'} ${money(target(i))}`])], f.invoiceId));
  }
  function autoAmount() {
    if (touched) return;
    const inv = selected();
    amount.value = inv ? paiseToInput(target(inv)) : '';
  }
  function paintHint() {
    const l = f.patientId ? patientLedger(f.patientId, store.list('invoices'), store.list('payments')) : null;
    ledgerLine.textContent = l ? (l.due > 0 ? `This patient owes ${money(l.due)}.` : l.credit > 0 ? `This patient has ${money(l.credit)} credit on account.` : 'This patient has no outstanding balance.') : '';
    const v = toPaise(amount.value);
    const inv = selected();
    if (f.kind === 'payment' && inv && !Number.isNaN(v) && v > target(inv)) hint.textContent = `${money(v - target(inv))} is more than this invoice needs and will be kept as an advance on the patient's account.`;
    else if (f.kind === 'payment' && !inv && v > 0) hint.textContent = 'Saved as an advance. You can apply it to a future invoice.';
    else hint.textContent = '';
  }
  const save = async () => {
    err.textContent = '';
    const v = toPaise(amount.value);
    if (Number.isNaN(v) || v <= 0) { err.textContent = 'Enter a valid amount greater than zero.'; return; }
    try {
      const r = await actions.recordPayment({ ...f, amount: v });
      let attached = 0;
      if (proof.count || proof.busy) attached = (await saveAttachments(proof, { category: 'payment', date: f.date, title: `Payment ${r.receiptNo}`, patientId: f.patientId, invoiceId: f.invoiceId || '', paymentId: r.records[0].id })).length;
      m.close(r);
      opts.onSaved?.(r);
      toast(`${r.receiptNo}: ${money(v)} ${f.kind === 'refund' ? 'refunded' : 'received'}${r.advance ? ` (${money(r.advance)} kept as advance)` : ''}${attached ? ` · ${attached} screenshot${attached === 1 ? '' : 's'} saved` : ''}`, { tone: 'ok', duration: 9000, action: { label: 'Print receipt', onClick: () => printReceipt(r.records[0].id) } });
    } catch (e) { err.textContent = e.message; }
  };
  const proof = attachPicker({ hint: 'Drop the patient\'s UPI / bank screenshot here, or paste it with Ctrl + V.' });
  const m = modal({
    title: 'Record payment', size: 'md', onClose: () => proof.clear(),
    body: h('form', { class: 'stack', onSubmit: e => { e.preventDefault(); save(); } },
      h('div', { class: 'form-grid' },
        field('Patient', h('div', picker.el, ledgerLine), { wide: true, required: true }),
        field('Towards', invSel, { wide: true }),
        field('Amount (₹)', amount, { required: true }), field('Date', h('input', { type: 'date', value: f.date, onInput: e => (f.date = e.target.value) }), { required: true }),
        field('Paid by', h('select', { onChange: e => (f.mode = e.target.value) }, optionEls(PAYMENT_MODES, f.mode))),
        field('Reference', h('input', { type: 'text', placeholder: 'UPI txn ID / cheque no.', onInput: e => (f.ref = e.target.value) })),
        field('Note', h('input', { type: 'text', onInput: e => (f.note = e.target.value) }), { wide: true }),
        h('div', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Payment screenshot or proof (optional)'), proof.el)),
      hint,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.kind === 'refund', onChange: e => { f.kind = e.target.checked ? 'refund' : 'payment'; touched = false; paintInvoices(); autoAmount(); paintHint(); } }), 'This is a refund to the patient'),
      err),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn('Save payment', save, { kind: 'primary', ico: 'check' })],
  });
  paintInvoices();
  autoAmount();
  paintHint();
  return m;
}

// ------------------------------------------------------------------ route
export function render({ root, id, params }) {
  if (id) return renderDetail(root, id);
  const tab = params.get('tab') || 'invoices';
  const openCount = outstandingByPatient(store.list('patients'), store.list('invoices'), store.list('payments')).length;
  root.append(tabs([['invoices', 'Invoices'], ['payments', 'Payments'], ['dues', 'Outstanding dues', openCount || null]], tab, k => go('billing?tab=' + k)));
  // Two desks that were both offline can issue the same invoice or receipt number. They are listed here and can be fixed in one click.
  const dups = findDuplicateNumbers(store.list('invoices'), store.list('payments'));
  if (dups.length) {
    root.append(h('div', { class: 'banner' }, icon('alert', 20),
      h('div', { class: 'grow' }, `${dups.length} invoice or receipt number${dups.length === 1 ? ' is' : 's are'} used twice (${[...new Set(dups.map(d => d.number))].slice(0, 4).join(', ')}${dups.length > 4 ? ', ...' : ''}). This happens when two desks work without internet at the same time. The newer record gets a fresh number.`),
      btn('Give them new numbers', async () => { const n = await attempt(() => actions.renumberDuplicates()); if (n !== undefined) toast(`${n} renumbered`, { tone: 'ok' }); }, { kind: 'primary', small: true })));
  }
  if (tab === 'payments') paymentsTab(root);
  else if (tab === 'dues') duesTab(root);
  else invoicesTab(root);
}
