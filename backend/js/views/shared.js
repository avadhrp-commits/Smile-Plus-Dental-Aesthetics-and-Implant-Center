// Small view components used on several screens.
import { h, icon, statusBadge, btn, waButton, toast, avatar, modal } from '../core/ui.js';
import { copyImageToClipboard } from '../core/files.js';
import { store, patientName } from '../core/store.js';
import * as actions from '../core/actions.js';
import { fmtTime12, fmtDate, fmtINR } from '../core/util.js';
import { APPT_STATUSES } from '../core/defaults.js';
import { go } from '../core/nav.js';

export const money = p => fmtINR(p);
export const doctorOf = id => store.settings.doctors.find(d => d.id === id);
export const activeDoctors = () => store.settings.doctors.filter(d => d.active !== false);

export const patientLink = (id, text) =>
  h('a', { class: 'plink', href: '#/patients/' + id, onClick: e => e.stopPropagation() }, text || patientName(id));

export const invoiceForAppt = a => store.list('invoices').find(i => !i.voided && i.source?.apptId === a.id);

// Logs a WhatsApp send (the click itself opens WhatsApp) and offers undo.
export async function markSent(item, text) {
  const rec = await actions.logSent(item, text);
  toast('Marked as sent', { tone: 'ok', action: { label: 'Undo', onClick: () => actions.unlogSent(rec.id) } });
}
export const queueButton = (item, { small = true, label = 'Send' } = {}) => waButton(label, item.url, () => markSent(item), { small });

// ---- the clinic's UPI QR (uploaded in Settings > Billing)
// WhatsApp links cannot carry a picture, so the front desk copies the QR and pastes it into the chat.
export function showQr({ amount } = {}) {
  const b = store.settings.billing;
  if (!b.upiQr) return toast('Add your UPI QR in Settings > Billing first.', { tone: 'warn' });
  return modal({
    title: 'Scan to pay', size: 'sm',
    body: h('div', { class: 'qr-show' }, h('img', { src: b.upiQr, alt: 'UPI QR code' }),
      amount > 0 && h('strong', { style: { fontSize: '1.4rem' } }, fmtINR(amount)),
      b.payeeName && h('div', b.payeeName), b.upiId && h('div', { class: 'muted' }, 'UPI ID: ' + b.upiId),
      h('small', { class: 'muted' }, 'Works with Google Pay, PhonePe, Paytm, BHIM and any other UPI app.')),
  });
}
export function qrTools({ amount, small = true } = {}) {
  const b = store.settings.billing;
  if (!b.upiQr) return [];
  return [
    btn('Copy QR', async () => {
      try { await copyImageToClipboard(b.upiQr); toast('QR copied. Paste it into the WhatsApp chat with Ctrl + V.', { tone: 'ok', duration: 7000 }); } catch (e) { toast(e.message || 'Could not copy the QR.', { tone: 'warn', duration: 7000 }); }
    }, { small, kind: 'ghost', ico: 'qr', title: 'Copy the QR picture, then paste it into the WhatsApp chat' }),
    btn('Show QR', () => showQr({ amount }), { small, kind: 'ghost', ico: 'eye', title: 'Show the QR on screen for the patient to scan' }),
  ];
}

export async function billAppointment(apptId) {
  const { openInvoiceForm } = await import('./billing.js');
  openInvoiceForm(actions.draftInvoiceFromAppointment(apptId));
}

// The next obvious step for an appointment, as small buttons.
// Only three statuses are set by hand: Confirmed, Completed, Cancelled. Completing opens the visit page (observation,
// prescription, advice, next visit). Older records may still be "arrived" / "in chair": they can be completed too.
export function statusActions(a, { small = true } = {}) {
  const b = (label, fn, kind = 'secondary', ico) => btn(label, e => { e?.stopPropagation?.(); fn(); }, { kind, small, ico });
  const complete = async () => { await actions.setAppointmentStatus(a.id, 'completed'); go('visit/' + a.id); };
  switch (a.status) {
    case 'scheduled': return [b('Confirm', () => actions.setAppointmentStatus(a.id, 'confirmed'), 'secondary', 'check'), b('Complete', complete, 'primary', 'check')];
    case 'confirmed':
    case 'arrived':
    case 'in-progress': return [b('Complete', complete, 'primary', 'check')];
    case 'completed': {
      const inv = invoiceForAppt(a);
      const visit = store.list('visits').find(v => v.apptId === a.id);
      return [
        b(visit ? 'Visit' : 'Notes', () => go('visit/' + a.id), 'ghost', 'pill'),
        inv ? b('Invoice', () => go('billing/' + inv.id), 'ghost', 'receipt') : b('Bill', () => billAppointment(a.id), 'primary', 'receipt'),
      ];
    }
    default: return [];
  }
}

export function apptRow(a, { showDate = false, onOpen, actions: withActions = true } = {}) {
  const p = store.get('patients', a.patientId);
  const doc = doctorOf(a.doctorId);
  const row = h('div', { class: 'list-item' + (onOpen ? ' clickable' : ''), onClick: () => onOpen?.(a) },
    h('div', { class: 'time-col' }, showDate ? fmtDate(a.date) : fmtTime12(a.time), showDate && h('div', { class: 'small muted' }, fmtTime12(a.time))),
    avatar(p?.name || '?', 34),
    h('div', { class: 'body' },
      h('span', { class: 'title' }, patientLink(a.patientId)),
      h('small', [a.title || 'Appointment', ' · ', a.durationMin + ' min', doc && store.settings.doctors.length > 1 ? ` · ${doc.name}` : '']),
    ),
    statusBadge(a.status),
    withActions && h('div', { class: 'row' }, statusActions(a)),
  );
  return row;
}

export const isOpenStatus = s => APPT_STATUSES[s]?.active && s !== 'completed';

export function section(title, { right, subtitle } = {}, ...children) {
  return h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('div', h('h2', title), subtitle && h('small', { class: 'muted' }, subtitle)), right), ...children);
}

export const iconText = (name, text) => h('span', { class: 'row', style: { gap: '.35rem' } }, icon(name, 15), text);
