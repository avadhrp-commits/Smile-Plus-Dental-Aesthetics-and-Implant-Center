// Pure helpers shared by the app and the unit tests. No DOM access in this file.
//
// Dates are plain local strings 'YYYY-MM-DD' and times are 'HH:mm'. Nothing here converts
// through UTC for scheduling, so appointments never shift with time zones or DST.

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const pad2 = n => String(n).padStart(2, '0');

export function uid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export const nowIso = () => new Date().toISOString();
// The moment a record last changed (audit entries only have 'ts'). Last-writer-wins sync compares these.
export const stampOf = r => String(r?.updatedAt || r?.ts || r?.createdAt || '');

// ---------------------------------------------------------------- dates
export function dateToStr(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
export const todayStr = (d = new Date()) => dateToStr(d);

export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isDateStr(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = parseDate(s);
  return dateToStr(d) === s;
}

export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return dateToStr(d);
}

// whole days from a to b (b - a), immune to DST
export function diffDays(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

export function daysInMonth(y, m1) {
  return new Date(y, m1, 0).getDate();
}

export function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${pad2(nm)}-${pad2(Math.min(d, daysInMonth(ny, nm)))}`;
}

// whole months from a to b (completed months only)
export function monthsBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  let months = (by - ay) * 12 + (bm - am);
  if (bd < ad) months -= 1;
  return months;
}

export const weekday = s => parseDate(s).getDay(); // 0 = Sunday
export function startOfWeek(s) {
  // Monday-based weeks
  return addDays(s, -((weekday(s) + 6) % 7));
}
export const monthKey = s => s.slice(0, 7);
export const monthStart = s => s.slice(0, 7) + '-01';
export function monthEnd(s) {
  const [y, m] = s.split('-').map(Number);
  return `${y}-${pad2(m)}-${pad2(daysInMonth(y, m))}`;
}

// weeks (arrays of 7 date strings, Monday first) that cover the month containing s
export function monthGrid(s) {
  const first = monthStart(s);
  const last = monthEnd(s);
  const weeks = [];
  let cur = startOfWeek(first);
  while (cur <= last) {
    const week = [];
    for (let i = 0; i < 7; i++) week.push(addDays(cur, i));
    weeks.push(week);
    cur = addDays(cur, 7);
  }
  return weeks;
}

export function fmtDate(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`;
}
export function fmtDateShort(s) {
  if (!s) return '';
  const [, m, d] = s.split('-').map(Number);
  return `${d} ${MONTHS[m - 1].slice(0, 3)}`;
}
export function fmtDateLong(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return `${WEEKDAYS[weekday(s)]}, ${d} ${MONTHS[m - 1]} ${y}`;
}
export const weekdayName = (s, short = false) => (short ? WEEKDAYS[weekday(s)].slice(0, 3) : WEEKDAYS[weekday(s)]);
export function monthLabel(s) {
  const [y, m] = s.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function timeToMin(t) {
  if (typeof t !== 'string' || !/^\d{1,2}:\d{2}$/.test(t)) return NaN;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
export function minToTime(min) {
  return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
}
export function fmtTime12(t) {
  const min = typeof t === 'number' ? t : timeToMin(t);
  if (Number.isNaN(min)) return '';
  const h24 = Math.floor(min / 60);
  const m = min % 60;
  const ap = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad2(m)} ${ap}`;
}
export function fmtTimeRange(t, durMin) {
  const s = timeToMin(t);
  return `${fmtTime12(s)} – ${fmtTime12(s + durMin)}`;
}

// Indian financial year (1 Apr - 31 Mar). Returns e.g. '2627' for dates in FY 2026-27.
export function fyOf(s) {
  const [y, m] = s.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${pad2(start % 100)}${pad2((start + 1) % 100)}`;
}
export function fyRange(s) {
  const [y, m] = s.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

export function ageFrom(dob, today = todayStr()) {
  if (!dob || !isDateStr(dob)) return null;
  const months = monthsBetween(dob, today);
  if (months < 0) return null;
  return { years: Math.floor(months / 12), months: months % 12 };
}
export function fmtAge(dob, today) {
  const a = ageFrom(dob, today);
  if (!a) return '';
  return a.years >= 2 ? `${a.years} yrs` : `${a.years * 12 + a.months} mo`;
}

// ---------------------------------------------------------------- money (integer paise)
export function toPaise(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : NaN;
  const s = String(v ?? '').replace(/[₹,\s]/g, '');
  if (s === '') return 0;
  const m = s.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!m || (m[2] === '' && !m[3])) return NaN;
  const frac = m[3] || '';
  const third = frac[2] ? Number(frac[2]) : 0;
  let p = Number(m[2] || '0') * 100 + Number((frac + '00').slice(0, 2));
  if (third >= 5) p += 1;
  return m[1] ? -p : p;
}

function groupIndian(digits) {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

export function fmtINR(paise, { symbol = true, forceDecimals = false } = {}) {
  const p = Math.round(Number(paise) || 0);
  const neg = p < 0;
  const abs = Math.abs(p);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  let out = groupIndian(String(rupees));
  if (rem || forceDecimals) out += '.' + pad2(rem);
  return `${neg ? '-' : ''}${symbol ? '₹' : ''}${out}`;
}

export const mulPaise = (paise, qty) => Math.round(paise * qty);
export const paiseToInput = p => (p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2));

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function below100(n) {
  return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
}
function below1000(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? ONES[h] + ' Hundred' : '', r ? below100(r) : ''].filter(Boolean).join(' ');
}
// Amount in words using the Indian numbering system (Lakh, Crore).
export function amountInWords(paise) {
  const p = Math.abs(Math.round(paise));
  let rupees = Math.floor(p / 100);
  const ps = p % 100;
  if (rupees === 0 && ps === 0) return 'Zero Rupees Only';
  const parts = [];
  const crore = Math.floor(rupees / 10000000); rupees %= 10000000;
  const lakh = Math.floor(rupees / 100000); rupees %= 100000;
  const thousand = Math.floor(rupees / 1000); rupees %= 1000;
  if (crore) parts.push(below1000(crore) + ' Crore');
  if (lakh) parts.push(below100(lakh) + ' Lakh');
  if (thousand) parts.push(below100(thousand) + ' Thousand');
  if (rupees) parts.push(below1000(rupees));
  let words = parts.length ? parts.join(' ') + ' Rupees' : '';
  if (ps) words += (words ? ' and ' : '') + below100(ps) + ' Paise';
  return words + ' Only';
}

// ---------------------------------------------------------------- phone numbers
// Returns digits only in international form without '+', e.g. '917069831919'. Null if unusable.
export function normalizePhone(input, countryCode = '91') {
  if (input == null) return null;
  const raw = String(input).trim();
  if (!raw) return null;
  const intl = raw.startsWith('+') || raw.startsWith('00');
  let d = raw.replace(/\D/g, '');
  if (raw.startsWith('00')) d = d.slice(2);
  if (!intl) {
    d = d.replace(/^0+/, '');
    if (d.length === 10) d = countryCode + d;
    else if (!(d.length === 12 && d.startsWith(countryCode))) return null;
  }
  if (d.length < 8 || d.length > 15) return null;
  return d;
}
export function fmtPhone(digits) {
  if (!digits) return '';
  if (/^91\d{10}$/.test(digits)) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return '+' + digits;
}
// Indian mobile numbers start with 6-9; landlines can't receive WhatsApp.
export const isIndianMobile = digits => /^91[6-9]\d{9}$/.test(digits || '');
export function waLink(phoneDigits, text = '') {
  if (!phoneDigits) return '';
  return `https://wa.me/${phoneDigits}${text ? '?text=' + encodeURIComponent(text) : ''}`;
}

// ---------------------------------------------------------------- strings / collections
export function renderTemplate(tpl, vars) {
  // only the fields we supply are filled; a name like {constructor} or {toString} must not pull in anything built into JavaScript
  return String(tpl ?? '').replace(/\{(\w+)\}/g, (_, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? (vars[k] ?? '') : '') + '');
}
export function templateKeys(tpl) {
  return [...new Set([...String(tpl ?? '').matchAll(/\{(\w+)\}/g)].map(m => m[1]))];
}

export function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return String(v);
  let s = String(v);
  // spreadsheet formula-injection guard for user-entered text
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
export const toCsv = rows => rows.map(r => r.map(csvCell).join(',')).join('\r\n');

export const sum = (arr, f = x => x) => arr.reduce((a, x) => a + f(x), 0);
export const uniq = arr => [...new Set(arr)];
export function groupBy(arr, keyFn) {
  const m = new Map();
  for (const x of arr) {
    const k = keyFn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}
export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
export const firstName = name => String(name || '').trim().split(/\s+/)[0] || '';

// case/diacritic-insensitive search helper
export const norm = s => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
