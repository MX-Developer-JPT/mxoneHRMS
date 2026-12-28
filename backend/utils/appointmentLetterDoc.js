// The appointment letter: the company's own six-page letter (US Letter). Pages 3 to 5 never change and are used exactly
// as they are; pages 1, 2 and 6 carry the same wording with the employee's details filled in. Positions are in points
// from the top-left of the page, measured on the company's letter.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { PDFDocument, StandardFonts, rgb, BlendMode, pushGraphicsState, popGraphicsState, concatTransformationMatrix } from 'pdf-lib';
import { APPOINTMENT_TEXT as T } from './appointmentText.js';
import { wrap, widthOf, safe, ordinal } from './offerLetterDoc.js';
import { properCase } from './properCase.js';

const asset = (p) => readFileSync(fileURLToPath(new URL(`../assets/${p}`, import.meta.url)));
const FONTS = { regular: StandardFonts.Helvetica, bold: StandardFonts.HelveticaBold, boldItalic: StandardFonts.HelveticaBoldOblique, name: StandardFonts.TimesRomanBold };
const W = 612, H = 792, LEFT = 79, RIGHT = 550.6, INDENT = 113, ITEM = 146, SIZE = 8.47, LEAD = 9.75;
const BLACK = rgb(0, 0, 0);
// where the company's page text sits (SRC) and the clear band of the new letterhead it is set into (BAND); the last page just moves down
const SRC_TOP = 109, SRC_BOTTOM = 718, BAND_TOP = 136, BAND_BOTTOM = 692, LAST_DROP = 10;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const date = (iso, f) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return [{ t: String(iso || ''), f }];
  return [{ t: m[3], f }, { t: ordinal(Number(m[3])), f, sup: true }, { t: ` ${MONTHS[Number(m[2]) - 1]} ${m[1]}`, f }];
};
export const rupees = (n) => Math.round(Number(n) || 0).toLocaleString('en-IN');
const R = (t) => ({ t }), B = (t) => ({ t, f: 'bold' }), N = (t) => ({ t, f: 'name' });

/** The values as they are printed: typed capitals written normally, nothing the font cannot draw. */
export function appointmentValues(o) {
  const v = (x) => safe(properCase(x));
  const department = v(o.department);
  return {
    person: [safe(o.salutation), v(o.name)].filter(Boolean).join(' '),
    designation: v(o.designation),
    department,
    departmentTitle: /\bdepartment$/i.test(department) ? department : `${department} Department`,
    posting: v(o.posting) || 'Ghaziabad, Uttar Pradesh',
    issueDate: o.issueDate, joiningDate: o.joiningDate, annualCTC: Number(o.annualCTC) || 0,
  };
}

function pen(page, fonts) {
  const font = (f) => fonts[f || 'regular'];
  const text = (t, x, y, f, size = SIZE) => page.drawText(t, { x, y: H - y, font: font(f), size, color: BLACK });
  const rule = (x1, y1, x2, y2, thickness = 0.5) => page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness, color: BLACK });
  const underlined = (t, x, y, f, size = SIZE) => { text(t, x, y, f, size); rule(x, y + 1.4, x + widthOf(font(f), t, size), y + 1.4); };
  const centred = (t, cx, y, f, size = SIZE) => underlined(t, cx - widthOf(font(f), t, size) / 2, y, f, size);
  /** Mixed-style text from x to the right margin; returns the number of lines. */
  const para = (runs, y, { x = LEFT, right = RIGHT, size = SIZE, lead = LEAD, justify = true } = {}) => {
    const lines = wrap(typeof runs === 'string' ? [R(runs)] : runs, fonts, size, right - x);
    lines.forEach((words, n) => {
      const natural = words.reduce((s, w, i) => s + w.w + (i < words.length - 1 ? w.gap : 0), 0);
      const extra = justify && n < lines.length - 1 && words.length > 1 ? (right - x - natural) / (words.length - 1) : 0;
      let at = x;
      for (const w of words) {
        for (const p of w.pieces) { page.drawText(p.t, { x: at, y: H - (y + n * lead - p.rise), font: p.font, size: p.size, color: BLACK }); at += p.w; }
        at += w.gap + extra;
      }
    });
    return lines.length;
  };
  const heading = (number, title, y, x = LEFT) => { text(number, x, y, 'bold'); underlined(title, INDENT, y, 'bold'); };
  const item = (letter, runs, y) => { text(`(${letter})`, 129, y, 'regular', 9.8); para(runs, y, { x: ITEM }); };
  const image = (img, x, y, w, h, opts = {}) => page.drawImage(img, { x, y: H - y - h, width: w, height: h, ...opts });
  return { text, rule, underlined, centred, para, heading, item, image };
}

function pageOne(d, v, art) {
  d.centred('PRIVATE & STRICTLY CONFIDENTIAL', 315, 120, 'boldItalic');
  d.para([N('Date: - '), ...date(v.issueDate, 'name')], 140, { size: 9.8 });
  d.para([N(`To ${v.person},`)], 159, { size: 9.8 });
  d.centred('APPOINTMENT LETTER', 315, 181, 'bold', 9.6);
  d.para([R('Dear '), N(`${v.person},`)], 222, { size: 9.1, justify: false });
  // a long designation takes a third line; anything longer is set smaller
  const intro = [R('With reference to your application and subsequent interview with us, we are pleased to appoint you as '), N(`${v.designation} - ${v.departmentTitle}`), R(' in Our Company '), N('Maxvolt Energy Industries Limited'), R(', on the following terms and conditions:')];
  let size = SIZE;
  while (size > 6.5 && d.fits(intro, size) > 3) size -= 0.25;
  const s = Math.max(0, d.para(intro, 239, { size }) - 2) * LEAD;

  d.heading('1.', 'Date of joining:', 266 + s, 84);
  d.para([R('Your employment with Our Company shall be effective from '), ...date(v.joiningDate, 'bold'), B('.')], 281 + s);
  d.para(T.revoked, 298 + s);
  d.heading('2.', 'Employment:', 325 + s);
  d.item('a', T.p1a, 336 + s); d.item('b', T.p1b, 381 + s); d.item('c', T.p1c, 407 + s); d.item('d', T.p1d, 423 + s); d.item('e', T.p1e, 469 + s);
  d.heading('3.', 'Place of Posting and Transfer:', 513 + s);
  d.para([R('Your initial posting will be at '), B(v.posting), R('.')], 523 + s, { x: INDENT });
  d.para(T.transfer, 533 + s, { x: INDENT });
  d.heading('4.', 'Probation:', 577 + s);
  const [before, after] = T.probationA.split('Six months');
  d.item('a', [R(before), B('Six months'), R(after)], 588 + s);
  d.item('b', T.probationB, 649 + s);
  d.image(art.confidential, 292, 687 + s, 62, 11);
}

function pageTwo(d, v, art) {
  d.heading('5.', 'Compensation:', 120);
  d.item('a', [R('Your annual CTC will be as detailed in Annexure – A as annexed to this letter INR '), B(`${rupees(v.annualCTC)}/-`), R('. The Salary shall be payable monthly and arrears within 7th day of each calendar month.')], 136);
  d.item('b', T.payB, 162); d.item('c', T.payC, 207); d.item('d', T.payD, 253);
  d.heading('6.', 'Performance of duties:', 303);
  d.item('a', [R('You shall be assigned with all the duties and responsibilities by your '), B(`Head of Department – ${v.department}`), R(' from time to time.')], 314);
  d.item('b', T.dutyB, 339); d.item('c', T.dutyC, 375); d.item('d', T.dutyD, 401); d.item('e', T.dutyE, 447); d.item('f', T.dutyF, 473);
  d.heading('7.', 'Confidentiality', 513);
  d.para(T.confidential1, 523, { x: INDENT });
  d.para(T.confidential2, 601, { x: INDENT });
  d.heading('8.', 'Intellectual Property', 655);
  d.para(T.property, 665, { x: INDENT });
  d.image(art.confidential, 247, 701, 62, 11);
}

function lastPage(d, page, art) {
  d.para(T.indemnify, 135);
  d.para(T.policy, 238);
  d.para(T.sign, 273);
  d.para(T.documents, 298);
  T.bullets.forEach((line, i) => {
    const y = 323 + i * LEAD;
    page.drawSvgPath('M0 0 L6 2.7 L0 5.4 L1.8 2.7 Z', { x: 114, y: H - (y - 5.6), color: BLACK, borderWidth: 0 });
    d.para(line, y, { x: 130, justify: false });
  });
  d.para(T.welcome, 391);
  d.text('Yours faithfully,', LEFT, 406);
  const box = (x, y, w, h) => page.drawRectangle({ x, y: H - y - h, width: w, height: h, borderColor: BLACK, borderWidth: 0.7 });
  box(51.5, 409, 245, 166);
  box(304, 409, 254, 167.5);
  d.text('For Maxvolt Energy Industries Limited', 59, 430, 'bold');
  d.image(art.stamp, 112.8, 408.7, 117.3, 139, { blendMode: BlendMode.Multiply });
  d.text('Manager – HR_______________________', 59, 536, 'bold');
  d.text('I accept the offer on the terms and conditions described in', 311, 430, 'bold');
  d.text('this letter', 311, 440, 'bold');
  d.text('Employee Name__________________________', 311, 472, 'bold');
  d.text('Date:', 311, 492, 'bold');
  d.text('Signature:', 311, 511, 'bold');
  d.image(art.confidential, 284, 588, 62, 11);
}

/**
 * The appointment letter as a PDF. `o` = { salutation, name, designation, department, posting, issueDate, joiningDate
 * (YYYY-MM-DD), annualCTC }.
 */
export async function buildAppointmentLetterDoc(o) {
  const v = appointmentValues(o);
  const pdf = await PDFDocument.create();
  const fonts = {};
  for (const [k, name] of Object.entries(FONTS)) fonts[k] = await pdf.embedFont(name);
  const png = (file) => pdf.embedPng(asset(file));
  const letterhead = await png('offer-letterhead.png');
  const art = { confidential: await png('appointment-confidential.png'), stamp: await png('company-stamp.png') };
  const fixed = await PDFDocument.load(asset('appointment-fixed-pages.pdf'));
  // The letterhead's header and footer take more room than the old one's, so the company's page (text from y 109 to 721)
  // is set smaller, uniformly, into the clear band between them (y 136 to 692).
  const K = (BAND_BOTTOM - BAND_TOP) / (SRC_BOTTOM - SRC_TOP);
  const addPage = (fit = true) => {
    const page = pdf.addPage([W, H]);
    page.drawImage(letterhead, { x: 0, y: 0, width: W, height: H });
    if (fit) page.pushOperators(pushGraphicsState(), concatTransformationMatrix(K, 0, 0, K, (W / 2) * (1 - K), (H - BAND_TOP) - K * (H - SRC_TOP)));
    const d = pen(page, fonts);
    d.fits = (runs, size) => wrap(runs, fonts, size, RIGHT - LEFT).length;
    d.done = () => { if (fit) page.pushOperators(popGraphicsState()); };
    return { page, d };
  };
  const one = addPage(); pageOne(one.d, v, art); one.d.done();
  const two = addPage(); pageTwo(two.d, v, art); two.d.done();
  for (const src of await fixed.getPages()) {
    const embedded = await pdf.embedPage(src, { left: 0, bottom: H - SRC_BOTTOM, right: W, top: H - SRC_TOP });
    const page = pdf.addPage([W, H]);
    page.drawImage(letterhead, { x: 0, y: 0, width: W, height: H });
    page.drawPage(embedded, { x: (W / 2) * (1 - K), y: H - BAND_BOTTOM, xScale: K, yScale: K });
  }
  const last = addPage(false);
  last.page.pushOperators(pushGraphicsState(), concatTransformationMatrix(1, 0, 0, 1, 0, -LAST_DROP));
  lastPage(last.d, last.page, art);
  last.page.pushOperators(popGraphicsState());
  pdf.setTitle(`Appointment Letter - ${v.person}`);
  return Buffer.from(await pdf.save());
}

/* ── the letter as it travels through the Letter Generator ─────────────── */
const MARK = /^<!--mx-appointment:([A-Za-z0-9+/=]+)-->/;
const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** What is saved and sent as the letter: the details the PDF is built from, and a readable summary for the screen. */
export function appointmentContent(o) {
  const v = appointmentValues(o);
  const row = (k, x) => `<tr><td style="padding:6px 10px;border:1px solid #e5e7eb;font-weight:600">${k}</td><td style="padding:6px 10px;border:1px solid #e5e7eb">${esc(x)}</td></tr>`;
  const day = (d) => date(d).map((p) => p.t).join('');
  return `<!--mx-appointment:${Buffer.from(JSON.stringify(o)).toString('base64')}--><div style="font-family:Arial,sans-serif;font-size:13px;color:#111">
<p style="font-weight:700;font-size:15px">Appointment Letter — ${esc(v.person)}</p>
<table style="border-collapse:collapse">${row('Date of letter', day(v.issueDate))}${row('Designation', v.designation)}${row('Department', v.department)}${row('Date of joining', day(v.joiningDate))}${row('Place of posting', v.posting)}${row('Annual CTC', `INR ${rupees(v.annualCTC)}/-`)}</table>
<p style="color:#555">The letter is the company's six-page appointment letter with these details. Use Print / PDF to see it.</p></div>`;
}

/** The details inside saved letter content, or null when it is not an appointment letter of this kind. */
export function appointmentData(content) {
  const m = MARK.exec(String(content || ''));
  if (!m) return null;
  try { return JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')); } catch { return null; }
}
