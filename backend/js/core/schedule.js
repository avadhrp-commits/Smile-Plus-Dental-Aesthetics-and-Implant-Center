// Pure scheduling logic: working hours, conflicts, free slots, calendar lane layout.
import { timeToMin, minToTime, weekday, weekdayName, addDays } from './util.js';
import { APPT_STATUSES } from './defaults.js';

export const isActive = a => !!APPT_STATUSES[a.status]?.active;

export function holidayFor(settings, date) {
  return (settings.holidays || []).find(h => h.date === date) || null;
}

// Working sessions for a date as [startMin, endMin] pairs (empty on closed days / holidays).
export function sessionsFor(settings, date) {
  if (holidayFor(settings, date)) return [];
  const list = settings.hours?.[weekday(date)] || [];
  return list.map(([s, e]) => [timeToMin(s), timeToMin(e)]).filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s);
}

export function apptRange(a) {
  const s = timeToMin(a.time);
  return [s, s + (Number(a.durationMin) || 30)];
}
export const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];

export function findConflicts(appointments, cand, { ignoreId } = {}) {
  const r = apptRange(cand);
  return appointments.filter(
    a => a.id !== ignoreId && a.date === cand.date && a.doctorId === cand.doctorId && isActive(a) && overlaps(apptRange(a), r),
  );
}

// { ok: true } or { ok: false, reason }
export function checkHours(settings, date, time, durationMin) {
  const hol = holidayFor(settings, date);
  if (hol) return { ok: false, reason: `Clinic holiday${hol.label ? ': ' + hol.label : ''}` };
  const sessions = sessionsFor(settings, date);
  if (!sessions.length) return { ok: false, reason: `Clinic is closed on ${weekdayName(date)}s` };
  const s = timeToMin(time);
  const e = s + durationMin;
  if (Number.isNaN(s)) return { ok: false, reason: 'Invalid time' };
  if (sessions.some(([a, b]) => s >= a && e <= b)) return { ok: true };
  return { ok: false, reason: 'Outside working hours' };
}

// Start times ('HH:mm') where an appointment of durationMin fits and doesn't clash.
export function freeSlots(settings, appointments, date, doctorId, durationMin, { nowMin = -1 } = {}) {
  const step = settings.slotMin || 15;
  const busy = appointments.filter(a => a.date === date && a.doctorId === doctorId && isActive(a)).map(apptRange);
  const out = [];
  for (const [s, e] of sessionsFor(settings, date)) {
    // first slot aligned to the grid
    for (let t = Math.ceil(s / step) * step; t + durationMin <= e; t += step) {
      if (t < nowMin) continue;
      if (busy.some(b => overlaps(b, [t, t + durationMin]))) continue;
      out.push(minToTime(t));
    }
  }
  return out;
}

// First free slot on/after fromDate. `today` + `nowMin` stop it suggesting the past.
export function nextAvailable(settings, appointments, fromDate, doctorId, durationMin, { today, nowMin = -1, maxDays = 60 } = {}) {
  for (let i = 0; i <= maxDays; i++) {
    const date = addDays(fromDate, i);
    if (today && date < today) continue;
    const slots = freeSlots(settings, appointments, date, doctorId, durationMin, { nowMin: date === today ? nowMin : -1 });
    if (slots.length) return { date, time: slots[0] };
  }
  return null;
}

export function appointmentsOn(appointments, date, doctorId) {
  return appointments
    .filter(a => a.date === date && (!doctorId || a.doctorId === doctorId))
    .sort((a, b) => timeToMin(a.time) - timeToMin(b.time) || String(a.createdAt).localeCompare(String(b.createdAt)));
}

// Side-by-side lanes for overlapping blocks (only occurs when a double-booking is forced).
export function layoutLanes(dayAppts) {
  const items = [...dayAppts].sort((a, b) => timeToMin(a.time) - timeToMin(b.time));
  const placed = [];
  for (const appt of items) {
    const r = apptRange(appt);
    const used = new Set(placed.filter(p => overlaps(p.range, r)).map(p => p.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    placed.push({ appt, range: r, lane, lanes: 1 });
  }
  // lanes per overlap-connected cluster
  for (const p of placed) {
    const cluster = placed.filter(q => overlaps(q.range, p.range));
    p.lanes = Math.max(...cluster.map(q => q.lane)) + 1;
  }
  return placed.map(({ appt, lane, lanes }) => ({ appt, lane, lanes }));
}

// Visible time window for the day grid (hour-aligned), across all weekdays.
export function gridBounds(settings) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const sessions of Object.values(settings.hours || {})) {
    for (const [s, e] of sessions) {
      lo = Math.min(lo, timeToMin(s));
      hi = Math.max(hi, timeToMin(e));
    }
  }
  if (!Number.isFinite(lo)) return { start: 9 * 60, end: 20 * 60 };
  return { start: Math.floor(lo / 60) * 60, end: Math.ceil(hi / 60) * 60 };
}
