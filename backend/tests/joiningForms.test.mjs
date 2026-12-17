import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswers, needsFrontDesk, needsIt, readable } from '../utils/joiningForms.js';

test('enrollment: required answers, formats and hidden questions', () => {
  const bad = checkAnswers('enrollment', { full_name: 'A', gender: 'Male', mobile: '12', pan: 'X' });
  assert.ok(bad.errors.mobile && bad.errors.pan && bad.errors.dob && bad.errors.aadhaar_file);
  const f = { url: '/api/upload/file/x.pdf', name: 'x.pdf' };
  const ok = checkAnswers('enrollment', { full_name: 'A B', gender: 'Male', mobile: '9876543210', dob: '1999-01-02', doj: '2027-01-05', marital_status: 'Single', pan: 'abcde1234f', pan_file: f, aadhaar: '1234 5678 9012', aadhaar_file: f, current_address: 'x', fresher: 'Yes', last_company: 'dropped', spouse_name: 'dropped' });
  assert.deepEqual(ok.errors, {}); assert.equal(ok.answers.pan, 'ABCDE1234F'); assert.equal(ok.answers.last_company, undefined);
  assert.ok(checkAnswers('enrollment', { ...ok.answers, fresher: 'No' }).errors.uan, 'UAN is needed once the person has worked before');
});
test('pre-joining: follow-up answers and who acts on them', () => {
  assert.ok(checkAnswers('prejoining', { candidate_name: 'N', system_required: 'Yes', email_required: 'No' }).errors.system_type);
  assert.ok(checkAnswers('prejoining', { candidate_name: 'N', system_required: 'No', email_required: 'Yes' }).errors.email_wanted);
  const a = checkAnswers('prejoining', { candidate_name: 'N', system_required: 'No', email_required: 'No', hotel_booking: 'Yes', hotel_nights: '3' }).answers;
  assert.equal(needsFrontDesk(a), true); assert.equal(needsIt(a), false);
  assert.equal(needsFrontDesk({ visiting_cards: 'No', hotel_booking: 'No' }), false);
  assert.ok(readable('prejoining', a).some(([k, v]) => k === 'Number of nights' && v === '3'));
});
