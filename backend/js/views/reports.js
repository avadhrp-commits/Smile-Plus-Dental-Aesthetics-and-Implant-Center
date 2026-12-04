import { h, btn, clear, emptyState, printNode, download, icon } from '../core/ui.js';
import { store } from '../core/store.js';
import { invoiceTotals, totalCollected, totalExpenses, collectionsByMode, expensesByCategory, revenueByItem, dailyTotals, agingBuckets, outstandingByPatient } from '../core/billing.js';
import { todayStr, addDays, addMonths, startOfWeek, monthStart, monthEnd, fyRange, fmtDate, diffDays, sum, toCsv, MONTHS, groupBy } from '../core/util.js';
import { money, section } from './shared.js';
import { go } from '../core/nav.js';

export const title = 'Reports';
const PRESETS = [['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['lastMonth', 'Last month'], ['fy', 'This financial year'], ['lastFy', 'Last financial year'], ['custom', 'Custom']];
const rep = { preset: 'month', from: monthStart(todayStr()), to: monthEnd(todayStr()) };

function presetRange(preset) {
  const t = todayStr();
  switch (preset) {
    case 'today': return [t, t];
    case 'week': { const s = startOfWeek(t); return [s, addDays(s, 6)]; }
    case 'month': return [monthStart(t), monthEnd(t)];
    case 'lastMonth': { const d = addMonths(monthStart(t), -1); return [monthStart(d), monthEnd(d)]; }
    case 'fy': { const r = fyRange(t); return [r.from, r.to]; }
    case 'lastFy': { const r = fyRange(addMonths(t, -12)); return [r.from, r.to]; }
    default: return [rep.from, rep.to];
  }
}

export function compute(from, to) {
  const invoices = store.list('invoices');
  const payments = store.list('payments');
  const expenses = store.list('expenses');
  const appts = store.list('appointments').filter(a => a.date >= from && a.date <= to);
  const today = todayStr();
  const status = s => appts.filter(a => a.status === s).length;
  const completed = status('completed');
  const noShow = status('no-show');
  const newPatients = store.list('patients').filter(p => !p.erased && p.createdAt && (d => d >= from && d <= to)(todayStr(new Date(p.createdAt))));
  return {
    from, to,
    billed: sum(invoices.filter(i => !i.voided && i.date >= from && i.date <= to), i => invoiceTotals(i).total),
    collected: totalCollected(payments, from, to),
    spent: totalExpenses(expenses, from, to),
    modes: collectionsByMode(payments, from, to),
    cats: expensesByCategory(expenses, from, to),
    revenue: revenueByItem(invoices, from, to),
    days: dailyTotals(payments, expenses, from, to),
    appts: { total: appts.length, completed, noShow, cancelled: status('cancelled'), noShowRate: completed + noShow ? Math.round((noShow / (completed + noShow)) * 100) : 0 },
    newPatients,
    referrals: [...groupBy(newPatients, p => p.referral || 'Not recorded').entries()].map(([k, v]) => [k, v.length]).sort((a, b) => b[1] - a[1]),
    dues: outstandingByPatient(store.list('patients'), invoices, payments),
    aging: agingBuckets(invoices, payments, today),
  };
}

function buckets(r) {
  const span = diffDays(r.from, r.to) + 1;
  const byDate = new Map(r.days.map(d => [d.date, d]));
  const out = [];
  if (span > 62) {
    const m = new Map();
    for (const d of r.days) { const k = d.date.slice(0, 7); const cur = m.get(k) || { label: MONTHS[Number(k.slice(5)) - 1].slice(0, 3), collected: 0, spent: 0 }; cur.collected += d.collected; cur.spent += d.spent; m.set(k, cur); }
    for (let d = monthStart(r.from); d <= r.to; d = addMonths(d, 1)) { const k = d.slice(0, 7); out.push(m.get(k) || { label: MONTHS[Number(k.slice(5)) - 1].slice(0, 3), collected: 0, spent: 0 }); }
  } else {
    for (let d = r.from; d <= r.to; d = addDays(d, 1)) { const x = byDate.get(d); out.push({ label: String(Number(d.slice(8))), full: fmtDate(d), collected: x?.collected || 0, spent: x?.spent || 0 }); }
  }
  return out;
}

function chartEl(r) {
  const bs = buckets(r);
  const max = Math.max(1, ...bs.map(b => Math.max(b.collected, b.spent)));
  return h('div', { class: 'vchart', role: 'img', 'aria-label': 'Collected and spent over the selected period' },
    bs.map(b => h('div', { class: 'vcol', title: `${b.full || b.label}: collected ${money(b.collected)}, spent ${money(b.spent)}` },
      h('div', { class: 'vbars' }, h('i', { class: 'in', style: { height: Math.max(0, (b.collected / max) * 100) + '%' } }), h('i', { class: 'out', style: { height: Math.max(0, (b.spent / max) * 100) + '%' } })), h('small', b.label))));
}

const table = (head, rows, { right = [] } = {}) => h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', h('tr', head.map((t, i) => h('th', { class: right.includes(i) ? 'num' : '' }, t)))), h('tbody', rows)));
const stat = (label, value, sub, cls = '') => h('div', { class: 'card stat' }, h('span', { class: 'label' }, label), h('span', { class: 'value ' + cls }, value), sub && h('span', { class: 'sub' }, sub));

function exportCsv(r) {
  const rows = [
    ['Smile+ report', `${r.from} to ${r.to}`], [],
    ['Billed', r.billed / 100], ['Collected', r.collected / 100], ['Expenses', r.spent / 100], ['Net (collected - expenses)', (r.collected - r.spent) / 100], [],
    ['Collections by mode'], ...r.modes.map(m => [m.mode, m.count, m.amount / 100]), [],
    ['Revenue by treatment'], ['Treatment', 'Times billed', 'Amount'], ...r.revenue.map(x => [x.desc, x.count, x.amount / 100]), [],
    ['Expenses by category'], ...r.cats.map(c => [c.category, c.count, c.amount / 100]), [],
    ['Day-wise'], ['Date', 'Collected', 'Spent'], ...r.days.map(d => [d.date, d.collected / 100, d.spent / 100]),
  ];
  download(`report-${r.from}-to-${r.to}.csv`, '﻿' + toCsv(rows), 'text/csv');
}

function printReport(r) {
  const c = store.settings.clinic;
  const t = (head, rows) => h('table', null, h('thead', h('tr', head.map((x, i) => h('th', { class: i ? 'num' : '' }, x)))), h('tbody', rows.map(row => h('tr', row.map((x, i) => h('td', { class: i ? 'num' : '' }, String(x)))))));
  printNode(h('div', { class: 'doc' },
    h('div', { class: 'doc-head' }, h('div', h('h1', c.name), h('div', 'Business report')), h('div', h('div', { class: 'doc-title' }, 'Report'), h('div', { style: { textAlign: 'right' } }, `${fmtDate(r.from)} to ${fmtDate(r.to)}`))),
    t(['Summary', 'Amount'], [['Billed (invoices raised)', money(r.billed)], ['Collected (payments received)', money(r.collected)], ['Expenses', money(r.spent)], ['Net (collected - expenses)', money(r.collected - r.spent)], ['Outstanding dues today', money(sum(r.dues, d => d.due))]]),
    h('h3', 'Collections by mode'), t(['Mode', 'Receipts', 'Amount'], r.modes.map(m => [m.mode, m.count, money(m.amount)])),
    h('h3', 'Revenue by treatment'), t(['Treatment', 'Times', 'Amount'], r.revenue.map(x => [x.desc, x.count, money(x.amount)])),
    h('h3', 'Expenses by category'), t(['Category', 'Entries', 'Amount'], r.cats.map(x => [x.category, x.count, money(x.amount)])),
    h('h3', 'Appointments'), t(['Total', 'Completed', 'Cancelled', 'No-show'], [[r.appts.total, r.appts.completed, r.appts.cancelled, r.appts.noShow]]),
    h('div', { class: 'foot' }, `Revenue by treatment is the invoice value spread across line items (discounts and tax included). Cash figures count payments on the day they were received. Printed ${fmtDate(todayStr())}.`),
  ), `Report ${r.from} to ${r.to}`);
}

export function render({ root }) {
  const body = h('div', { class: 'stack' });
  const from = h('input', { type: 'date', value: rep.from, 'aria-label': 'From', style: { width: 'auto' } });
  const to = h('input', { type: 'date', value: rep.to, 'aria-label': 'To', style: { width: 'auto' } });
  const customBox = h('div', { class: 'row', hidden: rep.preset !== 'custom' }, from, h('span', { class: 'muted' }, 'to'), to);
  const segs = h('div', { class: 'seg', role: 'group', 'aria-label': 'Period', style: { flexWrap: 'wrap' } });

  function paint() {
    const [f, t] = presetRange(rep.preset);
    rep.from = f; rep.to = t;
    from.value = f; to.value = t;
    customBox.hidden = rep.preset !== 'custom';
    clear(segs).append(...PRESETS.map(([k, label]) => h('button', { type: 'button', class: rep.preset === k ? 'active' : '', onClick: () => { rep.preset = k; paint(); } }, label)));
    clear(body);
    if (!f || !t || f > t) { body.append(emptyState('chart', 'Choose a valid period', 'The start date must be on or before the end date.')); return; }
    const r = compute(f, t);
    const net = r.collected - r.spent;
    const dueTotal = sum(r.dues, d => d.due);
    const share = x => (r.billed ? Math.round((x / r.billed) * 100) : 0) + '%';
    body.append(
      h('div', { class: 'cards' }, stat('Billed', money(r.billed), 'invoices raised in this period'), stat('Collected', money(r.collected), 'payments received, net of refunds', 'pos'), stat('Expenses', money(r.spent), (n => `${n} ${n === 1 ? 'entry' : 'entries'}`)(r.cats.reduce((a, c) => a + c.count, 0))), stat('Net', money(net), 'collected minus expenses', net < 0 ? 'neg' : 'pos')),
      section('Collected vs spent', { subtitle: 'Gold bars are money in, dark bars are money out' }, r.days.length ? chartEl(r) : h('p', { class: 'muted' }, 'No payments or expenses in this period.')),
      h('div', { class: 'grid-2' },
        section('Collections by payment mode', {}, r.modes.length ? table(['Mode', 'Receipts', 'Amount'], r.modes.map(m => h('tr', null, h('td', m.mode), h('td', { class: 'num' }, m.count), h('td', { class: 'num' }, money(m.amount)))), { right: [1, 2] }) : h('p', { class: 'muted' }, 'No payments in this period.')),
        section('Expenses by category', {}, r.cats.length ? table(['Category', 'Entries', 'Amount'], r.cats.map(c => h('tr', null, h('td', c.category), h('td', { class: 'num' }, c.count), h('td', { class: 'num' }, money(c.amount)))), { right: [1, 2] }) : h('p', { class: 'muted' }, 'No expenses in this period.'))),
      section('Revenue by treatment', { subtitle: 'Invoice value by line item, with discounts and tax spread across the lines' }, r.revenue.length ? table(['Treatment', 'Times billed', 'Revenue', 'Share'], r.revenue.map(x => h('tr', null, h('td', x.desc), h('td', { class: 'num' }, x.count), h('td', { class: 'num' }, money(x.amount)), h('td', { class: 'num' }, share(x.amount)))), { right: [1, 2, 3] }) : h('p', { class: 'muted' }, 'No invoices in this period.')),
      h('div', { class: 'grid-2' },
        section('Appointments', {}, h('dl', { class: 'kv' }, h('dt', 'Booked'), h('dd', r.appts.total), h('dt', 'Completed'), h('dd', r.appts.completed), h('dt', 'Cancelled'), h('dd', r.appts.cancelled), h('dt', 'No-shows'), h('dd', `${r.appts.noShow} (${r.appts.noShowRate}% of visits that were due)`), h('dt', 'New patients'), h('dd', r.newPatients.length)),
          r.referrals.length > 0 && h('div', { style: { marginTop: '.8rem' } }, h('small', { class: 'muted' }, 'How new patients heard about you'), h('div', { class: 'chips', style: { marginTop: '.3rem' } }, r.referrals.map(([k, n]) => h('span', { class: 'chip' }, `${k}: ${n}`))))),
        section('Outstanding dues today', { right: btn('Open dues', () => go('billing?tab=dues'), { small: true, ico: 'right' }) }, h('div', { class: 'stat' }, h('span', { class: 'value ' + (dueTotal ? 'neg' : 'pos') }, money(dueTotal)), h('span', { class: 'sub' }, `${r.dues.length} patient${r.dues.length === 1 ? '' : 's'}`)),
          h('dl', { class: 'kv', style: { marginTop: '.8rem' } }, h('dt', '0-30 days'), h('dd', money(r.aging.current)), h('dt', '31-60 days'), h('dd', money(r.aging.d30)), h('dt', '61-90 days'), h('dd', money(r.aging.d60)), h('dt', 'Over 90 days'), h('dd', money(r.aging.d90))))),
      h('div', { class: 'row' }, btn('Print report', () => printReport(r), { ico: 'print' }), btn('Export CSV', () => exportCsv(r), { ico: 'download' }), h('small', { class: 'muted' }, [icon('shield', 14), ' Reports are calculated on this device from your records.'])),
    );
  }
  for (const el of [from, to]) el.addEventListener('change', () => { rep.from = from.value; rep.to = to.value; const [f, t] = [rep.from, rep.to]; if (f && t && f <= t) { rep.preset = 'custom'; } paintCustom(); });
  function paintCustom() { // keep the typed dates instead of resetting them from the preset
    if (rep.preset !== 'custom') return paint();
    const keepFrom = from.value, keepTo = to.value;
    rep.from = keepFrom; rep.to = keepTo;
    paint();
  }
  root.append(h('div', { class: 'toolbar' }, segs, customBox), body);
  paint();
}
