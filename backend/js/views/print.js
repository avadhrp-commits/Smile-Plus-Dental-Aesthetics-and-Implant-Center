// Printable documents (invoice, receipt, treatment estimate, statement). They render into #print-root
// and open the browser's print dialog, where "Save as PDF" also works.
import { h, printNode, toast } from '../core/ui.js';
import { store, patientName } from '../core/store.js';
import { fmtDate, fmtINR, amountInWords, fmtPhone, normalizePhone, fmtDateLong, todayStr } from '../core/util.js';
import { invoiceTotals, paidFor, invoiceDue, invoiceStatus, patientLedger } from '../core/billing.js';
import { planProgress } from '../core/actions.js';

const STATUS_TEXT = { paid: 'PAID', partial: 'PART PAID', unpaid: 'UNPAID', void: 'VOID', overpaid: 'PAID (CREDIT)' };

function head(title, meta = []) {
  const c = store.settings.clinic;
  return h('div', { class: 'doc-head' },
    h('div', h('h1', c.name), h('div', c.address), h('div', [c.phone && `Phone: ${c.phone}`, c.email && ` · ${c.email}`]), c.regNo && h('div', `Reg. no.: ${c.regNo}`)),
    h('div', h('div', { class: 'doc-title' }, title), meta.map(([k, v]) => h('div', { style: { textAlign: 'right' } }, `${k}: `, h('strong', v)))),
  );
}
const patientBlock = p => h('div', { style: { marginBottom: '.6rem' } },
  h('div', { style: { fontSize: '10.5px', textTransform: 'uppercase', letterSpacing: '.06em', color: '#666' } }, 'Patient'),
  h('strong', p?.name || '-'),
  p?.phone && h('div', fmtPhone(normalizePhone(p.phone)) || p.phone),
  p?.address && h('div', p.address),
);
const footer = extra => h('div', { class: 'foot' },
  extra,
  store.settings.billing.footerNote && h('div', store.settings.billing.footerNote),
  h('div', `Printed on ${fmtDate(todayStr())}. This is a computer-generated document.`),
);
const payInfo = () => {
  const b = store.settings.billing;
  if (!b.upiId && !b.bankDetails && !b.upiQr) return null;
  return h('div', { style: { marginTop: '.8rem' } }, h('strong', 'How to pay'),
    b.payeeName && h('div', b.payeeName),
    b.upiId && h('div', `UPI: ${b.upiId}`),
    b.upiQr && h('div', { class: 'doc-qr' }, h('img', { src: b.upiQr, alt: 'UPI QR code' }), h('div', { class: 'small' }, 'Scan with any UPI app')),
    b.bankDetails && h('div', { style: { whiteSpace: 'pre-line' } }, b.bankDetails));
};

export function printInvoice(id) {
  const inv = store.get('invoices', id);
  if (!inv) return toast('Invoice not found', { tone: 'warn' });
  const p = store.get('patients', inv.patientId);
  const payments = store.list('payments');
  const t = invoiceTotals(inv);
  const paid = paidFor(id, payments);
  const due = invoiceDue(inv, payments);
  const status = invoiceStatus(inv, paid);
  const mine = payments.filter(x => x.invoiceId === id && !x.voided).sort((a, b) => a.date.localeCompare(b.date));
  const rows = (inv.items || []).map((it, i) => h('tr', null,
    h('td', i + 1), h('td', it.desc), h('td', { class: 'num' }, String(it.qty)), h('td', { class: 'num' }, fmtINR(it.rate)),
    h('td', { class: 'num' }, it.discount ? fmtINR(it.discount) : '-'), h('td', { class: 'num' }, fmtINR(Math.max(0, Math.round(it.rate * it.qty) - (it.discount || 0)))),
  ));
  const node = h('div', { class: 'doc' },
    head('Invoice', [['Invoice no.', inv.number], ['Date', fmtDate(inv.date)], ['Status', STATUS_TEXT[status] || status]]),
    patientBlock(p),
    h('table', null, h('thead', h('tr', ['#', 'Description', 'Qty', 'Rate', 'Discount', 'Amount'].map((x, i) => h('th', { class: i > 1 ? 'num' : '' }, x)))), h('tbody', rows)),
    h('table', { class: 'totals' }, h('tbody',
      h('tr', h('td', 'Subtotal'), h('td', { class: 'num' }, fmtINR(t.subtotal))),
      t.discount > 0 && h('tr', h('td', 'Discount'), h('td', { class: 'num' }, '- ' + fmtINR(t.discount))),
      t.tax > 0 && h('tr', h('td', `Tax (${inv.taxPct}%)`), h('td', { class: 'num' }, fmtINR(t.tax))),
      h('tr', { class: 'grand' }, h('td', 'Total'), h('td', { class: 'num' }, fmtINR(t.total))),
      paid !== 0 && h('tr', h('td', 'Paid'), h('td', { class: 'num' }, fmtINR(paid))),
      h('tr', h('td', h('strong', 'Balance due')), h('td', { class: 'num' }, h('strong', fmtINR(due)))),
    )),
    h('div', { style: { fontSize: '11.5px' } }, h('em', amountInWords(t.total))),
    mine.length > 0 && h('div', { style: { marginTop: '.8rem' } }, h('strong', 'Payments received'), mine.map(x => h('div', `${fmtDate(x.date)} · ${x.receiptNo} · ${x.mode}${x.kind === 'refund' ? ' (refund)' : ''} · ${fmtINR(x.kind === 'refund' ? -x.amount : x.amount)}`))),
    due > 0 && payInfo(),
    inv.notes && h('div', { style: { marginTop: '.8rem' } }, h('strong', 'Notes: '), inv.notes),
    h('div', { class: 'sign' }, store.settings.doctors[0]?.name || 'Authorised signatory'),
    footer(),
  );
  printNode(node, `${inv.number} - ${p?.name || ''}`.replace(/\//g, '-'));
}

export function printReceipt(paymentId) {
  const first = store.get('payments', paymentId);
  if (!first) return toast('Receipt not found', { tone: 'warn' });
  // A payment that overpaid an invoice is stored as two records with one receipt number.
  const parts = store.list('payments').filter(x => x.receiptNo === first.receiptNo && x.patientId === first.patientId && !x.voided);
  const list = parts.length ? parts : [first];
  const p = store.get('patients', first.patientId);
  const total = list.reduce((a, x) => a + x.amount, 0);
  const refund = first.kind === 'refund';
  const lines = list.map(x => {
    const inv = x.invoiceId ? store.get('invoices', x.invoiceId) : null;
    return h('tr', null, h('td', inv ? `Against invoice ${inv.number}` : 'Advance held on account'), h('td', { class: 'num' }, fmtINR(x.amount)));
  });
  const ledger = patientLedger(first.patientId, store.list('invoices'), store.list('payments'));
  const node = h('div', { class: 'doc' },
    head(refund ? 'Refund voucher' : 'Payment receipt', [['Receipt no.', first.receiptNo], ['Date', fmtDate(first.date)]]),
    patientBlock(p),
    h('p', `${refund ? 'Refunded to' : 'Received from'} `, h('strong', p?.name || '-'), ` the sum of `, h('strong', fmtINR(total)), ` (${amountInWords(total)}) by ${first.mode}${first.ref ? ` (ref. ${first.ref})` : ''}.`),
    h('table', null, h('thead', h('tr', h('th', 'Towards'), h('th', { class: 'num' }, 'Amount'))), h('tbody', lines), h('tfoot', h('tr', h('td', h('strong', 'Total')), h('td', { class: 'num' }, h('strong', fmtINR(total)))))),
    first.note && h('div', h('strong', 'Note: '), first.note),
    h('div', { style: { marginTop: '.6rem' } }, ledger.due > 0 ? `Balance still outstanding on account: ${fmtINR(ledger.due)}` : ledger.credit > 0 ? `Credit on account: ${fmtINR(ledger.credit)}` : 'No balance outstanding on account.'),
    h('div', { class: 'sign' }, store.settings.doctors[0]?.name || 'Authorised signatory'),
    footer(),
  );
  printNode(node, `${first.receiptNo} - ${p?.name || ''}`.replace(/\//g, '-'));
}

export function printStatement(patientId) {
  const p = store.get('patients', patientId);
  const invoices = store.list('invoices').filter(i => i.patientId === patientId && !i.voided);
  const payments = store.list('payments').filter(x => x.patientId === patientId && !x.voided);
  const entries = [
    ...invoices.map(i => ({ date: i.date, ref: i.number, text: 'Invoice', debit: invoiceTotals(i).total, credit: 0 })),
    ...payments.map(x => ({ date: x.date, ref: x.receiptNo, text: `${x.kind === 'refund' ? 'Refund' : 'Payment'} (${x.mode})${x.invoiceId ? '' : ' - advance'}`, debit: x.kind === 'refund' ? x.amount : 0, credit: x.kind === 'refund' ? 0 : x.amount })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  let bal = 0;
  const rows = entries.map(e => { bal += e.debit - e.credit; return h('tr', null, h('td', fmtDate(e.date)), h('td', e.ref), h('td', e.text), h('td', { class: 'num' }, e.debit ? fmtINR(e.debit) : ''), h('td', { class: 'num' }, e.credit ? fmtINR(e.credit) : ''), h('td', { class: 'num' }, fmtINR(bal))); });
  const node = h('div', { class: 'doc' },
    head('Account statement', [['As on', fmtDate(todayStr())]]),
    patientBlock(p),
    h('table', null, h('thead', h('tr', ['Date', 'Ref.', 'Details', 'Billed', 'Paid', 'Balance'].map((x, i) => h('th', { class: i > 2 ? 'num' : '' }, x)))), h('tbody', rows)),
    h('div', { style: { textAlign: 'right', fontSize: '14px' } }, bal > 0 ? ['Balance due: ', h('strong', fmtINR(bal))] : bal < 0 ? ['Credit on account: ', h('strong', fmtINR(-bal))] : 'Account is settled.'),
    bal > 0 && payInfo(),
    footer(),
  );
  printNode(node, `Statement - ${patientName(patientId)}`);
}

export function printPlanEstimate(planId) {
  const pl = store.get('plans', planId);
  if (!pl) return toast('Plan not found', { tone: 'warn' });
  const p = store.get('patients', pl.patientId);
  const pr = planProgress(pl);
  const rows = pl.stages.map((s, i) => h('tr', null, h('td', i + 1), h('td', s.title, s.teeth && h('div', { style: { color: '#555' } }, `Teeth/area: ${s.teeth}`)), h('td', s.targetDate ? fmtDate(s.targetDate) : '-'), h('td', { class: 'num' }, s.cost ? fmtINR(s.cost) : 'To be quoted')));
  const node = h('div', { class: 'doc' },
    head('Treatment estimate', [['Date', fmtDateLong(todayStr())]]),
    patientBlock(p),
    h('p', h('strong', pl.title)),
    pl.notes && h('p', pl.notes),
    h('table', null, h('thead', h('tr', ['#', 'Procedure', 'Planned for', 'Estimate'].map((x, i) => h('th', { class: i === 3 ? 'num' : '' }, x)))), h('tbody', rows),
      h('tfoot', h('tr', h('td'), h('td', h('strong', 'Total estimate')), h('td'), h('td', { class: 'num' }, h('strong', fmtINR(pr.cost)))))),
    h('div', { style: { fontSize: '11.5px' } }, h('em', amountInWords(pr.cost))),
    h('p', { style: { marginTop: '.8rem', fontSize: '11.5px' } }, 'This is an estimate, not an invoice. Final charges depend on clinical findings during treatment and will be explained before any change.'),
    h('div', { class: 'sign' }, store.settings.doctors[0]?.name || 'Authorised signatory'),
    footer(),
  );
  printNode(node, `Estimate - ${p?.name || ''}`);
}
