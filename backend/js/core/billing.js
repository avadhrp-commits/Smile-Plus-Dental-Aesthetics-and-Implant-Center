// Pure accounting logic. All money is integer paise.
//
// Model:
//  invoice : { id, number, patientId, date, items:[{desc, qty, rate, discount}], discount, taxPct, voided }
//  payment : { id, receiptNo, patientId, invoiceId|null, date, amount, mode, kind:'payment'|'refund', voided }
//  Payments with invoiceId = null are advances held on the patient's account.
import { mulPaise, sum, fyOf, diffDays, groupBy } from './util.js';

export const lineTotal = item => Math.max(0, mulPaise(item.rate || 0, item.qty ?? 1) - (item.discount || 0));

export function invoiceTotals(inv) {
  const subtotal = sum(inv.items || [], lineTotal);
  const discount = Math.min(inv.discount || 0, subtotal);
  const taxable = subtotal - discount;
  const tax = Math.round((taxable * (inv.taxPct || 0)) / 100);
  return { subtotal, discount, taxable, tax, total: taxable + tax };
}

const signed = p => (p.kind === 'refund' ? -p.amount : p.amount);
const live = p => !p.voided;

export const paidFor = (invoiceId, payments) => sum(payments.filter(p => live(p) && p.invoiceId === invoiceId), signed);

export function invoiceStatus(inv, paid) {
  if (inv.voided) return 'void';
  const { total } = invoiceTotals(inv);
  if (total === 0) return 'paid';
  if (paid > total) return 'overpaid';
  if (paid === total) return 'paid';
  return paid > 0 ? 'partial' : 'unpaid';
}

export function invoiceDue(inv, payments) {
  if (inv.voided) return 0;
  return Math.max(0, invoiceTotals(inv).total - paidFor(inv.id, payments));
}

// Sequential numbers per prefix and financial year -> 'INV/2627/0001'. The counter key is shared by every device.
export const numberKey = (prefix, date) => `${prefix}-${fyOf(date)}`;
export const formatNumber = (prefix, date, n) => `${prefix}/${fyOf(date)}/${String(n).padStart(4, '0')}`;
export function nextNumber(counters, prefix, date) {
  const key = numberKey(prefix, date);
  const n = (counters[key] || 0) + 1;
  return { number: formatNumber(prefix, date, n), counters: { ...counters, [key]: n } };
}

// Two desks that were offline at the same time can issue the same number. Returns the records that share a
// number with an earlier one (the earlier record keeps it): [{ store, record, number }].
export function findDuplicateNumbers(invoices, payments) {
  const out = [];
  const seen = new Set();
  for (const r of [...invoices].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id.localeCompare(b.id))) {
    if (!r.number) continue;
    if (seen.has(r.number)) out.push({ store: 'invoices', record: r, number: r.number }); else seen.add(r.number);
  }
  return out.concat(findDuplicateReceipts(payments));
}

// A payment that exceeds its invoice is stored as two records under one receipt number (see recordPayment): the
// payment on the invoice and the surplus kept as an advance. Any other record sharing a receipt number is a duplicate.
function findDuplicateReceipts(payments) {
  const by = new Map();
  for (const p of payments) {
    if (!p.receiptNo || / \(bal\.\)$/.test(p.receiptNo)) continue;
    if (!by.has(p.receiptNo)) by.set(p.receiptNo, []);
    by.get(p.receiptNo).push(p);
  }
  const out = [];
  for (const [number, list] of by) {
    if (list.length < 2) continue;
    list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id.localeCompare(b.id));
    const [first, ...rest] = list;
    let companion = false;
    for (const p of rest) {
      const isCompanion = !companion && p.patientId === first.patientId && !p.invoiceId && /advance$/.test(p.note || '');
      if (isCompanion) companion = true; else out.push({ store: 'payments', record: p, number });
    }
  }
  return out;
}

// Everything a patient has been billed vs. has paid.
export function patientLedger(patientId, invoices, payments) {
  const billed = sum(invoices.filter(i => i.patientId === patientId && !i.voided), i => invoiceTotals(i).total);
  const received = sum(payments.filter(p => p.patientId === patientId && live(p)), signed);
  const balance = billed - received;
  const advanceHeld = sum(payments.filter(p => p.patientId === patientId && live(p) && !p.invoiceId), signed);
  return { billed, received, balance, due: Math.max(0, balance), credit: Math.max(0, -balance), advanceHeld };
}

// Net paid per invoice in one pass (use instead of calling paidFor() for every invoice in a big list).
export function paidIndex(payments) {
  const idx = new Map();
  for (const p of payments) if (live(p) && p.invoiceId) idx.set(p.invoiceId, (idx.get(p.invoiceId) || 0) + signed(p));
  return idx;
}
export const dueFromIndex = (inv, idx) => (inv.voided ? 0 : Math.max(0, invoiceTotals(inv).total - (idx.get(inv.id) || 0)));

// Per-patient balances for everyone in one pass: Map(patientId -> { billed, received, balance }).
export function ledgerIndex(invoices, payments) {
  const m = new Map();
  const get = id => m.get(id) || m.set(id, { billed: 0, received: 0, balance: 0 }).get(id);
  for (const i of invoices) if (!i.voided) get(i.patientId).billed += invoiceTotals(i).total;
  for (const p of payments) if (live(p)) get(p.patientId).received += signed(p);
  for (const l of m.values()) l.balance = l.billed - l.received;
  return m;
}

// Per-patient outstanding balances, largest first.
export function outstandingByPatient(patients, invoices, payments) {
  const ledgers = ledgerIndex(invoices, payments);
  const idx = paidIndex(payments);
  const open = new Map();
  for (const i of invoices) {
    if (dueFromIndex(i, idx) > 0) (open.get(i.patientId) || open.set(i.patientId, []).get(i.patientId)).push(i);
  }
  const rows = [];
  for (const p of patients) {
    const l = ledgers.get(p.id);
    if (!l || l.balance <= 0) continue;
    const list = open.get(p.id) || [];
    rows.push({ patientId: p.id, due: l.balance, oldest: list.map(i => i.date).sort()[0] || null, openInvoices: list.length });
  }
  return rows.sort((a, b) => b.due - a.due);
}

// Outstanding invoice amounts bucketed by age of the invoice date.
export function agingBuckets(invoices, payments, today) {
  const buckets = { current: 0, d30: 0, d60: 0, d90: 0 }; // 0-30, 31-60, 61-90, 90+
  const idx = paidIndex(payments);
  for (const i of invoices) {
    const due = dueFromIndex(i, idx);
    if (!due) continue;
    const age = diffDays(i.date, today);
    if (age <= 30) buckets.current += due;
    else if (age <= 60) buckets.d30 += due;
    else if (age <= 90) buckets.d60 += due;
    else buckets.d90 += due;
  }
  return buckets;
}

// Move (part of) an unallocated advance onto an invoice. Returns the records to save.
export function applyAdvance(payment, invoiceId, invoiceDueAmount, newId) {
  if (payment.invoiceId || payment.voided || payment.kind === 'refund') throw new Error('Only an unallocated advance can be applied');
  const apply = Math.min(payment.amount, invoiceDueAmount);
  if (apply <= 0) throw new Error('Nothing to apply');
  if (apply === payment.amount) return { updated: [{ ...payment, invoiceId }], created: [] };
  const rest = { ...payment, id: newId, amount: payment.amount - apply, invoiceId: null, receiptNo: payment.receiptNo ? payment.receiptNo + ' (bal.)' : '' };
  return { updated: [{ ...payment, amount: apply, invoiceId }], created: [rest] };
}

// ------------------------------------------------------------------ reports
const inRange = (d, from, to) => d >= from && d <= to;

export function collectionsByMode(payments, from, to) {
  const rows = payments.filter(p => live(p) && inRange(p.date, from, to));
  const byMode = groupBy(rows, p => p.mode || 'Other');
  return [...byMode.entries()]
    .map(([mode, list]) => ({ mode, count: list.length, amount: sum(list, signed) }))
    .sort((a, b) => b.amount - a.amount);
}
export const totalCollected = (payments, from, to) => sum(payments.filter(p => live(p) && inRange(p.date, from, to)), signed);

export function revenueByItem(invoices, from, to) {
  const map = new Map();
  for (const inv of invoices) {
    if (inv.voided || !inRange(inv.date, from, to)) continue;
    // spread invoice-level discount and tax proportionally across lines so the rows add up to the invoice total
    const t = invoiceTotals(inv);
    const lines = (inv.items || []).map(it => ({ desc: it.desc || 'Other', amt: lineTotal(it) }));
    const gross = sum(lines, l => l.amt) || 1;
    for (const l of lines) {
      const share = Math.round((l.amt / gross) * t.total);
      const cur = map.get(l.desc) || { desc: l.desc, count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += share;
      map.set(l.desc, cur);
    }
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

export function expensesByCategory(expenses, from, to) {
  const rows = expenses.filter(e => !e.voided && inRange(e.date, from, to));
  const by = groupBy(rows, e => e.category || 'Miscellaneous');
  return [...by.entries()].map(([category, list]) => ({ category, count: list.length, amount: sum(list, e => e.amount) })).sort((a, b) => b.amount - a.amount);
}
export const totalExpenses = (expenses, from, to) => sum(expenses.filter(e => !e.voided && inRange(e.date, from, to)), e => e.amount);

export function dailyTotals(payments, expenses, from, to) {
  const days = new Map();
  const get = d => days.get(d) || days.set(d, { date: d, collected: 0, spent: 0 }).get(d);
  for (const p of payments) if (live(p) && inRange(p.date, from, to)) get(p.date).collected += signed(p);
  for (const e of expenses) if (!e.voided && inRange(e.date, from, to)) get(e.date).spent += e.amount;
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}
