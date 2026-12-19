// node backend/tests/cvPdf.test.mjs — real PDF files (three common CV layouts) through the same reader the careers page uses.
import assert from 'node:assert/strict';
import { renderPdf } from '../utils/pdfRender.js';
import { extractTextFromBuffer } from '../utils/cvReader.js';
import { readCvFields } from '../utils/cvFields.js';

const NOW = new Date('2026-12-19T00:00:00Z');
const run = async (name, docDef, expect) => {
  const buf = await renderPdf(docDef);
  const { resumeText, extractionError } = await extractTextFromBuffer(buf, 'cv.pdf', 'application/pdf');
  assert.ok(resumeText, `${name}: no text (${extractionError})`);
  const r = readCvFields(resumeText, { filename: 'cv.pdf', now: NOW });
  for (const [k, v] of Object.entries(expect)) {
    if (v instanceof RegExp) assert.match(String(r.fields[k]), v, `${name}: ${k} = "${r.fields[k]}"\n--- text ---\n${resumeText.slice(0, 900)}`);
    else assert.equal(r.fields[k], v, `${name}: ${k} = "${r.fields[k]}"\n--- text ---\n${resumeText.slice(0, 900)}`);
  }
  console.log('  ✓', name);
};
const H = (t) => ({ text: t, style: 'h', margin: [0, 10, 0, 3] });
const styles = { h: { bold: true, fontSize: 12 }, n: { bold: true, fontSize: 22 } };

// A — one column, dates at the right edge in a table row
await run('single column, right-aligned dates', {
  styles, content: [
    { text: 'Neha Agarwal', style: 'n' },
    'neha.agarwal@gmail.com  |  +91 99887 76655  |  Indirapuram, Ghaziabad',
    H('WORK EXPERIENCE'),
    { table: { widths: ['*', 'auto'], body: [[{ text: 'HR Business Partner', bold: true }, 'Jun 2022 – Present'], ['Maxvolt Energy Industries Limited', '']] }, layout: 'noBorders' },
    { ul: ['Partnered with business heads on manpower planning.'] },
    { table: { widths: ['*', 'auto'], body: [[{ text: 'HR Executive', bold: true }, 'Aug 2018 – May 2022'], ['Bharti Airtel Limited', '']] }, layout: 'noBorders' },
    H('EDUCATION'), 'MBA (HR), Symbiosis, 2018', 'B.A. (Hons), Delhi University, 2016',
    H('SKILLS'), 'Recruitment, Payroll, HRMS, Employee Engagement, MS Excel',
  ],
}, { full_name: 'Neha Agarwal', email: 'neha.agarwal@gmail.com', phone: '9988776655', current_city: 'Ghaziabad', current_designation: 'HR Business Partner', current_company: 'Maxvolt Energy Industries Limited', highest_qualification: 'masters', experience_years: /^8\.[0-9]$/ });

// B — two columns: contact + skills sidebar on the left, experience on the right
await run('two-column sidebar', {
  styles, content: [{ columns: [
    { width: 150, stack: [{ text: 'Karan Mehta', style: 'n' }, 'karan.mehta@outlook.com', '+91 70000 11122', 'Noida, UP', H('SKILLS'), 'AutoCAD', 'SolidWorks', 'PLC Programming', 'Six Sigma'] },
    { width: '*', stack: [H('EXPERIENCE'), { text: 'Design Engineer', bold: true }, 'Havells India Ltd', 'Apr 2020 - Present', { text: 'Junior Engineer', bold: true, margin: [0, 8, 0, 0] }, 'Orient Electric Ltd', 'Jul 2016 - Mar 2020', H('EDUCATION'), 'B.Tech Mechanical Engineering, 2016'] },
  ] }],
}, { email: 'karan.mehta@outlook.com', phone: '7000011122', highest_qualification: 'bachelors', experience_years: /^1[0-9]\.[0-9]$/ });

// C — plain text lines, designation at company
await run('plain lines with "at"', {
  content: ['Mohit Chauhan', 'Email: mohit.chauhan@gmail.com', 'Mobile: 8447001122', 'Location: Faridabad', '', 'Experience', 'Sales Manager at Luminous Power Technologies Pvt Ltd (Jan 2019 – Present)', 'Sales Executive at Su-Kam Power Systems (2014 - 2018)', '', 'Education', 'B.Com, 2013', '', 'Skills', 'B2B Sales, Key Account Management, Negotiation'],
}, { full_name: 'Mohit Chauhan', phone: '8447001122', current_city: 'Faridabad', current_designation: 'Sales Manager', current_company: /^Luminous Power Technologies Pvt Ltd/, highest_qualification: 'bachelors' });

console.log('PDF reader checks passed');
