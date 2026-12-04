// Medicines: the clinic's routine medicines (with the usual dose, timing and days, so a prescription is a few taps),
// every prescription by day with one-click WhatsApp / PDF / print, and the details printed on the prescription.
import { h, btn, icon, field, optionEls, modal, toast, confirmDialog, tabs, emptyState, clear } from '../core/ui.js';
import { store } from '../core/store.js';
import { fmtDate, uid, norm, isDateStr } from '../core/util.js';
import { RX_FORMS, RX_PATTERNS, RX_TIMINGS } from '../core/defaults.js';
import { medicineName, sortedMedicines, medKey, hasRxContent } from '../core/rx.js';
import { go } from '../core/nav.js';
import { patientLink, section } from './shared.js';
import { sendPrescription, downloadPrescription, printPrescription } from './rxshare.js';

export const title = 'Medicines';
const rxUi = { q: '', date: '', limit: 60 };

// ------------------------------------------------------------------ routine medicines
function openMedicineForm(med) {
  const f = { form: 'Tab.', name: '', strength: '', pattern: '1-0-1', timing: 'After food', days: 5, note: '', ...(med || {}) };
  const err = h('small', { class: 'err' });
  const save = async () => {
    const name = String(f.name || '').trim();
    if (!name) { err.textContent = 'Enter the medicine name.'; return; }
    const days = f.days === '' || f.days == null ? 0 : Number(f.days);
    if (!Number.isInteger(days) || days < 0 || days > 365) { err.textContent = 'Days must be a whole number from 0 to 365.'; return; }
    const rec = { id: med?.id || uid(), form: f.form, name, strength: String(f.strength || '').trim(), pattern: String(f.pattern || '').trim(), timing: String(f.timing || '').trim(), days, note: String(f.note || '').trim() };
    if (store.settings.rx.medicines.some(m => m.id !== rec.id && medKey(m) === medKey(rec))) { err.textContent = 'This medicine is already in the list. Edit that one instead.'; return; }
    await store.updateSettings(s => { s.rx.medicines = med ? s.rx.medicines.map(m => (m.id === rec.id ? rec : m)) : [...s.rx.medicines, rec]; });
    m.close();
    toast(med ? 'Medicine updated' : 'Medicine added', { tone: 'ok' });
  };
  const m = modal({
    title: med ? 'Edit medicine' : 'Add a routine medicine', size: 'md',
    body: h('form', { onSubmit: e => { e.preventDefault(); save(); } },
      h('div', { class: 'form-grid' },
        field('Form', h('select', { onChange: e => (f.form = e.target.value) }, optionEls(RX_FORMS, f.form))),
        field('Medicine name', h('input', { type: 'text', value: f.name, placeholder: 'e.g. Amoxicillin', autofocus: true, onInput: e => (f.name = e.target.value) }), { required: true }),
        field('Strength', h('input', { type: 'text', value: f.strength, placeholder: 'e.g. 500 mg', onInput: e => (f.strength = e.target.value) })),
        field('Usual dose (morning-afternoon-night)', h('input', { type: 'text', list: 'med-patterns', value: f.pattern, autocomplete: 'off', onInput: e => (f.pattern = e.target.value) }), { hint: '1-0-1 means morning and night' }),
        field('When to take', h('input', { type: 'text', list: 'med-timings', value: f.timing, autocomplete: 'off', onInput: e => (f.timing = e.target.value) })),
        field('Usual number of days', h('input', { type: 'number', min: 0, max: 365, step: 1, value: f.days, onInput: e => (f.days = e.target.value === '' ? '' : Number(e.target.value)) })),
        field('Note (optional)', h('input', { type: 'text', value: f.note, placeholder: 'e.g. with warm water', onInput: e => (f.note = e.target.value) }), { wide: true }),
      ),
      h('datalist', { id: 'med-patterns' }, RX_PATTERNS.map(p => h('option', { value: p }))), h('datalist', { id: 'med-timings' }, RX_TIMINGS.map(p => h('option', { value: p }))), err),
    footer: [btn('Cancel', () => m.close(), { kind: 'ghost' }), btn('Save', save, { kind: 'primary', ico: 'check' })],
  });
}

function listTab(root) {
  const meds = sortedMedicines(store.settings.rx.medicines, store.list('visits'));
  root.append(section('Routine medicines', { subtitle: 'The medicines you prescribe often. On the visit page they appear as one-tap buttons, filled in with these usual details; you can change anything for a patient.', right: btn('Add medicine', () => openMedicineForm(null), { kind: 'primary', small: true, ico: 'plus' }) },
    meds.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', h('tr', ['Medicine', 'Dose', 'When', 'Days', 'Note', ''].map(t => h('th', t)))),
        h('tbody', meds.map(m => h('tr', null,
          h('td', h('strong', medicineName(m))), h('td', m.pattern || '-'), h('td', m.timing || '-'), h('td', m.days ? String(m.days) : '-'), h('td', m.note || ''),
          h('td', h('div', { class: 'row', style: { flexWrap: 'nowrap', gap: '.1rem' } },
            btn('', () => openMedicineForm(m), { kind: 'ghost', small: true, ico: 'edit', title: 'Edit' }),
            btn('', async () => { if (await confirmDialog({ title: 'Remove this medicine from the list?', message: `${medicineName(m)} stays on prescriptions already written.`, confirmLabel: 'Remove', danger: true })) await store.updateSettings(s => { s.rx.medicines = s.rx.medicines.filter(x => x.id !== m.id); }); }, { kind: 'ghost', small: true, ico: 'trash', title: 'Remove' }))))))))
      : emptyState('pill', 'No routine medicines yet', 'Add the medicines you prescribe often, with the usual dose and timing (for example before or after food, after dinner). Dosing is your decision, so nothing is pre-filled.', btn('Add the first medicine', () => openMedicineForm(null), { kind: 'primary', ico: 'plus' }))));
}

// ------------------------------------------------------------------ prescriptions by day
function rxTab(root) {
  const listBox = h('div');
  const paintList = () => {
    const q = norm(rxUi.q.trim());
    let rows = store.list('visits').filter(hasRxContent);
    if (isDateStr(rxUi.date)) rows = rows.filter(v => v.date === rxUi.date);
    if (q) rows = rows.filter(v => norm(store.get('patients', v.patientId)?.name).includes(q));
    rows.sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const total = rows.length;
    const filtered = !!(rxUi.date || q);
    clear(listBox).append(...[
      rows.length
        ? h('div', { class: 'list' }, rows.slice(0, rxUi.limit).map(v => {
          const meds = (v.rx || []).map(l => medicineName(l)).filter(Boolean);
          return h('div', { class: 'list-item', style: { alignItems: 'flex-start' } },
            h('div', { class: 'time-col' }, fmtDate(v.date)),
            h('div', { class: 'body' }, h('span', { class: 'title' }, patientLink(v.patientId)), h('small', meds.length ? `${meds.length} medicine${meds.length === 1 ? '' : 's'}: ${meds.join(', ')}` : 'Advice only')),
            h('div', { class: 'row' },
              h('button', { type: 'button', class: 'btn btn-wa btn-sm', onClick: () => sendPrescription(v.id), title: 'Send this prescription as a picture on WhatsApp' }, icon('whatsapp', 15), h('span', 'WhatsApp')),
              btn('PDF', () => downloadPrescription(v.id), { small: true, ico: 'download' }),
              btn('', () => printPrescription(v.id), { small: true, kind: 'ghost', ico: 'print', title: 'Print' }),
              btn('', () => go('visit/' + v.id), { small: true, kind: 'ghost', ico: 'edit', title: 'Open and edit' })));
        }))
        : emptyState('plan', filtered ? 'No prescriptions match' : 'No prescriptions yet', filtered ? 'Try another day or name.' : 'Mark an appointment as Completed and fill in the visit page, and its prescription appears here.'),
      total > rxUi.limit && h('div', { class: 'row', style: { justifyContent: 'center', marginTop: '.8rem' } }, btn(`Show more (${total - rxUi.limit} left)`, () => { rxUi.limit += 60; paintList(); })),
    ].filter(Boolean));
  };
  const day = h('input', { type: 'date', value: rxUi.date, 'aria-label': 'Day', style: { width: '165px' }, onChange: e => { rxUi.date = e.target.value; paintList(); } });
  const search = h('input', { type: 'search', placeholder: 'Search patient', value: rxUi.q, 'aria-label': 'Search patient', style: { maxWidth: '260px' }, onInput: e => { rxUi.q = e.target.value; paintList(); } });
  const filters = h('div', { class: 'row' }, search, day, btn('Clear', () => { rxUi.date = ''; rxUi.q = ''; day.value = ''; search.value = ''; paintList(); }, { kind: 'ghost', small: true, ico: 'x' }));
  root.append(section('Prescriptions', { subtitle: 'Every prescription written on the visit page, newest first. Pick a day to see only that day.', right: filters }, listBox));
  paintList();
}

// ------------------------------------------------------------------ what is printed
function setupTab(root) {
  const rx = store.settings.rx;
  const f = { qualification: rx.qualification, footer: rx.footer, advice: rx.advicePresets.join('\n') };
  const save = async () => {
    await store.updateSettings(s => {
      s.rx.qualification = f.qualification.trim();
      s.rx.footer = f.footer.trim();
      s.rx.advicePresets = f.advice.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    });
    toast('Saved', { tone: 'ok' });
  };
  root.append(h('section', { class: 'card stack' }, h('h2', 'On the prescription'),
    h('p', { class: 'small muted', style: { margin: 0 } }, 'The clinic name, address and phone come from Settings > Clinic, and the doctor\'s name from Settings > Doctors.'),
    h('div', { class: 'form-grid' },
      field('Doctor\'s qualifications', h('input', { type: 'text', value: f.qualification, placeholder: 'e.g. BDS, MDS (Prosthodontics)', onInput: e => (f.qualification = e.target.value) }), { hint: 'Printed under the doctor\'s name. The registration number is taken from Settings > Clinic.' }),
      field('Line at the bottom of every page', h('input', { type: 'text', value: f.footer, onInput: e => (f.footer = e.target.value) }), { hint: '{clinicPhone} is replaced by the clinic phone number.' }),
      field('Ready-made advice (one per line)', h('textarea', { rows: 6, onInput: e => (f.advice = e.target.value) }, f.advice), { wide: true, hint: 'These appear as tap-to-add buttons under Advice on the visit page.' })),
    h('div', { class: 'row' }, btn('Save', save, { kind: 'primary', ico: 'check' }))));
}

export function render({ root, params }) {
  const tab = ['list', 'rx', 'setup'].includes(params.get('tab')) ? params.get('tab') : 'list';
  root.append(tabs([['list', 'Routine medicines', store.settings.rx.medicines.length || null], ['rx', 'Prescriptions'], ['setup', 'On the prescription']], tab, k => go('medicines?tab=' + k)));
  const body = h('div');
  root.append(body);
  ({ list: listTab, rx: rxTab, setup: setupTab })[tab](body);
}
