// Making, saving, sending and printing a visit's prescription PDF. Used by the visit page, the patient's notes and the
// Medicines > Prescriptions list, so every one of them behaves the same.
import { h, toast, download, printNode } from '../core/ui.js';
import { store } from '../core/store.js';
import * as actions from '../core/actions.js';
import { waLink, normalizePhone } from '../core/util.js';
import { messageText } from '../core/messages.js';
import { buildRxData, nextVisitSentence } from '../core/rx.js';
import { renderRxPdf, canShareFiles, shareFiles, copyJpegToClipboard, pagesToImages } from '../core/rxpdf.js';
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

const savePictures = out => out.images.forEach((f, i) => download(f.name, out.pages[i], 'image/jpeg'));

// One click, sent to WhatsApp as a PICTURE (JPEG, one per page; a picture opens in the chat itself and needs no PDF reader).
// - Phone or tablet: the share sheet opens with the picture(s); choose WhatsApp and the chat.
// - Computer: a computer cannot hand a file to WhatsApp (the chat link carries text only). The picture is copied to the
//   clipboard and the patient's chat opens with the message ready; press Ctrl + V in the chat, then Send. If the browser
//   will not copy (or the prescription has several pages) the pictures are saved to Downloads and added with the paperclip.
// The PDF stays the record kept in the patient's documents (makePdf saves it).
export async function sendPrescription(visitId) {
  const visit = store.get('visits', visitId);
  const patient = visit && store.get('patients', visit.patientId);
  if (!visit || !patient) return toast('Save the visit first.', { tone: 'warn' });
  let out;
  try { out = await makePdf(visitId); } catch (e) { return fail(e); }
  const next = nextOf(visit);
  const text = messageText('rx', { patient, appt: { date: visit.date, doctorId: visit.doctorId }, settings: store.settings, extra: { vars: { nextVisit: nextVisitSentence({ ...next, finished: visit.finished }) } } });
  const item = { kind: 'manual:rx', refId: visit.id, patientId: visit.patientId };
  if (canShareFiles(out.images)) {
    try {
      if ((await shareFiles(out.images, { title: out.imageNames[0], text })) === 'shared') await markSent(item, text);
      return;
    } catch (e) {
      if (e?.name === 'NotAllowedError') return toast('The prescription is ready. Tap WhatsApp once more to send it.', { tone: 'ok', duration: 7000 });
      console.warn('The share sheet failed, using the clipboard or download instead', e);
    }
  }
  const phone = normalizePhone(patient.phone);
  const single = out.images.length === 1;
  const copied = single && await copyJpegToClipboard(out.pages[0]);
  if (!copied) savePictures(out);
  if (!phone) return toast(copied ? 'Prescription picture copied, but this patient has no valid phone number, so WhatsApp could not be opened.' : 'Prescription picture saved to your Downloads. This patient has no valid phone number, so WhatsApp could not be opened.', { tone: 'warn', duration: 9000 });
  const url = waLink(phone, text);
  window.open(url, '_blank', 'noopener');
  await markSent(item, text);
  const open = { label: 'Open chat again', onClick: () => window.open(url, '_blank', 'noopener') };
  if (copied) toast('Prescription picture copied. In the WhatsApp chat press Ctrl + V, then Send.', { tone: 'ok', duration: 14000, action: { label: 'Save picture instead', onClick: () => savePictures(out) } });
  else toast(`${single ? 'Prescription picture' : 'Prescription pictures'} saved to your Downloads. In the WhatsApp chat press the paperclip, choose Photos & videos and pick ${single ? 'it' : 'them'}.`, { tone: 'ok', duration: 14000, action: open });
}
