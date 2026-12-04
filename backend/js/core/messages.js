// Pure message logic: fill templates, decide who needs a WhatsApp message today, build wa.me links.
//
// Messages are sent by tapping a button that opens WhatsApp with the text pre-filled
// (click-to-chat). Fully automatic sending needs the WhatsApp Business API and a server,
// which this local-first app deliberately does not have.
import {
  fmtDate, fmtDateLong, fmtTime12, weekdayName, normalizePhone, waLink, renderTemplate,
  monthsBetween, addDays, diffDays, fmtINR, firstName, timeToMin, isIndianMobile,
} from './util.js';
import { ledgerIndex, paidIndex, dueFromIndex } from './billing.js';

export const KIND_LABELS = {
  confirmation: 'Confirm booking',
  reminder: 'Reminder',
  sameday: 'Today',
  postvisit: 'After visit',
  recall: 'Recall',
  due: 'Payment',
};
const PRIORITY = { sameday: 0, reminder: 1, confirmation: 2, due: 3, postvisit: 4, recall: 5 };

export const canMessage = p => !!p && !p.erased && !p.archived && !p.doNotMessage && !!normalizePhone(p.phone);
export const phoneFor = p => normalizePhone(p?.phone);

// ---- how patients can pay (UPI ID / payment link from Settings > Billing)
const rupees = paise => (Math.round(paise) / 100).toFixed(2);

// A https payment link built from the clinic's template. Only https is accepted, so a typo or a
// pasted "javascript:" can never end up in a message. Values are URL-encoded.
export function payLinkFor(billing, { amount, invoiceNo } = {}) {
  const tpl = String(billing?.payLink || '').trim();
  if (!/^https:\/\//i.test(tpl)) return '';
  const enc = encodeURIComponent;
  return tpl
    .replace(/\{amount\}/g, amount > 0 ? rupees(amount) : '')
    .replace(/\{invoice\}/g, enc(invoiceNo || ''))
    .replace(/\{upi\}/g, enc(billing.upiId || ''))
    .replace(/\{name\}/g, enc(billing.payeeName || ''));
}

// Lines a patient needs to pay, or '' when the clinic has not set any payment details yet.
export function payInfoText(settings, { amount, invoiceNo } = {}) {
  const b = settings.billing || {};
  const link = payLinkFor(b, { amount, invoiceNo });
  const upi = String(b.upiId || '').trim();
  if (!link && !upi) return '';
  return ['You can pay with any UPI app (Google Pay, PhonePe, Paytm, BHIM):', link && `Pay here: ${link}`, upi && `UPI ID: ${upi}`].filter(Boolean).join('\n');
}

// Tidy the gaps left when an optional {placeholder} is empty.
export const tidyMessage = text => String(text ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export function templateVars({ patient, appt, settings, extra = {} }) {
  const c = settings.clinic;
  const doctor = appt ? settings.doctors.find(d => d.id === appt.doctorId)?.name || '' : settings.doctors[0]?.name || '';
  return {
    patientName: patient?.name || '',
    firstName: firstName(patient?.name),
    clinicName: c.name,
    clinicPhone: c.phone,
    address: c.address,
    mapsLink: c.mapsLink,
    reviewLink: c.reviewLink,
    website: c.website,
    doctor,
    date: appt ? fmtDate(appt.date) : '',
    dateLong: appt ? fmtDateLong(appt.date) : '',
    weekday: appt ? weekdayName(appt.date) : '',
    time: appt ? fmtTime12(appt.time) : '',
    service: appt?.title || '',
    balance: extra.balance != null ? fmtINR(extra.balance) : '',
    months: extra.months != null ? String(extra.months) : '',
    invoiceNo: extra.invoiceNo || '',
    upiId: settings.billing?.upiId || '',
    payLink: payLinkFor(settings.billing, { amount: extra.balance, invoiceNo: extra.invoiceNo }),
    payInfo: payInfoText(settings, { amount: extra.balance, invoiceNo: extra.invoiceNo }),
    ...extra.vars,
  };
}

export function messageText(kind, ctx) {
  const tpl = ctx.settings.templates[kind]?.text ?? '';
  return tidyMessage(renderTemplate(tpl, templateVars(ctx)));
}

// For manual sends (review request, after-care, free text) from a patient's profile.
export function compose(kind, ctx) {
  const text = messageText(kind, ctx);
  return { text, url: waLink(phoneFor(ctx.patient), text) };
}

// Latest local send-date per `${kind}:${refId}` from the log.
function lastSentMap(messages) {
  const m = new Map();
  for (const x of messages) {
    const k = `${x.kind}:${x.refId}`;
    if (!m.has(k) || x.sentDate > m.get(k)) m.set(k, x.sentDate);
  }
  return m;
}

/**
 * What should be sent right now?
 * @param now { date: 'YYYY-MM-DD', min: minutes since midnight }
 * @returns { items, skipped } - skipped lists upcoming appointments whose patient can't be messaged
 */
export function buildQueue({ patients, appointments, invoices, payments, messages, settings, now }) {
  const r = settings.reminders;
  const byId = new Map(patients.map(p => [p.id, p]));
  const sent = lastSentMap(messages);
  const items = [];
  const skipped = [];

  const push = (kind, p, refId, extra) => {
    const appt = extra.appt;
    const text = messageText(kind, { patient: p, appt, settings, extra: extra.extra });
    items.push({
      key: `${kind}:${refId}`,
      kind,
      label: KIND_LABELS[kind],
      refId,
      patientId: p.id,
      patientName: p.name,
      phone: phoneFor(p),
      apptId: appt?.id,
      amount: extra.extra?.balance ?? 0, // paise, payment reminders only
      date: appt?.date,
      time: appt?.time,
      sortKey: [PRIORITY[kind], appt?.date || '', appt?.time || ''].join('|'),
      text,
      url: waLink(phoneFor(p), text),
      whatsappWarning: !isIndianMobile(phoneFor(p)) && /^91/.test(phoneFor(p) || ''),
      note: extra.note || '',
    });
  };

  for (const a of appointments) {
    const p = byId.get(a.patientId);
    if (!p) continue;
    const upcoming = (a.status === 'scheduled' || a.status === 'confirmed') && a.date >= now.date;
    const recentDone = a.status === 'completed' && r.postVisit && diffDays(a.date, now.date) >= 0 && diffDays(a.date, now.date) <= 2;
    if (!upcoming && !recentDone) continue;
    if (!canMessage(p)) {
      if (upcoming) skipped.push({ patientId: p.id, patientName: p.name, apptId: a.id, reason: p.doNotMessage ? 'Opted out of messages' : 'No valid phone number' });
      continue;
    }
    if (upcoming) {
      if (r.confirmationOnBooking && !sent.has(`confirmation:${a.id}`)) push('confirmation', p, a.id, { appt: a });
      if (r.reminderDaysBefore > 0 && now.date < a.date && now.date >= addDays(a.date, -r.reminderDaysBefore) && !sent.has(`reminder:${a.id}`)) {
        push('reminder', p, a.id, { appt: a });
      }
      if (r.sameDay && a.date === now.date && timeToMin(a.time) > now.min && !sent.has(`sameday:${a.id}`)) push('sameday', p, a.id, { appt: a });
    } else if (recentDone && !sent.has(`postvisit:${a.id}`)) {
      push('postvisit', p, a.id, { appt: a });
    }
  }

  // Check-up recalls: last completed visit is old enough and nothing is booked.
  if (r.recallMonths > 0) {
    const lastDone = new Map();
    const future = new Set();
    for (const a of appointments) {
      if (a.status === 'completed' && (!lastDone.has(a.patientId) || a.date > lastDone.get(a.patientId))) lastDone.set(a.patientId, a.date);
      if ((a.status === 'scheduled' || a.status === 'confirmed') && a.date >= now.date) future.add(a.patientId);
    }
    for (const p of patients) {
      if (!canMessage(p) || future.has(p.id) || !lastDone.has(p.id)) continue;
      const months = monthsBetween(lastDone.get(p.id), now.date);
      if (months < r.recallMonths) continue;
      const last = sent.get(`recall:${p.id}`);
      if (last && diffDays(last, now.date) < r.recallCooldownDays) continue;
      push('recall', p, p.id, { extra: { months }, note: `Last visit ${fmtDate(lastDone.get(p.id))}` });
    }
  }

  // Payment reminders: balance outstanding and the oldest open invoice is old enough.
  if (r.dueAfterDays >= 0) {
    // balances and open invoices for everyone in one pass each, not a scan of every invoice and payment per patient
    const ledgers = ledgerIndex(invoices, payments);
    const paid = paidIndex(payments);
    const openBy = new Map();
    for (const i of invoices) if (dueFromIndex(i, paid) > 0) (openBy.get(i.patientId) || openBy.set(i.patientId, []).get(i.patientId)).push(i);
    for (const p of patients) {
      if (!canMessage(p)) continue;
      const due = Math.max(0, ledgers.get(p.id)?.balance || 0);
      if (due <= 0) continue;
      const open = (openBy.get(p.id) || []).sort((a, b) => a.date.localeCompare(b.date));
      if (!open.length || diffDays(open[0].date, now.date) < r.dueAfterDays) continue;
      const last = sent.get(`due:${p.id}`);
      if (last && diffDays(last, now.date) < r.dueCooldownDays) continue;
      push('due', p, p.id, { extra: { balance: due, invoiceNo: open[0].number }, note: `Oldest invoice ${open[0].number}` });
    }
  }

  items.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || a.patientName.localeCompare(b.patientName));
  return { items, skipped };
}

// channel 'skipped' records a message the front desk chose not to send, so it stops reappearing in the queue.
export function makeLog(item, { date, uid, text, channel = 'whatsapp' }) {
  return {
    id: uid,
    kind: item.kind,
    refId: item.refId,
    patientId: item.patientId,
    text: text ?? item.text,
    channel,
    sentAt: new Date().toISOString(),
    sentDate: date,
  };
}
