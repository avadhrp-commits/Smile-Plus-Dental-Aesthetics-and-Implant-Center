import { h, btn, field, optionEls, modal, toast, confirmDialog, tabs, badge, emptyState, clear, patientPicker } from '../core/ui.js';
import { store, patientName } from '../core/store.js';
import * as actions from '../core/actions.js';
import { todayStr, addDays, fmtDate, fmtDateShort, monthGrid, monthStart, monthLabel, WEEKDAYS, toPaise, paiseToInput, isDateStr, fmtTime12 } from '../core/util.js';
import { money, patientLink, activeDoctors } from './shared.js';
import { openAppointmentForm, openApptDetail } from './appointments.js';
import { openPatientForm } from './patients.js';
import { openInvoiceForm } from './billing.js';
import { printPlanEstimate } from './print.js';
import { go } from '../core/nav.js';

export const title = 'Treatment plans';
const STATUS = { proposed: ['Proposed', 'grey'], accepted: ['Accepted', 'blue'], 'in-progress': ['In progress', 'gold'], completed: ['Completed', 'green'], cancelled: ['Cancelled', 'red'] };
const STAGE = { pending: ['To do', 'grey'], scheduled: ['Booked', 'blue'], done: ['Done', 'green'] };
const cal = { month: todayStr() };

const stageOverdue = s => s.status === 'pending' && s.targetDate && s.targetDate < todayStr();
const planStatusBadge = pl => badge(...STATUS[pl.status] || ['?', 'grey']);

export function planCard(pl, { compact = false } = {}) {
  const pr = actions.planProgress(pl);
  return h('div', compact ? { class: 'stack', style: { gap: '.4rem', marginBottom: '.8rem' } } : { class: 'card' },
    h('div', { class: 'row between' }, h('div', h('h3', h('a', { href: '#/plans/' + pl.id }, pl.title)), !compact && h('small', { class: 'muted' }, ['For ', patientLink(pl.patientId)])), planStatusBadge(pl)),
    h('div', { class: 'progress' }, h('i', { style: { width: pr.pct + '%' } })),
    h('div', { class: 'row between small muted' }, h('span', `${pr.done} of ${pr.total} stages done`), h('span', `${money(pr.doneCost)} of ${money(pr.cost)}`)),
    !compact && h('div', { class: 'chips' }, pl.stages.map(s => h('span', { class: 'chip' + (stageOverdue(s) ? ' alert' : '') }, [s.status === 'done' ? '✓ ' : '', s.title, s.targetDate && s.status !== 'done' ? ` · ${fmtDateShort(s.targetDate)}` : '']))),
  );
}

// ------------------------------------------------------------------ list + calendar
function renderList(root, params) {
  const tab = params.get('tab') || 'active';
  const plans = store.list('plans');
  const t = tabs([['active', 'Active plans', plans.filter(p => p.status !== 'completed' && p.status !== 'cancelled').length], ['calendar', 'Plan calendar'], ['closed', 'Completed & cancelled']], tab, k => go('plans?tab=' + k));
  root.append(h('div', { class: 'toolbar' }, h('div', { class: 'grow' }), btn('New treatment plan', () => openPlanForm({}), { kind: 'primary', ico: 'plus' })), t);

  if (tab === 'calendar') return root.append(planCalendar());
  const list = plans.filter(p => (tab === 'closed' ? p.status === 'completed' || p.status === 'cancelled' : p.status !== 'completed' && p.status !== 'cancelled'))
    .sort((a, b) => (a.stages.find(s => s.status !== 'done')?.targetDate || '9999').localeCompare(b.stages.find(s => s.status !== 'done')?.targetDate || '9999'));
  root.append(list.length ? h('div', { class: 'grid-2' }, list.map(p => planCard(p))) : emptyState('plan', tab === 'closed' ? 'Nothing here yet' : 'No active treatment plans', 'Use plans for longer treatments (implants, aligners, full smile makeovers) so every stage is scheduled and billed.', tab === 'closed' ? null : btn('Create a plan', () => openPlanForm({}), { kind: 'primary' })));
}

function planCalendar() {
  const today = todayStr();
  const month = cal.month.slice(0, 7);
  const entries = new Map(); // date -> [{plan, stage, kind}]
  const add = (date, e) => (entries.get(date) || entries.set(date, []).get(date)).push(e);
  for (const pl of store.list('plans')) {
    if (pl.status === 'cancelled') continue;
    for (const s of pl.stages) {
      if (s.status === 'done') { if (s.doneDate) add(s.doneDate, { pl, s, tone: 'green' }); continue; }
      const appt = s.apptId ? store.get('appointments', s.apptId) : null;
      if (appt) add(appt.date, { pl, s, tone: 'blue', appt });
      else if (s.targetDate) add(s.targetDate, { pl, s, tone: s.targetDate < today ? 'red' : 'gold' });
    }
  }
  const overdue = [];
  for (const pl of store.list('plans')) if (pl.status !== 'cancelled') for (const s of pl.stages) if (stageOverdue(s)) overdue.push({ pl, s });

  const grid = h('div', { class: 'monthgrid' }, WEEKDAYS.slice(1).concat(WEEKDAYS[0]).map(d => h('div', { class: 'mg-dow' }, d.slice(0, 3))));
  for (const week of monthGrid(cal.month)) {
    for (const date of week) {
      const list = entries.get(date) || [];
      grid.append(h('div', { class: 'mg-cell' + (date.slice(0, 7) !== month ? ' out' : '') + (date === today ? ' today' : ''), style: { cursor: 'default' } },
        h('span', { class: 'mg-num' }, Number(date.slice(8))),
        ...list.slice(0, 3).map(e => h('button', { type: 'button', class: `mini tone-${e.tone}`, title: `${e.pl.title} - ${e.s.title}`, onClick: () => go('plans/' + e.pl.id) }, `${patientName(e.pl.patientId).split(' ')[0]}: ${e.s.title}`)),
        list.length > 3 && h('small', { class: 'muted' }, `+${list.length - 3} more`),
      ));
    }
  }
  const step = n => { const d = addDays(monthStart(cal.month), n > 0 ? 32 : -1); cal.month = monthStart(d); go('plans?tab=calendar'); };
  return h('div', { class: 'stack' },
    h('div', { class: 'cal-head' }, btn('', () => step(-1), { ico: 'left', title: 'Previous month' }), btn('This month', () => { cal.month = todayStr(); go('plans?tab=calendar'); }), btn('', () => step(1), { ico: 'right', title: 'Next month' }), h('div', { class: 'cal-title' }, monthLabel(cal.month)),
      h('div', { class: 'row small' }, badge('Planned', 'gold'), badge('Booked', 'blue'), badge('Done', 'green'), badge('Overdue', 'red'))),
    grid,
    overdue.length > 0 && h('section', { class: 'card' }, h('h2', { style: { marginBottom: '.6rem' } }, 'Overdue stages'), h('div', { class: 'list' }, overdue.map(({ pl, s }) => h('div', { class: 'list-item clickable', onClick: () => go('plans/' + pl.id) }, h('div', { class: 'body' }, h('span', { class: 'title' }, `${patientName(pl.patientId)} - ${s.title}`), h('small', `${pl.title} · was planned for ${fmtDate(s.targetDate)}`)), badge('Overdue', 'red'))))),
  );
}

// ------------------------------------------------------------------ detail
function renderDetail(root, id) {
  const pl = store.get('plans', id);
  if (!pl) return root.append(emptyState('plan', 'Plan not found', '', btn('All plans', () => go('plans'), { kind: 'primary' })));
  const pr = actions.planProgress(pl);
  const invoices = store.list('invoices').filter(i => !i.voided && i.source?.planId === id);
  const doc = activeDoctors()[0];

  const stageRow = (s, i) => {
    const appt = s.apptId ? store.get('appointments', s.apptId) : null;
    const billed = invoices.find(inv => inv.source?.stageId === s.id);
    return h('tr', null,
      h('td', i + 1),
      h('td', h('strong', s.title), s.teeth && h('div', { class: 'small muted' }, s.teeth), s.notes && h('div', { class: 'small muted' }, s.notes)),
      h('td', { class: 'num' }, money(s.cost || 0)),
      h('td', s.status === 'done' ? `Done ${fmtDate(s.doneDate)}` : appt ? h('a', { href: '#', onClick: e => { e.preventDefault(); openApptDetail(appt.id); } }, `${fmtDate(appt.date)}, ${fmtTime12(appt.time)}`) : s.targetDate ? fmtDate(s.targetDate) : h('span', { class: 'muted' }, 'Not set')),
      h('td', badge(...(stageOverdue(s) ? ['Overdue', 'red'] : STAGE[s.status] || ['?', 'grey']))),
      h('td', h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
        s.status === 'pending' && btn('Schedule', () => openAppointmentForm({ patientId: pl.patientId, title: s.title, planId: pl.id, stageId: s.id, date: s.targetDate && s.targetDate >= todayStr() ? s.targetDate : todayStr(), notes: s.teeth ? `Teeth/area: ${s.teeth}` : '', durationMin: store.settings.services.find(x => x.name === s.title)?.durationMin, doctorId: doc?.id }), { small: true, kind: 'primary', ico: 'calendar' }),
        s.status !== 'done' && btn('Mark done', () => actions.setStageStatus(pl.id, s.id, 'done'), { small: true, ico: 'check' }),
        s.status === 'done' && btn('Undo', () => actions.setStageStatus(pl.id, s.id, 'pending'), { small: true, kind: 'ghost', ico: 'undo' }),
        s.status === 'done' && !billed && btn('Bill', () => openInvoiceForm(actions.draftInvoiceFromStage(pl.id, s.id)), { small: true, kind: 'primary', ico: 'receipt' }),
        billed && btn(billed.number, () => go('billing/' + billed.id), { small: true, kind: 'ghost', ico: 'receipt' }),
      )),
    );
  };

  root.append(
    h('div', { style: { marginBottom: '.6rem' } }, btn('All plans', () => go('plans'), { kind: 'ghost', small: true, ico: 'left' })),
    h('div', { class: 'card' },
      h('div', { class: 'row between', style: { alignItems: 'flex-start' } },
        h('div', h('div', { class: 'row' }, h('h1', pl.title), planStatusBadge(pl)), h('div', { class: 'muted' }, ['For ', patientLink(pl.patientId)]), pl.notes && h('p', { style: { marginTop: '.5rem', whiteSpace: 'pre-line' } }, pl.notes)),
        h('div', { class: 'row' }, btn('Print estimate', () => printPlanEstimate(pl.id), { ico: 'print' }), btn('Edit', () => openPlanForm({ plan: pl }), { ico: 'edit' }),
          btn('Delete', async () => { if (await confirmDialog({ title: 'Delete this plan?', message: 'Linked appointments and invoices are kept; they just stop being linked to the plan.', confirmLabel: 'Delete plan', danger: true })) { await actions.deletePlan(pl.id); toast('Plan deleted'); go('plans'); } }, { kind: 'ghost', ico: 'trash' })),
      ),
      h('div', { class: 'progress', style: { margin: '1rem 0 .4rem' } }, h('i', { style: { width: pr.pct + '%' } })),
      h('div', { class: 'row between small muted' }, h('span', `${pr.done} of ${pr.total} stages complete (${pr.pct}%)`), h('span', `Estimate ${money(pr.cost)} · completed work ${money(pr.doneCost)}`)),
    ),
    h('div', { class: 'table-wrap', style: { marginTop: '1rem' } }, h('table', { class: 'table' },
      h('thead', h('tr', ['#', 'Stage', 'Estimate', 'When', 'Status', ''].map((t, i) => h('th', { class: i === 2 ? 'num' : '' }, t)))),
      h('tbody', pl.stages.map(stageRow)),
      h('tfoot', h('tr', h('td'), h('td', 'Total estimate'), h('td', { class: 'num' }, money(pr.cost)), h('td'), h('td'), h('td'))),
    )),
  );
}

// ------------------------------------------------------------------ plan form
export function openPlanForm({ patientId, plan } = {}) {
  const f = plan ? structuredClone(plan) : { patientId: patientId || '', title: '', notes: '', status: 'proposed', stages: [actions.newStage()] };
  const err = h('small', { class: 'err' });
  const stageBox = h('div', { class: 'table-wrap' });
  const startDate = h('input', { type: 'date', value: todayStr(), style: { width: '165px' } });
  const picker = patientPicker({ patients: () => store.list('patients'), value: f.patientId, onChange: id => (f.patientId = id), onNew: (typed, done) => openPatientForm({ name: typed, onSaved: p => done(p.id) }) });
  const svc = h('datalist', { id: 'plan-svc' }, store.settings.services.map(s => h('option', { value: s.name })));

  function paintStages() {
    clear(stageBox).append(h('table', { class: 'table' },
      h('thead', h('tr', ['Stage / procedure', 'Teeth / area', 'Estimate (₹)', 'Gap (days)', 'Target date', ''].map(t => h('th', t)))),
      h('tbody', f.stages.map((s, i) => h('tr', null,
        h('td', h('input', { type: 'text', list: 'plan-svc', value: s.title, placeholder: 'e.g. Dental implant', onChange: e => { s.title = e.target.value; const sv = store.settings.services.find(x => x.name === s.title); if (sv?.price && !s.cost) { s.cost = sv.price; paintStages(); } } })),
        h('td', h('input', { type: 'text', value: s.teeth, placeholder: '36', style: { width: '90px' }, onInput: e => (s.teeth = e.target.value) })),
        h('td', h('input', { type: 'text', inputmode: 'decimal', value: s.cost ? paiseToInput(s.cost) : '', placeholder: '0', style: { width: '110px' }, onInput: e => { const p = toPaise(e.target.value); s.cost = Number.isNaN(p) ? 0 : p; } })),
        h('td', h('input', { type: 'number', min: 0, value: s.gapDays || 0, style: { width: '75px' }, disabled: i === 0, onInput: e => (s.gapDays = Number(e.target.value) || 0) })),
        h('td', h('input', { type: 'date', value: s.targetDate || '', onInput: e => (s.targetDate = e.target.value) })),
        h('td', h('div', { class: 'row', style: { flexWrap: 'nowrap', gap: '.1rem' } },
          btn('', () => { if (i > 0) { [f.stages[i - 1], f.stages[i]] = [f.stages[i], f.stages[i - 1]]; paintStages(); } }, { kind: 'ghost', small: true, ico: 'left', title: 'Move up' }),
          btn('', () => { f.stages.splice(i, 1); if (!f.stages.length) f.stages.push(actions.newStage()); paintStages(); }, { kind: 'ghost', small: true, ico: 'x', title: 'Remove' }))),
      ))),
    ));
  }
  const autoDates = () => {
    if (!isDateStr(startDate.value)) return;
    let d = startDate.value;
    f.stages.forEach((s, i) => { if (s.status === 'done') return; if (i > 0) d = addDays(d, s.gapDays || 0); s.targetDate = d; });
    paintStages();
  };
  const save = async () => {
    err.textContent = '';
    try {
      const saved = await actions.savePlan(f);
      m.close(saved);
      toast(plan ? 'Plan updated' : 'Plan created', { tone: 'ok', action: { label: 'Open', onClick: () => go('plans/' + saved.id) } });
    } catch (e) { err.textContent = e.message; }
  };
  const m = modal({
    title: plan ? 'Edit treatment plan' : 'New treatment plan', size: 'xl',
    body: h('div', { class: 'stack' },
      h('div', { class: 'form-grid' },
        field('Patient', picker.el, { required: true }),
        field('Plan title', h('input', { type: 'text', value: f.title, placeholder: 'e.g. Implant - lower right molar', onInput: e => (f.title = e.target.value) }), { required: true }),
        field('Status', h('select', { onChange: e => (f.status = e.target.value) }, optionEls([['proposed', 'Proposed (not yet accepted)'], ['accepted', 'Accepted by patient'], ['cancelled', 'Cancelled']], f.status === 'in-progress' || f.status === 'completed' ? 'accepted' : f.status)), { hint: 'In progress and completed are set automatically as stages are done.' }),
        field('Notes', h('input', { type: 'text', value: f.notes || '', onInput: e => (f.notes = e.target.value) })),
      ),
      h('div', { class: 'row between' }, h('h3', 'Stages'), h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Start on'), startDate, btn('Auto-fill target dates', autoDates, { small: true, ico: 'clock' }))),
      stageBox,
      h('div', { class: 'row' }, btn('Add stage', () => { f.stages.push(actions.newStage({ gapDays: 7 })); paintStages(); }, { small: true, ico: 'plus' }), h('span', { class: 'small muted' }, 'Gap = days after the previous stage (e.g. 90 days of healing before the crown).')),
      svc, err,
    ),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn(plan ? 'Save plan' : 'Create plan', save, { kind: 'primary', ico: 'check' })],
  });
  paintStages();
  return m;
}

export function render({ root, id, params }) {
  return id ? renderDetail(root, id) : renderList(root, params);
}
