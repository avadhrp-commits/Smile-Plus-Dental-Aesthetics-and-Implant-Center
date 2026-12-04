import { h, btn, icon, emptyState, statusBadge } from '../core/ui.js';
import { store } from '../core/store.js';
import { todayStr, addDays, fmtDateLong, fmtDateShort, fmtTime12, monthStart, monthEnd, timeToMin } from '../core/util.js';
import { appointmentsOn } from '../core/schedule.js';
import { totalCollected, totalExpenses, outstandingByPatient, invoiceTotals } from '../core/billing.js';
import { currentQueue, nowParts } from '../core/queue.js';
import { apptRow, section, queueButton, money, patientLink } from './shared.js';
import { openApptDetail, openAppointmentForm } from './appointments.js';
import * as actions from '../core/actions.js';
import { go } from '../core/nav.js';

function greeting() {
  const hr = new Date().getHours();
  return hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
}

export function render({ root }) {
  const today = todayStr();
  const now = nowParts();
  const all = store.list('appointments');
  const todays = appointmentsOn(all, today).filter(a => a.status !== 'cancelled');
  const tomorrow = appointmentsOn(all, addDays(today, 1)).filter(a => a.status !== 'cancelled' && a.status !== 'no-show');
  const next = todays.find(a => (a.status === 'scheduled' || a.status === 'confirmed') && timeToMin(a.time) >= now.min);
  const unresolved = all
    .filter(a => a.date < today && ['scheduled', 'confirmed', 'arrived', 'in-progress'].includes(a.status))
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
    .slice(0, 6);

  const payments = store.list('payments');
  const invoices = store.list('invoices');
  const collectedToday = totalCollected(payments, today, today);
  const collectedMonth = totalCollected(payments, monthStart(today), monthEnd(today));
  const spentMonth = totalExpenses(store.list('expenses'), monthStart(today), monthEnd(today));
  const billedMonth = invoices.filter(i => !i.voided && i.date >= monthStart(today) && i.date <= monthEnd(today)).reduce((a, i) => a + invoiceTotals(i).total, 0);
  const dues = outstandingByPatient(store.list('patients'), invoices, payments);
  const dueTotal = dues.reduce((a, r) => a + r.due, 0);
  const { items: queue, skipped } = currentQueue();
  const recalls = queue.filter(i => i.kind === 'recall').length;

  const stat = (label, value, sub, href, ico) =>
    h('a', { class: 'card stat link', href }, h('span', { class: 'label row', style: { gap: '.4rem' } }, icon(ico, 15), label), h('span', { class: 'value' }, value), h('span', { class: 'sub' }, sub));

  root.append(
    h('div', { class: 'row between', style: { marginBottom: '1rem' } },
      h('div', h('h2', { style: { fontSize: '1.45rem' } }, `${greeting()}${store.settings.doctors[0] ? ', ' + store.settings.doctors[0].name.split(' ').slice(0, 2).join(' ') : ''}`), h('span', { class: 'muted' }, fmtDateLong(today))),
      h('div', { class: 'row' }, btn('New appointment', () => openAppointmentForm({}), { kind: 'primary', ico: 'plus' }), btn('Open calendar', () => go('appointments'), { kind: 'secondary', ico: 'calendar' })),
    ),
    h('div', { class: 'cards', style: { marginBottom: '1rem' } },
      stat("Today's appointments", String(todays.length), next ? `Next: ${fmtTime12(next.time)} · ${store.get('patients', next.patientId)?.name || ''}` : todays.length ? 'All done for now' : 'Nothing booked', '#/appointments', 'calendar'),
      stat('WhatsApp to send', String(queue.length), queue.length ? `${recalls ? recalls + ' recall(s) · ' : ''}tap to review & send` : 'All caught up', '#/messages', 'chat'),
      stat('Collected today', money(collectedToday), `This month ${money(collectedMonth)}`, '#/reports', 'rupee'),
      stat('Outstanding dues', money(dueTotal), dues.length ? `${dues.length === 1 ? '1 patient owes' : dues.length + ' patients owe'} money` : 'Nobody owes anything', '#/billing?tab=dues', 'receipt'),
    ),
    h('div', { class: 'grid-main' },
      h('div', { class: 'stack' },
        section("Today's schedule", { right: btn('Calendar', () => go('appointments'), { kind: 'ghost', small: true, ico: 'calendar' }) },
          todays.length ? h('div', { class: 'list' }, todays.map(a => apptRow(a, { onOpen: x => openApptDetail(x.id) }))) : emptyState('calendar', 'No appointments today', 'Book one from the calendar or the + New button.'),
        ),
        unresolved.length > 0 && section('Needs attention', { subtitle: 'Past appointments that were never marked as completed, no-show or cancelled' },
          h('div', { class: 'list' }, unresolved.map(a => h('div', { class: 'list-item' },
            h('div', { class: 'time-col small' }, fmtDateShort(a.date), h('div', { class: 'muted' }, fmtTime12(a.time))),
            h('div', { class: 'body' }, h('span', { class: 'title' }, patientLink(a.patientId)), h('small', a.title || 'Appointment')),
            statusBadge(a.status),
            h('div', { class: 'row' },
              btn('Completed', () => actions.setAppointmentStatus(a.id, 'completed'), { small: true, kind: 'primary' }),
              btn('No-show', () => actions.setAppointmentStatus(a.id, 'no-show'), { small: true }),
              btn('Cancel', () => actions.setAppointmentStatus(a.id, 'cancelled'), { small: true, kind: 'ghost' }),
            ),
          ))),
        ),
      ),
      h('div', { class: 'stack' },
        section('WhatsApp to send', { right: btn('Open', () => go('messages'), { kind: 'ghost', small: true }) },
          queue.length ? h('div', { class: 'list' }, queue.slice(0, 6).map(it => h('div', { class: 'list-item' },
            h('div', { class: 'body' }, h('span', { class: 'title' }, it.patientName), h('small', [it.label, it.date ? ` · ${it.date === today ? 'today' : it.date === addDays(today, 1) ? 'tomorrow' : fmtDateShort(it.date)} ${fmtTime12(it.time)}` : (it.note ? ' · ' + it.note : '')])),
            queueButton(it),
          ))) : emptyState('check', 'Nothing to send', 'Confirmations, reminders and recalls will appear here when due.'),
          queue.length > 6 && h('p', { class: 'small muted', style: { marginTop: '.6rem' } }, `+ ${queue.length - 6} more`),
          skipped.length > 0 && h('div', { class: 'warn', style: { marginTop: '.6rem' } }, icon('alert', 16), `${skipped.length} upcoming appointment${skipped.length === 1 ? '' : 's'}: patient has no valid phone number`),
        ),
        section('Tomorrow', { subtitle: fmtDateLong(addDays(today, 1)) },
          tomorrow.length ? h('div', { class: 'list' }, tomorrow.map(a => apptRow(a, { actions: false, onOpen: x => openApptDetail(x.id) }))) : h('p', { class: 'muted' }, 'No appointments booked yet.'),
        ),
        section('This month', {},
          h('dl', { class: 'kv' },
            h('dt', 'Billed'), h('dd', money(billedMonth)),
            h('dt', 'Collected'), h('dd', money(collectedMonth)),
            h('dt', 'Expenses'), h('dd', money(spentMonth)),
            h('dt', 'Net (cash)'), h('dd', { class: collectedMonth - spentMonth >= 0 ? 'pos' : 'neg' }, h('strong', money(collectedMonth - spentMonth))),
          ),
        ),
      ),
    ),
  );
}
