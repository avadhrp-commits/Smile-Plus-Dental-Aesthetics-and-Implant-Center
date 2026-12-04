// Making, saving, sending and printing a visit's prescription PDF. Used by the visit page, the patient's notes and the
// Medicines > Prescriptions list, so every one of them behaves the same.
import { h, toast, download, printNode } from '../core/ui.js';
import { store } from '../core/store.js';
import * as actions from '../core/actions.js';
import { waLink, normalizePhone } from '../core/util.js';
import { messageText } from '../core/messages.js';
import { buildRxData, nextVisitSentence } from '../core/rx.js';
import { renderRxPdf, canShareFile, shareFile, pagesToImages } from '../core/rxpdf.js';
import { markSent } from './shared.js';

const cache = new Map(); // visitId -> { sig, out }: a second tap (the share sheet needs a fresh tap) reuses the finished PDF

// The next visit that is booked for this visit, if it is still on.
export function nextOf(visit) {
  const a = visit.nextApptId ? store.get('appointments', visit.nextApptId) : null;
  return a && a.status !== 'cancelled' && a.status !== 'no-show' ? { date: a.date, time: a.time } : null;
}

// Renders the PDF (reusing the last one while nothing printed on it changed) and keeps the saved copy in Documents current.
export async function makePdf(visitId, { save = true } = {}) {
  const visit = store.get('visits', visitId);
  if (!visit) throw new Error('Save the visit first.');
  const patient = store.get('patients', visit.patientId);
  const next = nextOf(visit);
  const sig = JSON.stringify(buildRxData({ visit, patient, settings: store.settings, next }));
  let hit = cache.get(visitId);
  if (!hit || hit.sig !== sig) {
    hit = { sig, out: await renderRxPdf({ visit, patient, settings: store.settings, next }), saved: false };
    cache.set(visitId, hit);
  }
  if (save && !hit.saved) {
    await actions.savePrescriptionPdf(visitId, hit.out.bytes, patient?.name);
    hit.saved = true;
  }
  return hit.out;
}

const fail = e => toast('The prescription PDF could not be made: ' + (e?.message || e), { tone: 'bad', duration: 8000 });

export async function downloadPrescription(visitId) {
  try {
    const out = await makePdf(visitId);
    download(out.name, out.bytes, 'application/pdf');
    toast('PDF saved to your Downloads and kept in the patient\'s documents.', { tone: 'ok' });
  } catch (e) { fail(e); }
}

export async function printPrescription(visitId) {
  try {
    const out = await makePdf(visitId);
    const imgs = pagesToImages(out.pages, h);
    await Promise.all(imgs.map(i => i.decode().catch(() => {})));
    printNode(h('div', { class: 'rx-print' }, imgs), out.name.replace(/\.pdf$/, ''));
    setTimeout(() => imgs.forEach(i => URL.revokeObjectURL(i.src)), 120000);
  } catch (e) { fail(e); }
}

// One click: on a phone or tablet the PDF goes straight into WhatsApp through the share sheet. A computer cannot hand a file
// to WhatsApp (the chat link carries text only), so there the PDF is saved and the patient's chat opens with the message
// ready: the PDF is added with the paperclip.
export async function sendPrescription(visitId) {
  const visit = store.get('visits', visitId);
  const patient = visit && store.get('patients', visit.patientId);
  if (!visit || !patient) return toast('Save the visit first.', { tone: 'warn' });
  let out;
  try { out = await makePdf(visitId); } catch (e) { return fail(e); }
  const next = nextOf(visit);
  const text = messageText('rx', { patient, appt: { date: visit.date, doctorId: visit.doctorId }, settings: store.settings, extra: { vars: { nextVisit: nextVisitSentence({ ...next, finished: visit.finished }) } } });
  const item = { kind: 'manual:rx', refId: visit.id, patientId: visit.patientId };
  if (canShareFile(out.file)) {
    try {
      if ((await shareFile(out.file, { title: out.name, text })) === 'shared') await markSent(item, text);
      return;
    } catch (e) {
      if (e?.name === 'NotAllowedError') return toast('The prescription is ready. Tap WhatsApp once more to send it.', { tone: 'ok', duration: 7000 });
      console.warn('The share sheet failed, using the download instead', e);
    }
  }
  download(out.name, out.bytes, 'application/pdf');
  const phone = normalizePhone(patient.phone);
  if (!phone) return toast('PDF saved to your Downloads. This patient has no valid phone number, so WhatsApp could not be opened.', { tone: 'warn', duration: 9000 });
  const url = waLink(phone, text);
  window.open(url, '_blank', 'noopener');
  await markSent(item, text);
  toast('PDF saved to your Downloads. In the WhatsApp chat, tap the paperclip, choose Document and pick that PDF.', { tone: 'ok', duration: 12000, action: { label: 'Open chat again', onClick: () => window.open(url, '_blank', 'noopener') } });
}
