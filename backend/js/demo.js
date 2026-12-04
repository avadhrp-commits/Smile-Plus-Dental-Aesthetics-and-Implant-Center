// Fictional sample data so the app can be explored before real patients are entered.
// Phone numbers all start with 5 (not a valid Indian mobile range) so a WhatsApp link can never reach a real person.
// Demo data is only ever loaded into an empty app, and "Erase all data" in Settings removes it.
import { store } from './core/store.js';
import * as actions from './core/actions.js';
import { todayStr, addDays, addMonths } from './core/util.js';

const R = rupees => Math.round(rupees * 100);

export async function loadDemoData() {
  if (store.count('patients') || store.count('invoices') || store.count('appointments')) throw new Error('Demo data can only be loaded into an empty app.');
  const t = todayStr();
  const doctorId = store.settings.doctors.find(d => d.active !== false)?.id || store.settings.doctors[0].id;
  const blank = { flags: [], allergies: '', medications: '', notes: '' };
  const mk = (name, phone, gender, dob, referral, medical = {}) => actions.savePatient({ name, phone, gender, dob, referral, notes: 'Demo patient (fictional).', tags: [], medical: { ...blank, ...medical } });

  const asha = await mk('Asha Shah', '55555 00001', 'Female', '1988-04-12', 'Google Maps', { flags: ['Diabetes'] });
  const rohan = await mk('Rohan Mehta', '55555 00002', 'Male', '1992-09-03', 'Instagram');
  const kavya = await mk('Kavya Desai', '55555 00003', 'Female', '2001-01-20', 'Friend / family');
  const imran = await mk('Imran Qureshi', '55555 00004', 'Male', '1975-06-30', 'Walk-in', { flags: ['High / low blood pressure'], medications: 'Amlodipine 5 mg' });
  const meera = await mk('Meera Joshi', '55555 00005', 'Female', '1966-11-08', 'Doctor referral');
  const dev = await mk('Dev Patel', '55555 00006', 'Male', '2016-03-15', 'Friend / family');
  const sunita = await mk('Sunita Rao', '55555 00007', 'Female', '1983-02-25', 'Google search');
  const arjun = await mk('Arjun Nair', '55555 00008', 'Male', '1998-12-01', 'Google search');

  const appt = (patient, date, time, durationMin, title, status, extra = {}) => actions.saveAppointment({ patientId: patient.id, date, time, durationMin, doctorId, title, status, notes: '', ...extra });

  // history
  const sunitaOld = await appt(sunita, addMonths(t, -8), '11:00', 45, 'Scaling & polishing', 'completed');
  const kavyaConsult = await appt(kavya, addDays(t, -12), '16:00', 20, 'Consultation', 'completed');
  const imranRct = await appt(imran, addDays(t, -10), '10:30', 60, 'Root canal treatment', 'completed');
  await appt(rohan, addDays(t, -3), '15:00', 30, 'Follow-up', 'no-show');
  await appt(dev, addDays(t, -2), '17:00', 30, 'Pediatric dental care', 'scheduled'); // never marked - shows up under "needs attention"
  await appt(imran, addDays(t, -1), '11:30', 15, 'Follow-up', 'completed'); // completed but not billed yet

  // today and upcoming
  const rohanToday = await appt(rohan, t, '10:15', 20, 'Consultation', 'completed');
  await appt(asha, t, '11:00', 45, 'Scaling & polishing', 'in-progress');
  await appt(kavya, t, '16:00', 45, 'Tooth-coloured filling', 'scheduled');
  await appt(imran, t, '17:30', 60, 'Root canal treatment', 'confirmed');
  await appt(dev, addDays(t, 1), '15:30', 30, 'Pediatric dental care', 'scheduled');
  await appt(arjun, addDays(t, 5), '10:00', 20, 'Consultation', 'scheduled');

  // treatment plan: implant in three stages
  const plan = await actions.savePlan({
    patientId: meera.id, title: 'Implant - lower right molar', notes: 'Demo plan.', status: 'accepted',
    stages: [
      actions.newStage({ title: 'Consultation + CBCT scan', cost: R(2500), status: 'done', doneDate: addDays(t, -20), targetDate: addDays(t, -20) }),
      actions.newStage({ title: 'Dental implant', teeth: '46', cost: R(30000), gapDays: 14, targetDate: addDays(t, 1) }),
      actions.newStage({ title: 'Abutment & crown', teeth: '46', cost: R(12000), gapDays: 100, targetDate: addDays(t, 101) }),
    ],
  });
  await actions.scheduleStage(plan.id, plan.stages[1].id, { date: addDays(t, 1), time: '10:30', doctorId, durationMin: 60 });

  // invoices and payments
  const bill = async (patient, date, lines, source) => actions.saveInvoice({ patientId: patient.id, date, discount: 0, taxPct: 0, notes: '', source, items: lines.map(([desc, rate]) => ({ desc, qty: 1, rate: R(rate), discount: 0 })) });
  const pay = (patient, invoice, amount, date, mode) => actions.recordPayment({ patientId: patient.id, invoiceId: invoice ? invoice.id : null, amount: R(amount), date, mode });

  const iK = await bill(kavya, addDays(t, -12), [['Consultation', 500]], { apptId: kavyaConsult.id });
  await pay(kavya, iK, 500, addDays(t, -12), 'UPI');
  const iI = await bill(imran, addDays(t, -10), [['Root canal treatment', 6500]], { apptId: imranRct.id });
  await pay(imran, iI, 3000, addDays(t, -10), 'Cash'); // leaves a balance, so a payment reminder is suggested
  const iR = await bill(rohan, t, [['Consultation', 500]], { apptId: rohanToday.id });
  await pay(rohan, iR, 500, t, 'Cash');
  const iM = await actions.saveInvoice({ ...actions.draftInvoiceFromStage(plan.id, plan.stages[0].id), date: addDays(t, -20) });
  await pay(meera, iM, 2500, addDays(t, -20), 'Card');
  await pay(meera, null, 10000, addDays(t, -19), 'UPI'); // advance towards the implant
  await bill(sunita, addMonths(t, -8), [['Scaling & polishing', 1200]], { apptId: sunitaOld.id }).then(i => pay(sunita, i, 1200, addMonths(t, -8), 'Cash'));

  // expenses
  const first = t.slice(0, 7) + '-01';
  const lastMonth = addMonths(first, -1);
  const exp = (date, category, amount, vendor, mode = 'Bank transfer') => actions.saveExpense({ date, category, amount: R(amount), vendor, mode, note: '' });
  await exp(lastMonth, 'Rent', 25000, 'Landlord');
  await exp(addDays(first, -1), 'Salaries & wages', 18000, 'Reception staff');
  await exp(first, 'Rent', 25000, 'Landlord');
  await exp(addDays(t, -5), 'Dental lab bills', 4800, 'City Dental Lab', 'UPI');
  await exp(addDays(t, -4), 'Consumables & materials', 3200, 'Dental supplies', 'Cash');
  await exp(addDays(t, -2), 'Electricity & utilities', 2100, 'Electricity board', 'UPI');
}
