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
console.log(`\n${n} passed`);
