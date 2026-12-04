import { h, btn, field, optionEls, modal, toast, promptDialog, emptyState, clear, download } from '../core/ui.js';
import { store } from '../core/store.js';
import * as actions from '../core/actions.js';
import { expensesByCategory } from '../core/billing.js';
import { todayStr, fmtDate, toPaise, paiseToInput, norm, sum, toCsv, uniq } from '../core/util.js';
import { PAYMENT_MODES } from '../core/defaults.js';
import { docCategoryForExpense } from '../core/docs.js';
import { money } from './shared.js';
import { attachPicker, saveAttachments, clipButton } from './documents.js';

export const title = 'Expenses';
const view = { month: todayStr().slice(0, 7), category: 'all', q: '' };

export function openExpenseForm(opts = {}) {
  const editing = opts.expense ? store.get('expenses', opts.expense.id || opts.expense) : null;
  if (editing?.voided) return toast('A voided expense cannot be edited', { tone: 'warn' });
  const cats = store.settings.expenseCategories;
  const f = { ...(editing || { date: opts.date || todayStr(), category: cats[0] || 'Miscellaneous', amount: 0, mode: PAYMENT_MODES[0], vendor: '', note: '' }) };
  const err = h('small', { class: 'err' });
  const amount = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0', value: f.amount ? paiseToInput(f.amount) : '', autofocus: true, 'aria-label': 'Amount' });
  const vendors = uniq(store.list('expenses').map(e => e.vendor).filter(Boolean)).sort();
  const save = async () => {
    err.textContent = '';
    const v = toPaise(amount.value);
    if (Number.isNaN(v) || v <= 0) { err.textContent = 'Enter a valid amount greater than zero.'; return; }
    try {
      const saved = await actions.saveExpense({ ...f, amount: v });
      let attached = 0;
      if (proof.count || proof.busy) attached = (await saveAttachments(proof, { category: docCategoryForExpense(saved.category), date: saved.date, title: [saved.category, saved.vendor].filter(Boolean).join(' - '), expenseId: saved.id })).length;
      m.close(saved);
      opts.onSaved?.(saved);
      toast((editing ? 'Expense updated' : `Expense of ${money(v)} saved`) + (attached ? ` · ${attached} file${attached === 1 ? '' : 's'} attached` : ''), { tone: 'ok' });
    } catch (e) { err.textContent = e.message; }
  };
  const proof = attachPicker({ hint: 'A photo of the bill, a salary slip, or a UPI / bank screenshot. Paste with Ctrl + V.' });
  const m = modal({
    title: editing ? 'Edit expense' : 'Add expense', size: 'md', onClose: () => proof.clear(),
    body: h('form', { class: 'stack', onSubmit: e => { e.preventDefault(); save(); } },
      h('div', { class: 'form-grid' },
        field('Date', h('input', { type: 'date', value: f.date, onInput: e => (f.date = e.target.value) }), { required: true }),
        field('Amount (₹)', amount, { required: true }),
        field('Category', h('select', { onChange: e => (f.category = e.target.value) }, optionEls(cats.includes(f.category) ? cats : [...cats, f.category], f.category)), { required: true }),
        field('Paid by', h('select', { onChange: e => (f.mode = e.target.value) }, optionEls(PAYMENT_MODES, f.mode))),
        field('Paid to (vendor)', h('input', { type: 'text', list: 'exp-vendors', value: f.vendor || '', placeholder: 'e.g. dental lab, landlord', onInput: e => (f.vendor = e.target.value) }), { wide: true }),
        field('Note', h('input', { type: 'text', value: f.note || '', onInput: e => (f.note = e.target.value) }), { wide: true }),
        h('div', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Bill, salary slip or screenshot (optional)'), proof.el)),
      h('datalist', { id: 'exp-vendors' }, vendors.map(v => h('option', { value: v }))), err),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn(editing ? 'Save changes' : 'Save expense', save, { kind: 'primary', ico: 'check' })],
  });
  return m;
}

async function voidFlow(e) {
  const reason = await promptDialog({ title: 'Void this expense?', label: 'Reason (kept in the audit log)', confirmLabel: 'Void expense', danger: true });
  if (!reason) return;
  try { await actions.voidExpense(e.id, reason); toast('Expense voided', { tone: 'ok' }); } catch (x) { toast(x.message, { tone: 'bad' }); }
}

export function render({ root }) {
  const box = h('div', { class: 'stack' });
  const month = h('input', { type: 'month', value: view.month, 'aria-label': 'Month', style: { width: 'auto' } });
  const cat = h('select', { 'aria-label': 'Category', style: { width: 'auto' } }, optionEls([['all', 'All categories'], ...store.settings.expenseCategories], view.category));
  const q = h('input', { class: 'search', type: 'search', placeholder: 'Search vendor or note', value: view.q, 'aria-label': 'Search expenses' });

  const filtered = () => {
    const needle = norm(view.q);
    return store.list('expenses').filter(e => (!view.month || e.date.startsWith(view.month)) && (view.category === 'all' || e.category === view.category)
      && (!needle || norm(e.vendor).includes(needle) || norm(e.note).includes(needle))).sort((a, b) => b.date.localeCompare(a.date));
  };
  const paint = () => {
    const list = filtered();
    const live = list.filter(e => !e.voided);
    const total = sum(live, e => e.amount);
    const range = view.month ? [view.month + '-01', view.month + '-31'] : ['0000-00-00', '9999-12-31'];
    const cats = expensesByCategory(live, ...range).slice(0, 6);
    const max = Math.max(1, ...cats.map(c => c.amount));
    clear(box).append(
      h('div', { class: 'grid-main' },
        h('div', { class: 'card stat' }, h('span', { class: 'label' }, view.month ? 'Spent this month' : 'Spent (all time)'), h('span', { class: 'value' }, money(total)), h('span', { class: 'sub' }, `${live.length} expense${live.length === 1 ? '' : 's'}`)),
        h('div', { class: 'card' }, h('h3', { style: { marginBottom: '.6rem' } }, 'Where it went'), cats.length ? h('div', { class: 'bars' }, cats.map(c => h('div', { class: 'bar-row' }, h('span', c.category), h('div', { class: 'bar' }, h('i', { style: { width: Math.max(2, (c.amount / max) * 100) + '%' } })), h('strong', money(c.amount))))) : h('p', { class: 'muted' }, 'Nothing recorded for this period.'))),
      list.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', h('tr', ['Date', 'Category', 'Paid to', 'Paid by', 'Note', 'Amount', ''].map((t, i) => h('th', { class: i === 5 ? 'num' : '' }, t)))),
        h('tbody', list.map(e => h('tr', { class: e.voided ? 'voided' : '' },
          h('td', fmtDate(e.date)), h('td', e.category), h('td', e.vendor || '-'), h('td', e.mode), h('td', e.note || '', e.voided && h('div', { class: 'small' }, 'void: ' + (e.voidReason || ''))),
          h('td', { class: 'num' }, money(e.amount)),
          h('td', h('div', { class: 'row', style: { justifyContent: 'flex-end', flexWrap: 'nowrap', gap: '.1rem' } },
            clipButton({ heading: `Bills and screenshots - ${e.category}`, query: { expenseId: e.id }, link: { expenseId: e.id }, category: docCategoryForExpense(e.category) }),
            !e.voided && btn('Edit', () => openExpenseForm({ expense: e }), { small: true, kind: 'ghost', ico: 'edit' }), !e.voided && btn('Void', () => voidFlow(e), { small: true, kind: 'ghost', ico: 'x' }))))))))
        : emptyState('wallet', 'No expenses found', store.list('expenses').length ? 'Try a different month or category.' : 'Record rent, lab bills, consumables and salaries so reports show your real profit.', store.list('expenses').length ? null : btn('Add expense', () => openExpenseForm({}), { kind: 'primary', ico: 'plus' })),
    );
  };
  month.addEventListener('change', () => { view.month = month.value; paint(); });
  cat.addEventListener('change', () => { view.category = cat.value; paint(); });
  q.addEventListener('input', () => { view.q = q.value; paint(); });
  const exportCsv = () => download(`expenses-${view.month || 'all'}.csv`, '﻿' + toCsv([['Date', 'Category', 'Vendor', 'Mode', 'Note', 'Amount', 'State'], ...filtered().map(e => [e.date, e.category, e.vendor, e.mode, e.note, e.amount / 100, e.voided ? 'void' : 'active'])]), 'text/csv');
  root.append(h('div', { class: 'toolbar' }, month, cat, q, h('div', { class: 'grow' }), btn('Export CSV', exportCsv, { ico: 'download' }), btn('Add expense', () => openExpenseForm({}), { kind: 'primary', ico: 'plus' })), box);
  paint();
}
