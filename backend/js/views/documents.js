// Documents: bills, payment screenshots, salary and cash proofs, patient papers.
// Also exports small reusable pieces used by other screens (attachPicker, saveAttachments, docsCard, openDocsModal).
import { h, btn, icon, field, optionEls, modal, toast, confirmDialog, tabs, badge, emptyState, clear, patientPicker, download } from '../core/ui.js';
import { store } from '../core/store.js';
import * as docs from '../core/docs.js';
import { DOC_CATEGORIES, docCategoryLabel, docCategoryShort, docsFor, fmtBytes } from '../core/docs.js';
import { prepareFile, imagesFromPaste, blobUrl } from '../core/files.js';
import { uid, todayStr, fmtDate, norm } from '../core/util.js';
import { go } from '../core/nav.js';

export const title = 'Documents';
const TONE = { payment: 'green', bill: 'gold', salary: 'purple', cash: 'blue', patient: 'grey', other: 'grey' };
const view = { cat: 'all', month: '', q: '', limit: 60 };
const patientName = id => store.get('patients', id)?.name || '';

// ------------------------------------------------------------------ choosing files (drop, click or paste)
export function attachPicker({ hint, onChange } = {}) {
  const items = []; // { id, name, size, mime, data, preview }
  const list = h('div', { class: 'doc-files' });
  const err = h('small', { class: 'err', role: 'alert' });
  const input = h('input', { type: 'file', multiple: true, accept: 'image/*,application/pdf', hidden: true });
  const zone = h('div', { class: 'doc-drop', tabindex: '0', role: 'button', 'aria-label': 'Add pictures or PDFs' },
    icon('image', 24), h('strong', 'Drop pictures or PDFs here'), h('span', { class: 'small muted' }, hint || 'or click to choose. Paste a screenshot with Ctrl + V.'));
  const el = h('div', { class: 'stack doc-picker' }, zone, input, err, list);

  const paint = () => {
    clear(list).append(...items.map(it => h('div', { class: 'doc-file' },
      it.preview ? h('img', { src: it.preview.url, alt: '' }) : h('span', { class: 'doc-file-ico' }, icon('receipt', 22)),
      h('span', { class: 'grow' }, h('strong', it.name), h('small', { class: 'muted' }, ' ' + fmtBytes(it.size))),
      btn('', () => { it.preview?.revoke(); items.splice(items.indexOf(it), 1); paint(); onChange?.(); }, { kind: 'ghost', small: true, ico: 'x', title: 'Remove' }))));
  };
  // Big phone photos take a moment to shrink. Saving must wait for them, or they would be left out silently.
  const inflight = new Set();
  async function run(fileList) {
    err.textContent = '';
    zone.classList.add('busy');
    for (const f of [...fileList]) {
      try {
        const p = await prepareFile(f);
        items.push({ ...p, id: uid(), preview: p.mime.startsWith('image/') ? blobUrl(p) : null });
      } catch (e) { err.textContent = e.message; }
    }
    paint();
    onChange?.();
  }
  function add(fileList) {
    const job = run(fileList).finally(() => { inflight.delete(job); if (!inflight.size) zone.classList.remove('busy'); });
    inflight.add(job);
    return job;
  }
  const ready = async () => { while (inflight.size) await Promise.allSettled([...inflight]); };
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => { add(input.files); input.value = ''; });
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('over'); add(e.dataTransfer.files); });
  const onPaste = e => {
    if (!el.isConnected) return document.removeEventListener('paste', onPaste); // the dialog was closed
    const pics = imagesFromPaste(e);
    if (pics.length) { e.preventDefault(); add(pics); }
  };
  document.addEventListener('paste', onPaste);
  return {
    el, items, add, ready,
    get count() { return items.length; },
    get busy() { return inflight.size > 0; },
    clear() { items.forEach(i => i.preview?.revoke()); items.length = 0; paint(); },
  };
}

// Stores everything the picker holds. Returns the saved records (failures are reported, not thrown).
export async function saveAttachments(picker, meta) {
  await picker.ready();
  const out = [];
  const n = picker.items.length;
  for (const [i, it] of picker.items.entries()) {
    try {
      const t = String(meta.title || '').trim();
      out.push(await docs.addDocument({ ...meta, title: t ? (n > 1 ? `${t} (${i + 1})` : t) : '' }, it));
    } catch (e) { toast(`${it.name}: ${e.message}`, { tone: 'bad', duration: 7000 }); }
  }
  picker.clear();
  return out;
}

// ------------------------------------------------------------------ upload dialog
// link: { patientId, invoiceId, paymentId, expenseId } pre-fills what the files belong to.
export function openDocumentUpload({ link = {}, category = 'other', title: initialTitle = '', date = todayStr(), onSaved } = {}) {
  const f = { category, title: initialTitle, date, note: '', patientId: link.patientId || '' };
  const err = h('small', { class: 'err' });
  const picker = attachPicker({ onChange: () => { saveBtn.disabled = !picker.count; } });
  const pat = patientPicker({ patients: () => store.list('patients'), value: f.patientId, onChange: id => (f.patientId = id) });
  const context = [link.invoiceId && `invoice ${store.get('invoices', link.invoiceId)?.number || ''}`, link.paymentId && `payment ${store.get('payments', link.paymentId)?.receiptNo || ''}`, link.expenseId && 'this expense'].filter(Boolean);
  const save = async () => {
    err.textContent = '';
    await picker.ready();
    if (!picker.count) return (err.textContent = 'Add at least one picture or PDF.');
    saveBtn.disabled = true;
    try {
      const saved = await saveAttachments(picker, { ...f, ...link, patientId: f.patientId || link.patientId || '' });
      if (saved.length) { toast(`${saved.length} document${saved.length === 1 ? '' : 's'} saved`, { tone: 'ok' }); m.close(saved); onSaved?.(saved); }
    } finally { saveBtn.disabled = !picker.count; }
  };
  const saveBtn = btn('Save', save, { kind: 'primary', ico: 'check', disabled: true });
  const m = modal({
    title: 'Add documents', size: 'lg', onClose: () => picker.clear(),
    body: h('form', { class: 'stack', onSubmit: e => { e.preventDefault(); save(); } },
      picker.el,
      h('div', { class: 'form-grid' },
        field('What is it?', h('select', { onChange: e => (f.category = e.target.value) }, optionEls(DOC_CATEGORIES, f.category)), { required: true }),
        field('Date', h('input', { type: 'date', value: f.date, onInput: e => (f.date = e.target.value) }), { required: true }),
        field('Title (optional)', h('input', { type: 'text', value: f.title, placeholder: 'e.g. UPI payment, March salary', onInput: e => (f.title = e.target.value) }), { wide: true, hint: 'Left empty, the file name is used.' }),
        !link.patientId && field('Patient (optional)', pat.el, { wide: true, hint: 'Link it to a patient so it shows on their profile.' }),
        context.length > 0 && field('Linked to', h('div', { class: 'small' }, context.join(', ')), { wide: true }),
        field('Note (optional)', h('input', { type: 'text', onInput: e => (f.note = e.target.value) }), { wide: true })),
      err),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), saveBtn],
  });
  return m;
}

// ------------------------------------------------------------------ viewer
function linkLine(d, close) {
  const bits = [];
  if (d.patientId) bits.push(h('a', { href: '#/patients/' + d.patientId, onClick: close }, patientName(d.patientId) || 'Patient'));
  if (d.invoiceId) bits.push(h('a', { href: '#/billing/' + d.invoiceId, onClick: close }, 'Invoice ' + (store.get('invoices', d.invoiceId)?.number || '')));
  if (d.paymentId) bits.push(h('span', 'Payment ' + (store.get('payments', d.paymentId)?.receiptNo || '')));
  if (d.expenseId) bits.push(h('a', { href: '#/expenses', onClick: close }, 'Expense'));
  return bits.length ? bits.flatMap((b, i) => (i ? [' · ', b] : [b])) : null;
}

function openDocumentEdit(id) {
  const d = store.get('documents', id);
  if (!d) return;
  const f = { title: d.title, category: d.category, date: d.date, note: d.note || '' };
  const err = h('small', { class: 'err' });
  const save = async () => {
    try { await docs.updateDocument(id, f); toast('Saved', { tone: 'ok' }); m.close(); } catch (e) { err.textContent = e.message; }
  };
  const m = modal({
    title: 'Edit document details', size: 'md',
    body: h('form', { class: 'stack', onSubmit: e => { e.preventDefault(); save(); } },
      h('div', { class: 'form-grid' },
        field('Title', h('input', { type: 'text', value: f.title, onInput: e => (f.title = e.target.value) }), { wide: true }),
        field('What is it?', h('select', { onChange: e => (f.category = e.target.value) }, optionEls(DOC_CATEGORIES, f.category))),
        field('Date', h('input', { type: 'date', value: f.date, onInput: e => (f.date = e.target.value) })),
        field('Note', h('input', { type: 'text', value: f.note, onInput: e => (f.note = e.target.value) }), { wide: true })), err),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn('Save', save, { kind: 'primary', ico: 'check' })],
  });
}

export function openDocumentViewer(id) {
  const d0 = store.get('documents', id);
  if (!d0) return;
  const body = h('div', { class: 'stack doc-view' });
  let url = null;
  const m = modal({ title: d0.title, size: 'xl', body, onClose: () => url?.revoke() });
  (async () => {
    const d = store.get('documents', id) || d0;
    const file = await store.getDocFile(id);
    if (file) url = blobUrl(file);
    const isImage = file?.mime?.startsWith('image/');
    const actions = h('div', { class: 'row' },
      file && btn('Download', () => download(d.title.replace(/[\\/:*?"<>|]+/g, '-') + docs.extForMime(file.mime), file.data, file.mime), { ico: 'download' }),
      file && !isImage && h('a', { class: 'btn btn-secondary', href: url.url, target: '_blank', rel: 'noopener noreferrer' }, icon('eye', 16), h('span', 'Open PDF')),
      btn('Edit details', () => { m.close(); openDocumentEdit(id); }, { ico: 'edit' }),
      btn('Delete', async () => {
        if (!(await confirmDialog({ title: 'Delete this document?', message: `"${d.title}" and its file will be removed from this computer. Copies already in your backup folder are not touched.`, confirmLabel: 'Delete', danger: true }))) return;
        await docs.deleteDocument(id); m.close(); toast('Document deleted', { tone: 'ok' });
      }, { kind: 'ghost', ico: 'trash' }));
    clear(body).append(h('div', { class: 'stack' },
      h('div', { class: 'row' }, badge(docCategoryLabel(d.category), TONE[d.category] || 'grey'), h('span', { class: 'muted' }, fmtDate(d.date)), d.size ? h('span', { class: 'muted small' }, fmtBytes(d.size)) : null),
      linkLine(d, () => m.close()) && h('div', { class: 'small' }, 'Linked to: ', linkLine(d, () => m.close())),
      d.note && h('p', { style: { margin: 0, whiteSpace: 'pre-line' } }, d.note),
      file
        ? (isImage ? h('div', { class: 'doc-image' }, h('img', { src: url.url, alt: d.title })) : h('div', { class: 'empty' }, icon('receipt', 34), h('strong', 'PDF document'), h('p', 'Open it in a new tab to read it.')))
        : h('div', { class: 'warn bad' }, icon('alert', 16), 'The file itself is not on this computer. Restore it from your backup folder in Settings > Backup & data.'),
      actions));
  })();
  return m;
}

// ------------------------------------------------------------------ compact list for other screens
// query: what to show ({ patientId } | { invoiceId, paymentIds } | { expenseId }); link: what new files attach to.
export function docsCard({ heading = 'Documents', query, link, category = 'other', live = false, empty = 'Nothing attached yet.' }) {
  const box = h('div', { class: 'stack', style: { gap: '.4rem' } });
  const card = h('div', { class: 'card stack' }, h('div', { class: 'row between' }, h('h3', heading), btn('Add', () => openDocumentUpload({ link, category }), { small: true, ico: 'clip', kind: 'secondary' })), box);
  const paint = () => {
    const list = docsFor(store.list('documents'), query);
    clear(box);
    if (!list.length) return box.append(h('p', { class: 'muted small', style: { margin: 0 } }, empty));
    box.append(...list.map(d => h('button', { type: 'button', class: 'doc-row', onClick: () => openDocumentViewer(d.id) },
      icon(d.mime === 'application/pdf' ? 'receipt' : 'image', 18),
      h('span', { class: 'grow' }, h('strong', d.title), h('small', { class: 'muted' }, `${docCategoryShort(d.category)} · ${fmtDate(d.date)}`)),
      icon('right', 14))));
  };
  paint();
  if (live) { const off = store.on(ch => { if (!card.isConnected) return off(); if (ch.includes('documents')) paint(); }); }
  return card;
}

// A paperclip button with a count, for table rows. Opens a small dialog with that record's documents.
export function openDocsModal({ heading, query, link, category }) {
  const m = modal({ title: heading, size: 'md', body: docsCard({ heading: 'Attached', query, link, category, live: true, empty: 'Nothing attached yet. Add a screenshot or photo.' }) });
  return m;
}
export function clipButton({ heading, query, link, category }) {
  const n = docsFor(store.list('documents'), query).length;
  return btn(n ? String(n) : '', () => openDocsModal({ heading, query, link, category }), { small: true, kind: 'ghost', ico: 'clip', title: n ? `${n} attached - open` : 'Attach a screenshot or photo' });
}

// ------------------------------------------------------------------ the Documents page
export function render({ root, params }) {
  if (params.get('cat')) view.cat = params.get('cat');
  const urls = [];
  const grid = h('div', { class: 'doc-grid' });
  const summary = h('div', { class: 'small muted' });
  const tabBox = h('div');
  const q = h('input', { class: 'search', type: 'search', placeholder: 'Search title, note or patient', value: view.q, 'aria-label': 'Search documents' });
  const month = h('input', { type: 'month', value: view.month, 'aria-label': 'Month', style: { width: 'auto' } });
  let io = null;

  const matches = d => {
    const needle = norm(view.q);
    return (view.cat === 'all' || d.category === view.cat) && (!view.month || (d.date || '').startsWith(view.month))
      && (!needle || norm(d.title).includes(needle) || norm(d.note).includes(needle) || norm(patientName(d.patientId)).includes(needle) || norm(d.fileName).includes(needle));
  };
  const loadThumb = async el => {
    const file = await store.getDocFile(el.dataset.id);
    if (!file) { el.replaceChildren(icon('alert', 26)); el.classList.add('missing'); el.title = 'The file is not on this computer'; return; }
    if (file.mime.startsWith('image/')) { const b = blobUrl(file); urls.push(b); el.replaceChildren(h('img', { src: b.url, alt: '' })); } else el.replaceChildren(icon('receipt', 30), h('b', 'PDF'));
  };
  const paint = () => {
    const all = store.list('documents');
    const list = all.filter(matches).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
    const counts = Object.fromEntries(DOC_CATEGORIES.map(([k]) => [k, all.filter(d => d.category === k).length]));
    clear(tabBox).append(tabs([['all', 'All', all.length || null], ...DOC_CATEGORIES.map(([k]) => [k, docCategoryShort(k), counts[k] || null])], view.cat, k => { view.cat = k; view.limit = 60; paint(); }));
    const s = docs.summarize(all);
    summary.textContent = all.length ? `${all.length} document${all.length === 1 ? '' : 's'} · ${fmtBytes(s.bytes)} stored on this computer${list.length !== all.length ? ` · ${list.length} match` : ''}` : '';
    io?.disconnect();
    urls.splice(0).forEach(u => u.revoke());
    clear(grid);
    if (!all.length) return grid.replaceWith(emptyBox());
    for (const d of list.slice(0, view.limit)) {
      const thumb = h('div', { class: 'doc-thumb', 'data-id': d.id }, icon('image', 26));
      grid.append(h('button', { type: 'button', class: 'doc-card', onClick: () => openDocumentViewer(d.id) }, thumb,
        h('div', { class: 'doc-meta' }, h('strong', d.title), h('div', { class: 'row', style: { gap: '.4rem' } }, badge(docCategoryShort(d.category), TONE[d.category] || 'grey'), h('small', { class: 'muted' }, fmtDate(d.date))), d.patientId && h('small', { class: 'muted' }, patientName(d.patientId)))));
      io.observe(thumb);
    }
    if (list.length > view.limit) grid.append(h('div', { class: 'doc-more' }, btn(`Show more (${list.length - view.limit} left)`, () => { view.limit += 60; paint(); }, { ico: 'plus' })));
    if (!list.length) grid.append(h('p', { class: 'muted' }, 'No documents match these filters.'));
  };
  const emptyBox = () => emptyState('folder', 'No documents yet', 'Store photos and PDFs of bills, UPI payment screenshots, salary slips and cash records here. Drop them in, or paste a screenshot with Ctrl + V.', btn('Add documents', () => openDocumentUpload({ category: 'payment' }), { kind: 'primary', ico: 'plus' }));

  io = new IntersectionObserver(entries => { for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); loadThumb(e.target); } }, { rootMargin: '300px' });
  q.addEventListener('input', () => { view.q = q.value; view.limit = 60; paint(); });
  month.addEventListener('change', () => { view.month = month.value; view.limit = 60; paint(); });
  root.append(h('div', { class: 'stack' },
    h('div', { class: 'toolbar' }, month, q, h('div', { class: 'grow' }), btn('Add documents', () => openDocumentUpload({ category: view.cat !== 'all' ? view.cat : 'payment' }), { kind: 'primary', ico: 'plus' })),
    tabBox, summary, grid));
  paint();
  // note any records whose file is missing (e.g. after restoring a backup on a new computer)
  docs.documentsMissingFiles().then(missing => {
    if (!missing.length || !summary.isConnected || store.getMeta('cloud')?.connected) return; // a synced device downloads a file when it is opened
    summary.after(h('div', { class: 'warn bad' }, icon('alert', 16), `${missing.length} document${missing.length === 1 ? ' is' : 's are'} listed but the file is not on this computer. Use Settings > Backup & data > "Restore document files" with your backup folder.`, btn('Open settings', () => go('settings?section=backup'), { small: true })));
  });
  return () => { io.disconnect(); urls.forEach(u => u.revoke()); };
}
