// The internship offer letter and its offer rules. Run: node backend/tests/internshipLetter.test.mjs
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildInternshipLetterDoc, tenure } from '../utils/internshipLetterDoc.js';
import { offerProblems, cleanOffer } from '../utils/offerRules.js';
import { offerFingerprint } from '../utils/offerApprovalRules.js';
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name); };
const o = { salutation: 'Mr.', name: 'TEST PERSON', designation: 'Intern', department: 'Service', issueDate: '2026-12-05', startDate: '2026-12-07', endDate: '2027-06-07', stipend: 15271, benefit: 'Medical Insurance' };
async function read(x) {
  const doc = await getDocument({ data: new Uint8Array(await buildInternshipLetterDoc(x)), verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const items = (await page.getTextContent()).items.filter((y) => y.str);
  return { pages: doc.numPages, size: page.view.slice(2), text: items.map((y) => y.str).join('').replace(/\s+/g, ''), items };
}
const has = (p, s) => assert.ok(p.text.includes(s.replace(/\s+/g, '')), s);

await t('one Letter page with the company wording and the intern’s details', async () => {
  const p = await read(o);
  assert.equal(p.pages, 1); assert.deepEqual(p.size, [612, 792]);
  has(p, 'INTERNSHIP OFFER LETTER'); has(p, '05th December 2026'); has(p, 'Dear Mr. Test Person,'); has(p, 'Congratulation!!');
  has(p, 'Subject: Offer to the Post of Intern –Service');
  has(p, 'We are pleased to confirm your selection as an Intern in the Service at MaxVolt Energy Industries Ltd. Your training period will commence on 07th December 2026 and will conclude on 07th June 2027.');
  has(p, 'monthly stipend of ₹15,271.'); has(p, 'Training Tenure: 6 Months'); has(p, 'Stipend: ₹15,271 Amount per month'); has(p, 'Benefit: Medical Insurance');
  has(p, 'Training Period: 07th December 2026 and will conclude on 07th June 2027.'); has(p, 'supervision of the Service,');
  has(p, 'Yours sincerely'); has(p, 'HR Manager'); has(p, 'MaxVolt Energy Industries Ltd');
});
await t('no benefit leaves the line out; a consonant takes "a"', async () => {
  const p = await read({ ...o, benefit: '', designation: 'Graduate Engineer Trainee' });
  assert.ok(!p.text.includes('Benefit:'));
  has(p, 'selection as a Graduate Engineer Trainee in the Service');
});
await t('a long department moves the signature down but keeps it above the footer', async () => {
  const p = await read({ ...o, department: 'Research and Development of Battery Management Systems and Charging Infrastructure' });
  const hr = p.items.find((y) => y.str === 'HR Manager');
  assert.ok(792 - hr.transform[5] < 700, 'above the footer');
});
await t('tenure', () => {
  assert.equal(tenure('2026-12-07', '2027-06-07'), '6 Months');
  assert.equal(tenure('2026-01-10', '2026-02-25'), '1 Month 15 Days');
  assert.equal(tenure('2026-01-01', '2026-02-01'), '1 Month');
  assert.equal(tenure('2026-01-01', '2026-01-20'), '19 Days');
  assert.equal(tenure('2026-02-01', '2026-01-01'), '');
});
const form = { salutation: 'Mr.', full_name: 'Test Person', email: 'test@example.com', phone: '9999999999', department: 'Service', designation: 'Intern', employment_type: 'Intern', location: 'Ghaziabad', reporting_manager_id: 'none', joining_date: '2026-12-07', issue_date: '2026-12-05', letter_kind: 'internship', internship_end_date: '2027-06-07', stipend_monthly: 15271, internship_benefit: 'Medical Insurance' };
await t('an internship offer needs a stipend and an end date, not a CTC', () => {
  assert.deepEqual(offerProblems(form, {}, '2026-12-05'), []);
  assert.deepEqual(offerProblems({ ...form, stipend_monthly: 0, internship_end_date: '' }, {}, '2026-12-05'), ['Monthly stipend is required', 'The last day of the internship is required']);
  assert.deepEqual(offerProblems({ ...form, internship_end_date: '2026-12-01' }, {}, '2026-12-05'), ['The internship must end after it starts']);
  assert.ok(offerProblems({ ...form, letter_kind: 'offer' }, {}, '2026-12-05').includes('Annual CTC is required'));
  assert.deepEqual(cleanOffer({ letter_kind: 'internship', stipend_monthly: '15000', internship_end_date: '2027-01-01', junk: 1 }), { letter_kind: 'internship', internship_end_date: '2027-01-01', stipend_monthly: 15000 });
});
await t('an approval covers the stipend and the dates', () => {
  const f = offerFingerprint(form);
  assert.notEqual(f, offerFingerprint({ ...form, stipend_monthly: 16000 }));
  assert.notEqual(f, offerFingerprint({ ...form, internship_end_date: '2027-07-07' }));
  // offers approved before internships existed keep their fingerprint
  const { letter_kind, internship_end_date, stipend_monthly, internship_benefit, ...plain } = form;
  assert.equal(offerFingerprint(plain), offerFingerprint({ ...plain, letter_kind: 'offer', stipend_monthly: 5 }));
});
console.log(`\n${n} passed`);
