// Domain operations: validation + business rules on top of the store.
// Views call these instead of writing to the store directly.
import { store } from './store.js';
import { uid, todayStr, normalizePhone, timeToMin, isDateStr } from './util.js';
import { findConflicts, checkHours, apptRange, overlaps } from './schedule.js';
import { invoiceDue, paidFor, numberKey, formatNumber, findDuplicateNumbers, applyAdvance } from './billing.js';
import { makeLog } from './messages.js';
import { APPT_STATUSES, PAYMENT_MODES } from './defaults.js';
import { deleteDocumentsOfPatient, deleteDocument, addDocument } from './docs.js';
import { cleanRx, newMedicines, rxFileName } from './rx.js';

export class ValidationError extends Error {}
const fail = msg => {
  throw new ValidationError(msg);
};

// =============================================================== patients
export function findPatientsByPhone(phone, excludeId) {
  const n = normalizePhone(phone);
  if (!n) return [];
  return store.list('patients').filter(p => p.id !== excludeId && !p.erased && normalizePhone(p.phone) === n);
}

export async function savePatient(input) {
  const rec = { ...input, name: String(input.name || '').trim(), phone: String(input.phone || '').trim() };
  if (!rec.name) fail('Name is required.');
  if (rec.phone && !normalizePhone(rec.phone)) fail('The phone number looks invalid. Use a 10-digit mobile number, or include the country code.');
  if (rec.altPhone && !normalizePhone(rec.altPhone)) fail('The alternate phone number looks invalid.');
  if (rec.dob && !isDateStr(rec.dob)) fail('Date of birth is not a valid date.');
  if (rec.dob && rec.dob > todayStr()) fail('Date of birth is in the future.');
  return store.save('patients', rec);
}

export const archivePatient = (id, archived = true) => store.save('patients', { ...store.get('patients', id), archived });

// Right-to-erasure: strips personal data but keeps the row so invoices and payments still add up.
export async function erasePatient(id) {
  const p = store.get('patients', id);
  if (!p) return;
  await store.save('patients', {
    id, createdAt: p.createdAt, name: 'Erased patient', erased: true, archived: true, doNotMessage: true,
    phone: '', altPhone: '', email: '', address: '', area: '', dob: '', gender: '', notes: '', referral: '', tags: [],
    medical: { flags: [], allergies: '', medications: '', notes: '' },
  });
  for (const v of store.list('visits').filter(x => x.patientId === id)) await store.remove('visits', v.id);
  for (const m of store.list('messages').filter(x => x.patientId === id)) await store.remove('messages', m.id);
  for (const a of store.list('appointments').filter(x => x.patientId === id)) await store.save('appointments', { ...a, notes: '' });
  await deleteDocumentsOfPatient(id); // screenshots and papers carry the patient's name and number
}

// =============================================================== appointments
export function inspectAppointment(a) {
  const settings = store.settings;
  const errors = [];
  const warnings = [];
  let conflicts = [];
  if (!a.patientId) errors.push('Choose a patient.');
  if (!isDateStr(a.date)) errors.push('Choose a valid date.');
  if (Number.isNaN(timeToMin(a.time))) errors.push('Choose a valid time.');
  if (!(Number(a.durationMin) >= 5)) errors.push('Duration must be at least 5 minutes.');
  if (!a.doctorId) errors.push('Choose a doctor.');
  if (!errors.length) {
    const hours = checkHours(settings, a.date, a.time, Number(a.durationMin));
    if (!hours.ok) warnings.push(hours.reason + '.');
    if (APPT_STATUSES[a.status || 'scheduled']?.active) {
      const all = store.list('appointments');
      conflicts = findConflicts(all, { ...a, durationMin: Number(a.durationMin) }, { ignoreId: a.id });
      const range = apptRange({ ...a, durationMin: Number(a.durationMin) });
      const sameDay = all.filter(x => x.id !== a.id && x.patientId === a.patientId && x.date === a.date && APPT_STATUSES[x.status]?.active && x.doctorId !== a.doctorId);
      if (sameDay.some(x => overlaps(apptRange(x), range))) warnings.push('This patient already has an overlapping appointment with another doctor.');
      if ((a.status || 'scheduled') === 'scheduled' && a.date < todayStr()) warnings.push('This date is in the past.');
    }
  }
  return { errors, warnings, conflicts };
}

export async function saveAppointment(input) {
  const a = { status: 'scheduled', ...input, durationMin: Number(input.durationMin) || 30 };
  const { errors } = inspectAppointment(a);
  if (errors.length) fail(errors[0]);
  const saved = await store.save('appointments', a);
  await syncStage(saved);
  return saved;
}

export async function setAppointmentStatus(id, status) {
  const a = store.get('appointments', id);
  if (!a || !APPT_STATUSES[status]) return null;
  const saved = await store.save('appointments', { ...a, status, arrivedAt: status === 'arrived' ? new Date().toISOString() : a.arrivedAt });
  await syncStage(saved);
  return saved;
}

export async function deleteAppointment(id) {
  const a = store.get('appointments', id);
  if (!a) return;
  await store.remove('appointments', id);
  await syncStage({ ...a, status: 'cancelled' });
}

// =============================================================== treatment plans
export const newStage = (o = {}) => ({ id: uid(), title: '', teeth: '', cost: 0, gapDays: 0, targetDate: '', status: 'pending', apptId: null, doneDate: null, notes: '', ...o });

export function planProgress(plan) {
  const total = plan.stages.length;
  const done = plan.stages.filter(s => s.status === 'done').length;
  const cost = plan.stages.reduce((a, s) => a + (s.cost || 0), 0);
  const doneCost = plan.stages.filter(s => s.status === 'done').reduce((a, s) => a + (s.cost || 0), 0);
  return { total, done, pct: total ? Math.round((done / total) * 100) : 0, cost, doneCost };
}

function derivePlanStatus(plan) {
  if (plan.status === 'cancelled') return 'cancelled';
  const { total, done } = planProgress(plan);
  if (total && done === total) return 'completed';
  if (plan.stages.some(s => s.status === 'done' || s.status === 'scheduled')) return 'in-progress';
  return plan.status === 'completed' || plan.status === 'in-progress' ? 'accepted' : plan.status;
}

export async function savePlan(input) {
  const plan = structuredClone(input);
  if (!plan.patientId) fail('Choose a patient.');
  if (!String(plan.title || '').trim()) fail('Give the plan a title.');
  plan.stages = (plan.stages || []).filter(s => String(s.title || '').trim());
  if (!plan.stages.length) fail('Add at least one stage.');
  for (const s of plan.stages) {
    s.id ||= uid();
    s.cost = Math.max(0, Math.round(s.cost || 0));
    s.status ||= 'pending';
    if (s.targetDate && !isDateStr(s.targetDate)) fail(`"${s.title}" has an invalid target date.`);
  }
  plan.status ||= 'proposed';
  plan.status = derivePlanStatus(plan);
  return store.save('plans', plan);
}

async function syncStage(appt) {
  if (!appt.planId || !appt.stageId) return;
  const plan = store.get('plans', appt.planId);
  if (!plan) return;
  const next = structuredClone(plan);
  const st = next.stages.find(s => s.id === appt.stageId);
  if (!st) return;
  if (appt.status === 'completed') {
    st.status = 'done';
    st.apptId = appt.id;
    st.doneDate = appt.date;
  } else if (!APPT_STATUSES[appt.status]?.active) {
    if (st.apptId === appt.id) Object.assign(st, { status: 'pending', apptId: null, doneDate: null });
  } else if (st.apptId === appt.id || st.status !== 'done') {
    Object.assign(st, { status: 'scheduled', apptId: appt.id, doneDate: null });
  }
  next.status = derivePlanStatus(next);
  if (JSON.stringify(next) !== JSON.stringify(plan)) await store.save('plans', next);
}

export async function scheduleStage(planId, stageId, { date, time, doctorId, durationMin }) {
  const plan = store.get('plans', planId);
  const stage = plan?.stages.find(s => s.id === stageId);
  if (!stage) fail('That plan stage no longer exists.');
  const svc = store.settings.services.find(s => s.name === stage.title);
  return saveAppointment({
    patientId: plan.patientId, date, time, doctorId, durationMin: durationMin || svc?.durationMin || 30,
    title: stage.title, planId, stageId, notes: stage.teeth ? `Teeth/area: ${stage.teeth}` : '',
  });
}

export async function setStageStatus(planId, stageId, status) {
  const plan = store.get('plans', planId);
  if (!plan) return;
  const next = structuredClone(plan);
  const st = next.stages.find(s => s.id === stageId);
  if (!st) return;
  st.status = status;
  if (status === 'done') st.doneDate = st.doneDate || todayStr();
  else st.doneDate = null;
  if (status === 'pending') st.apptId = null;
  next.status = derivePlanStatus(next);
  return store.save('plans', next);
}

export async function deletePlan(id) {
  for (const a of store.list('appointments').filter(x => x.planId === id)) await store.save('appointments', { ...a, planId: null, stageId: null });
  await store.remove('plans', id);
}

// =============================================================== clinical notes
// A visit is the doctor's record of one sitting: observation, treatment, the prescription (medicine lines), advice and
// what happens next. It may belong to an appointment (apptId) or stand alone.
function checkedVisit(input) {
  if (!input.patientId) fail('Choose a patient.');
  if (!isDateStr(input.date)) fail('Choose a valid date.');
  const { lines, error } = cleanRx(input.rx);
  if (error) fail(error);
  return { ...input, rx: lines };
}

export async function saveVisit(input) {
  return store.save('visits', checkedVisit(input));
}

// Finishes a visit from the visit page. In one go: checks everything, books the next visit when `next` is given
// ({ date, time, durationMin, doctorId, title, planId, stageId }), saves the visit and, when asked, adds medicines that are
// new to the clinic's routine list. Nothing is booked if the visit itself is not valid.
export async function completeVisit({ visit, next = null, remember = false }) {
  const rec = checkedVisit(visit);
  let appointment = null;
  if (next?.date) {
    appointment = await saveAppointment({
      patientId: rec.patientId, date: next.date, time: next.time, doctorId: next.doctorId || rec.doctorId,
      durationMin: next.durationMin || 30, title: next.title || 'Follow-up', planId: next.planId || null, stageId: next.stageId || null, notes: '',
    });
    rec.nextApptId = appointment.id;
    rec.finished = false;
  }
  const saved = await store.save('visits', rec);
  let added = 0;
  if (remember) {
    const fresh = newMedicines(store.settings.rx.medicines, saved.rx);
    if (fresh.length) { await store.updateSettings(s => { s.rx.medicines = [...s.rx.medicines, ...fresh]; }); added = fresh.length; }
  }
  return { visit: saved, appointment, added };
}

// The saved copy of a prescription PDF lives in Documents (category "Prescription") and is replaced when the visit is
// saved again, so there is one current PDF per visit.
export async function savePrescriptionPdf(visitId, bytes, patientName) {
  const visit = store.get('visits', visitId);
  if (!visit) fail('Save the visit first.');
  const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const name = rxFileName(patientName, visit.date);
  const existing = visit.rxDocId ? store.get('documents', visit.rxDocId) : null;
  if (existing) {
    await store.putDocFile(existing.id, 'application/pdf', data);
    return store.save('documents', { ...existing, size: data.byteLength, fileName: name, date: visit.date, patientId: visit.patientId });
  }
  const doc = await addDocument({ title: `Prescription ${visit.date}`, category: 'prescription', date: visit.date, patientId: visit.patientId }, { data, mime: 'application/pdf', size: data.byteLength, name });
  await store.save('visits', { ...store.get('visits', visitId), rxDocId: doc.id });
  return doc;
}

export async function deleteVisit(id) {
  const v = store.get('visits', id);
  if (!v) return;
  if (v.rxDocId && store.get('documents', v.rxDocId)) await deleteDocument(v.rxDocId);
  await store.remove('visits', id);
}

// =============================================================== billing
export const servicePrice = name => store.settings.services.find(s => s.name === name)?.price || 0;

export function draftInvoiceFromAppointment(apptId) {
  const a = store.get('appointments', apptId);
  const title = a.title || 'Consultation';
  return {
    patientId: a.patientId, date: a.date, discount: 0, taxPct: store.settings.billing.taxPct || 0, notes: '',
    items: [{ id: uid(), desc: title, qty: 1, rate: servicePrice(title), discount: 0 }],
    source: { apptId: a.id, planId: a.planId || null, stageId: a.stageId || null },
  };
}

export function draftInvoiceFromStage(planId, stageId) {
  const plan = store.get('plans', planId);
  const s = plan.stages.find(x => x.id === stageId);
  return {
    patientId: plan.patientId, date: todayStr(), discount: 0, taxPct: store.settings.billing.taxPct || 0, notes: '',
    items: [{ id: uid(), desc: s.title + (s.teeth ? ` (${s.teeth})` : ''), qty: 1, rate: s.cost || servicePrice(s.title), discount: 0 }],
    source: { planId, stageId, apptId: s.apptId || null },
  };
}

function cleanItems(items) {
  const out = [];
  for (const it of items || []) {
    const desc = String(it.desc || '').trim();
    const rate = Math.round(it.rate || 0);
    if (!desc && !rate) continue;
    if (!desc) fail('Every invoice line needs a description.');
    if (!(Number(it.qty) > 0)) fail(`Quantity for "${desc}" must be more than zero.`);
    if (rate < 0 || (it.discount || 0) < 0) fail('Amounts cannot be negative.');
    out.push({ id: it.id || uid(), desc, qty: Number(it.qty), rate, discount: Math.round(it.discount || 0) });
  }
  return out;
}

// The next invoice / receipt number. When the clinic cloud is connected it hands out the number, so two desks cannot
// issue the same one; offline the local counter is used.
async function issueNumber(prefix, date) {
  const n = await store.nextCounter(numberKey(prefix, date));
  return formatNumber(prefix, date, n);
}

// After two desks worked offline at once, give the later of two records that share a number a new one.
// Returns how many records were renumbered. Every change is written to the audit log by store.save.
export async function renumberDuplicates() {
  const dups = findDuplicateNumbers(store.list('invoices'), store.list('payments'));
  for (const { store: name, record, number } of dups) {
    const isInvoice = name === 'invoices';
    const prefix = isInvoice ? store.settings.billing.invoicePrefix : store.settings.billing.receiptPrefix;
    const fresh = await issueNumber(prefix, record.date);
    await store.save(name, isInvoice ? { ...record, number: fresh } : { ...record, receiptNo: fresh }, { label: `renumbered ${number} -> ${fresh}` });
  }
  return dups.length;
}

export async function saveInvoice(input) {
  const inv = structuredClone(input);
  if (!inv.patientId) fail('Choose a patient.');
  if (!isDateStr(inv.date)) fail('Choose a valid invoice date.');
  inv.items = cleanItems(inv.items);
  if (!inv.items.length) fail('Add at least one item.');
  inv.discount = Math.max(0, Math.round(inv.discount || 0));
  inv.taxPct = Math.max(0, Number(inv.taxPct) || 0);
  const existing = inv.id ? store.get('invoices', inv.id) : null;
  if (existing?.voided) fail('A voided invoice cannot be edited.');
  if (!existing) {
    inv.number = await issueNumber(store.settings.billing.invoicePrefix, inv.date);
  }
  return store.save('invoices', inv, { label: inv.number });
}

export async function voidInvoice(id, reason) {
  const inv = store.get('invoices', id);
  if (!String(reason || '').trim()) fail('Please give a reason for voiding the invoice.');
  if (paidFor(id, store.list('payments')) !== 0) fail('This invoice has payments. Void or reallocate those payments first.');
  return store.save('invoices', { ...inv, voided: true, voidReason: reason.trim(), voidedAt: new Date().toISOString() }, { label: inv.number });
}

// Records a payment (or refund). If it exceeds what the invoice still owes, the extra is held as an
// advance on the patient's account under the same receipt number.
export async function recordPayment(input) {
  const kind = input.kind === 'refund' ? 'refund' : 'payment';
  const amount = Math.round(input.amount || 0);
  if (!input.patientId) fail('Choose a patient.');
  if (!(amount > 0)) fail('Enter an amount greater than zero.');
  if (!isDateStr(input.date)) fail('Choose a valid date.');
  if (!PAYMENT_MODES.includes(input.mode)) fail('Choose how it was paid.');
  const payments = store.list('payments');
  let invoiceId = input.invoiceId || null;
  let extra = 0;
  if (invoiceId) {
    const inv = store.get('invoices', invoiceId);
    if (!inv || inv.voided) fail('That invoice is not available.');
    if (inv.patientId !== input.patientId) fail('That invoice belongs to a different patient.');
    if (kind === 'payment') {
      const due = invoiceDue(inv, payments);
      if (amount > due) extra = amount - due;
    } else if (amount > paidFor(invoiceId, payments)) fail('A refund cannot exceed what was paid on the invoice.');
  }
  const date = input.date;
  const number = await issueNumber(store.settings.billing.receiptPrefix, date);
  const base = { patientId: input.patientId, date, mode: input.mode, ref: String(input.ref || '').trim(), note: String(input.note || '').trim(), kind, receiptNo: number, voided: false };
  const first = await store.save('payments', { ...base, invoiceId, amount: amount - extra }, { label: number });
  const saved = [first];
  if (extra > 0) saved.push(await store.save('payments', { ...base, invoiceId: null, amount: extra, note: (base.note ? base.note + ' - ' : '') + 'advance' }, { label: number }));
  return { receiptNo: number, records: saved, advance: extra };
}

export async function voidPayment(id, reason) {
  const p = store.get('payments', id);
  if (!String(reason || '').trim()) fail('Please give a reason.');
  return store.save('payments', { ...p, voided: true, voidReason: reason.trim(), voidedAt: new Date().toISOString() }, { label: p.receiptNo });
}

export async function allocateAdvance(paymentId, invoiceId) {
  const p = store.get('payments', paymentId);
  const inv = store.get('invoices', invoiceId);
  if (!p || !inv || inv.voided) fail('Payment or invoice not available.');
  if (p.patientId !== inv.patientId) fail('That invoice belongs to a different patient.');
  const { updated, created } = applyAdvance(p, invoiceId, invoiceDue(inv, store.list('payments')), uid());
  for (const r of [...updated, ...created]) await store.save('payments', r, { label: r.receiptNo });
}

export async function saveExpense(input) {
  const amount = Math.round(input.amount || 0);
  if (!isDateStr(input.date)) fail('Choose a valid date.');
  if (!(amount > 0)) fail('Enter an amount greater than zero.');
  if (!String(input.category || '').trim()) fail('Choose a category.');
  if (!PAYMENT_MODES.includes(input.mode)) fail('Choose how it was paid.');
  return store.save('expenses', { ...input, amount, vendor: String(input.vendor || '').trim(), note: String(input.note || '').trim() }, { label: input.category });
}

export async function voidExpense(id, reason) {
  const e = store.get('expenses', id);
  if (!String(reason || '').trim()) fail('Please give a reason.');
  return store.save('expenses', { ...e, voided: true, voidReason: reason.trim() }, { label: e.category });
}

// =============================================================== messages
export const logSent = (item, text) => store.save('messages', makeLog(item, { date: todayStr(), uid: uid(), text }));
export const logSkipped = item => store.save('messages', makeLog(item, { date: todayStr(), uid: uid(), text: item.text, channel: 'skipped' }));
export const unlogSent = id => store.remove('messages', id);
