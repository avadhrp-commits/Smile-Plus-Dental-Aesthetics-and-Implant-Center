// Prescription logic (pure, no DOM): how a medicine line reads, tidy-up and validation before saving, the sentence about
// the next visit, which medicines the clinic uses most, and the plain data a prescription PDF is drawn from.
import { uid, fmtDate, fmtDateLong, fmtTime12, fmtAge, fmtPhone, normalizePhone, renderTemplate, norm } from './util.js';

const text = v => String(v ?? '').trim();

// "Tab. Amoxicillin 500 mg": the form prefix is left out for 'Other'.
export const medicineName = m => [m.form && m.form !== 'Other' ? m.form : '', m.name, m.strength].map(text).filter(Boolean).join(' ');

export const newRxLine = (o = {}) => ({ id: uid(), form: 'Tab.', name: '', strength: '', pattern: '1-0-1', timing: 'After food', days: 5, note: '', ...o });

// A routine medicine from the Medicines page becomes a line of today's prescription.
export const lineFromMedicine = m => newRxLine({ form: m.form || 'Tab.', name: m.name, strength: m.strength || '', pattern: m.pattern || '1-0-1', timing: m.timing || 'After food', days: m.days ?? 5, note: m.note || '' });

// Morning-afternoon-night patterns in words: "1-0-1" -> "Morning, night". Anything else is returned unchanged ('' if none).
export function patternWords(pattern) {
  const p = text(pattern);
  const m = /^(\d+(?:\/\d+)?)-(\d+(?:\/\d+)?)-(\d+(?:\/\d+)?)$/.exec(p);
  if (m) {
    const on = [m[1], m[2], m[3]].map(x => x !== '0');
    const names = ['morning', 'afternoon', 'night'].filter((_, i) => on[i]);
    if (!names.length) return '';
    if (names.length === 3) return 'Morning, afternoon, night';
    return names[0][0].toUpperCase() + names[0].slice(1) + (names[1] ? ', ' + names[1] : '');
  }
  if (/^1-1-1-1$/.test(p)) return '4 times a day';
  return '';
}

export const daysText = d => (Number(d) > 0 ? `${Math.round(Number(d))} day${Number(d) === 1 ? '' : 's'}` : '');

// One line as plain text, e.g. "Tab. Amoxicillin 500 mg: 1-0-1, after food, 5 days".
export function lineSummary(l) {
  const parts = [text(l.pattern), text(l.timing).toLowerCase(), daysText(l.days)].filter(Boolean).join(', ');
  return `${medicineName(l)}${parts ? ': ' + parts : ''}${text(l.note) ? ' (' + text(l.note) + ')' : ''}`;
}

// Tidy the lines before saving. Blank rows are dropped; returns { lines, error } where error is a sentence for the user.
export function cleanRx(lines) {
  const out = [];
  for (const l of lines || []) {
    const name = text(l.name);
    if (!name) {
      if (text(l.strength) || text(l.note)) return { lines: [], error: 'A medicine row has details but no medicine name.' };
      continue;
    }
    const days = l.days === '' || l.days == null ? 0 : Number(l.days);
    if (!Number.isFinite(days) || days < 0 || days > 365 || !Number.isInteger(days)) return { lines: [], error: `The number of days for ${name} must be a whole number from 0 to 365.` };
    out.push({ id: l.id || uid(), form: l.form || 'Tab.', name, strength: text(l.strength), pattern: text(l.pattern), timing: text(l.timing), days, note: text(l.note) });
  }
  return { lines: out, error: '' };
}

// Medicines typed into a prescription that are not in the routine list yet (same name and strength ignoring case).
export const medKey = m => norm(`${m.name} ${m.strength || ''}`).replace(/\s+/g, ' ').trim();
export function newMedicines(routine, lines) {
  const have = new Set((routine || []).map(medKey));
  const out = [];
  for (const l of lines || []) {
    const k = medKey(l);
    if (!k || have.has(k)) continue;
    have.add(k);
    out.push({ id: uid(), form: l.form || 'Tab.', name: text(l.name), strength: text(l.strength), pattern: text(l.pattern), timing: text(l.timing), days: Number(l.days) || 0, note: text(l.note) });
  }
  return out;
}

// Routine medicines, most prescribed first (then A-Z), so the one-tap list puts the usual ones on top.
export function sortedMedicines(routine, visits) {
  const use = new Map();
  for (const v of visits || []) for (const l of v.rx || []) use.set(medKey(l), (use.get(medKey(l)) || 0) + 1);
  return [...(routine || [])].sort((a, b) => (use.get(medKey(b)) || 0) - (use.get(medKey(a)) || 0) || medicineName(a).localeCompare(medicineName(b)));
}

// The sentence about what happens next, for the PDF and the WhatsApp text. '' when nothing was decided.
export function nextVisitSentence({ date, time, finished } = {}) {
  if (date) return `Your next visit: ${fmtDateLong(date)}${time ? ' at ' + fmtTime12(time) : ''}.`;
  if (finished) return 'Your treatment is now complete.';
  return '';
}

export const hasRxContent = v => !!(v && ((v.rx || []).length || text(v.advice) || text(v.prescription)));

// Everything the PDF needs, as plain strings. `next` is { date, time } or null (taken from the booked appointment when saved).
export function buildRxData({ visit, patient, settings, next = null }) {
  const c = settings.clinic;
  const doctor = settings.doctors.find(d => d.id === visit.doctorId) || settings.doctors[0] || { name: '' };
  const age = fmtAge(patient?.dob);
  const gender = patient?.gender ? String(patient.gender).replace(/^./, s => s.toUpperCase()) : '';
  const phone = normalizePhone(patient?.phone);
  const medicines = (visit.rx || []).filter(l => text(l.name)).map((l, i) => ({
    n: i + 1, name: medicineName(l), dose: text(l.pattern), words: patternWords(l.pattern), when: text(l.timing), days: daysText(l.days), note: text(l.note),
  }));
  const allergies = text(patient?.medical?.allergies);
  return {
    clinic: { name: c.name, address: c.address, phone: c.phone, email: c.email, regNo: c.regNo, website: c.website },
    doctor: { name: doctor.name, qualification: text(settings.rx?.qualification) },
    patient: { name: patient?.name || '', ageSex: [age, gender].filter(Boolean).join(' / '), phone: phone ? fmtPhone(phone) : '', allergies },
    date: fmtDate(visit.date),
    complaint: text(visit.complaint),
    observation: text(visit.diagnosis),
    teeth: text(visit.teeth),
    treatment: text(visit.treatment),
    medicines,
    otherNotes: text(visit.prescription),
    advice: text(visit.advice).split(/\r?\n/).map(s => s.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean),
    next: next?.date ? nextVisitSentence(next).replace(/^Your next visit: /, '').replace(/\.$/, '') : '',
    finished: !!visit.finished && !next?.date,
    footer: renderTemplate(text(settings.rx?.footer), { clinicPhone: c.phone, clinicName: c.name }).trim(),
  };
}

// A file name for the PDF: "Prescription - Asha Patel - 2026-12-04.pdf" with characters Windows does not allow removed.
export const rxFileName = (patientName, date) => `Prescription - ${text(patientName) || 'patient'} - ${date}.pdf`.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ');

// The same prescription as a picture for WhatsApp: "Prescription - Asha Patel - 2026-12-04.jpg", or "... (page 2 of 3).jpg"
// when it runs over several pages (page is 1-based).
export const rxImageName = (patientName, date, page = 1, pages = 1) =>
  rxFileName(patientName, date).replace(/\.pdf$/, pages > 1 ? ` (page ${page} of ${pages}).jpg` : '.jpg');
