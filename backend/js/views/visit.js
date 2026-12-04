// The visit page: opened when an appointment is marked Completed (or from a patient's notes). The doctor records the
// observation and treatment, builds the prescription from the clinic's routine medicines (or types new ones), writes
// advice, and either books the next visit or marks the treatment finished. Saving also keeps a PDF in the patient's
// documents, and the same page sends it on WhatsApp, downloads it or prints it.
import { h, btn, icon, field, optionEls, toast, avatar, clear, emptyState, confirmDialog } from '../core/ui.js';
import { store } from '../core/store.js';
import * as actions from '../core/actions.js';
import { todayStr, addDays, addMonths, fmtDate, fmtDateLong, fmtTime12, fmtTimeRange, isDateStr, uid } from '../core/util.js';
import { RX_FORMS, RX_PATTERNS, RX_TIMINGS, RX_DAYS } from '../core/defaults.js';
import { newRxLine, lineFromMedicine, sortedMedicines, medicineName, medKey } from '../core/rx.js';
import { freeSlots } from '../core/schedule.js';
import { activeDoctors, patientLink, billAppointment, invoiceForAppt } from './shared.js';
import { alertChips, hasAlerts } from './patients.js';
import { openApptDetail } from './appointments.js';
import { makePdf, sendPrescription, downloadPrescription, printPrescription } from './rxshare.js';

export const title = 'Visit & prescription';

// Unsaved work is kept here, not in the page, because the page is redrawn whenever data changes on another device.
const drafts = new Map();

// Stages of the patient's treatment plan that are still to be done: offered as "next visit" suggestions.
function pendingStages(patientId, appt) {
  const plans = store.list('plans').filter(p => p.patientId === patientId && p.status !== 'cancelled' && p.status !== 'completed' && (!appt?.planId || p.id === appt.planId));
  const out = [];
  for (const p of plans) for (const s of p.stages) if (s.status === 'pending' && s.id !== appt?.stageId) out.push({ planId: p.id, stageId: s.id, title: s.title, gapDays: s.gapDays || 0, targetDate: s.targetDate || '' });
  return out.slice(0, 4);
}

function startDraft(patientId, appt, visit) {
  const f = visit ? structuredClone(visit) : {
    patientId, apptId: appt?.id || '', doctorId: appt?.doctorId || activeDoctors()[0]?.id || '', date: appt?.date || todayStr(),
    complaint: '', diagnosis: '', teeth: '', treatment: appt?.title || '', prescription: '', advice: '', nextSteps: '', finished: false, rx: [],
  };
  f.rx = (f.rx || []).map(l => ({ ...l }));
  const booked = visit?.nextApptId && store.get('appointments', visit.nextApptId);
  return {
    f, nextMode: booked ? 'booked' : visit?.finished ? 'finished' : 'none', remember: true,
    next: { date: '', time: appt?.time || '10:00', durationMin: appt?.durationMin || 30, title: 'Follow-up', planId: null, stageId: null },
  };
}

export function render({ root, id, params, go }) {
  const byId = store.get('visits', id);
  const appt = byId ? store.get('appointments', byId.apptId) : store.get('appointments', id);
  const visit = byId || (appt ? store.list('visits').find(v => v.apptId === appt.id) : null);
  const patientId = visit?.patientId || appt?.patientId || params.get('patient') || '';
  const patient = store.get('patients', patientId);
  if (!patient || patient.erased) {
    root.append(emptyState('plan', 'This visit could not be found', 'Open it again from the appointment or the patient\'s notes.', btn('Back to appointments', () => go('appointments'), { kind: 'primary' })));
    return;
  }
  const key = visit?.id || appt?.id || 'new:' + patientId;
  let st = drafts.get(key);
  if (!st) drafts.set(key, (st = startDraft(patientId, appt, visit)));
  const f = st.f;
  const settings = store.settings;
  const routine = sortedMedicines(settings.rx.medicines, store.list('visits'));
  const docs = activeDoctors();
  const err = h('small', { class: 'err', role: 'alert' });

  // ------------------------------------------------------------ header
  const open = appt && appt.status !== 'completed' && appt.status !== 'cancelled';
  const headline = appt ? `${fmtDateLong(appt.date)}, ${fmtTimeRange(appt.time, appt.durationMin)}${appt.title ? ' · ' + appt.title : ''}` : 'Clinical visit';
  const header = h('section', { class: 'card' },
    h('div', { class: 'row between' },
      h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, avatar(patient.name, 46), h('div', h('h2', patientLink(patient.id)), h('small', { class: 'muted' }, headline))),
      btn('Back', () => (history.length > 1 ? history.back() : go('appointments')), { kind: 'ghost', small: true, ico: 'left' })),
    hasAlerts(patient) && h('div', { class: 'chips', style: { marginTop: '.7rem' } }, alertChips(patient)),
    open && h('div', { class: 'warn', style: { marginTop: '.7rem' } }, icon('alert', 16), h('span', { class: 'grow' }, 'This appointment is not marked completed yet.'), btn('Mark completed', () => actions.setAppointmentStatus(appt.id, 'completed'), { small: true, kind: 'primary' })),
    appt?.status === 'cancelled' && h('div', { class: 'warn bad', style: { marginTop: '.7rem' } }, icon('alert', 16), 'This appointment was cancelled.'),
  );

  // ------------------------------------------------------------ observation
  const ta = (key, label, rows, ph) => field(label, h('textarea', { rows, placeholder: ph, onInput: e => (f[key] = e.target.value) }, f[key] || ''), { wide: true });
  const observation = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', 'Observation')),
    h('div', { class: 'form-grid' },
      field('Visit date', h('input', { type: 'date', value: f.date, onInput: e => (f.date = e.target.value) })),
      docs.length > 1 ? field('Doctor', h('select', { onChange: e => (f.doctorId = e.target.value) }, optionEls(docs.map(d => [d.id, d.name]), f.doctorId))) : h('span'),
      ta('complaint', 'Chief complaint', 2, 'Why did the patient come in?'),
      ta('diagnosis', 'Observation / diagnosis', 3, 'What you found'),
      field('Teeth / area', h('input', { type: 'text', value: f.teeth, placeholder: 'e.g. 36, 37', onInput: e => (f.teeth = e.target.value) })),
      h('span'),
      ta('treatment', 'Treatment done today', 2, ''),
    ));

  // ------------------------------------------------------------ prescription
  const rxBox = h('div', { class: 'rx-list' });
  const medList = h('datalist', { id: 'rx-meds' }, routine.map(m => h('option', { value: [m.name, m.strength].filter(Boolean).join(' ') })));
  const patList = h('datalist', { id: 'rx-patterns' }, RX_PATTERNS.map(p => h('option', { value: p })));
  const timeList = h('datalist', { id: 'rx-timings' }, RX_TIMINGS.map(p => h('option', { value: p })));

  function fillFromRoutine(line, typed) {
    const m = routine.find(x => medKey(x) === medKey({ name: typed }));
    if (!m) return;
    Object.assign(line, { form: m.form || line.form, name: m.name, strength: m.strength || '', pattern: m.pattern || line.pattern, timing: m.timing || line.timing, days: m.days ?? line.days, note: m.note || line.note });
    paintRx();
  }
  function rxRow(l, i) {
    const days = h('input', { type: 'number', min: 0, max: 365, step: 1, value: l.days ?? '', 'aria-label': 'Days', onInput: e => (l.days = e.target.value === '' ? '' : Number(e.target.value)) });
    return h('div', { class: 'rx-row' },
      h('span', { class: 'rx-n' }, i + 1),
      h('div', { class: 'rx-f rx-form' }, h('small', 'Form'), h('select', { 'aria-label': 'Form', onChange: e => (l.form = e.target.value) }, optionEls(RX_FORMS, l.form))),
      h('div', { class: 'rx-f rx-name' }, h('small', 'Medicine'), h('input', { type: 'text', list: 'rx-meds', value: l.name, placeholder: 'Type or pick a medicine', autocomplete: 'off', 'aria-label': 'Medicine name', onInput: e => (l.name = e.target.value), onChange: e => fillFromRoutine(l, e.target.value) })),
      h('div', { class: 'rx-f rx-str' }, h('small', 'Strength'), h('input', { type: 'text', value: l.strength, placeholder: '500 mg', 'aria-label': 'Strength', onInput: e => (l.strength = e.target.value) })),
      h('div', { class: 'rx-f rx-dose' }, h('small', 'Dose (morning-afternoon-night)'), h('input', { type: 'text', list: 'rx-patterns', value: l.pattern, 'aria-label': 'Dose', autocomplete: 'off', onInput: e => (l.pattern = e.target.value) })),
      h('div', { class: 'rx-f rx-when' }, h('small', 'When'), h('input', { type: 'text', list: 'rx-timings', value: l.timing, 'aria-label': 'When to take', autocomplete: 'off', onInput: e => (l.timing = e.target.value) })),
      h('div', { class: 'rx-f rx-days' }, h('small', 'Days'), days,
        h('div', { class: 'chips' }, RX_DAYS.map(d => h('button', { type: 'button', class: 'chip chip-btn', onClick: () => { l.days = d; days.value = d; } }, d)))),
      h('div', { class: 'rx-f rx-note' }, h('small', 'Note (optional)'), h('input', { type: 'text', value: l.note, placeholder: 'e.g. with warm water', 'aria-label': 'Note', onInput: e => (l.note = e.target.value) })),
      btn('', () => { f.rx.splice(i, 1); paintRx(); }, { kind: 'ghost', small: true, ico: 'trash', title: 'Remove this medicine' }),
    );
  }
  function paintRx() {
    clear(rxBox);
    if (!f.rx.length) rxBox.append(h('p', { class: 'muted small', style: { margin: 0 } }, 'No medicines yet. Tap one below, or add your own.'));
    f.rx.forEach((l, i) => rxBox.append(rxRow(l, i)));
    const names = f.rx.filter(l => l.name.trim()).map(l => l);
    remember.hidden = !names.some(l => !settings.rx.medicines.some(m => medKey(m) === medKey(l)));
  }
  const last = store.list('visits').filter(v => v.patientId === patient.id && v.id !== f.id && (v.rx || []).length).sort((a, b) => b.date.localeCompare(a.date))[0];
  const remember = h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: st.remember, onChange: e => (st.remember = e.target.checked) }), 'Remember the new medicines in my routine list');
  const prescription = h('section', { class: 'card stack', style: { gap: '.8rem' } },
    h('div', { class: 'card-head', style: { marginBottom: 0 } }, h('h2', 'Prescription'), h('a', { href: '#/medicines', class: 'small' }, 'Edit routine medicines')),
    routine.length
      ? h('div', null, h('small', { class: 'muted' }, 'Routine medicines: tap to add'), h('div', { class: 'chips', style: { marginTop: '.35rem' } }, routine.map(m => h('button', { type: 'button', class: 'chip chip-btn rx-chip', onClick: () => { f.rx.push(lineFromMedicine(m)); paintRx(); } }, '+ ' + medicineName(m)))))
      : h('p', { class: 'small muted', style: { margin: 0 } }, 'Your routine medicines will appear here as one-tap buttons. Add them once on the ', h('a', { href: '#/medicines' }, 'Medicines page'), ', or type a medicine below and keep it for next time.'),
    rxBox,
    h('div', { class: 'row' }, btn('Add a medicine', () => { f.rx.push(newRxLine()); paintRx(); setTimeout(() => rxBox.querySelector('.rx-row:last-child .rx-name input')?.focus(), 20); }, { small: true, ico: 'plus', kind: 'secondary' }),
      last && btn(`Repeat the prescription of ${fmtDate(last.date)}`, () => { f.rx.push(...last.rx.map(l => newRxLine({ ...l, id: uid() }))); paintRx(); }, { small: true, kind: 'ghost', ico: 'undo' })),
    remember,
    f.prescription !== undefined && f.prescription && field('Other prescription notes (written before this page existed)', h('textarea', { rows: 2, onInput: e => (f.prescription = e.target.value) }, f.prescription), { wide: true }),
  );
  paintRx();

  // ------------------------------------------------------------ advice
  const advice = h('textarea', { rows: 4, placeholder: 'One instruction per line', 'aria-label': 'Advice, one instruction per line', onInput: e => (f.advice = e.target.value) }, f.advice || '');
  const adviceCard = h('section', { class: 'card stack', style: { gap: '.7rem' } }, h('div', { class: 'card-head', style: { marginBottom: 0 } }, h('h2', 'Advice'), h('a', { href: '#/medicines?tab=setup', class: 'small' }, 'Edit ready-made advice')),
    advice,
    settings.rx.advicePresets.length > 0 && h('div', { class: 'chips' }, settings.rx.advicePresets.map(a => h('button', { type: 'button', class: 'chip chip-btn', onClick: () => { advice.value = (advice.value.trim() ? advice.value.replace(/\s*$/, '\n') : '') + a; f.advice = advice.value; } }, '+ ' + a))));

  // ------------------------------------------------------------ next visit
  const nextBox = h('div', { class: 'stack', style: { gap: '.8rem' } });
  function paintNext() {
    clear(nextBox);
    const booked = f.nextApptId ? store.get('appointments', f.nextApptId) : null;
    if (st.nextMode === 'booked' && booked) {
      nextBox.append(h('div', { class: 'row between' }, h('div', h('strong', 'Next visit booked'), h('div', { class: 'muted' }, `${fmtDateLong(booked.date)}, ${fmtTime12(booked.time)} · ${booked.title || 'Appointment'}`)), btn('Open the appointment', () => openApptDetail(booked.id), { small: true, kind: 'secondary', ico: 'calendar' })));
      return;
    }
    if (st.nextMode === 'booked') st.nextMode = 'none'; // the booking was deleted
    nextBox.append(h('div', { class: 'seg', role: 'group', 'aria-label': 'What happens next' }, [['book', 'Book next visit'], ['finished', 'Treatment finished'], ['none', 'Decide later']].map(([k, label]) =>
      h('button', { type: 'button', class: st.nextMode === k ? 'active' : '', onClick: () => { st.nextMode = k; if (k === 'book' && !st.next.date) st.next.date = addDays(todayStr(), 7); paintNext(); } }, label))));
    if (st.nextMode === 'finished') {
      const plan = appt?.planId ? store.get('plans', appt.planId) : null;
      const left = plan ? plan.stages.filter(s => s.status !== 'done' && s.id !== appt.stageId).length : 0;
      nextBox.append(h('p', { class: 'muted', style: { margin: 0 } }, 'This was the last session of the treatment. The prescription will say that no further visit is needed.'));
      if (left > 0) nextBox.append(h('div', { class: 'warn' }, icon('alert', 16), `The plan "${plan.title}" still has ${left} stage${left === 1 ? '' : 's'} not done.`));
    }
    if (st.nextMode !== 'book') return;
    const n = st.next;
    const slotsBox = h('div', { class: 'slots' });
    const warnBox = h('div', { class: 'warn-list' });
    const dateIn = h('input', { type: 'date', value: n.date, onInput: e => { n.date = e.target.value; refresh(); } });
    const timeIn = h('input', { type: 'time', step: 300, value: n.time, onInput: e => { n.time = e.target.value; refresh(); } });
    const durIn = h('input', { type: 'number', min: 5, step: 5, value: n.durationMin, onInput: e => { n.durationMin = Number(e.target.value); refresh(); } });
    const reason = h('input', { type: 'text', value: n.title, list: 'svc-list-visit', placeholder: 'e.g. Crown fitting', onInput: e => (n.title = e.target.value) });
    const refresh = () => {
      clear(slotsBox); clear(warnBox);
      if (!isDateStr(n.date)) return;
      const r = actions.inspectAppointment({ patientId: patient.id, date: n.date, time: n.time, durationMin: n.durationMin, doctorId: f.doctorId, status: 'scheduled' });
      for (const w of r.warnings) warnBox.append(h('div', { class: 'warn' }, icon('alert', 16), w));
      for (const c of r.conflicts) warnBox.append(h('div', { class: 'warn bad' }, icon('alert', 16), `Clashes with another booking at ${fmtTime12(c.time)}`));
      const slots = freeSlots(settings, store.list('appointments'), n.date, f.doctorId, Number(n.durationMin) || 30, { nowMin: -1 });
      for (const s of slots.slice(0, 12)) slotsBox.append(h('button', { type: 'button', class: 'slot' + (s === n.time ? ' active' : ''), onClick: () => { n.time = timeIn.value = s; refresh(); } }, fmtTime12(s)));
    };
    const quick = [['1 week', () => addDays(todayStr(), 7)], ['2 weeks', () => addDays(todayStr(), 14)], ['1 month', () => addMonths(todayStr(), 1)], ['3 months', () => addMonths(todayStr(), 3)], ['6 months', () => addMonths(todayStr(), 6)]];
    const stages = pendingStages(patient.id, appt);
    nextBox.append(...[
      h('div', { class: 'row' }, h('small', { class: 'muted' }, 'In'), quick.map(([label, fn]) => h('button', { type: 'button', class: 'chip chip-btn', onClick: () => { n.date = dateIn.value = fn(); refresh(); } }, label))),
      stages.length > 0 && h('div', { class: 'row' }, h('small', { class: 'muted' }, 'Next stage of the plan'), stages.map(s => h('button', { type: 'button', class: 'chip chip-btn', onClick: () => {
        Object.assign(n, { title: s.title, planId: s.planId, stageId: s.stageId });
        const svc = settings.services.find(x => x.name === s.title);
        if (svc) n.durationMin = svc.durationMin;
        n.date = s.targetDate || addDays(todayStr(), s.gapDays || 7);
        paintNext();
      } }, s.title))),
      h('div', { class: 'form-grid three' }, field('Date', dateIn, { required: true }), field('Time', timeIn, { required: true }), field('Minutes', durIn)),
      field('Reason', reason, { wide: true }),
      h('div', null, h('small', { class: 'muted' }, 'Free slots that day'), slotsBox),
      warnBox,
      h('datalist', { id: 'svc-list-visit' }, settings.services.map(s => h('option', { value: s.name }))),
    ].filter(Boolean));
    refresh();
  }
  const nextCard = h('section', { class: 'card stack', style: { gap: '.8rem' } }, h('div', { class: 'card-head', style: { marginBottom: 0 } }, h('h2', 'Next visit')), nextBox);
  paintNext();

  // ------------------------------------------------------------ actions
  const buttons = [];
  const busy = on => buttons.forEach(b => { b.disabled = on; });
  async function save() {
    err.textContent = '';
    let next = null;
    if (st.nextMode === 'book') {
      if (!isDateStr(st.next.date) || !st.next.time) { err.textContent = 'Choose the date and time of the next visit, or pick "Decide later".'; return null; }
      next = { ...st.next, doctorId: f.doctorId };
    }
    f.finished = st.nextMode === 'finished';
    try {
      const r = await actions.completeVisit({ visit: { ...f }, next, remember: st.remember });
      drafts.delete(key);
      return r;
    } catch (e) {
      err.textContent = e.message;
      return null;
    }
  }
  // Saves the visit and its PDF, then runs `then` with the saved visit. The buttons are off while this runs.
  const run = then => async () => {
    busy(true);
    try {
      const r = await save();
      if (!r) return;
      if (then) await then(r.visit);
      else {
        try { await makePdf(r.visit.id); toast(r.appointment ? `Saved. Next visit booked for ${fmtDate(r.appointment.date)}, ${fmtTime12(r.appointment.time)}.` : 'Saved. The prescription PDF is kept in the patient\'s documents.', { tone: 'ok' }); }
        catch (e) { toast('Saved, but the PDF could not be made: ' + e.message, { tone: 'warn', duration: 8000 }); }
      }
      if (r.visit.id !== key) go('visit/' + r.visit.id);
    } finally { busy(false); }
  };
  const mk = (label, fn, o) => { const b = btn(label, fn, o); buttons.push(b); return b; };
  const inv = appt ? invoiceForAppt(appt) : null;
  const bar = h('div', { class: 'visit-actions' },
    h('div', { class: 'row' },
      mk('Save', run(null), { kind: 'primary', ico: 'check' }),
      (() => { const b = h('button', { type: 'button', class: 'btn btn-wa', onClick: run(v => sendPrescription(v.id)) }, icon('whatsapp', 16), h('span', 'Save & send on WhatsApp')); buttons.push(b); return b; })(),
      mk('PDF', run(v => downloadPrescription(v.id)), { ico: 'download' }),
      mk('Print', run(v => printPrescription(v.id)), { ico: 'print' }),
      appt && (inv ? mk('View invoice', () => go('billing/' + inv.id), { ico: 'receipt', kind: 'ghost' }) : mk('Create invoice', () => billAppointment(appt.id), { ico: 'receipt', kind: 'ghost' })),
      f.id && mk('Delete this visit', async () => { if (await confirmDialog({ title: 'Delete this visit?', message: 'The notes, the prescription and its saved PDF are removed. The appointment itself stays.', confirmLabel: 'Delete', danger: true })) { await actions.deleteVisit(f.id); drafts.delete(key); toast('Visit deleted'); go(appt ? 'appointments' : 'patients/' + patient.id); } }, { kind: 'ghost', ico: 'trash' })),
    err);

  root.append(h('div', { class: 'stack visit-page' }, header, observation, prescription, adviceCard, nextCard, bar, medList, patList, timeList));
}
