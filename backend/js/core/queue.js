// Glue between the store and the pure message-queue logic.
import { store } from './store.js';
import { buildQueue } from './messages.js';
import { todayStr } from './util.js';

export function nowParts(d = new Date()) {
  return { date: todayStr(d), min: d.getHours() * 60 + d.getMinutes() };
}

// The queue is asked for by the menu badge, the dashboard and the WhatsApp page, sometimes several times for one screen.
// Working it out walks every patient and appointment, so the answer is kept until the data changes or the minute turns over
// (same-day reminders depend on the time of day).
let kept = null;
export function currentQueue() {
  const now = nowParts();
  const key = `${store.version}|${now.date}|${now.min}`;
  if (kept && kept.key === key) return kept.value;
  const value = buildQueue({
    patients: store.list('patients'),
    appointments: store.list('appointments'),
    invoices: store.list('invoices'),
    payments: store.list('payments'),
    messages: store.list('messages'),
    settings: store.settings,
    now,
  });
  kept = { key, value };
  return value;
}
