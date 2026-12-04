// Browser-only file helpers: shrink phone photos / screenshots before they are stored, read pasted
// screenshots, and put the clinic's UPI QR image on the clipboard.
import { checkFile, guessMime, fitWithin, MAX_IMAGE_EDGE } from './docs.js';

async function decode(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`"${file.name || 'This picture'}" could not be opened. Phone photos in HEIC format are not supported: use JPG or PNG.`);
  }
}

function canvasFor(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('The picture could not be saved.'))), type, quality));

// -> { data: ArrayBuffer, mime, size, name } ready for docs.addDocument()
// Pictures become JPEG (white background, longest side <= 1600 px): screenshots stay readable at 100-300 KB.
export async function prepareFile(file) {
  const problem = checkFile({ type: file.type, name: file.name, size: file.size });
  if (problem) throw new Error(problem);
  const mime = guessMime({ type: file.type, name: file.name });
  if (mime === 'application/pdf') {
    const data = await file.arrayBuffer();
    return { data, mime, size: data.byteLength, name: file.name };
  }
  const bitmap = await decode(file);
  const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_IMAGE_EDGE);
  const canvas = canvasFor(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  const blob = await toBlob(canvas, 'image/jpeg', 0.82);
  const base = String(file.name || 'picture').replace(/\.\w+$/, '');
  return { data: await blob.arrayBuffer(), mime: 'image/jpeg', size: blob.size, name: base + '.jpg' };
}

// Images on a paste event (Ctrl+V of a WhatsApp Web / Windows screenshot).
export function imagesFromPaste(event) {
  const out = [];
  for (const item of event.clipboardData?.items || []) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) out.push(new File([f], f.name && f.name !== 'image.png' ? f.name : `pasted-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`, { type: f.type }));
    }
  }
  return out;
}

// The clinic's UPI QR as a small PNG data URL (kept in Settings, printed on invoices, copied to the clipboard).
export async function imageToDataUrl(file, max = 720) {
  const problem = checkFile({ type: file.type, name: file.name, size: file.size });
  if (problem || guessMime({ type: file.type, name: file.name }) === 'application/pdf') throw new Error('Choose a picture of the QR code (PNG or JPG).');
  const bitmap = await decode(file);
  const { width, height } = fitWithin(bitmap.width, bitmap.height, max);
  const canvas = canvasFor(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // a QR needs a light background to scan
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  const url = canvas.toDataURL('image/png');
  if (url.length > 600000) return canvas.toDataURL('image/jpeg', 0.9); // photographed QRs can be big as PNG
  return url;
}

export async function copyImageToClipboard(dataUrl) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('This browser cannot copy pictures. Use Show QR and send a screenshot, or save the QR from Settings.');
  const img = new Image();
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = dataUrl; });
  const canvas = canvasFor(img.naturalWidth, img.naturalHeight);
  canvas.getContext('2d').drawImage(img, 0, 0);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await toBlob(canvas, 'image/png') })]);
  } catch (e) {
    // the browser's own wording ("Write permission denied") means nothing to the front desk
    throw new Error('The browser did not allow copying the picture. Use Show QR instead, or allow clipboard access for this site.', { cause: e });
  }
}

// An object URL for a stored document file, plus a way to release it.
export function blobUrl({ data, mime }) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  return { url, revoke: () => URL.revokeObjectURL(url) };
}
