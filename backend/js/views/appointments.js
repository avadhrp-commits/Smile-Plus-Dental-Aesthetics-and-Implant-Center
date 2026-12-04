import { h, btn, icon, field, optionEls, modal, toast, confirmDialog, patientPicker, statusBadge, badge, clear, avatar } from '../core/ui.js';
import { store, patientName } from '../core/store.js';
import * as actions from '../core/actions.js';
import { todayStr, addDays, startOfWeek, monthGrid, monthStart, monthLabel, fmtDate, fmtDateShort, fmtDateLong, fmtTime12, fmtTimeRange, timeToMin, minToTime, weekdayName, WEEKDAYS, isDateStr, fmtPhone, normalizePhone } from '../core/util.js';
import { sessionsFor, gridBounds, layoutLanes, appointmentsOn, freeSlots, nextAvailable, holidayFor } from '../core/schedule.js';
import { APPT_STATUSES, APPT_CHOICES } from '../core/defaults.js';
import { sendPrescription } from './rxshare.js';
import { hasRxContent } from '../core/rx.js';
import { compose, canMessage } from '../core/messages.js';
import { activeDoctors, doctorOf, patientLink, billAppointment, invoiceForAppt, markSent } from './shared.js';
import { openPatientForm } from './patients.js';
import { go } from '../core/nav.js';

export const title = 'Appointments';
const ui = { view: 'day', date: todayStr(), doctor: '', showCancelled: false };
const PPM = 1.3; // pixels per minute in the day grid

// ------------------------------------------------------------------ helpers
const apptsFor = (date, doctor) =>
  appointmentsOn(store.list('appointments'), date, doctor || undefined).filter(a => ui.showCancelled || (a.status !== 'cancelled' && a.status !== 'no-show'));

const patientOf = a => store.get('patients', a.patientId);

function nav(params) {
  const q = new URLSearchParams({ view: ui.view, date: ui.date, ...(ui.doctor ? { doctor: ui.doctor } : {}), ...params });
  go('appointments?' + q.toString());
}

function stepDate(dir) {
  const d = ui.view === 'day' ? addDays(ui.date, dir) : ui.view === 'week' ? addDays(ui.date, dir * 7) : addDays(monthStart(ui.date), dir > 0 ? 32 : -1);
  nav({ date: ui.view === 'month' ? monthStart(d) : d });
}

function rangeTitle() {
  if (ui.view === 'day') return fmtDateLong(ui.date);
  if (ui.view === 'month') return monthLabel(ui.date);
  const s = startOfWeek(ui.date);
  return `${fmtDateShort(s)} – ${fmtDate(addDays(s, 6))}`;
}

// ------------------------------------------------------------------ calendar views
function dayView() {
  const settings = store.settings;
  const docs = ui.doctor ? [doctorOf(ui.doctor)].filter(Boolean) : activeDoctors();
  const { start, end } = gridBounds(settings);
  const height = (end - start) * PPM;
  const sessions = sessionsFor(settings, ui.date);
  const holiday = holidayFor(settings, ui.date);
  const now = new Date();
  const nowMin = ui.date === todayStr() ? now.getHours() * 60 + now.getMinutes() : -1;
  const step = settings.slotMin || 15;

  const gridEl = h('div', { class: 'daygrid', 'data-scroll-key': 'daygrid', style: { gridTemplateColumns: `58px repeat(${docs.length}, minmax(190px, 1fr))` } });
  gridEl.append(h('div', { class: 'dg-corner' }, holiday ? badge('Holiday', 'red') : !sessions.length ? badge('Closed', 'grey') : ''));
  for (const d of docs) gridEl.append(h('div', { class: 'dg-colhead' }, h('i', { style: { background: d.color } }), d.name));

  const hours = h('div', { class: 'dg-hours', style: { height: height + 'px' } });
  for (let m = start; m <= end; m += 60) hours.append(h('div', { class: 'dg-hour', style: { top: (m - start) * PPM + 'px' } }, fmtTime12(m)));
  gridEl.append(hours);

  const closedBands = [];
  let cursor = start;
  for (const [s, e] of sessions) {
    if (s > cursor) closedBands.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  if (cursor < end) closedBands.push([cursor, end]);

  for (const d of docs) {
    const col = h('div', { class: 'dg-col', style: { height: height + 'px' }, title: 'Click an empty slot to book' });
    for (let m = start; m < end; m += step) col.append(h('div', { class: 'dg-line' + (m % 60 === 0 ? ' hr' : ''), style: { top: (m - start) * PPM + 'px' } }));
    for (const [s, e] of closedBands) col.append(h('div', { class: 'dg-closed', style: { top: (s - start) * PPM + 'px', height: (e - s) * PPM + 'px' } }));
    if (nowMin >= start && nowMin <= end) col.append(h('div', { class: 'dg-now', style: { top: (nowMin - start) * PPM + 'px' } }));
    for (const { appt: a, lane, lanes } of layoutLanes(apptsFor(ui.date, d.id))) {
      const top = (timeToMin(a.time) - start) * PPM;
      const p = patientOf(a);
      col.append(h('div', {
        class: `appt tone-${APPT_STATUSES[a.status]?.tone || 'gold'}`,
        style: { top: top + 'px', height: Math.max(a.durationMin * PPM - 2, 24) + 'px', left: `calc(${(lane * 100) / lanes}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` },
        title: `${p?.name || ''} - ${a.title || ''}`,
        onClick: e => { e.stopPropagation(); openApptDetail(a.id); },
      }, h('strong', p?.name || 'Unknown'), h('span', `${fmtTime12(a.time)} · ${a.title || 'Appointment'}`)));
    }
    col.addEventListener('click', e => {
      const rect = col.getBoundingClientRect();
      const min = Math.floor((start + (e.clientY - rect.top) / PPM) / step) * step;
      openAppointmentForm({ date: ui.date, time: minToTime(min), doctorId: d.id });
    });
    gridEl.append(col);
  }
  return gridEl;
}

function miniAppt(a) {
  const p = patientOf(a);
  return h('button', { type: 'button', class: `mini tone-${APPT_STATUSES[a.status]?.tone || 'gold'}`, onClick: e => { e.stopPropagation(); openApptDetail(a.id); } },
    h('strong', `${fmtTime12(a.time).replace(' ', '').toLowerCase()} `), p?.name || 'Unknown');
}

function weekView() {
  const first = startOfWeek(ui.date);
  const today = todayStr();
  return h('div', { class: 'weekgrid' }, Array.from({ length: 7 }, (_, i) => {
    const date = addDays(first, i);
    const list = apptsFor(date, ui.doctor);
    const closed = !sessionsFor(store.settings, date).length;
    return h('div', { class: 'wk-day' + (date === today ? ' today' : '') + (closed ? ' closed' : '') },
      h('header', { onClick: () => nav({ view: 'day', date }) }, h('strong', weekdayName(date, true) + ' ' + Number(date.slice(8))), h('small', { class: 'muted' }, closed ? 'closed' : list.length ? list.length + ' appt' + (list.length > 1 ? 's' : '') : '')),
      ...list.map(miniAppt),
      !closed && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', style: { marginTop: 'auto' }, onClick: () => openAppointmentForm({ date }) }, icon('plus', 14), 'Book'),
    );
  }));
}

function monthView() {
  const today = todayStr();
  const month = ui.date.slice(0, 7);
  const grid = h('div', { class: 'monthgrid' }, WEEKDAYS.slice(1).concat(WEEKDAYS[0]).map(d => h('div', { class: 'mg-dow' }, d.slice(0, 3))));
  for (const week of monthGrid(ui.date)) {
    for (const date of week) {
      const list = apptsFor(date, ui.doctor);
      const closed = !sessionsFor(store.settings, date).length;
      grid.append(h('div', { class: 'mg-cell' + (date.slice(0, 7) !== month ? ' out' : '') + (date === today ? ' today' : '') + (closed ? ' closed' : ''), onClick: () => nav({ view: 'day', date }) },
        h('span', { class: 'mg-num' }, Number(date.slice(8))),
        list.length > 0 && h('span', { class: 'mg-count' }, `${list.length} appt${list.length > 1 ? 's' : ''}`),
        ...list.slice(0, 2).map(a => h('small', { class: 'muted nowrap', style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, fmtTime12(a.time).replace(' ', '').toLowerCase() + ' ' + (patientOf(a)?.name || '').split(' ')[0])),
      ));
    }
  }
  return grid;
}

// ------------------------------------------------------------------ screen
export function render({ root, params }) {
  if (params.get('view')) ui.view = params.get('view');
  if (isDateStr(params.get('date') || '')) ui.date = params.get('date');
  ui.doctor = params.get('doctor') || '';
  const docs = activeDoctors();
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'View' }, [['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([v, l]) =>
    h('button', { type: 'button', class: ui.view === v ? 'active' : '', onClick: () => nav({ view: v, date: v === 'month' ? monthStart(ui.date) : ui.date }) }, l)));
  const dateInput = h('input', { type: 'date', value: ui.date, 'aria-label': 'Jump to date', style: { width: '160px' }, onChange: e => isDateStr(e.target.value) && nav({ date: e.target.value }) });

  root.append(
    h('div', { class: 'cal-head' },
      btn('', () => stepDate(-1), { kind: 'secondary', ico: 'left', title: 'Previous' }),
      btn('Today', () => nav({ date: todayStr() }), { kind: 'secondary' }),
      btn('', () => stepDate(1), { kind: 'secondary', ico: 'right', title: 'Next' }),
      h('div', { class: 'cal-title' }, rangeTitle()),
      h('div', { class: 'grow' }),
      dateInput,
      docs.length > 1 && h('select', { style: { width: 'auto' }, 'aria-label': 'Doctor', onChange: e => nav({ doctor: e.target.value }) }, optionEls([['', 'All doctors'], ...docs.map(d => [d.id, d.name])], ui.doctor)),
      h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: ui.showCancelled, onChange: e => { ui.showCancelled = e.target.checked; nav({}); } }), 'Show cancelled'),
      seg,
      btn('Book appointment', () => openAppointmentForm({ date: ui.view === 'month' ? todayStr() : ui.date }), { kind: 'primary', ico: 'plus' }),
    ),
    ui.view === 'day' ? dayView() : ui.view === 'week' ? weekView() : monthView(),
  );
  if (ui.view === 'day') requestAnimationFrame(() => { // scroll to the current time or the first booking
    const gridEl = root.querySelector('.daygrid');
    if (gridEl && !gridEl.dataset.scrolled && gridEl.scrollTop === 0) {
      const { start } = gridBounds(store.settings);
      const first = apptsFor(ui.date, ui.doctor)[0];
      const target = ui.date === todayStr() ? new Date().getHours() * 60 + new Date().getMinutes() - 60 : first ? timeToMin(first.time) - 30 : start;
      gridEl.scrollTop = Math.max(0, (target - start) * PPM);
      gridEl.dataset.scrolled = '1';
    }
  });
}

// ------------------------------------------------------------------ booking form
export function openAppointmentForm(opts = {}) {
  const editing = opts.appt ? store.get('appointments', opts.appt) || opts.appt : null;
  const settings = store.settings;
  const docs = activeDoctors();
  const init = editing || {
    patientId: opts.patientId || '', date: opts.date || todayStr(), time: opts.time || '10:00', durationMin: opts.durationMin || 30,
    doctorId: opts.doctorId || docs[0]?.id || '', title: opts.title || '', notes: opts.notes || '', status: 'scheduled', planId: opts.planId || null, stageId: opts.stageId || null,
  };
  const f = { ...init };

  const picker = patientPicker({
    patients: () => store.list('patients'), value: f.patientId,
    onChange: id => { f.patientId = id; check(); },
    onNew: (typed, done) => openPatientForm({ name: typed, onSaved: p => done(p.id) }),
  });
  const date = h('input', { type: 'date', value: f.date, required: true, onInput: e => { f.date = e.target.value; check(); } });
  const time = h('input', { type: 'time', step: 300, value: f.time, required: true, onInput: e => { f.time = e.target.value; check(); } });
  const dur = h('input', { type: 'number', min: 5, step: 5, value: f.durationMin, onInput: e => { f.durationMin = Number(e.target.value); check(); } });
  const doctor = h('select', { onChange: e => { f.doctorId = e.target.value; check(); } }, optionEls(docs.map(d => [d.id, d.name]), f.doctorId));
  const titleInput = h('input', { type: 'text', value: f.title, placeholder: 'e.g. Root canal treatment', list: 'svc-list', onInput: e => { f.title = e.target.value; } });
  const svcList = h('datalist', { id: 'svc-list' }, settings.services.map(s => h('option', { value: s.name })));
  titleInput.addEventListener('change', () => { // known service -> default duration
    const s = settings.services.find(x => x.name === titleInput.value);
    if (s && !editing) { dur.value = f.durationMin = s.durationMin; check(); }
  });
  const statusChoices = ['scheduled', ...APPT_CHOICES];
  if (f.status && !statusChoices.includes(f.status)) statusChoices.push(f.status); // an older record keeps its own status
  const status = h('select', { onChange: e => { f.status = e.target.value; check(); } }, optionEls(statusChoices.map(k => [k, APPT_STATUSES[k]?.label || k]), f.status));
  const notes = h('textarea', { rows: 2, placeholder: 'Anything the team should know', onInput: e => { f.notes = e.target.value; } }, f.notes || '');
  const checks = h('div', { class: 'warn-list' });
  const slotsBox = h('div', { class: 'slots' });
  const errBox = h('small', { class: 'err' });
  let result = { errors: [], warnings: [], conflicts: [] };

  function check() {
    result = actions.inspectAppointment({ ...f, id: editing?.id, durationMin: Number(f.durationMin) });
    clear(checks);
    for (const w of result.warnings) checks.append(h('div', { class: 'warn' }, icon('alert', 16), w));
    for (const c of result.conflicts) checks.append(h('div', { class: 'warn bad' }, icon('alert', 16), `Clashes with ${patientName(c.patientId)} (${fmtTimeRange(c.time, c.durationMin)})`));
    clear(slotsBox);
    if (isDateStr(f.date) && f.doctorId && Number(f.durationMin) >= 5) {
      const now = new Date();
      const slots = freeSlots(settings, store.list('appointments').filter(a => a.id !== editing?.id), f.date, f.doctorId, Number(f.durationMin), { nowMin: f.date === todayStr() ? now.getHours() * 60 + now.getMinutes() : -1 });
      if (!slots.length) slotsBox.append(h('small', { class: 'muted' }, 'No free slots this day. Try "Next available".'));
      for (const s of slots.slice(0, 14)) slotsBox.append(h('button', { type: 'button', class: 'slot' + (s === f.time ? ' active' : ''), onClick: () => { f.time = time.value = s; check(); } }, fmtTime12(s)));
      if (slots.length > 14) slotsBox.append(h('small', { class: 'muted' }, `+${slots.length - 14} more`));
    }
  }

  const findNext = () => {
    const now = new Date();
    const r = nextAvailable(settings, store.list('appointments').filter(a => a.id !== editing?.id), isDateStr(f.date) ? f.date : todayStr(), f.doctorId, Number(f.durationMin) || 30, { today: todayStr(), nowMin: now.getHours() * 60 + now.getMinutes() });
    if (!r) return toast('No free slot found in the next 60 days', { tone: 'warn' });
    f.date = date.value = r.date;
    f.time = time.value = r.time;
    check();
  };

  const save = async () => {
    errBox.textContent = '';
    check();
    if (result.errors.length) { errBox.textContent = result.errors[0]; return; }
    if (result.conflicts.length && !(await confirmDialog({ title: 'Double-book this slot?', message: `${result.conflicts.length} appointment(s) already overlap this time with ${doctorOf(f.doctorId)?.name || 'this doctor'}. Book anyway?`, confirmLabel: 'Book anyway', danger: true }))) return;
    try {
      const saved = await actions.saveAppointment({ ...(editing || {}), ...f, durationMin: Number(f.durationMin), title: f.title.trim() });
      m.close(saved);
      opts.onSaved?.(saved);
      const p = store.get('patients', saved.patientId);
      if (!editing && canMessage(p) && settings.reminders.confirmationOnBooking) {
        const { text, url } = compose('confirmation', { patient: p, appt: saved, settings });
        toast(`Booked for ${fmtDate(saved.date)}, ${fmtTime12(saved.time)}`, {
          tone: 'ok', duration: 9000,
          action: { label: 'Send confirmation', onClick: () => { window.open(url, '_blank', 'noopener'); markSent({ kind: 'confirmation', refId: saved.id, patientId: p.id, text }, text); } },
        });
      } else toast(editing ? 'Appointment updated' : `Booked for ${fmtDate(saved.date)}, ${fmtTime12(saved.time)}`, { tone: 'ok' });
    } catch (e) {
      errBox.textContent = e.message;
    }
  };

  const m = modal({
    title: editing ? 'Edit appointment' : 'Book appointment', size: 'lg',
    body: h('form', { onSubmit: e => { e.preventDefault(); save(); } },
      h('div', { class: 'form-grid' },
        field('Patient', picker.el, { wide: true, required: true }),
        field('Date', date, { required: true }), field('Time', time, { required: true }),
        field('Treatment / reason', titleInput, { hint: 'Pick a service to fill in the usual duration' }), field('Duration (minutes)', dur),
        docs.length > 1 && field('Doctor', doctor),
        editing && field('Status', status),
        field('Free slots for this doctor and duration', h('div', slotsBox, h('div', { style: { marginTop: '.4rem' } }, btn('Next available', findNext, { kind: 'secondary', small: true, ico: 'clock' }))), { wide: true }),
        field('Notes', notes, { wide: true }),
      ),
      checks, errBox, svcList,
    ),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn(editing ? 'Save changes' : 'Book appointment', save, { kind: 'primary', ico: 'check' })],
  });
  check();
  return m;
}

// ------------------------------------------------------------------ detail panel
export function openApptDetail(id) {
  const a0 = store.get('appointments', id);
  if (!a0) return;
  const body = h('div');
  const m = modal({ title: 'Appointment', size: 'md', body });
  const paint = () => {
    const a = store.get('appointments', id);
    if (!a) { m.close(); return; }
    const p = store.get('patients', a.patientId);
    const doc = doctorOf(a.doctorId);
    const sent = store.list('messages').filter(x => x.refId === a.id && x.channel !== 'skipped');
    const inv = invoiceForAppt(a);
    const plan = a.planId ? store.get('plans', a.planId) : null;
    const visit = store.list('visits').find(v => v.apptId === a.id);
    clear(body).append(
      h('div', { class: 'row', style: { marginBottom: '.8rem' } }, avatar(p?.name || '?', 46), h('div', { class: 'grow' }, h('h3', patientLink(a.patientId)), h('small', { class: 'muted' }, p?.phone ? fmtPhone(normalizePhone(p.phone)) : 'No phone')), statusBadge(a.status)),
      p && (p.medical?.flags?.length || p.medical?.allergies) && h('div', { class: 'chips', style: { marginBottom: '.8rem' } }, [...(p.medical.flags || []).map(f => h('span', { class: 'chip alert' }, f)), p.medical.allergies && h('span', { class: 'chip alert' }, 'Allergy: ' + p.medical.allergies)]),
      h('dl', { class: 'kv' },
        h('dt', 'When'), h('dd', `${fmtDateLong(a.date)}, ${fmtTimeRange(a.time, a.durationMin)}`),
        h('dt', 'Treatment'), h('dd', a.title || '-'),
        doc && h('dt', 'Doctor'), doc && h('dd', doc.name),
        plan && h('dt', 'Plan'), plan && h('dd', h('a', { href: '#/plans/' + plan.id, onClick: () => m.close() }, plan.title)),
        a.notes && h('dt', 'Notes'), a.notes && h('dd', a.notes),
        h('dt', 'Messages'), h('dd', sent.length ? sent.map(s => h('div', { class: 'small' }, `${s.kind} · sent ${fmtDate(s.sentDate)}`)) : h('span', { class: 'muted' }, 'None sent yet')),
      ),
      h('hr'),
      h('div', { class: 'small muted', style: { marginBottom: '.4rem' } }, 'Set status'),
      h('div', { class: 'row' }, APPT_CHOICES.map(k => btn(APPT_STATUSES[k].label, async () => {
        if (a.status !== k) await actions.setAppointmentStatus(a.id, k);
        if (k === 'completed') { m.close(); go('visit/' + a.id); return; } // completing leads to the visit page: prescription, advice, next visit
        paint();
      }, { small: true, kind: a.status === k ? 'primary' : 'secondary' }))),
      h('hr'),
      h('div', { class: 'row' },
        a.status === 'completed' && btn(visit ? 'Visit & prescription' : 'Write visit notes', () => { m.close(); go('visit/' + a.id); }, { small: true, kind: 'primary', ico: 'pill' }),
        visit && hasRxContent(visit) && h('button', { type: 'button', class: 'btn btn-wa btn-sm', onClick: () => sendPrescription(visit.id), title: 'Send the prescription as a picture on WhatsApp' }, icon('whatsapp', 15), h('span', 'Prescription')),
        canMessage(p) && ['confirmation', 'reminder'].map(kind => {
          const { text, url } = compose(kind, { patient: p, appt: a, settings: store.settings });
          return h('a', { class: 'btn btn-wa btn-sm', href: url, target: '_blank', rel: 'noopener noreferrer', onClick: () => markSent({ kind, refId: a.id, patientId: p.id, text }, text) }, icon('whatsapp', 15), kind === 'confirmation' ? 'Send confirmation' : 'Send reminder');
        }),
        p?.phone && h('a', { class: 'btn btn-secondary btn-sm', href: 'tel:+' + normalizePhone(p.phone) }, icon('phone', 15), 'Call'),
        inv ? btn('View invoice', () => { m.close(); go('billing/' + inv.id); }, { small: true, ico: 'receipt' }) : a.status === 'completed' && btn('Create invoice', () => { m.close(); billAppointment(a.id); }, { small: true, kind: 'primary', ico: 'receipt' }),
        btn('Edit', () => { m.close(); openAppointmentForm({ appt: a.id }); }, { small: true, ico: 'edit' }),
        btn('Delete', async () => { if (await confirmDialog({ title: 'Delete appointment?', message: 'This removes the booking. Use Cancelled instead if you want to keep a record.', confirmLabel: 'Delete', danger: true })) { await actions.deleteAppointment(a.id); m.close(); toast('Appointment deleted'); } }, { small: true, kind: 'ghost', ico: 'trash' }),
      ),
    );
  };
  const off = store.on(ch => { if (ch.includes('appointments') || ch.includes('messages') || ch.includes('visits')) paint(); });
  const orig = m.close;
  m.close = r => { off(); orig(r); };
  paint();
  return m;
}
