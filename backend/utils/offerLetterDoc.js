// The offer letter: one fixed two-page template (US Letter), reproduced from the company's own offer letter. Page 1 is the
// letter, page 2 the salary break-up. Only the candidate's details and figures change; the one thing HR can add is a note.
// All positions are in points from the top-left of the page, measured on the company's letter.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { PDFDocument, StandardFonts, rgb, BlendMode } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { properCase } from './properCase.js';

const asset = (p) => readFileSync(fileURLToPath(new URL(`../assets/${p}`, import.meta.url)));
const FONTS = { regular: StandardFonts.TimesRoman, bold: StandardFonts.TimesRomanBold, boldItalic: StandardFonts.TimesRomanBoldItalic };

const W = 612, H = 792;
const LEFT = 80, WIDTH = 442;
const JUSTIFIED = 435.6;   // the justified paragraph stops a little short of the others
const BOTTOM = 692;   // "(Confidential)" may not sit lower than this: the footer artwork (its rule is at 699.8) starts under it
const BLACK = rgb(0, 0, 0), DARK = rgb(0.851, 0.851, 0.851), LIGHT = rgb(0.949, 0.949, 0.949);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dateParts = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? { y: m[1], m: Number(m[2]) - 1, d: Number(m[3]) } : null; };
export const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
/** "17th November 2026", with the "th" raised. */
const longDate = (iso, b = true) => { const p = dateParts(iso); return p ? [{ t: String(p.d), b }, { t: ordinal(p.d), b, sup: true }, { t: ` ${MONTHS[p.m]} ${p.y}`, b }] : [{ t: 'As mutually agreed', b }]; };
/** "18/Nov/2026" */
export const shortDate = (iso) => { const p = dateParts(iso); return p ? `${String(p.d).padStart(2, '0')}/${MONTHS[p.m].slice(0, 3)}/${p.y}` : ''; };
export const amount = (n) => (Math.round(Number(n) || 0) === 0 ? '-' : Math.round(Number(n)).toLocaleString('en-US'));

// one line: line breaks and tabs in a typed value would break the layout
const flat = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
// the PDF's Times font covers Western European characters only
const PRINTABLE = /^[\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u0160\u0161\u017D\u017E\u0152\u0153\u0178\u20AC\u2122]*$/;
/** Whether a typed value can be printed on the letter as it is. */
export const printable = (v) => PRINTABLE.test(flat(v));
// nothing the font cannot draw: accents it lacks are dropped, anything else shows as "?"
export const safe = (v) => [...flat(v)].map((ch) => (PRINTABLE.test(ch) ? ch : ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '') || '?')).join('');

/** The longest note that still fits on page 1. */
export const NOTE_MAX = 400;
/** Whether the note can be printed: the Times characters, and the rupee sign. */
export const printableNote = (v) => printable(String(v ?? '').replace(/\u20B9/g, ''));

/** "Note: …" as the company letter writes it, rupee amounts in bold. Times has no rupee sign: it comes from another font. */
export function noteRuns(note) {
  const text = flat(note).replace(/^note\s*[:\-]\s*/i, '');
  const runs = [{ t: 'Note: ', b: true }];
  text.split(/(\u20B9\s?[\d,]*(?:\.\d+)?(?:\/-)?)/).forEach((part, i) => {
    if (!part) return;
    // safe() trims, and the spaces around an amount matter
    const keep = (x) => (x.trim() ? `${/^\s/.test(x) ? ' ' : ''}${safe(x)}${/\s$/.test(x) ? ' ' : ''}` : x);
    if (i % 2) runs.push({ t: '\u20B9', f: 'rupee' }, { t: keep(part.slice(1)), b: true });
    else runs.push({ t: keep(part) });
  });
  return runs;
}

/** Above this annual CTC the variable component is VPP, not bonus — the Salary Structure rule. */
export const VPP_ABOVE = 1000000;

export const JOINING_DOCUMENTS = [
  'Proof of address & ID (Local & Permanent).',
  'Five color recent passport-size photos (Not older than three months)',
  'Photocopies of your 10th,12th certificate & highest degree certificates,',
  'Offer, Appointment & Increment Letters (Past3)',
  'Proof of work experience – Experience / relieving letter (Past3)',
  'Last 3 months salary slips & 6 months bank statement.',
];

/** The wording of page 1 for one offer, block by block, each at its place on the company letter. */
export function letterBlocks(o) {
  const designation = safe(o.designation), location = safe(o.location);
  const department = /\bdepartment$/i.test(safe(o.department)) ? safe(o.department) : `${safe(o.department)} Department`;
  const B = (t) => ({ t, b: true }), R = (t) => ({ t });
  const P = (y, runs, extra = {}) => ({ y, runs, size: 10.4, lead: 12, lines: 1, ...extra });
  const note = flat(o.note);
  return [
    P(177, longDate(o.issueDate), { size: 9.5 }),
    P(202, [R('Dear '), B([safe(o.salutation), safe(o.name)].filter(Boolean).join(' '))], { size: 9.5 }),
    P(227, [B('Congratulation!!')], { size: 9.5 }),
    P(251, [B('Subject'), R(':  Offer to the Post of '), B(`${designation},`)], { size: 9.5 }),
    P(273, [R('We are pleased to offer you the position of '), B(designation), R(' in the '), B(department), R(' in '), B(location), R(' location with '), B('MaxVolt Energy Industries Limited'), R('.')], { lines: 2, justify: true }),
    P(306, [R('We trust that your knowledge, skills and experience will be among our most valuable assets. As discussed, and agreed with you, you will be eligible to receive the following beginning on your joining date:')], { lines: 3 }),
    P(351, [B(`Salary: Annual CTC- INR ${Math.round(Number(o.annualCTC) || 0).toLocaleString('en-US')}/-`)], { x: 121, bullet: 'dot' }),
    P(363, [B('Date of Joining:  '), ...longDate(o.joiningDate)], { x: 121, bullet: 'dot' }),
    P(375, [B('Documentation:  '), ...longDate(o.joiningDate)], { x: 121, bullet: 'dot' }),
    // the note takes its own lines (none are reserved for it) and a gap; what follows moves down
    ...(note ? [P(395, noteRuns(note), { lines: 0, after: 8 })] : []),
    P(395, [R('This offer letter is valid until '), ...longDate(o.validDate), R('. Please send a signed copy of this letter indicating your acceptance to join and a resignation acceptance letter from your current employer to our HR.')], { lines: 2 }),
    P(427, [R('The joining formalities and induction will be carried out in our Ghaziabad office. Please submit the following documents to HR at the time of your joining:')], { lines: 2 }),
    ...JOINING_DOCUMENTS.map((t, i) => P([462, 472.6, 483.4, 494.2, 505, 515.8][i], [R(t)], { x: 114, size: 9.5, lead: 10.8, bullet: 'arrow' })),
    P(548, [R('We look forward to welcome you aboard.')]),
    P(569, [R('Sincerely,')]),
  ];
}

// the page draws letter by letter without kerning, so text is measured the same way
export const widthOf = (font, t, size) => [...t].reduce((s, ch) => s + font.widthOfTextAtSize(ch, size), 0);

/** Words of mixed-style text broken into lines no wider than `width`. */
export function wrap(runs, fonts, size, width) {
  const words = [];
  let open = false;   // the previous run ended inside a word
  for (const r of runs) {
    const font = fonts[r.f || (r.b ? 'bold' : 'regular')], s = r.sup ? size * 0.65 : size;
    // runs of spaces are kept: "Joining:  18th" has two
    for (const part of r.t.split(/( )/)) {
      if (part === ' ') { if (!open && words.length) words[words.length - 1].gap += widthOf(font, ' ', size); else if (words.length) words[words.length - 1].gap = widthOf(font, ' ', size); open = false; continue; }
      if (!part) continue;
      const piece = { t: part, font, size: s, rise: r.sup ? size * 0.38 : 0, w: widthOf(font, part, s) };
      if (open) { const last = words[words.length - 1]; last.pieces.push(piece); last.w += piece.w; }
      else words.push({ pieces: [piece], w: piece.w, gap: 0 });
      open = true;
    }
  }
  const lines = [[]];
  let used = 0;
  for (const word of words) {
    const line = lines[lines.length - 1], prev = line[line.length - 1];
    const next = used + (prev ? prev.gap : 0) + word.w;
    if (prev && next > width + 0.5) { lines.push([word]); used = word.w; }
    else { line.push(word); used = next; }
  }
  return lines;
}

/** Page 1 laid out at a text scale: every drawing position, and where it ends. */
function layoutLetter(o, fonts, k) {
  const out = [];
  let shift = 0;
  for (const b of letterBlocks(o)) {
    const x = b.x || LEFT, size = b.size * k, lead = b.lead * k;
    const lines = wrap(b.runs, fonts, size, b.justify ? JUSTIFIED : LEFT + WIDTH - x);
    out.push({ ...b, x, size, lead, wrapped: lines, y: b.y + shift });
    shift += lines.length * lead - b.lines * b.lead + (b.after || 0);
  }
  return { blocks: out, shift };
}

function drawers(page, fonts) {
  const text = (t, x, y, font, size) => page.drawText(t, { x, y: H - y, font, size, color: BLACK });
  const line = (x1, y1, x2, y2, thickness = 0.6) => page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness, color: BLACK });
  const underlined = (t, x, y, font, size) => { text(t, x, y, font, size); line(x, y + 1.6, x + widthOf(font, t, size), y + 1.6, size / 16); };
  const centred = (t, cx, y, font, size) => text(t, cx - widthOf(font, t, size) / 2, y, font, size);
  /** right-aligned, made smaller when it would not fit into `max` */
  const right = (t, rx, y, font, size, max = Infinity) => { const s = Math.min(size, (size * max) / widthOf(font, t, size) || size); text(t, rx - widthOf(font, t, s), y, font, s); };
  /** a fixed piece taken from the company letter; `y` is its top */
  const art = (image, x, y, w, h, opts = {}) => page.drawImage(image, { x, y: H - y - h, width: w, height: h, ...opts });
  return { text, line, underlined, centred, right, art };
}

function drawLetter(page, fonts, art, o) {
  let laid;
  for (let k = 1; k >= 0.7; k -= 0.03) { laid = layoutLetter(o, fonts, k); if (666 + laid.shift <= BOTTOM) break; }
  const d = drawers(page, fonts);
  d.art(art.title, 246, 139, 120, 20);
  for (const b of laid.blocks) {
    if (b.bullet === 'dot') page.drawCircle({ x: 107.5, y: H - (b.y - 3.4), size: 2.4, color: BLACK });
    if (b.bullet === 'arrow') page.drawSvgPath('M0 0 L8 3.2 L0 6.4 L2.4 3.2 Z', { x: 97.5, y: H - (b.y - 6.3), color: BLACK, borderWidth: 0 });
    b.wrapped.forEach((words, n) => {
      const natural = words.reduce((s, w, i) => s + w.w + (i < words.length - 1 ? w.gap : 0), 0);
      const extra = b.justify && n < b.wrapped.length - 1 && words.length > 1 ? (JUSTIFIED - natural) / (words.length - 1) : 0;
      let x = b.x;
      for (const w of words) {
        for (const p of w.pieces) { d.text(p.t, x, b.y + n * b.lead - p.rise, p.font, p.size); x += p.w; }
        x += w.gap + extra;
      }
    });
  }
  // signatures and the company stamp
  const s = laid.shift, bold = fonts.bold, size = 9.5;
  const rows = [593, 605.5, 618, 630.5, 643];
  d.text('For Maxvolt Energy Industries Limited', 88, rows[0] + s, bold, size);
  d.text('Manager – HR_______________________', 88, rows[2] + s, bold, size);
  d.text('Date:', 88, rows[3] + s, bold, size);
  d.text('Signature:', 88, rows[4] + s, bold, size);
  ['I accept the offer on the terms and conditions as', 'described in this letter', 'Employee Name__________________________', 'Date:', 'Signature:']
    .forEach((t, i) => d.text(t, 316, rows[i] + s, bold, size));
  d.art(art.stamp, 202, 524.2 + s, 104.1, 123.4, { blendMode: BlendMode.Multiply });   // the words under it stay readable
  d.art(art.confidential, 246, 655 + s, 92, 15);
}

/** The salary table of page 2: [kind, label, annual, monthly], each row between two of the measured lines. */
export function salaryTableRows(sal, annualCTC) {
  const row = (label, a, m) => ['row', label, amount(a), amount(m)];
  return [
    ['head', 'Salary Head', 'Annually', 'Monthly'],
    ['span', 'Earnings'],
    row('Basic', sal.basic_annual, sal.basic_monthly),
    row('HRA', sal.hra_annual, sal.hra_monthly),
    row('Conveyance', sal.conveyance_annual, sal.conveyance_monthly),
    ['blank'],
    ['total', 'Total Gross Salary (A)', amount(sal.gross_annual), amount(sal.gross_monthly)],
    ['section', 'Deduction'],
    row('PF Employee Contribution', sal.pf_emp_annual, sal.pf_emp_monthly),
    row('ESI Employee Contribution', sal.esi_emp_annual, sal.esi_emp_monthly),
    ['blank'],
    ['total', 'Total Deduction (B)', amount(sal.deduction_annual), amount(sal.deduction_monthly)],
    ['net', 'Total Net Salary(A-B)', amount(sal.net_annual), amount(sal.net_monthly)],
    ['section', 'Contribution'],
    row('PF Employer Contribution', sal.pf_employer_annual, sal.pf_employer_monthly),
    row('ESI Employer Contribution', sal.esi_employer_annual, sal.esi_employer_monthly),
    row('Medical', sal.medical_annual, sal.medical_monthly),
    row(Number(annualCTC) > VPP_ABOVE ? 'VPP' : 'Bonus', sal.bonus_annual, sal.bonus_monthly),
    ['total', 'Total Contribution (C)', amount(sal.contribution_annual), amount(sal.contribution_monthly)],
    ['net', 'Annually CTC (A+C)', amount(annualCTC), amount(Number(annualCTC) / 12)],
  ];
}
const ROW_LINES = [350.4, 362.9, 376, 388.5, 400.8, 418.4, 437.8, 450.6, 462.9, 477.7, 489.7, 502.2, 515, 527.8, 540, 552.3, 564.6, 576.9, 589.7, 602.5];

function drawSalary(page, fonts, art, o) {
  const d = drawers(page, fonts), { regular, bold, boldItalic } = fonts, size = 9.5;
  const box = (x, y, w, h, extra) => page.drawRectangle({ x, y: H - y - h, width: w, height: h, ...extra });
  const frame = { borderColor: BLACK, borderWidth: 0.9 };
  box(80, 152.5, 435.6, 516.5, frame);
  box(102, 166, 392, 487, frame);
  d.line(102, 225.6, 494, 225.6, 0.9);
  d.line(102, 299.4, 494, 299.4, 0.9);

  const RX = 470.6;
  d.right('M/S MAXVOLT ENERGY INDUSTRIES LIMITED', RX, 188, bold, size);
  d.right('E- 82, Bulandshahr Road Industrial Area', RX - 2, 199.6, regular, size);
  d.right('Ghaziabad, UP - 201009', RX, 211, regular, size);
  // a long value takes a second line, and the four rows close up to stay inside their box
  const details = [['Employee Name', o.name], ['Designation', o.designation], ['Department', o.department], ['Date of Joining', shortDate(o.joiningDate)]]
    .map(([label, value]) => ({ label, lines: wrap([{ t: safe(value), b: true }], fonts, size, 250).map((words) => words.map((w) => w.pieces.map((p) => p.t).join('')).join(' ')) }));
  const count = details.reduce((n, x) => n + x.lines.length, 0);
  const step = count > 4 ? Math.min(12.4, 49 / (count - 1)) : 12.4;
  let y = count > 4 ? 242 : 248;
  for (const { label, lines } of details) {
    d.text(label, 126, y, bold, size);
    for (const t of lines) { d.right(t, RX, y, bold, Math.min(size, step), 250); y += step; }
  }
  const title = 'Break-up of various components of Salary';
  d.underlined(title, 297 - widthOf(boldItalic, title, size) / 2, 322.5, boldItalic, size);

  const X = [123.8, 303.9, 395.9, 472];
  const draw = ([kind, label, annual, monthly], top, bottom) => {
    const base = bottom - 3.1;
    const fill = kind === 'head' || kind === 'net' ? DARK : kind === 'total' ? LIGHT : null;
    if (fill) box(X[0], top, X[3] - X[0], bottom - top, { color: fill });
    d.line(X[0], top, X[3], top); d.line(X[0], bottom, X[3], bottom);
    d.line(X[0], top, X[0], bottom); d.line(X[3], top, X[3], bottom);
    if (kind !== 'span') { d.line(X[1], top, X[1], bottom); d.line(X[2], top, X[2], bottom); }
    const strong = ['head', 'total', 'net'].includes(kind), font = strong ? bold : regular;
    if (kind === 'span' || kind === 'section') d.underlined(label, X[0] + 1, base, bold, size);
    else if (strong) d.centred(label, (X[0] + X[1]) / 2, base, bold, size);
    else if (label) d.text(label, X[0] + 1, base, regular, size);
    if (annual) d.right(annual, X[2] - 5.5, base, font, size);
    if (monthly) d.right(monthly, X[3] - 4.5, base, font, size);
  };
  const rows = salaryTableRows(o.sal, o.annualCTC);
  const ctc = rows.pop();
  rows.forEach((r, i) => draw(r, ROW_LINES[i], ROW_LINES[i + 1]));
  draw(ctc, 628, 640.8);
  d.art(art.confidential, 260, 676, 92, 15);
}

/**
 * The offer letter as a PDF. `o` = { salutation, name, designation, department, location, issueDate, joiningDate,
 * validDate (all YYYY-MM-DD), annualCTC, sal (from computeOfferSalary), note (optional) }.
 */
export async function buildOfferLetterDoc(offer) {
  const o = { ...offer, ...Object.fromEntries(['name', 'designation', 'department', 'location'].map((k) => [k, properCase(offer[k])])) };
  const pdf = await PDFDocument.create();
  const fonts = {};
  for (const [k, name] of Object.entries(FONTS)) fonts[k] = await pdf.embedFont(name);
  if (String(o.note || '').includes('\u20B9')) {
    pdf.registerFontkit(fontkit);
    fonts.rupee = await pdf.embedFont(asset('fonts/Poppins-SemiBold.ttf'), { subset: true });
  }
  const image = (file) => pdf.embedPng(asset(file));
  const letterhead = await image('offer-letterhead.png');
  const art = { title: await image('offer-title.png'), confidential: await image('offer-confidential.png'), stamp: await image('company-stamp.png') };
  const addPage = () => { const page = pdf.addPage([W, H]); page.drawImage(letterhead, { x: 0, y: 0, width: W, height: H }); return page; };
  drawLetter(addPage(), fonts, art, o);
  drawSalary(addPage(), fonts, art, o);
  pdf.setTitle(`Offer Letter - ${safe(o.name)}`);
  return Buffer.from(await pdf.save());
}
