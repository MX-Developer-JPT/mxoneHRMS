// The fixed six-page appointment letter. Run: node backend/tests/appointmentLetter.test.mjs
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildAppointmentLetterDoc, appointmentContent, appointmentData } from '../utils/appointmentLetterDoc.js';
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name); };
const o = { salutation: 'Ms.', name: 'TEST PERSON', designation: 'Design Engineer', department: 'NPD', posting: 'Ghaziabad, Uttar Pradesh', issueDate: '2026-10-14', joiningDate: '2026-09-01', annualCTC: 540000 };
async function read(x) {
  const doc = await getDocument({ data: new Uint8Array(await buildAppointmentLetterDoc(x)), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const items = (await page.getTextContent()).items.filter((y) => y.str);
    pages.push({ size: page.view.slice(2), text: items.map((y) => y.str).join('').replace(/\s+/g, '') });
  }
  return pages;
}
const has = (page, s) => assert.ok(page.text.includes(s.replace(/\s+/g, '')), s);

await t('six Letter pages with the company wording and the employee’s details', async () => {
  const p = await read(o);
  assert.equal(p.length, 6);
  for (const x of p) assert.deepEqual(x.size, [612, 792]);
  has(p[0], 'Date: - 14th October 2026'); has(p[0], 'Dear Ms. Test Person,'); has(p[0], 'Design Engineer - NPD Department'); has(p[0], 'effective from 01st September 2026.');
  has(p[1], 'INR 5,40,000/-'); has(p[1], 'Head of Department – NPD');
  has(p[2], 'Termination'); has(p[3], 'Non-Disclosure:'); has(p[4], 'Non-Solicitation');
  has(p[5], 'Manager – HR'); has(p[5], 'Last 3 months salary slips & 6 months bank statement.');
  assert.ok(!p.map((x) => x.text).join('').includes('Nishant'), 'nobody from the sample letter');
});
await t('long details stay on six pages', async () => {
  assert.equal((await read({ ...o, designation: 'Deputy General Manager Strategic Business Development '.repeat(3), department: 'Sales, Marketing and Business Development' })).length, 6);
});
await t('what is saved rebuilds the same letter', () => {
  assert.deepEqual(appointmentData(appointmentContent(o)), o);
  assert.equal(appointmentData('<p>an ordinary letter</p>'), null);
});
console.log(`\n${n} passed`);
