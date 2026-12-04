// DOM helpers. Every element is built with textContent / attributes (never innerHTML with user data),
// so patient names, notes etc. can't inject markup.
import { initials, norm, debounce } from './util.js';
import { APPT_STATUSES } from './defaults.js';

// ------------------------------------------------------------------ element builder
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false || k === 'value') continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  const add = c => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  children.forEach(add);
  if (attrs && 'value' in attrs && attrs.value != null) el.value = attrs.value; // after <option>s exist
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

// ------------------------------------------------------------------ icons (static markup only)
const P = {
  calendar: '<rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 3v3M16 3v3"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18.5 14.4c1.6.8 2.5 2.6 2.5 5.6"/>',
  plan: '<rect x="5" y="3.5" width="14" height="17.5" rx="2"/><path d="M9 3.5V2.5h6v1M8.5 9.5h7M8.5 13h7M8.5 16.5h4"/>',
  receipt: '<path d="M6 3h12v18l-2.5-1.7L13 21l-2.5-1.7L8 21l-2-1.4z"/><path d="M9 8h6M9 12h6"/>',
  wallet: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3"/><rect x="3" y="8" width="18" height="12" rx="2.5"/><circle cx="16.5" cy="14" r="1.2"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  chat: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4h0A2.5 2.5 0 0 1 4 13.5z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.4M12 19.1v2.4M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M2.5 12h2.4M19.1 12h2.4M4.9 19.1l1.7-1.7M17.4 6.6l1.7-1.7"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.7 2.7 0 1 1 3.9 2.4c-.9.5-1.4 1-1.4 2M12 17h.01"/>',
  home: '<path d="M3.5 11 12 4l8.5 7"/><path d="M5.5 9.8V20h13V9.8M10 20v-5.5h4V20"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  print: '<path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="7" rx="1"/>',
  download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
  upload: '<path d="M12 16V5m0 0-4 4m4-4 4 4M5 20h14"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5zM10 21h4"/>',
  trash: '<path d="M4 7h16M9.5 7V4h5v3M6.5 7l.8 13h9.4l.8-13M10 11v6M14 11v6"/>',
  edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  rupee: '<path d="M7 5h10M7 9h10M7 5c5.5 0 6.5 2 6.5 4S12 13 7 13l8 7"/>',
  tooth: '<path d="M12 5c-1.6-1.4-4.6-1.8-6 .6-1.2 2.2-.2 4.7.5 7 .8 2.7.7 7 2.2 7 1.6 0 1.4-4.5 3.3-4.5s1.7 4.5 3.3 4.5c1.5 0 1.4-4.3 2.2-7 .7-2.3 1.7-4.8.5-7-1.4-2.4-4.4-2-6-.6z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  undo: '<path d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 0 12"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  shield: '<path d="M12 2.5 20 6v6c0 4.7-3.2 8-8 9.5C7.2 20 4 16.7 4 12V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.7-8.95A6 6 0 0 1 17.9 8.6 4.9 4.9 0 0 1 17.5 18.5z"/>',
  folder: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4l2 2.5h7A2.5 2.5 0 0 1 21 10v7.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>',
  clip: '<path d="m20 11-8.2 8.2a5 5 0 0 1-7-7L13.5 3.5a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>',
  image: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.7"/><path d="m21 16-5-5-8 8"/>',
  pill: '<path d="M10.5 3.8a4.2 4.2 0 0 1 6 6l-6.7 6.7a4.2 4.2 0 0 1-6-6z"/><path d="m8.6 8.6 6 6"/><path d="M16.5 15.5h4M18.5 13.5v4"/>',
  qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1"/><path d="M14 14h3v3M20.5 14v.01M14 20.5h3.5M20.5 17.5v3"/>',
};
export function icon(name, size = 18) {
  const wrap = document.createElement('span');
  wrap.className = 'ico';
  wrap.style.width = wrap.style.height = size + 'px';
  if (name === 'whatsapp') {
    wrap.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.47 14.38c-.29-.15-1.7-.84-1.96-.93-.26-.1-.46-.15-.65.15-.19.29-.75.93-.92 1.12-.17.19-.34.22-.63.07-.29-.15-1.22-.45-2.33-1.44-.86-.77-1.44-1.72-1.61-2.01-.17-.29-.02-.45.13-.6.13-.13.29-.34.44-.51.15-.17.19-.29.29-.48.1-.19.05-.36-.02-.51-.07-.15-.65-1.58-.9-2.16-.24-.58-.48-.5-.65-.51h-.56c-.19 0-.51.07-.78.36-.27.29-1.02 1-1.02 2.43 0 1.43 1.05 2.82 1.19 3.01.15.19 2.07 3.17 5.03 4.44.7.3 1.25.48 1.68.62.7.22 1.34.19 1.85.11.56-.08 1.7-.7 1.94-1.37.24-.68.24-1.26.17-1.38-.07-.12-.26-.19-.55-.34z"/><path d="M12.02 2C6.5 2 2 6.48 2 12c0 1.85.5 3.58 1.36 5.08L2 22l5.06-1.33A9.94 9.94 0 0 0 12.02 22C17.53 22 22 17.52 22 12S17.53 2 12.02 2zm0 18.1c-1.65 0-3.19-.46-4.5-1.26l-.32-.19-3 .79.8-2.93-.21-.3A8.09 8.09 0 0 1 3.9 12c0-4.48 3.64-8.12 8.12-8.12S20.14 7.52 20.14 12s-3.64 8.1-8.12 8.1z"/></svg>';
  } else {
    wrap.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
  }
  return wrap;
}

// ------------------------------------------------------------------ small components
export const badge = (text, tone = 'grey') => h('span', { class: `badge tone-${tone}` }, text);
export const statusBadge = status => badge(APPT_STATUSES[status]?.label || status, APPT_STATUSES[status]?.tone || 'grey');
export function avatar(name, size = 36) {
  let hash = 0;
  for (const ch of String(name)) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  const hue = Math.abs(hash) % 360;
  return h('span', { class: 'avatar', style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.38) + 'px', background: `hsl(${hue} 32% 40%)` } }, initials(name));
}
export const emptyState = (ico, title, text, action) =>
  h('div', { class: 'empty' }, icon(ico, 34), h('strong', title), text && h('p', text), action);

export function field(label, control, { hint, error, wide, required } = {}) {
  return h('label', { class: 'field' + (wide ? ' wide' : '') }, h('span', { class: 'field-label' }, label, required && h('em', ' *')), control, hint && h('small', hint), error && h('small', { class: 'err' }, error));
}
export const optionEls = (items, selected) =>
  items.map(it => {
    const [value, label] = Array.isArray(it) ? it : [it, it];
    return h('option', { value, selected: String(value) === String(selected) }, label);
  });

export function btn(label, onClick, { kind = 'secondary', ico, title, disabled, type = 'button', small } = {}) {
  // an icon-only button has no text, so its title doubles as the name that screen readers announce
  return h('button', { class: `btn btn-${kind}${small ? ' btn-sm' : ''}`, type, title, 'aria-label': label ? null : title, disabled, onClick }, ico && icon(ico, 16), label && h('span', label));
}
export function waButton(label, url, onClick, opts = {}) {
  const a = h('a', { class: `btn btn-wa${opts.small ? ' btn-sm' : ''}`, href: url || '#', target: '_blank', rel: 'noopener noreferrer', title: opts.title }, icon('whatsapp', 16), h('span', label));
  if (!url) a.classList.add('disabled');
  a.addEventListener('click', e => {
    if (!url) return e.preventDefault();
    onClick?.(e);
  });
  return a;
}

export function tabs(items, active, onChange) {
  return h('div', { class: 'tabs', role: 'tablist' }, items.map(([id, label, count]) =>
    h('button', { class: 'tab' + (id === active ? ' active' : ''), type: 'button', role: 'tab', 'aria-selected': id === active, onClick: () => onChange(id) }, label, count != null && h('span', { class: 'tab-count' }, count)),
  ));
}

// ------------------------------------------------------------------ modal / toast / dialogs
const modalStack = [];

export function modal({ title, body, footer, size = 'md', dismissible = true, onClose } = {}) {
  const opener = document.activeElement;
  const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close' }, icon('x'));
  const content = h('div', { class: 'modal-body' }, body);
  const foot = footer ? h('div', { class: 'modal-foot' }, footer) : null;
  const dialog = h('div', { class: `modal modal-${size}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'modal-head' }, h('h2', title), closeBtn), content, foot);
  const backdrop = h('div', { class: 'modal-backdrop' }, dialog);
  let closed = false;
  const api = {
    el: dialog,
    body: content,
    close(result) {
      if (closed) return;
      closed = true;
      backdrop.remove();
      const i = modalStack.indexOf(api);
      if (i >= 0) modalStack.splice(i, 1);
      if (!modalStack.length) document.body.classList.remove('modal-open');
      opener?.focus?.();
      onClose?.(result);
    },
  };
  closeBtn.addEventListener('click', () => api.close());
  if (dismissible) backdrop.addEventListener('mousedown', e => e.target === backdrop && api.close());
  backdrop.addEventListener('keydown', e => {
    if (e.key === 'Escape' && dismissible) {
      e.stopPropagation();
      api.close();
    }
  });
  document.body.append(backdrop);
  document.body.classList.add('modal-open');
  modalStack.push(api);
  setTimeout(() => (dialog.querySelector('[autofocus]') || dialog.querySelector('input:not([type=hidden]),select,textarea') || closeBtn).focus(), 20);
  return api;
}
export const closeAllModals = () => [...modalStack].forEach(m => m.close());

let toastHost;
export function toast(message, { tone = 'info', action, duration = 4500 } = {}) {
  toastHost ||= document.body.appendChild(h('div', { class: 'toasts', 'aria-live': 'polite' }));
  const t = h('div', { class: `toast tone-${tone}` }, h('span', message), action && h('button', { type: 'button', class: 'toast-action', onClick: () => { action.onClick(); t.remove(); } }, action.label));
  toastHost.append(t);
  setTimeout(() => t.remove(), action ? Math.max(duration, 8000) : duration);
  return t;
}

export function confirmDialog({ title = 'Are you sure?', message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise(resolve => {
    const m = modal({
      title, size: 'sm', onClose: r => resolve(r === true),
      body: h('p', { class: 'dialog-text' }, message),
      footer: [btn('Cancel', () => m.close(false), { kind: 'ghost' }), btn(confirmLabel, () => m.close(true), { kind: danger ? 'danger' : 'primary' })],
    });
  });
}

export function promptDialog({ title, label, value = '', multiline = false, required = true, placeholder = '', confirmLabel = 'Save', danger = false, type = 'text' }) {
  return new Promise(resolve => {
    const input = multiline ? h('textarea', { rows: 3, placeholder, autofocus: true }, value) : h('input', { type, value, placeholder, autofocus: true, autocomplete: type === 'password' ? 'off' : null });
    const err = h('small', { class: 'err' });
    const submit = () => {
      const v = input.value.trim();
      if (required && !v) return (err.textContent = 'This is required.');
      m.close(v);
    };
    const m = modal({
      title, size: 'sm', onClose: r => resolve(typeof r === 'string' ? r : null),
      body: h('form', { onSubmit: e => { e.preventDefault(); submit(); } }, field(label, input, { wide: true }), err),
      footer: [btn('Cancel', () => m.close(null), { kind: 'ghost' }), btn(confirmLabel, submit, { kind: danger ? 'danger' : 'primary' })],
    });
  });
}

// ------------------------------------------------------------------ patient picker (search as you type)
export function patientPicker({ patients, value, onChange, onNew, placeholder = 'Search name or phone' }) {
  let current = value || '';
  const input = h('input', { type: 'text', autocomplete: 'off', placeholder, 'aria-label': 'Patient' });
  const list = h('div', { class: 'picker-list', role: 'listbox', hidden: true });
  const wrap = h('div', { class: 'picker' }, input, list);
  const nameOf = id => patients().find(p => p.id === id)?.name || '';
  const setValue = (id, fire = true) => {
    current = id;
    input.value = nameOf(id);
    wrap.classList.toggle('has-value', !!id);
    list.hidden = true;
    if (fire) onChange?.(id);
  };
  const show = () => {
    const q = norm(input.value);
    const digits = input.value.replace(/\D/g, '');
    const found = patients()
      .filter(p => !p.erased && !p.archived)
      .filter(p => !q || norm(p.name).includes(q) || (digits.length >= 3 && String(p.phone || '').replace(/\D/g, '').includes(digits)))
      .slice(0, 8);
    clear(list);
    for (const p of found) {
      list.append(h('button', { type: 'button', class: 'picker-item', role: 'option', onMousedown: e => { e.preventDefault(); setValue(p.id); } }, avatar(p.name, 26), h('span', h('strong', p.name), h('small', p.phone || 'no phone'))));
    }
    if (onNew) list.append(h('button', { type: 'button', class: 'picker-item picker-new', onMousedown: e => { e.preventDefault(); list.hidden = true; onNew(input.value.trim(), id => setValue(id)); } }, icon('plus', 16), h('span', input.value.trim() ? `New patient "${input.value.trim()}"` : 'New patient')));
    list.hidden = false;
  };
  input.addEventListener('input', () => {
    if (current) { current = ''; wrap.classList.remove('has-value'); onChange?.(''); }
    show();
  });
  input.addEventListener('focus', () => { input.select(); show(); });
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; if (current) input.value = nameOf(current); }, 120));
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const first = list.querySelector('.picker-item:not(.picker-new)');
      if (first && !current) { e.preventDefault(); first.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
    }
  });
  if (current) setValue(current, false);
  return { el: wrap, input, get value() { return current; }, set: id => setValue(id, false) };
}

// ------------------------------------------------------------------ files, print, clipboard
export function download(name, content, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function pickFile(accept = '') {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', accept, style: { display: 'none' } });
    input.addEventListener('change', () => { resolve(input.files[0] || null); input.remove(); });
    input.addEventListener('cancel', () => { resolve(null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

export function printNode(node, title) {
  const root = document.getElementById('print-root');
  clear(root).append(node);
  const prev = document.title;
  if (title) document.title = title;
  const done = () => { clear(root); document.title = prev; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 60);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard', { tone: 'ok', duration: 1800 });
  } catch {
    toast('Could not copy automatically', { tone: 'warn' });
  }
}

export { debounce };
