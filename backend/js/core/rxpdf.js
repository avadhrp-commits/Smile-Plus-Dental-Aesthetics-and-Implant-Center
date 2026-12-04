// Prescription PDF in the browser: the layout from rxdoc.js is drawn onto canvases (so Gujarati, Hindi and any other
// script the device can show come out right), each page becomes a JPEG, and pdf.js wraps the pages into a PDF.
import { layoutRx, PAGE } from './rxdoc.js';
import { buildPdf } from './pdf.js';
import { buildRxData, rxFileName } from './rx.js';

const SCALE = 2.78; // pixels per point: about 200 dpi, sharp when printed and still a few hundred KB a page
const SANS = '"Segoe UI", "Noto Sans", "Noto Sans Gujarati", "Noto Sans Devanagari", Roboto, "Helvetica Neue", Arial, sans-serif';
const SERIF = 'Georgia, "Times New Roman", "Noto Serif", serif';

const fontCss = (f, k = 1) => `${f.italic ? 'italic ' : ''}${f.bold ? '700' : '400'} ${(f.size * k).toFixed(2)}px ${f.serif ? SERIF : SANS}`;

function makeMeasure() {
  const ctx = document.createElement('canvas').getContext('2d');
  return (t, f) => { ctx.font = fontCss(f, SCALE); return ctx.measureText(t).width / SCALE; };
}

function drawPage(ops) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(PAGE.w * SCALE);
  canvas.height = Math.round(PAGE.h * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'alphabetic';
  for (const o of ops) {
    if (o.op === 'rect') { ctx.fillStyle = o.fill; ctx.fillRect(o.x * SCALE, o.y * SCALE, o.w * SCALE, o.h * SCALE); }
    else if (o.op === 'line') { ctx.strokeStyle = o.color; ctx.lineWidth = o.width * SCALE; ctx.beginPath(); ctx.moveTo(o.x1 * SCALE, o.y1 * SCALE); ctx.lineTo(o.x2 * SCALE, o.y2 * SCALE); ctx.stroke(); }
    else if (o.op === 'text') { ctx.font = fontCss(o.font, SCALE); ctx.fillStyle = o.color; ctx.textAlign = o.align || 'left'; ctx.fillText(o.text, o.x * SCALE, o.y * SCALE); }
  }
  return canvas;
}

const toJpeg = canvas => new Promise((resolve, reject) => canvas.toBlob(async b => (b ? resolve(new Uint8Array(await b.arrayBuffer())) : reject(new Error('The prescription page could not be drawn.'))), 'image/jpeg', 0.9));

// -> { bytes, blob, file, name, pages: [JPEG bytes] }   `next` is { date, time } of a booked next visit, or null
export async function renderRxPdf({ visit, patient, settings, next = null }) {
  const data = buildRxData({ visit, patient, settings, next });
  const { pages } = layoutRx(data, makeMeasure());
  const jpegs = [];
  for (const ops of pages) jpegs.push(await toJpeg(drawPage(ops)));
  const bytes = buildPdf(jpegs.map(jpeg => ({ jpeg, width: Math.round(PAGE.w * SCALE), height: Math.round(PAGE.h * SCALE), pageW: PAGE.w, pageH: PAGE.h })), { title: `Prescription - ${patient?.name || ''} - ${visit.date}` });
  const name = rxFileName(patient?.name, visit.date);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  return { bytes, blob, file: new File([blob], name, { type: 'application/pdf' }), name, pages: jpegs };
}

// True when this browser can hand a PDF straight to another app (WhatsApp) through the share sheet: phones and tablets
// do, most desktop browsers do not.
export const canShareFile = file => !!(file && navigator.canShare && navigator.canShare({ files: [file] }));

// -> 'shared' | 'cancelled'. Throws for anything else (see error.name: NotAllowedError means the tap was too long ago).
export async function shareFile(file, { title, text }) {
  try {
    await navigator.share({ files: [file], title, text });
    return 'shared';
  } catch (e) {
    if (e?.name === 'AbortError') return 'cancelled';
    throw e;
  }
}

// The prescription pages as pictures for the browser's print dialog (the clinic prints one for the patient).
export const pagesToImages = (jpegs, h) => jpegs.map(j => {
  const img = h('img', { alt: 'Prescription page', class: 'rx-page' });
  img.src = URL.createObjectURL(new Blob([j], { type: 'image/jpeg' }));
  return img;
});
