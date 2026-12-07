// The offer letter template, remote locations and offer salary components. Run: node backend/tests/offerLetterDoc.test.mjs
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildOfferLetterDoc, ordinal, amount, shortDate } from '../utils/offerLetterDoc.js';
import { computeOfferSalary } from '../utils/offerSalary.js';
import * as R from '../utils/offerRules.js';
import * as A from '../utils/offerApprovalRules.js';
import { properCase } from '../utils/properCase.js';
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name); };

const offer = { salutation: 'Mr.', name: 'Test Person', designation: 'Senior Executive-Graphic Designer', department: 'Marketing', location: 'Ghaziabad, Uttar Pradesh', issueDate: '2026-11-17', joiningDate: '2026-11-18', validDate: '2026-11-18', annualCTC: 950000, sal: computeOfferSalary(950000, 438, R.offerOverrides({})) };
async function read(o) {
  const doc = await getDocument({ data: new Uint8Array(await buildOfferLetterDoc(o)), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const items = (await page.getTextContent()).items.filter((x) => x.str);
    pages.push({ size: page.view.slice(2), items, text: items.map((x) => x.str).join('').replace(/\s+/g, '') });
  }
  return pages;
}
const has = (page, s) => assert.ok(page.text.includes(s.replace(/\s+/g, '')), s);

await t('two Letter pages with the wording of the company letter', async () => {
  const [one, two, ...more] = await read(offer);
  assert.equal(more.length, 0);
  assert.deepEqual(one.size, [612, 792]);
  for (const s of ['17th November 2026', 'Dear Mr. Test Person', 'Congratulation!!', 'Subject:  Offer to the Post of Senior Executive-Graphic Designer,',
    'in the Marketing Department in Ghaziabad, Uttar Pradesh location with MaxVolt Energy Industries Limited.', 'Salary: Annual CTC- INR 950,000/-', 'Documentation:  18th November 2026',
    'carried out in our Ghaziabad office.', 'Last 3 months salary slips & 6 months bank statement.', 'Manager – HR', 'I accept the offer on the terms and conditions as']) has(one, s);
  for (const s of ['M/S MAXVOLT ENERGY INDUSTRIES LIMITED', '18/Nov/2026', 'Break-up of various components of Salary', 'PF Employee Contribution', 'ESI Employer Contribution', 'Medical', 'Bonus', 'Annually CTC (A+C)', '950,000']) has(two, s);
  for (const extra of ['Terms of employment', 'Probation', 'Notice', 'Reporting', 'Ref:', 'VPP', 'Special', 'Gratuity']) assert.ok(!`${one.text}${two.text}`.includes(extra.replace(/\s+/g, '')), extra);
});
await t('long and remote details stay on two pages, above the footer', async () => {
  const pages = await read({ ...offer, name: 'A '.repeat(50), designation: 'Deputy General Manager Strategic Business Development '.repeat(2), department: 'Sales, Marketing and Business Development', location: 'Remote district office '.repeat(4), annualCTC: 3000000, sal: computeOfferSalary(3000000) });
  assert.equal(pages.length, 2);
  for (const p of pages) assert.ok(p.items.every((x) => x.transform[5] > 792 - 700 && x.transform[4] >= 79));
});
await t('a character the font cannot draw does not stop the letter', async () => { assert.equal((await read({ ...offer, name: 'Ānand आ' })).length, 2); });
await t('dates and amounts are written as on the letter', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal), ['st', 'nd', 'rd', 'th', 'th', 'th', 'th', 'st', 'nd', 'rd', 'st']);
  assert.deepEqual([amount(950006), amount(0), shortDate('2026-11-08')], ['950,006', '-', '08/Nov/2026']);
});
await t('an offer has only the components that are rows of the letter, and still adds up to the CTC', () => {
  const o = R.offerOverrides({ basic: 40000, conveyance: 3000, gratuity: true, allowances: [{ name: 'Phone', monthly: 500 }], deductions: [{ name: 'X', monthly: 1 }] });
  const s = computeOfferSalary(950000, 438, o);
  assert.equal(s.basic_annual + s.hra_annual + s.conveyance_annual, s.gross_annual);
  assert.equal(s.gross_annual + s.pf_employer_annual + s.esi_employer_annual + s.medical_annual + s.bonus_annual, 950000);
  assert.deepEqual([s.special_annual, s.gratuity_annual, s.allowances.length, s.other_deductions.length], [0, 0, 0, 0]);
});
await t('a remote location is accepted only when it is marked remote; a title is required', () => {
  const masters = { departments: ['Sales'], offices: ['Head Office'], managerIds: [] };
  const base = { salutation: 'Ms.', full_name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', department: 'Sales', designation: 'Executive', employment_type: 'Permanent', location: 'Lucknow', reporting_manager_id: R.NO_MANAGER, joining_date: '2026-12-15', issue_date: '2026-12-01', annual_ctc: 600000 };
  assert.match(R.offerProblems(base, masters, '2026-12-01')[0], /Remote location/);
  assert.deepEqual(R.offerProblems({ ...base, is_remote: true }, masters, '2026-12-01'), []);
  assert.ok(R.offerProblems({ ...base, is_remote: true, location: '' }, masters, '2026-12-01').length);
  assert.match(R.offerProblems({ ...base, is_remote: true, salutation: '' }, masters, '2026-12-01')[0], /title/);
  assert.match(R.offerProblems({ ...base, is_remote: true, location: 'लखनऊ' }, masters, '2026-12-01')[0], /English/);
  assert.equal(R.offerPrefill({ location: 'Lucknow', is_remote: true }, null, { offices: masters.offices }).form.location, 'Lucknow');
  assert.equal(R.cleanOffer({ is_remote: false }).is_remote, false);
});
await t('values typed in capitals are written normally; others are left as typed', () => {
  assert.deepEqual(['SR TERRITORY MANAGER', 'SALES', 'HR & ADMIN', 'AMIT SHUKLA', "R.K. O'NEIL", 'HEAD OF IT', 'QC ENGINEER-II', '2ND SHIFT', 'Senior Executive-QA', 'iOS Lead'].map(properCase),
    ['Sr Territory Manager', 'Sales', 'HR & Admin', 'Amit Shukla', "R.K. O'Neil", 'Head of IT', 'QC Engineer-II', '2nd Shift', 'Senior Executive-QA', 'iOS Lead']);
});
await t('a letter from capitals reads normally, and above 10 lakh the row is VPP', async () => {
  const [one, two] = await read({ ...offer, designation: 'SR TERRITORY MANAGER', department: 'SALES', location: 'NOIDA', annualCTC: 1020000, sal: computeOfferSalary(1020000, 599) });
  has(one, 'position of Sr Territory Manager in the Sales Department in Noida location'); has(two, 'Sr Territory Manager'); has(two, 'VPP');
  assert.ok(!two.text.includes('Bonus') && !`${one.text}${two.text}`.includes('SALES'));
  // VPP is 5% of the gross: (85,000 − 3,250 employer PF) / 1.05 × 5% = 3,893, and the gross 77,857 × 5% ≈ 3,893
  const v = computeOfferSalary(1020000);
  assert.equal(v.bonus_monthly, 3893); assert.equal(v.gross_monthly, 77857);
  assert.ok(Math.abs(v.bonus_monthly - v.gross_monthly * 0.05) < 1);
  const [, atLimit] = await read({ ...offer, annualCTC: 1000000, sal: computeOfferSalary(1000000) });
  has(atLimit, 'Bonus'); assert.ok(!atLimit.text.includes('VPP'));
});
await t('approval CC: each picked employee once, never the approver or the candidate', () => {
  const people = [{ id: 'a', name: 'A', email: 'a@x.com' }, { id: 'b', name: 'B', email: 'B@x.com' }, { id: 'c', name: 'C', email: '' }, { id: 'd', name: 'D', email: 'cand@x.com' }];
  assert.deepEqual(A.approvalCc(['a', 'b', 'b', 'c', 'd', 'zz'], people, { approver: people[0], candidate_emails: ['Cand@x.com'] }), [{ id: 'b', name: 'B', email: 'b@x.com' }]);
  assert.deepEqual(A.approvalCc(undefined, people), []);
});
console.log(`\n${n} passed`);
