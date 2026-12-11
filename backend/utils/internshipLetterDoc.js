// The internship offer letter: the company's own one-page letter (US Letter), on the same letterhead as the offer letter.
// Only the intern's details change. Positions are baselines in points from the top of the page, measured on the
// company's letter; when a long name or department makes a paragraph wrap further, everything below moves down with it.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { PDFDocument, StandardFonts, BlendMode, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { wrap, widthOf, safe, ordinal, noteRuns } from './offerLetterDoc.js';
import { properCase } from './properCase.js';

const asset = (p) => readFileSync(fileURLToPath(new URL(`../assets/${p}`, import.meta.url)));
const W = 612, H = 792, LEFT = 80, RIGHT = 530;
// the company letter is set in Aptos; Helvetica is about 4.5% wider, so it is set that much smaller to break lines alike
const SIZE = 9.9, LEAD = 14.7;
// the title stays put; "MaxVolt Energy…", the last line, may not go below BOTTOM (the footer artwork starts under it)
const TOP = 152.4, LAST = 659.6, BOTTOM = 700;
const BLACK = rgb(0, 0, 0);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const parts = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null; };
/** "07th December 2026" with the "th" raised, as the company letter writes it. */
const date = (iso, f) => {
  const p = parts(iso);
  if (!p) return [{ t: String(iso || ''), f }];
  return [{ t: String(p.d).padStart(2, '0'), f }, { t: ordinal(p.d), f, sup: true }, { t: ` ${MONTHS[p.m - 1]} ${p.y}`, f }];
};
export const plainDate = (iso) => date(iso).map((x) => x.t).join('');
export const rupees = (n) => Math.round(Number(n) || 0).toLocaleString('en-IN');

/** "6 Months", "1 Month 15 Days", "45 Days": the time from the first day to the last. */
export function tenure(start, end) {
  const a = parts(start), b = parts(end);
  if (!a || !b || end <= start) return '';
  let months = (b.y - a.y) * 12 + (b.m - a.m);
  let days = b.d - a.d;
  if (days < 0) { months -= 1; days += new Date(Date.UTC(b.y, b.m - 1, 0)).getUTCDate(); }
  const unit = (n, w) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : '');
  return [unit(months, 'Month'), unit(days, 'Day')].filter(Boolean).join(' ');
}

/** The values as they are printed: typed capitals written normally, nothing the font cannot draw. */
export function internshipValues(o) {
  const v = (x) => safe(properCase(x));
  return {
    person: [safe(o.salutation), v(o.name)].filter(Boolean).join(' '),
    designation: v(o.designation) || 'Intern',
    department: v(o.department),
    issueDate: o.issueDate, startDate: o.startDate, endDate: o.endDate,
    tenure: tenure(o.startDate, o.endDate),
    stipend: rupees(o.stipend),
    benefit: v(o.benefit),
    note: String(o.note || '').replace(/\s+/g, ' ').trim(),
  };
}

/**
 * The internship offer letter as a PDF. `o` = { salutation, name, designation, department, issueDate, startDate,
 * endDate (YYYY-MM-DD), stipend (per month), benefit, note (optional) }.
 */
export async function buildInternshipLetterDoc(o) {
  const v = internshipValues(o);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    times: await pdf.embedFont(StandardFonts.TimesRoman), timesBold: await pdf.embedFont(StandardFonts.TimesRomanBold),
    // Helvetica has no rupee sign
    rupee: await pdf.embedFont(asset('fonts/Poppins-Regular.ttf'), { subset: true }),
  };
  const letterhead = await pdf.embedPng(asset('offer-letterhead.png'));
  const stamp = await pdf.embedPng(asset('internship-stamp.png'));
  const page = pdf.addPage([W, H]);
  page.drawImage(letterhead, { x: 0, y: 0, width: W, height: H });

  const R = (t) => ({ t }), B = (t) => ({ t, f: 'bold' }), RS = { t: '₹', f: 'rupee' };
  const text = (t, x, y, f, size) => page.drawText(t, { x, y: H - y, font: fonts[f], size, color: BLACK });
  let shift = 0;
  const lines = [];   // drawn at the end, once the height of the whole letter is known
  /** Mixed-style text at its place on the letter; returns how many lines it took. */
  const para = (runs, y, { size = SIZE, lead = LEAD, x = LEFT } = {}) => {
    const wrapped = wrap(runs, fonts, size, RIGHT - x);
    wrapped.forEach((words, n) => {
      let at = x;
      for (const w of words) {
        for (const p of w.pieces) { lines.push({ t: p.t, x: at, y: y + shift + n * lead - p.rise, font: p.font, size: p.size }); at += p.w; }
        at += w.gap;
      }
    });
    return wrapped.length;
  };
  /** A block the company letter has on `lines` lines: anything longer moves what follows down. */
  const block = (runs, y, lines = 1) => { const n = para(runs, y); shift += Math.max(0, n - lines) * LEAD; };

  const title = 'INTERNSHIP OFFER LETTER';
  text(title, 296.3 - widthOf(fonts.bold, title, 12.6) / 2, 152.4, 'bold', 12.6);
  para(date(v.issueDate, 'bold'), 175.8, { x: 82.2 });
  block([R('Dear '), B(`${v.person},`)], 205.1);
  block([B('Congratulation!!')], 234.4);
  block([B('Subject'), R(': Offer to the Post of '), B(`${v.designation} –${v.department}`)], 256.4);
  const an = /^[aeiou]/i.test(v.designation) ? 'an' : 'a';
  block([
    R(`We are pleased to confirm your selection as ${an} `), B(v.designation), R(' in the '), B(v.department), R(' at '), B('MaxVolt Energy Industries Ltd'),
    R('. Your training period will commence on '), ...date(v.startDate), R(' and will conclude on '), ...date(v.endDate), R('.'),
    R(' During your training period, you will be entitled to a monthly stipend of '), RS, R(`${v.stipend}. We believe your skills and talents will be a great addition to our team, and we look forward to your contributions in our ${v.department}.`),
  ], 278.6, 5);
  block([R('Please find below the details of your Training:')], 359.3);
  block([B('Position: '), R(v.designation)], 403.4);
  block([B('Department: '), R(v.department)], 418.2);
  block([B('Training Tenure: '), R(v.tenure)], 432.8);
  block([B('Stipend: '), RS, R(`${v.stipend} Amount per month`)], 447.4);
  if (v.benefit) block([B('Benefit: '), R(v.benefit)], 469.4);
  else shift -= 22;
  block([B('Training Period: '), ...date(v.startDate, 'bold'), R(' and will conclude on '), ...date(v.endDate, 'bold'), R('.')], 491.6);
  // HR's note sits between the training details and the closing paragraph, as on the offer letter
  if (v.note) shift += para(noteRuns(v.note), 520.9) * LEAD + 8;
  block([R('As a trainee, you will be working under the supervision of the '), B(`${v.department},`), R(' and you will be expected to adhere to the company\'s policies and regulations.')], 520.9, 2);

  // the stamp is the company's own (signed) stamp from its letter, laid over the end of "Yours sincerely" as there
  // when a long note or department would push the signature into the footer, the line spacing closes up to fit
  const k = Math.min(1, (BOTTOM - TOP) / (LAST + shift - TOP));
  const fit = (n) => TOP + (n - TOP) * k;
  for (const l of lines) page.drawText(l.t, { x: l.x, y: H - fit(l.y), font: l.font, size: l.size, color: BLACK });
  const y = (n) => fit(n + shift);
  text('Yours sincerely', LEFT, y(581.5), 'times', 11.83);   // as wide as on the company letter
  page.drawImage(stamp, { x: 133.3, y: H - y(556.4) - 86.4, width: 87.6, height: 86.4, blendMode: BlendMode.Multiply });
  text('HR Manager', LEFT, y(639.6), 'bold', 8.9);
  text('MaxVolt Energy Industries Ltd', 80.2, y(LAST), 'timesBold', 11.26);

  pdf.setTitle(`Internship Offer Letter - ${v.person}`);
  return Buffer.from(await pdf.save());
}
