// A minimal PDF writer (pure, no DOM): one picture per page. A prescription is drawn on a canvas by the browser, which
// can show any language the device has fonts for, then each page is saved as a JPEG and wrapped here into a PDF that
// opens everywhere and can be sent on WhatsApp. The text in such a PDF cannot be selected or searched.
//
//   buildPdf([{ jpeg: Uint8Array, width: px, height: px, pageW: pt, pageH: pt }], { title, created }) -> Uint8Array
const enc = new TextEncoder();
const pad = (n, len) => String(n).padStart(len, '0');
const num = n => String(Math.round(n * 100) / 100);

// PDF text strings: UTF-16BE in hex, so any title (names in Gujarati, Hindi...) is stored exactly
function hexString(s) {
  let out = 'FEFF';
  for (let i = 0; i < s.length; i++) out += pad(s.charCodeAt(i).toString(16).toUpperCase(), 4);
  return `<${out}>`;
}

const pdfDate = d => `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1, 2)}${pad(d.getUTCDate(), 2)}${pad(d.getUTCHours(), 2)}${pad(d.getUTCMinutes(), 2)}${pad(d.getUTCSeconds(), 2)}Z`;

export function buildPdf(pages, { title = '', created = new Date() } = {}) {
  if (!pages?.length) throw new Error('A PDF needs at least one page.');
  const chunks = [];
  const offsets = []; // byte offset of each object, index = object number
  let size = 0;
  const push = u8 => { chunks.push(u8); size += u8.length; };
  const str = s => push(enc.encode(s));
  const begin = n => { offsets[n] = size; str(`${n} 0 obj\n`); };

  push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // %PDF-1.4 + binary marker

  // 1 catalog, 2 page tree, 3 info; page i uses objects 4+3i (page), 5+3i (content), 6+3i (picture)
  begin(1); str('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  begin(2); str(`<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);
  begin(3); str(`<< /Title ${hexString(title)} /Producer (Smile+ Clinic Manager) /CreationDate (${pdfDate(created)}) >>\nendobj\n`);
  pages.forEach((p, i) => {
    const pageNo = 4 + i * 3;
    const draw = enc.encode(`q ${num(p.pageW)} 0 0 ${num(p.pageH)} 0 0 cm /Im0 Do Q`);
    begin(pageNo);
    str(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.pageW)} ${num(p.pageH)}] /Resources << /XObject << /Im0 ${pageNo + 2} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ${pageNo + 1} 0 R >>\nendobj\n`);
    begin(pageNo + 1);
    str(`<< /Length ${draw.length} >>\nstream\n`); push(draw); str('\nendstream\nendobj\n');
    begin(pageNo + 2);
    str(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
    push(p.jpeg); str('\nendstream\nendobj\n');
  });

  const count = 3 + pages.length * 3; // objects 1..count
  const xref = size;
  str(`xref\n0 ${count + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= count; n++) str(`${pad(offsets[n], 10)} 00000 n \n`);
  str(`trailer\n<< /Size ${count + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
