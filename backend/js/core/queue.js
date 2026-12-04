// Glue between the store and the pure message-queue logic.
import { store } from './store.js';
import { buildQueue } from './messages.js';
import { todayStr } from './util.js';

export function nowParts(d = new Date()) {
  return { date: todayStr(d), min: d.getHours() * 60 + d.getMinutes() };
}

export function currentQueue() {
  return buildQueue({
    patients: store.list('patients'),
    appointments: store.list('appointments'),
    invoices: store.list('invoices'),
    payments: store.list('payments'),
    messages: store.list('messages'),
    settings: store.settings,
    now: nowParts(),
  });
}
