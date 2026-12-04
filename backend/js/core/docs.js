// Documents: photos and PDFs of bills, payment screenshots, salary and cash-transaction proofs, patient papers.
//
// Storage: a small record per document in the 'documents' store (title, category, date, links, size) that
// is part of every backup, and the file bytes in the separate 'docfiles' store (IndexedDB), which is kept out
// of memory. Because file bytes would make the daily backup JSON huge, they are copied into a "documents"
// sub-folder of the chosen backup folder as ordinary files instead (mirrorDocuments), and can be copied back
// with restoreDocumentFiles after restoring a backup on a new computer.
import { store } from './store.js';
import { isDateStr } from './util.js';

export const DOC_CATEGORIES = [
  ['payment', 'Payment screenshot'],
  ['bill', 'Bill from a vendor / lab'],
  ['salary', 'Salary / staff payment'],
  ['cash', 'Cash transaction'],
  ['patient', 'Patient document (X-ray, report, consent)'],
  ['prescription', 'Prescription (made by the visit page)'],
  ['other', 'Other'],
];
export const docCategoryLabel = k => DOC_CATEGORIES.find(c => c[0] === k)?.[1] || 'Other';
export const docCategoryShort = k => ({ payment: 'Payment', bill: 'Bill', salary: 'Salary', cash: 'Cash', patient: 'Patient', prescription: 'Prescription', other: 'Other' }[k] || 'Other');

export const MAX_IMAGE_EDGE = 1600; // pixels; plenty to read a UPI screenshot or a printed bill
export const MAX_INPUT_BYTES = 30 * 1024 * 1024; // a phone photo can be large before it is shrunk
export const MAX_PDF_BYTES = 8 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp'];

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' };
export const extForMime = mime => EXT[mime] || '';
export const fileNameFor = d => d.id + extForMime(d.mime);

// Browsers sometimes report an empty type (e.g. a pasted or dragged file): fall back to the extension.
export function guessMime({ type, name }) {
  if (type) return type.toLowerCase();
  const ext = String(name || '').toLowerCase().match(/\.(\w+)$/)?.[1];
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', pdf: 'application/pdf' }[ext] || '';
}

// '' when the file can be stored, otherwise a sentence for the user.
export function checkFile({ type, name, size }) {
  const mime = guessMime({ type, name });
  if (!IMAGE_TYPES.includes(mime) && mime !== 'application/pdf') return `"${name || 'This file'}" is not a picture or PDF. Please use JPG, PNG or PDF.`;
  if (size > MAX_INPUT_BYTES) return `"${name}" is larger than ${Math.round(MAX_INPUT_BYTES / 1048576)} MB.`;
  if (mime === 'application/pdf' && size > MAX_PDF_BYTES) return `"${name}" is a PDF larger than ${Math.round(MAX_PDF_BYTES / 1048576)} MB. Save it smaller or photograph the page instead.`;
  return '';
}

export function fitWithin(width, height, max = MAX_IMAGE_EDGE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// Salary and wage expenses get the Salary category, everything else is treated as a bill.
export const docCategoryForExpense = category => (/salar|wage|staff/i.test(category || '') ? 'salary' : 'bill');

export const fmtBytes = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

// Which documents belong to a patient / invoice / payments / expense? Any matching link counts.
export function docsFor(documents, { patientId, invoiceId, paymentIds, expenseId } = {}) {
  const pays = new Set(paymentIds || []);
  return documents
    .filter(d => (patientId && d.patientId === patientId) || (invoiceId && d.invoiceId === invoiceId) || (d.paymentId && pays.has(d.paymentId)) || (expenseId && d.expenseId === expenseId))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
}

export function summarize(documents) {
  return { count: documents.length, bytes: documents.reduce((a, d) => a + (d.size || 0), 0) };
}

const clean = s => String(s ?? '').trim();

// file = { data: ArrayBuffer, mime, size, name } as produced by files.prepareFile()
export async function addDocument(meta, file) {
  if (!DOC_CATEGORIES.some(c => c[0] === meta.category)) throw new Error('Choose what kind of document this is.');
  if (!isDateStr(meta.date)) throw new Error('Choose a valid date.');
  if (!file?.data || !extForMime(file.mime)) throw new Error('That file cannot be stored. Use a JPG, PNG or PDF.');
  const rec = await store.save('documents', {
    title: clean(meta.title) || clean(file.name) || 'Document',
    category: meta.category,
    date: meta.date,
    note: clean(meta.note),
    patientId: meta.patientId || '',
    invoiceId: meta.invoiceId || '',
    paymentId: meta.paymentId || '',
    expenseId: meta.expenseId || '',
    fileName: clean(file.name),
    mime: file.mime,
    size: file.size ?? file.data.byteLength,
  });
  try {
    await store.putDocFile(rec.id, file.mime, file.data);
  } catch (e) {
    await store.remove('documents', rec.id); // never leave a record without its file
    throw e;
  }
  return rec;
}

export async function updateDocument(id, patch) {
  const d = store.get('documents', id);
  if (!d) throw new Error('That document no longer exists.');
  if (patch.category && !DOC_CATEGORIES.some(c => c[0] === patch.category)) throw new Error('Choose what kind of document this is.');
  if (patch.date && !isDateStr(patch.date)) throw new Error('Choose a valid date.');
  const next = { ...d, ...patch };
  next.title = clean(next.title) || d.title;
  next.note = clean(next.note);
  return store.save('documents', next);
}

export async function deleteDocument(id) {
  const d = store.get('documents', id);
  if (!d) return;
  await store.deleteDocFile(id);
  await store.remove('documents', id);
  await store.save('audit', { ts: new Date().toISOString(), store: 'documents', recId: id, label: d.title, action: 'delete', summary: `deleted ${docCategoryShort(d.category).toLowerCase()} document "${d.title}"` });
}

export const deleteDocumentsOfPatient = async patientId => {
  for (const d of store.list('documents').filter(x => x.patientId === patientId)) await deleteDocument(d.id);
};

export async function documentsMissingFiles() {
  const have = await store.docFileIds();
  return store.list('documents').filter(d => !have.has(d.id));
}

// ---- copies in the backup folder (File System Access API handles)
async function writeFile(dir, name, data) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(data);
  await w.close();
}

// Copies every document file that is not yet in <backup folder>/documents. Files are never overwritten
// or deleted there, so the folder only ever grows and an old file can always be recovered.
export async function mirrorDocuments(rootHandle) {
  const dir = await rootHandle.getDirectoryHandle('documents', { create: true });
  const have = new Set();
  for await (const [name] of dir.entries()) have.add(name);
  let copied = 0;
  for (const d of store.list('documents')) {
    const name = fileNameFor(d);
    if (!extForMime(d.mime) || have.has(name)) continue;
    const f = await store.getDocFile(d.id);
    if (!f) continue;
    await writeFile(dir, name, f.data);
    copied++;
  }
  return copied;
}

// Brings back files for documents whose bytes are missing here (after restoring a backup on a new computer).
export async function restoreDocumentFiles(rootHandle) {
  const dir = await rootHandle.getDirectoryHandle('documents');
  const present = await store.docFileIds();
  const byId = new Map();
  for await (const [name, handle] of dir.entries()) if (handle.kind === 'file') byId.set(name.replace(/\.[^.]+$/, ''), handle);
  let restored = 0;
  let missing = 0;
  for (const d of store.list('documents')) {
    if (present.has(d.id)) continue;
    const handle = byId.get(d.id);
    if (!handle) { missing++; continue; }
    const file = await handle.getFile();
    await store.putDocFile(d.id, d.mime || file.type, await file.arrayBuffer());
    restored++;
  }
  return { restored, missing };
}
