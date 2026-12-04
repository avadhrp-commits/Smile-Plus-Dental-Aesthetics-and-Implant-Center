import { h, icon } from '../core/ui.js';

export const title = 'Help';

const topic = (heading, ...body) => h('details', { class: 'card help' }, h('summary', h('h3', heading)), h('div', { class: 'stack', style: { gap: '.6rem', marginTop: '.8rem' } }, ...body));
const ul = items => h('ul', { style: { margin: 0, paddingLeft: '1.2rem', display: 'grid', gap: '.3rem' } }, items.map(i => h('li', i)));

export function render({ root }) {
  root.append(h('div', { class: 'stack', style: { maxWidth: '860px' } },
    h('div', { class: 'card' }, h('h1', 'Smile+ Clinic Manager'), h('p', { class: 'muted', style: { margin: '.4rem 0 0' } }, 'One place for appointments, patient records, treatment plans, WhatsApp reminders and accounts. Everything is stored on this computer; nothing is sent to a server.')),

    topic('First steps (10 minutes)', ul([
      ['Open ', h('strong', 'Settings > Clinic'), ' and check the clinic name, phone, address and Google Maps link.'],
      ['Under ', h('strong', 'Settings > Services & prices'), ', enter your own prices. They start empty on purpose.'],
      ['Under ', h('strong', 'Settings > Hours & holidays'), ', check the opening hours and add holidays.'],
      ['Under ', h('strong', 'Settings > Backup & data'), ', choose a backup folder (one that Google Drive or OneDrive syncs) and set a backup passphrase.'],
      'Add your first patient, book an appointment, and try the WhatsApp page.',
      ['Want to look around first? Use ', h('strong', 'Settings > Backup & data > Load demo data'), '. It fills an empty app with fictional patients; "Erase all data" removes it again.'],
    ])),

    topic('A normal day at the front desk', ul([
      [h('strong', 'Book: '), 'New > Appointment (or click an empty slot on the calendar). The app warns about clashes and bookings outside opening hours.'],
      [h('strong', 'Confirm: '), 'After booking, tap "Send confirmation" in the message that appears. WhatsApp opens with the text ready.'],
      [h('strong', 'Visit: '), 'An appointment is only ever Confirmed, Completed or Cancelled. Press Completed (on the dashboard, the calendar or the appointment) and the visit page opens.'],
      [h('strong', 'Visit page: '), 'Write the observation, add medicines (tap a routine medicine, or type one), pick the advice, then choose what happens next: book the next visit, or "Treatment finished" if this was the last session. Save keeps everything with the patient.'],
      [h('strong', 'Prescription: '), 'On the visit page press "Save & send on WhatsApp" and the prescription goes to the patient as a picture (JPEG), in one tap. A PDF copy is kept in the patient\'s Documents. The PDF button downloads that copy and Print prints it.'],
      [h('strong', 'Bill: '), 'After Completed, press "Create invoice" (on the visit page or the appointment). Prices fill in from your services list; change anything per patient.'],
      [h('strong', 'Collect: '), 'Press "Receive" on the invoice. Part payments, advances and refunds all work. Print or send the receipt.'],
      [h('strong', 'Follow up: '), 'Open WhatsApp > Ready to send each morning for reminders, recalls and payment nudges.'],
    ])),

    topic('Medicines and prescriptions', ul([
      [h('strong', 'Routine medicines: '), 'Open Medicines and add the medicines you prescribe often, once, with the usual dose (1-0-1 means morning and night), when to take them (before or after food, after dinner...) and the number of days. The list starts empty on purpose: dosing is the doctor\'s decision. On the visit page they appear as one-tap buttons and you can change anything for a patient.'],
      [h('strong', 'Drafting a prescription: '), 'On the visit page you can also type any medicine that is not on the list. Tick "Remember new medicines" to add it to the routine list. "Repeat the prescription of..." copies the patient\'s last one.'],
      [h('strong', 'Prescriptions by day: '), 'Medicines > Prescriptions lists every prescription, newest first. Pick a day or search a patient, then press WhatsApp, PDF or Print.'],
      [h('strong', 'Sending the picture: '), 'On a phone or tablet the share sheet opens: choose WhatsApp and the patient\'s chat. On a computer the picture is copied and the WhatsApp chat opens: press Ctrl + V in the chat, then Send. If the browser will not copy it, the picture is saved to Downloads and you add it with the paperclip (Photos & videos). A WhatsApp link cannot attach a file by itself. A prescription with several pages is sent as several pictures.'],
      [h('strong', 'What is printed: '), 'Clinic name, address and phone (Settings > Clinic), the doctor\'s name, the patient\'s allergies, the medicines, advice and the next visit. Medicines > On the prescription sets the qualifications, the bottom line and the ready-made advice. The prescription is drawn as a picture of the page, so its text cannot be selected or copied.'],
    ])),

    topic('How WhatsApp sending works (and what it cannot do)', ul([
      'Pressing Send opens WhatsApp (the app or WhatsApp Web) with the patient\'s number and the message already typed. You press the final send button in WhatsApp.',
      'The app cannot send messages by itself and cannot tell whether a message was delivered or read. "Sent" means "opened in WhatsApp".',
      'Fully automatic reminders need the paid WhatsApp Business Platform and an always-on server. This app is deliberately offline; ask your developer if you want that later.',
      'Only message patients who have shared their number with you for this purpose. Use "Do not message" on a patient who asks to stop.',
      'A WhatsApp personal or Business app on the same phone number is enough. Use the WhatsApp Web login on the clinic computer.',
    ])),

    topic('Asking patients to pay (UPI) and keeping the proof', ul([
      [h('strong', 'Set it up once: '), 'Settings > UPI & QR. Enter the clinic\'s UPI ID, an optional payment link from your bank, and upload your QR picture.'],
      [h('strong', 'Payment reminders: '), 'WhatsApp > Ready to send shows who owes money. The message already contains the UPI ID (and link) and asks the patient to reply with a screenshot of the payment.'],
      [h('strong', 'The QR picture: '), 'WhatsApp links cannot attach a picture. Press Copy QR, open the chat, and paste with Ctrl + V. Or press Show QR and let the patient scan it from your screen. The QR is also printed on invoices that have a balance.'],
      [h('strong', 'When the screenshot arrives: '), 'Save it from WhatsApp, then attach it when you press Receive on the invoice (drop it in or paste with Ctrl + V). It is stored with that payment, invoice and patient.'],
      [h('strong', 'Documents page: '), 'Keep bills from vendors and labs, salary slips, cash records and any other picture or PDF. Add them from Expenses (when you record the expense), from a patient\'s Documents tab, or the Documents page.'],
      'Pictures are shrunk to a readable size to save space; PDFs are kept as they are (up to 8 MB). iPhone HEIC photos are not supported: share them as JPG.',
      'Copies of the files go into a "documents" folder next to your automatic backup. They are plain pictures, not covered by the backup passphrase, so keep that folder private.',
    ])),

    topic('Invoices, payments, advances and dues', ul([
      'Invoice numbers look like INV/2627/0001 and restart every 1 April (Indian financial year). Receipt numbers work the same way (RCP/...).',
      'A payment can be tied to an invoice or kept as an advance on the patient\'s account. If someone pays more than an invoice needs, the extra is kept as an advance.',
      'Invoices, payments and expenses are never deleted. Use Void with a reason; every change is kept in an audit log inside the backup.',
      'You cannot void an invoice that has payments. Void or reallocate the payments first.',
      'Tax defaults to 0%. Dental services are generally exempt from GST but please confirm with your CA before relying on that.',
    ])),

    topic('Treatment plans', ul([
      'Use a plan for treatments that happen in stages (implants, braces, full-mouth work). Add the stages with an estimate for each.',
      'Schedule a stage and it becomes a normal appointment. Completing that appointment ticks the stage off. Then bill the stage in one click.',
      'Print the estimate for the patient from the plan page. It states clearly that it is an estimate.',
    ])),

    topic('Phone, tablet and every desk (Cloud sync)', ul([
      [h('strong', 'What it does: '), 'keeps the same patients, appointments, bills and documents on every device that is connected. Add or change something on the phone and it appears on the reception computer, and the other way round.'],
      [h('strong', 'Set it up: '), 'Settings > Cloud sync has the steps (a free Supabase account, about 15 minutes, once). The longer guide is the file cloud/SETUP.md in the app folder.'],
      [h('strong', 'Each device: '), 'open the app (at its https address on a phone or tablet), go to Settings > Cloud sync, sign in with your own email and password, and enter the clinic passphrase. The first device chooses the passphrase.'],
      [h('strong', 'The cloud button at the top '), 'shows the state: Synced, Syncing, Offline (changes wait on the device and are sent later) or a problem to fix.'],
      [h('strong', 'Private: '), 'everything is encrypted on the device with the clinic passphrase before it is sent, so the cloud service only stores unreadable text. Write the passphrase down: if it is lost the cloud copy can never be opened.'],
      [h('strong', 'Two people, one record: '), 'the newest edit wins. If two desks are offline and both issue an invoice number, the clash is found afterwards and Billing offers to give one a new number.'],
      [h('strong', 'Not a backup: '), 'a record deleted by mistake is deleted on every device. Keep the backups below, and consider Supabase\'s paid plan for daily database backups.'],
    ])),

    topic('Your data, backups and moving to a new computer', ul([
      [h('strong', 'Without Cloud sync the data lives in this browser on this computer. '), 'If the browser data is cleared, the computer is replaced or the disk fails, it is gone unless you have backups. With Cloud sync a second copy is in your clinic cloud.'],
      'Turn on the automatic folder backup (Chrome or Edge). Also download a backup file now and then and keep one off the computer (pen drive or cloud).',
      'A downloaded backup file holds the list of documents but not the pictures themselves. The pictures are copied by the automatic folder backup; use Settings > Backup & data > Documents to copy or restore them.',
      'Set a backup passphrase so backup files are encrypted. Write the passphrase down: if it is lost the backups cannot be opened.',
      'To move to another computer: open the app there, go to Settings > Backup & data > Restore from a backup file.',
      'Always open the app from the same address (the same Start shortcut). A different address is a different, empty database.',
      'Use one window at a time. The app refuses to open twice so two windows never overwrite each other.',
      'To use several devices, turn on Cloud sync instead of moving backup files around.',
    ])),

    topic('Privacy and security', ul([
      'Patient data never leaves this computer except in the backups you make, the WhatsApp messages you choose to send and, if you turn on Cloud sync, the encrypted copy in your own clinic cloud.',
      'You stay signed in on this device for 1 hour after you last used the app, so a refresh or re-opening does not ask again. It asks for the User ID and password after that time away, after Sign out (bottom of the sidebar) and when the login is changed. Choose a shorter time in Settings > Security on a shared computer. The whole clinic shares one login.',
      'The sign-in keeps casual visitors out; it is not encryption. Protect the computer with a Windows password and BitLocker, and keep it updated.',
      'Backup files never contain the password, and restoring a backup never changes it.',
      'Erasing a patient\'s personal data keeps their invoices and payments (so your accounts still add up) but removes name, phone, address and notes.',
      'Keep patient records only as long as you need them and as the law and your professional body require. Ask your advisor if unsure.',
    ])),

    topic('Shortcuts and small things', ul([
      [h('kbd', '/'), ' or ', h('kbd', 'Ctrl + K'), ' jumps to patient search.'],
      'Clicking an empty slot on the day calendar starts a booking at that time.',
      'Every table with a CSV button opens straight in Excel.',
      'Reports > Print gives a clean one-page summary you can save as PDF.',
    ])),

    h('p', { class: 'small muted' }, [icon('shield', 14), ' Smile+ Clinic Manager runs entirely in your browser. Version 1.']),
  ));
}
