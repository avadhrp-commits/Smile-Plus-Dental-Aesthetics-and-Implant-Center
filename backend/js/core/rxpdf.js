// Prescription PDF in the browser: the layout from rxdoc.js is drawn onto canvases (so Gujarati, Hindi and any other
// script the device can show come out right), each page becomes a JPEG, and pdf.js wraps the pages into a PDF.
import { layoutRx, PAGE } from './rxdoc.js';
import { buildPdf } from './pdf.js';
import { buildRxData, rxFileName, rxImageName } from './rx.js';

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

// -> { bytes, blob, file, name, pages: [JPEG bytes], images: [File (JPEG, one per page)], imageNames }
// `next` is { date, time } of a booked next visit, or null. The PDF is the record kept with the patient; the JPEG pictures
// are what goes to WhatsApp (a picture opens in the chat itself and needs no PDF reader).
export async function renderRxPdf({ visit, patient, settings, next = null }) {
  const data = buildRxData({ visit, patient, settings, next });
  const { pages } = layoutRx(data, makeMeasure());
  const jpegs = [];
  for (const ops of pages) jpegs.push(await toJpeg(drawPage(ops)));
  const bytes = buildPdf(jpegs.map(jpeg => ({ jpeg, width: Math.round(PAGE.w * SCALE), height: Math.round(PAGE.h * SCALE), pageW: PAGE.w, pageH: PAGE.h })), { title: `Prescription - ${patient?.name || ''} - ${visit.date}` });
  const name = rxFileName(patient?.name, visit.date);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const imageNames = jpegs.map((_, i) => rxImageName(patient?.name, visit.date, i + 1, jpegs.length));
  const images = jpegs.map((j, i) => new File([j], imageNames[i], { type: 'image/jpeg' }));
  return { bytes, blob, file: new File([blob], name, { type: 'application/pdf' }), name, pages: jpegs, images, imageNames };
}

// A page picture as PNG, the one picture type browsers allow on the clipboard (so it can be pasted into a WhatsApp chat).
export async function jpegToPngBlob(jpegBytes) {
  const url = URL.createObjectURL(new Blob([jpegBytes], { type: 'image/jpeg' }));
  try {
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('The picture could not be read.')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('The picture could not be converted.'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

// Puts a picture on the clipboard. Resolves true when it worked, false when the browser refused (no clipboard access).
export async function copyJpegToClipboard(jpegBytes) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': jpegToPngBlob(jpegBytes) })]); // a promise keeps the tap valid while the picture is converted
    return true;
  } catch { return false; }
}

// True when this browser can hand files straight to another app (WhatsApp) through the share sheet: phones and tablets
// do, most desktop browsers do not.
export const canShareFiles = files => !!(files?.length && navigator.canShare && navigator.canShare({ files }));

// -> 'shared' | 'cancelled'. Throws for anything else (see error.name: NotAllowedError means the tap was too long ago).
export async function shareFiles(files, { title, text }) {
  try {
    await navigator.share({ files, title, text });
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
