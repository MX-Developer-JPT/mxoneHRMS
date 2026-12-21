// Pre-offer documents: several files per item, resubmission, and the mail to HR. Run: node backend/tests/candidateDocs.test.mjs
import assert from 'node:assert/strict';
import * as D from '../utils/candidateDocs.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const f = (i) => ({ file_url: `/api/upload/file/${i}.pdf`, filename: `${i}.pdf` });

t('every item takes several files, and later files are added to earlier ones', () => {
  const a = D.mergeSubmission(D.blankCandidateDocs(), { aadhaar_card: { files: [f('front'), f('back')] }, bank_statements: { files: [f(1)] } }, 'now');
  assert.deepEqual([a.documents.aadhaar_card.files.length, a.documents.aadhaar_card.status, a.documents.salary_slips.status], [2, 'submitted', 'pending']);
  const b = D.mergeSubmission(a.documents, { bank_statements: { files: [f(1), f(2), f(2)] } }, 'later');
  assert.deepEqual(b.documents.bank_statements.files.map((x) => x.filename), ['1.pdf', '2.pdf']);
  assert.deepEqual(b.added.map((x) => [x.key, x.files.length]), [['bank_statements', 1]]);
});
t('an older single Aadhaar file is kept; after a rejection the files are replaced; verified items do not change', () => {
  const old = { aadhaar_card: { status: 'submitted', file_url: '/api/upload/file/old.jpg', filename: 'old.jpg' } };
  assert.deepEqual(D.mergeSubmission(old, { aadhaar_card: { files: [f('back')] } }, 'now').documents.aadhaar_card.files.map((x) => x.filename), ['old.jpg', 'back.pdf']);
  const r = D.mergeSubmission({ salary_slips: { status: 'rejected', files: [f('bad')], rejection_reason: 'blurred' }, aadhaar_card: { status: 'verified', files: [f('ok')] } }, { salary_slips: { files: [f('good')] }, aadhaar_card: { files: [f('swap')] } }, 'now');
  assert.deepEqual([r.documents.salary_slips.files.map((x) => x.filename), r.documents.salary_slips.rejection_reason, r.documents.aadhaar_card.files.map((x) => x.filename)], [['good.pdf'], null, ['ok.pdf']]);
});
t('only real file addresses are stored, within the limit', () => {
  assert.equal(D.mergeSubmission({}, { aadhaar_card: { files: [{ file_url: 'javascript:alert(1)' }] } }, 'now').added.length, 0);
  assert.match(D.mergeSubmission({}, { aadhaar_card: { files: Array.from({ length: 21 }, (_, i) => f(i)) } }, 'now').error, /At most 20/);
});
t('the HR mail lists what arrived and what is still missing, with typed text escaped', () => {
  const { documents, added } = D.mergeSubmission({}, { salary_slips: { files: [f('<a>'), f('b')] } }, 'now');
  const m = D.submissionMail({ full_name: 'Ravi <b>', documents, expected_doj: '2027-01-04', has_other_offer: true, other_offer_details: { company_name: 'X', offered_ctc: 5 } }, added, 'https://app');
  assert.equal(m.subject, 'Documents submitted: Ravi <b> (2 files)');
  assert.ok(m.html.includes('2 new') && m.html.includes('Not received') && m.html.includes('2027-01-04') && m.html.includes('https://app/OfferLetters') && !m.html.includes('Ravi <b>') && !m.html.includes('<a>.pdf'));
});
await t('the PAN card is required; previous offer and appraisal letters count only if sent', () => {
  const ok = { status: 'verified', files: [f('x')] };
  const required = { aadhaar_card: ok, salary_slips: ok, bank_statements: ok };
  assert.equal(D.deriveDocCollectionStatus(required), 'partially_submitted', 'no PAN card yet');
  assert.equal(D.deriveDocCollectionStatus({ ...required, pan_card: ok }), 'verified', 'optional letters not sent');
  assert.equal(D.deriveDocCollectionStatus({ ...required, pan_card: ok, previous_offer_letter: { status: 'submitted', files: [f('o')] } }), 'partially_submitted', 'a sent letter must be checked');
  assert.equal(D.deriveDocCollectionStatus({ ...required, pan_card: ok, previous_appraisal_letter: ok }), 'verified');
  assert.equal(D.deriveDocCollectionStatus({}), 'pending');
  assert.ok(D.mergeSubmission({}, { previous_offer_letter: { files: [f('offer')] } }, 'now').documents.previous_offer_letter.status === 'submitted');
});
t('an intern is asked for identity and education papers, never salary slips, bank statements or previous-employer letters', () => {
  const keys = (k) => D.docTypesFor(k).map((x) => x.key);
  assert.deepEqual(keys(D.docKindFor('internship')), ['aadhaar_card', 'pan_card', 'class_10', 'class_12', 'degree_diploma', 'other_education', 'college_proof']);
  for (const k of ['salary_slips', 'bank_statements', 'previous_offer_letter', 'previous_appraisal_letter']) assert.ok(!keys('intern').includes(k), k);
  assert.deepEqual(Object.keys(D.blankCandidateDocs('intern')), keys('intern'));
});
t('a regular offer asks for education as well as identity and employment papers; old requests keep the old list', () => {
  const r = D.docTypesFor(D.docKindFor('offer')).map((x) => x.key);
  for (const k of ['aadhaar_card', 'pan_card', 'class_10', 'class_12', 'degree_diploma', 'salary_slips', 'bank_statements']) assert.ok(r.includes(k), k);
  assert.ok(!D.docTypesFor(undefined).some((x) => x.key === 'class_10'), 'a request sent before this change is not suddenly missing papers');
});
t('an intern is verified once identity and education are verified; the education papers are mandatory', () => {
  const ok = { status: 'verified', files: [f('x')] };
  const all = { aadhaar_card: ok, pan_card: ok, class_10: ok, class_12: ok, degree_diploma: ok };
  assert.equal(D.deriveDocCollectionStatus(all, 'intern'), 'verified');
  assert.equal(D.deriveDocCollectionStatus({ ...all, class_12: { status: 'pending' } }, 'intern'), 'partially_submitted');
  assert.equal(D.deriveDocCollectionStatus(all, 'regular'), 'partially_submitted', 'a regular offer also needs salary slips and bank statements');
  assert.equal(D.mergeSubmission({}, { salary_slips: { files: [f('s')] }, class_10: { files: [f('c')] } }, 'now', 'intern').added.map((a) => a.key).join(), 'class_10');
  assert.ok(!D.submissionMail({ full_name: 'A', doc_kind: 'intern', documents: {} }, [], 'https://app').html.includes('Salary Slips'));
});
console.log(`\n${n} passed`);
