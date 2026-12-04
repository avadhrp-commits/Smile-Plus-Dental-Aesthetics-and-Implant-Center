// Lays a prescription out on A4 pages (pure, no DOM). The result is a list of drawing operations per page, in points
// (1/72 inch), so the same layout can be drawn onto a canvas for the PDF and checked in tests with a fake `measure`.
//
//   measure(text, font) -> width in points      font = { size, bold, italic, serif }
//   ops: { op: 'text', x, y, text, font, color, align }   y is the text baseline
//        { op: 'line', x1, y1, x2, y2, width, color }
//        { op: 'rect', x, y, w, h, fill }
export const PAGE = { w: 595.28, h: 841.89, m: 38 };
export const COLORS = { ink: '#1d1410', muted: '#6b5d54', brand: '#3a2418', gold: '#a8803d', panel: '#f6f0e6', head: '#ece1cf', line: '#d9ccb8', red: '#b3261e' };

const F = (size, o = {}) => ({ size, bold: false, italic: false, serif: false, ...o });

// Break text into lines no wider than maxW. Words stay whole unless one alone is wider than a line.
export function wrapText(t, font, maxW, measure) {
  const out = [];
  for (const para of String(t ?? '').split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let cur = '';
    for (const word of words) {
      const trial = cur ? cur + ' ' + word : word;
      if (measure(trial, font) <= maxW) { cur = trial; continue; }
      if (cur) { out.push(cur); cur = ''; }
      let piece = '';
      for (const ch of word) {
        if (piece && measure(piece + ch, font) > maxW) { out.push(piece); piece = ch; } else piece += ch;
      }
      cur = piece;
    }
    out.push(cur);
  }
  return out;
}

export function layoutRx(d, measure) {
  const { w, h, m } = PAGE;
  const left = m;
  const right = w - m;
  const width = right - left;
  const bottom = h - m - 28; // room for the footer
  const pages = [[]];
  let y = m;

  const put = (op) => pages[pages.length - 1].push(op);
  const text = (x, by, t, font, color = COLORS.ink, align = 'left') => put({ op: 'text', x, y: by, text: t, font, color, align });
  const rule = (y1, color = COLORS.line, width_ = 0.7, x1 = left, x2 = right) => put({ op: 'line', x1, y1, x2, y2: y1, width: width_, color });
  const lh = f => f.size * 1.34;
  const wrap = (t, f, maxW) => wrapText(t, f, maxW, measure);

  function newPage() {
    pages.push([]);
    y = m;
    text(left, y + 9, `${d.patient.name}  ·  ${d.date}  (continued)`, F(9, { bold: true }), COLORS.muted);
    rule(y + 15, COLORS.gold, 1);
    y += 26;
  }
  const need = hgt => { if (y + hgt > bottom) newPage(); };

  // ---- letterhead: clinic on the left, doctor on the right
  const nameFont = F(18, { bold: true, serif: true });
  const small = F(8.5);
  const leftLines = [
    ...wrap(d.clinic.address, small, width * 0.6),
    [d.clinic.phone && `Phone: ${d.clinic.phone}`, d.clinic.email].filter(Boolean).join('  ·  '),
    d.clinic.regNo && `Reg. no.: ${d.clinic.regNo}`,
  ].filter(Boolean);
  text(left, y + 17, d.clinic.name, nameFont, COLORS.brand);
  let ly = y + 17 + 4;
  for (const l of leftLines) { ly += lh(small); text(left, ly, l, small, COLORS.muted); }
  let ry = y + 13;
  if (d.doctor.name) { text(right, ry, d.doctor.name, F(12, { bold: true, serif: true }), COLORS.brand, 'right'); ry += lh(small) + 2; }
  for (const l of wrap(d.doctor.qualification, small, width * 0.36)) { text(right, ry, l, small, COLORS.muted, 'right'); ry += lh(small); }
  y = Math.max(ly, ry) + 9;
  rule(y, COLORS.gold, 1.6);
  y += 12;

  // ---- patient panel
  const nf = F(11.5, { bold: true });
  const meta = [d.patient.ageSex, d.patient.phone].filter(Boolean).join('  ·  ');
  const allergyLines = d.patient.allergies ? wrap(`Allergies: ${d.patient.allergies}`, F(9, { bold: true }), width - 24) : [];
  const panelH = 12 + lh(nf) + (meta ? lh(F(9.5)) : 0) + allergyLines.length * lh(F(9)) + 8;
  put({ op: 'rect', x: left, y, w: width, h: panelH, fill: COLORS.panel });
  let py = y + 12 + nf.size * 0.9;
  text(left + 12, py, d.patient.name, nf);
  text(right - 12, py, `Date: ${d.date}`, F(10, { bold: true }), COLORS.ink, 'right');
  if (meta) { py += lh(F(9.5)); text(left + 12, py, meta, F(9.5), COLORS.muted); }
  for (const l of allergyLines) { py += lh(F(9)); text(left + 12, py, l, F(9, { bold: true }), COLORS.red); }
  y += panelH + 12;

  // ---- findings: label on the left, text on the right
  const body = F(10);
  const labelW = 104;
  const labelled = (label, value) => {
    if (!value) return;
    const lines = wrap(value, body, width - labelW);
    lines.forEach((l, i) => {
      need(lh(body));
      if (i === 0) text(left, y + body.size, label.toUpperCase(), F(8, { bold: true }), COLORS.gold);
      text(left + labelW, y + body.size, l, body);
      y += lh(body);
    });
    y += 4;
  };
  labelled('Complaint', d.complaint);
  labelled('Observation', d.observation);
  labelled('Teeth / area', d.teeth);
  labelled('Treatment done', d.treatment);

  // ---- medicines table
  if (d.medicines.length || d.otherNotes) {
    need(60);
    y += 6;
    text(left, y + 17, 'Rx', F(21, { bold: true, italic: true, serif: true }), COLORS.brand);
    y += 28;
  }
  if (d.medicines.length) {
    const cw = { n: 22, dose: 100, when: 92, days: 54 };
    cw.name = width - cw.n - cw.dose - cw.when - cw.days;
    const x = { n: left, name: left + cw.n, dose: left + cw.n + cw.name, when: left + cw.n + cw.name + cw.dose, days: left + cw.n + cw.name + cw.dose + cw.when };
    const headRow = () => {
      put({ op: 'rect', x: left, y, w: width, h: 20, fill: COLORS.head });
      for (const [k, title] of [['n', '#'], ['name', 'MEDICINE'], ['dose', 'DOSE (M-A-N)'], ['when', 'WHEN'], ['days', 'FOR']]) text(x[k] + 5, y + 13.5, title, F(8, { bold: true }), COLORS.brand);
      y += 20;
    };
    need(20 + 40);
    headRow();
    const nameF = F(10, { bold: true });
    const noteF = F(8.5, { italic: true });
    const subF = F(8);
    for (const med of d.medicines) {
      const nameLines = wrap(med.name, nameF, cw.name - 8);
      const noteLines = med.note ? wrap(med.note, noteF, cw.name - 8) : [];
      const doseLines = [med.dose && { t: med.dose, f: F(10) }, ...(med.words ? wrap(med.words, subF, cw.dose - 8).map(t => ({ t, f: subF })) : [])].filter(Boolean);
      const whenLines = wrap(med.when, F(9.5), cw.when - 8);
      const heights = [nameLines.length * lh(nameF) + noteLines.length * lh(noteF), doseLines.reduce((a, l) => a + lh(l.f), 0), whenLines.length * lh(F(9.5)), lh(F(9.5))];
      const rowH = Math.max(...heights) + 10;
      if (y + rowH > bottom) { newPage(); headRow(); }
      let ny = y + 5;
      text(x.n + 5, ny + nameF.size, String(med.n), F(10), COLORS.muted);
      for (const l of nameLines) { ny += lh(nameF); text(x.name + 5, ny - 2.5, l, nameF); }
      for (const l of noteLines) { ny += lh(noteF); text(x.name + 5, ny - 2.5, l, noteF, COLORS.muted); }
      let dy = y + 5;
      for (const l of doseLines) { dy += lh(l.f); text(x.dose + 5, dy - 2.5, l.t, l.f, l.f === subF ? COLORS.muted : COLORS.ink); }
      let wy = y + 5;
      for (const l of whenLines) { wy += lh(F(9.5)); text(x.when + 5, wy - 2.5, l, F(9.5)); }
      if (med.days) text(x.days + 5, y + 5 + lh(F(9.5)) - 2.5, med.days, F(9.5));
      y += rowH;
      rule(y);
    }
    y += 6;
  }
  if (d.otherNotes) {
    for (const l of wrap(d.otherNotes, body, width)) { need(lh(body)); text(left, y + body.size, l, body); y += lh(body); }
    y += 6;
  }

  // ---- advice
  if (d.advice.length) {
    need(lh(body) * 2 + 10);
    y += 4;
    text(left, y + 8, 'ADVICE', F(8, { bold: true }), COLORS.gold);
    y += 14;
    for (const a of d.advice) {
      const lines = wrap(a, body, width - 14);
      lines.forEach((l, i) => {
        need(lh(body));
        if (i === 0) text(left + 2, y + body.size, '•', body, COLORS.gold);
        text(left + 14, y + body.size, l, body);
        y += lh(body);
      });
      y += 1.5;
    }
    y += 4;
  }

  // ---- what happens next
  if (d.next || d.finished) {
    const line = d.next ? `Next visit: ${d.next}` : 'Treatment completed. No further visit is needed for this.';
    const lines = wrap(line, F(10.5, { bold: true }), width - 24);
    const bh = 12 + lines.length * lh(F(10.5)) + 4;
    need(bh + 6);
    y += 4;
    put({ op: 'rect', x: left, y, w: width, h: bh, fill: COLORS.panel });
    lines.forEach((l, i) => text(left + 12, y + 12 + F(10.5).size * 0.9 + i * lh(F(10.5)), l, F(10.5, { bold: true }), COLORS.brand));
    y += bh + 6;
  }

  // ---- signature
  need(64);
  y += 30;
  rule(y, COLORS.ink, 0.7, right - 160, right);
  if (d.doctor.name) text(right, y + 12, d.doctor.name, F(10, { bold: true }), COLORS.ink, 'right');
  if (d.doctor.qualification) text(right, y + 24, d.doctor.qualification, F(8.5), COLORS.muted, 'right');

  // ---- footer and page numbers on every page
  const footLines = d.footer ? wrap(d.footer, F(8), width - 70).slice(0, 2) : [];
  pages.forEach((_, i) => {
    pages[i].push({ op: 'line', x1: left, y1: h - m - 18, x2: right, y2: h - m - 18, width: 0.5, color: COLORS.line });
    footLines.forEach((l, k) => pages[i].push({ op: 'text', x: left, y: h - m - 6 + k * 10 - (footLines.length - 1) * 5, text: l, font: F(8), color: COLORS.muted, align: 'left' }));
    if (pages.length > 1) pages[i].push({ op: 'text', x: right, y: h - m - 6, text: `Page ${i + 1} of ${pages.length}`, font: F(8), color: COLORS.muted, align: 'right' });
  });
  return { pages, page: PAGE };
}
