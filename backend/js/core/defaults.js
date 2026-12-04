// Default configuration. Everything here is editable in Settings; nothing is hard-wired.
// No prices are pre-filled: set your own under Settings > Services & prices.

export const PAYMENT_MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque', 'Other'];

export const EXPENSE_CATEGORIES = [
  'Dental lab bills',
  'Consumables & materials',
  'Instruments & equipment',
  'Rent',
  'Salaries & wages',
  'Electricity & utilities',
  'Marketing & advertising',
  'Maintenance & repairs',
  'Software & subscriptions',
  'Professional fees',
  'Sterilisation & waste disposal',
  'Miscellaneous',
];

// status -> label, colour token (see css), and whether it occupies the calendar
export const APPT_STATUSES = {
  scheduled: { label: 'Scheduled', tone: 'gold', active: true },
  confirmed: { label: 'Confirmed', tone: 'green', active: true },
  arrived: { label: 'Arrived', tone: 'blue', active: true },
  'in-progress': { label: 'In chair', tone: 'purple', active: true },
  completed: { label: 'Completed', tone: 'grey', active: true },
  cancelled: { label: 'Cancelled', tone: 'red', active: false },
  'no-show': { label: 'No-show', tone: 'red', active: false },
};

// What the front desk can set by hand. A new booking starts as 'scheduled' (not yet confirmed). Older records may still
// carry arrived / in-progress / no-show: they keep displaying and can still be completed or cancelled.
export const APPT_CHOICES = ['confirmed', 'completed', 'cancelled'];

// ---- prescriptions
// Dose patterns are written the way patients know them: morning-afternoon-night, so 1-0-1 is morning and night.
export const RX_FORMS = ['Tab.', 'Cap.', 'Syp.', 'Drops', 'Gel', 'Oint.', 'Mouthwash', 'Inj.', 'Other'];
export const RX_PATTERNS = ['1-0-1', '1-1-1', '1-0-0', '0-1-0', '0-0-1', '1-1-0', '0-1-1', '1-1-1-1', 'SOS (only when needed)', 'Apply locally'];
export const RX_TIMINGS = ['After food', 'Before food', 'Empty stomach', 'After breakfast', 'After lunch', 'After dinner', 'Before dinner', 'At bedtime', 'Any time'];
export const RX_DAYS = [3, 5, 7, 10, 14];

// Mirrors the intake checklist on the public patient-care page.
export const MEDICAL_FLAGS = [
  'Diabetes',
  'High / low blood pressure',
  'Heart disease',
  'Drug or medicine allergy',
  'Breathing problems / asthma',
  'Past surgery',
  'Ongoing medication',
  'Pregnancy',
];

export const REFERRAL_SOURCES = ['Walk-in', 'Google search', 'Google Maps', 'Instagram', 'Facebook', 'Justdial', 'Friend / family', 'Doctor referral', 'Other'];

const S = (name, durationMin = 30) => ({ name, durationMin, price: 0 });

export const DEFAULT_SERVICES = [
  S('Consultation', 20),
  S('Scaling & polishing', 45),
  S('Tooth-coloured filling', 45),
  S('Root canal treatment', 60),
  S('Crown / bridge', 45),
  S('Dental implant', 60),
  S('Smile design / veneers', 60),
  S('Teeth whitening', 60),
  S('Braces / aligners (adjustment)', 30),
  S('Extraction / oral surgery', 45),
  S('Pediatric dental care', 30),
  S('Denture', 45),
  S('X-ray (IOPA)', 15),
  S('Laser procedure', 30),
  S('Follow-up', 15),
];

// {placeholders} are filled per patient. Keep wording factual: no offers or promises.
export const DEFAULT_TEMPLATES = {
  confirmation: {
    label: 'Appointment confirmation',
    text:
      'Hello {patientName}, your appointment at {clinicName} is booked for {dateLong} at {time} with {doctor}.\n\n' +
      'Address: {address}\nLocation: {mapsLink}\n\n' +
      'To reschedule, please reply here or call {clinicPhone}.',
  },
  reminder: {
    label: 'Reminder (day before)',
    text:
      'Hello {patientName}, a gentle reminder of your appointment at {clinicName} on {dateLong} at {time}.\n' +
      'Please reply YES to confirm, or let us know if you need to reschedule.',
  },
  sameday: {
    label: 'Reminder (same day)',
    text: 'Hello {patientName}, we look forward to seeing you today at {time} at {clinicName}.\nLocation: {mapsLink}',
  },
  postvisit: {
    label: 'After visit',
    text:
      'Thank you for visiting {clinicName}, {patientName}. If you have any discomfort or questions about your treatment, ' +
      'message us here or call {clinicPhone}.',
  },
  recall: {
    label: 'Check-up recall',
    text:
      'Hello {patientName}, it has been {months} months since your last visit to {clinicName}. ' +
      'A routine check-up every 6 months helps catch small problems early. Reply here to book a convenient slot.',
  },
  due: {
    label: 'Payment reminder',
    // {payInfo} becomes the UPI ID / payment link from Settings > Billing, or nothing if none is set.
    text:
      'Hello {patientName}, this is a gentle reminder of a pending balance of {balance} at {clinicName}.\n\n' +
      '{payInfo}\n\n' +
      'After paying, please send us a screenshot of the payment here so we can update your account. Thank you.',
  },
  // sent by hand from the visit page, together with the prescription picture; {nextVisit} is a ready-made sentence or nothing
  rx: {
    label: 'Prescription (manual)',
    text:
      'Hello {patientName}, here is your prescription from {clinicName} dated {date}.\n\n' +
      '{nextVisit}\n\n' +
      'Please take the medicines exactly as written. If you have any problem, message us here or call {clinicPhone}.',
  },
  review: {
    label: 'Google review request (manual)',
    text:
      'Thank you for choosing {clinicName}, {patientName}. If you were happy with your visit, a short Google review would ' +
      'help others find us: {reviewLink}',
  },
  aftercare_extraction: {
    label: 'After-extraction care (manual)',
    text:
      'Care after tooth extraction - {clinicName}\n\n' +
      'DO\n- Bite firmly on the gauze for at least 1 hour.\n' +
      '- Apply ice on the outside of the cheek, 15 min on / 15 min off, for 2-3 hours.\n' +
      '- Eat only soft, cold foods for the first day or two.\n' +
      '- From day 2, rinse gently with lukewarm salt water after meals.\n\n' +
      "DON'T\n- Spit or rinse forcefully for 24 hours.\n- Touch the area with your finger or tongue.\n" +
      '- Smoke or use a straw for at least 24 hours.\n\n' +
      'Mild swelling for 1-2 days and slight bleeding for the first 10-12 hours is normal. ' +
      'If bleeding or pain continues beyond that, call us on {clinicPhone}.',
  },
};

// Bumped when a default template changes. migrateSettings() upgrades a template only if the clinic
// never edited it (its text still equals the old default), so customised wording is never overwritten.
export const TEMPLATES_REV = 4;
export const DEFAULT_AUTOLOCK_MIN = 60; // stay signed in for 1 hour of inactivity (it was 10 minutes before revision 4)
// The clinic's UPI ID for collecting payments (given by the owner, 2026-12-04). It goes into the {payInfo} line of the
// payment reminder and onto unpaid invoices. Change it any time in Settings > UPI & QR.
export const CLINIC_UPI_ID = 'yashasvi712-1@okaxis';
const LEGACY_DUE_TEXT =
  'Hello {patientName}, this is a gentle reminder of a pending balance of {balance} at {clinicName}. ' +
  'Please let us know if you have any questions about it.';
export function migrateSettings(s) {
  const rev = s.templatesRev || 1;
  if (rev < TEMPLATES_REV) {
    if (rev < 2 && s.templates?.due?.text === LEGACY_DUE_TEXT) s.templates.due.text = DEFAULT_TEMPLATES.due.text;
    // once: a clinic that has not entered a UPI ID yet starts with the clinic's own (never overwrites one that was typed)
    if (rev < 3 && s.billing && !String(s.billing.upiId || '').trim()) s.billing.upiId = CLINIC_UPI_ID;
    // once: the old starting value (10 minutes) becomes the new 1 hour; any other value was chosen by the clinic and stays
    if (rev < 4 && s.privacy && s.privacy.autoLockMin === 10) s.privacy.autoLockMin = DEFAULT_AUTOLOCK_MIN;
    s.templatesRev = TEMPLATES_REV;
  }
  return s;
}

const SESSIONS = [['10:00', '13:00'], ['15:00', '20:00']];

export function defaultSettings() {
  return {
    id: 'settings',
    clinic: {
      name: 'Smile+ Dental Aesthetics & Implant Center',
      phone: '+91 70698 31919',
      whatsapp: '917069831919',
      email: 'thesmileplus@gmail.com',
      address: 'B-320, Arjun Iconic, Opp. Satya-2, Rannapark, Ghatlodia, Ahmedabad - 380061',
      mapsLink: 'https://maps.app.goo.gl/Y56e8TESyDt7L5tAA',
      reviewLink: '',
      website: 'https://thesmileplus.in',
      regNo: '',
    },
    doctors: [{ id: 'doc-1', name: 'Dr. Yashasvi Patel', color: '#8C5A3C', active: true }],
    // keys are weekday numbers (0 = Sunday); each value is a list of [start, end] sessions
    hours: { 0: [], 1: SESSIONS, 2: SESSIONS, 3: SESSIONS, 4: SESSIONS, 5: SESSIONS, 6: SESSIONS },
    holidays: [], // { date, label }
    slotMin: 15,
    services: DEFAULT_SERVICES.map(s => ({ ...s })),
    templates: structuredClone(DEFAULT_TEMPLATES),
    templatesRev: TEMPLATES_REV,
    reminders: {
      confirmationOnBooking: true,
      reminderDaysBefore: 1,
      sameDay: true,
      postVisit: false,
      recallMonths: 6,
      recallCooldownDays: 90,
      dueAfterDays: 7,
      dueCooldownDays: 7,
    },
    billing: {
      invoicePrefix: 'INV',
      receiptPrefix: 'RCP',
      taxPct: 0, // dental care is generally GST-exempt; confirm with your CA before changing
      upiId: CLINIC_UPI_ID,
      payeeName: '', // name shown by UPI apps (optional)
      payLink: '', // optional https:// payment link, may contain {amount} {invoice} {upi} {name}
      upiQr: '', // the clinic's UPI QR image as a small data URL (uploaded in Settings)
      bankDetails: '',
      footerNote: 'Thank you for choosing Smile+.',
    },
    // The clinic's routine medicines are entered by the clinic on the Medicines page: dosing is the doctor's decision, so none
    // are pre-filled. Each: { id, form, name, strength, pattern, timing, days, note }.
    rx: {
      medicines: [],
      qualification: '', // printed under the doctor's name, e.g. "BDS, MDS"
      footer: 'Please take the medicines exactly as written. For any problem, call {clinicPhone}.',
      advicePresets: [
        'Brush gently twice a day with a soft brush.',
        'Rinse with lukewarm salt water after meals.',
        'Avoid very hot, hard or sticky food on the treated side.',
        'Do not spit or rinse forcefully for 24 hours after an extraction.',
        'Call us if pain, swelling or bleeding increases.',
      ],
    },
    expenseCategories: [...EXPENSE_CATEGORIES],
    privacy: { autoLockMin: DEFAULT_AUTOLOCK_MIN }, // minutes without activity before signing out, and how long a refresh or re-open stays signed in. The sign-in itself lives in the 'login' meta record (see core/login.js)
    counters: {},
  };
}
