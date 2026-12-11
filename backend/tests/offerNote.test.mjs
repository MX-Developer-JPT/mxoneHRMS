// The optional note on the offer letter. Run: node backend/tests/offerNote.test.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildOfferLetterDoc, NOTE_MAX } from '../utils/offerLetterDoc.js';
import { computeOfferSalary } from '../utils/offerSalary.js';
import { offerProblems, cleanOffer } from '../utils/offerRules.js';
import { offerFingerprint } from '../utils/offerApprovalRules.js';
import { buildInternshipLetterDoc } from '../utils/internshipLetterDoc.js';
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name); };
const NOTE = 'Additionally, we are offering a one-time retention bonus of ₹1,20,000/- upon completion of one year with MaxVolt Energy Industries Limited.';
const o = { salutation: 'Mr.', name: 'Test Person', designation: 'Marketing Manager', department: 'Marketing', location: 'Ghaziabad, Uttar Pradesh', issueDate: '2026-12-11', joiningDate: '2026-12-17', validDate: '2026-12-18', annualCTC: 1980000, sal: computeOfferSalary(1980000, 599) };
async function read(x, save) {
  const bytes = await buildOfferLetterDoc(x);
  if (save && process.env.SAVE_PDF) writeFileSync(process.env.SAVE_PDF, bytes);
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const items = (await (await doc.getPage(1)).getTextContent()).items.filter((y) => y.str);
  return { pages: doc.numPages, items, text: items.map((y) => y.str).join('').replace(/\s+/g, '') };
}
const has = (p, s) => assert.ok(p.text.includes(s.replace(/\s+/g, '')), `${s}\n${p.text}`);
/** distance from the top of the page of the first piece starting with `s` */
const top = (p, s) => 792 - p.items.find((y) => y.str.startsWith(s)).transform[5];
const lowest = (p) => Math.max(...p.items.map((y) => 792 - y.transform[5]));

await t('the note prints between the joining details and the validity line, with the rupee sign', async () => {
  const p = await read({ ...o, note: NOTE }, true), plain = await read(o);
  assert.equal(p.pages, 2);
  has(p, `Note: ${NOTE}`);
  assert.ok(p.text.indexOf('Documentation') < p.text.indexOf('Note:') && p.text.indexOf('Note:') < p.text.indexOf('Thisofferletterisvalid'));
  assert.ok(top(p, 'This') > top(plain, 'This') + 25, 'what follows moved down');
});
await t('no note leaves the letter as it was; "Note:" typed by HR is not doubled', async () => {
  assert.ok(!(await read(o)).text.includes('Note:'));
  assert.ok(!(await read({ ...o, note: '   ' })).text.includes('Note:'));
  const p = await read({ ...o, note: 'Note: relocation is paid once.' });
  has(p, 'Note: relocation is paid once.'); assert.ok(!p.text.includes('Note:Note'));
});
await t('the longest note stays on page 1, above the footer', async () => {
  const note = `${NOTE} `.repeat(4).slice(0, NOTE_MAX);
  const p = await read({ ...o, note });
  assert.equal(p.pages, 2); has(p, 'Note:'); has(p, 'Signature:');
  assert.ok(lowest(p) <= 700, `lowest text at ${lowest(p)}`);
});
const form = { salutation: 'Mr.', full_name: 'Test Person', email: 'test@example.com', phone: '9999999999', department: 'Marketing', designation: 'Manager', employment_type: 'Permanent', location: 'Ghaziabad', reporting_manager_id: 'none', joining_date: '2026-12-17', issue_date: '2026-12-11', annual_ctc: 1980000 };
await t('the note is saved, checked and covered by the approval', () => {
  assert.equal(cleanOffer({ offer_note: NOTE }).offer_note, NOTE);
  assert.deepEqual(offerProblems({ ...form, offer_note: NOTE }, {}, '2026-12-11'), []);
  assert.ok(offerProblems({ ...form, offer_note: 'बोनस' }, {}, '2026-12-11').some((x) => /note/.test(x)));
  assert.notEqual(offerFingerprint(form), offerFingerprint({ ...form, offer_note: NOTE }));
  assert.equal(offerFingerprint(form), offerFingerprint({ ...form, offer_note: '' }));
});
await t('the internship letter takes the note too, and still fits its one page', async () => {
  const i = { salutation: 'Mr.', name: 'Test Person', designation: 'Intern', department: 'Service', issueDate: '2026-12-11', startDate: '2026-12-14', endDate: '2027-06-14', stipend: 15000, benefit: 'Medical Insurance' };
  for (const note of [NOTE, `${NOTE} `.repeat(4).slice(0, NOTE_MAX)]) {
    const bytes = await buildInternshipLetterDoc({ ...i, note });
    if (process.env.SAVE_INTERN) writeFileSync(process.env.SAVE_INTERN, bytes);
    const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
    const items = (await (await doc.getPage(1)).getTextContent()).items.filter((y) => y.str);
    const p = { items, text: items.map((y) => y.str).join('').replace(/\s+/g, '') };
    assert.equal(doc.numPages, 1); has(p, `Note: ${note.trim()}`);
    assert.ok(p.text.indexOf('TrainingPeriod') < p.text.indexOf('Note:') && p.text.indexOf('Note:') < p.text.indexOf('Asatrainee'));
    assert.ok(lowest(p) <= 701, `lowest text at ${lowest(p)}`);
  }
  assert.deepEqual(offerProblems({ ...form, letter_kind: 'internship', stipend_monthly: 15000, internship_end_date: '2027-06-14', offer_note: NOTE }, {}, '2026-12-11'), []);
});
console.log(`\n${n} passed`);
