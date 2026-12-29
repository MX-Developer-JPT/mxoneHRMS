// node backend/tests/workEmail.test.mjs — work emails by employee code, the chosen HR team, admins out of HR mail.
import assert from 'node:assert/strict';
import { buildWorkDirectory, planDistribution, workEmailOf } from '../utils/hrMail.js';

let n = 0; const ok = (m) => { n++; console.log('  ✓', m); };
const users = [
  { id: 'adm', email: 'boss@gmail.com', role: 'admin' },
  { id: 'hr1', email: 'atul.hr@maxvoltenergy.com', role: 'hr' },       // HR login (chosen)
  { id: 'hr2', email: 'other.hr@maxvoltenergy.com', role: 'hr' },      // HR login (not chosen)
  { id: 'rec', email: 'rupesh.rec@maxvoltenergy.com', role: 'recruiter' },
  { id: 'e1', email: 'atul.personal@gmail.com', role: 'employee' },    // Atul's employee account
  { id: 'e2', email: 'ravi@gmail.com', role: 'employee' },
  { id: 'e3', email: 'nowork@gmail.com', role: 'employee' },
  { id: 'e4', email: 'sita@maxvoltenergy.com', role: 'manager' },
];
const codes = { e1: 'MVE001', hr1: 'MVE001', e2: 'MVE002', e3: 'MVE003' };
const cfg = { work_emails: { MVE001: { email: 'atul.dwivedi@maxvoltenergy.com' }, MVE002: { email: 'ravi.k@maxvoltenergy.com' } }, hr_team: ['hr1', 'rec'], hr_account_codes: { rec: 'MVE009' }, copy_mode: 'each' };
const plan = (to, meta, c = cfg, extra = {}) => planDistribution({ to, cc: [], subject: 's', html: '<p>x</p>', meta, ...extra }, buildWorkDirectory(users, codes, c));

// work email resolution
assert.equal(workEmailOf(users[4], codes, cfg).email, 'atul.dwivedi@maxvoltenergy.com');
assert.equal(workEmailOf(users[1], codes, cfg).email, 'atul.dwivedi@maxvoltenergy.com'); ok('employee and HR account of one person share the work address (same code)');
assert.equal(workEmailOf(users[7], codes, cfg).via, 'login'); ok('a login that is already @maxvoltenergy.com is used as is');
assert.equal(workEmailOf(users[6], codes, cfg).email, ''); ok('no code mapping, personal login → no work email');

// rewriting
let r = plan(['ravi@gmail.com']); assert.deepEqual(r.primary.to, ['ravi.k@maxvoltenergy.com']); ok('employee mail goes to the work address');
r = plan(['atul.personal@gmail.com', 'atul.hr@maxvoltenergy.com']); assert.deepEqual(r.primary.to, ['atul.dwivedi@maxvoltenergy.com']); ok('both accounts of one person → one mail');

// admin and unchosen HR get nothing
r = plan(['boss@gmail.com', 'ravi@gmail.com']); assert.deepEqual(r.primary.to, ['ravi.k@maxvoltenergy.com']); assert.equal(r.primary.skipped[0].address, 'boss@gmail.com'); ok('admin account dropped from a mail');
r = plan(['other.hr@maxvoltenergy.com', 'atul.hr@maxvoltenergy.com']); assert.deepEqual(r.primary.to, ['atul.dwivedi@maxvoltenergy.com']); ok('an HR account that was not chosen is dropped');
r = plan(['rupesh.rec@maxvoltenergy.com']); assert.deepEqual(r.primary.to, ['rupesh.rec@maxvoltenergy.com']); ok('a chosen recruiter (no work mapping yet) keeps its login work address');

// exemptions
r = plan(['boss@gmail.com'], { source: 'otp' }); assert.deepEqual(r.primary.to, ['boss@gmail.com']); ok('sign-in codes always reach the account');
r = plan(['boss@gmail.com'], { source: 'jd-approval' }); assert.deepEqual(r.primary.to, ['boss@gmail.com']); ok('a mail addressed to an approver reaches them even if they are an admin');
r = plan(['other.hr@maxvoltenergy.com'], { direct: true }); assert.equal(r.primary.to.length, 1); ok('meta.direct bypasses the HR filter');

// team not chosen yet: HR is not filtered (admins still are)
r = plan(['other.hr@maxvoltenergy.com'], {}, { ...cfg, hr_team: undefined }); assert.deepEqual(r.primary.to, ['other.hr@maxvoltenergy.com']); ok('before a team is chosen HR mail is not filtered');

// personal addresses
r = plan(['nowork@gmail.com']); assert.deepEqual(r.primary.to, ['nowork@gmail.com']); ok('personal address still used while "hold" is off');
r = plan(['nowork@gmail.com', 'ravi@gmail.com'], {}, { ...cfg, block_personal: true }); assert.deepEqual(r.primary.to, ['ravi.k@maxvoltenergy.com']); assert.equal(r.primary.skipped[0].reason, 'no work email set'); ok('"hold" on: nothing goes to a personal address');
r = plan(['someone.outside@yahoo.com', 'candidate@gmail.com'], {}, { ...cfg, block_personal: true }); assert.equal(r.primary.to.length, 2); ok('candidates and outsiders (not users) are unaffected');
r = plan(['nowork@gmail.com'], { source: 'otp' }, { ...cfg, block_personal: true }); assert.deepEqual(r.primary.to, ['nowork@gmail.com']); ok('sign-in codes are never held');

// HR copy and HR-bound mail go only to the chosen team
const d = buildWorkDirectory(users, codes, cfg); assert.deepEqual(d.all.sort(), ['atul.dwivedi@maxvoltenergy.com', 'rupesh.rec@maxvoltenergy.com']); assert.equal(d.cc.length, 2); ok('HR copy / HR recipients = the chosen team only');
r = plan(['ravi@gmail.com']); assert.deepEqual(r.primary.cc.sort(), ['atul.dwivedi@maxvoltenergy.com', 'rupesh.rec@maxvoltenergy.com']); ok('HR copy goes to the chosen people');

// missing report
const dm = buildWorkDirectory(users, codes, { ...cfg, block_personal: true }); assert.deepEqual(dm.missing.map((m) => m.user_id), ['e3']); ok('missing-work-email list names the people held back');

console.log(`\n${n} checks passed`);

// ── one summary a day instead of a copy of every mail ──
const daily = { ...cfg, copy_mode: undefined };
const p1 = plan(['ravi.k@maxvoltenergy.com'], { source: 'payslip' }, daily);
assert.deepEqual(p1.primary.cc, []); assert.equal(p1.copy, null); assert.equal(p1.digest.hr.length, 2); ok('routine mail: no HR copy, listed in the daily summary');
const p2 = plan(['ravi.k@maxvoltenergy.com'], { source: 'offer-letter' }, daily);
assert.equal(p2.primary.cc.length, 2); assert.equal(p2.digest, undefined); ok('offer letters are still copied at once');
for (const source of ['account-suspended', 'absence-manager', 'application-received', 'celebration', 'hr-digest']) {
  const p = plan(['ravi.k@maxvoltenergy.com'], { source }, daily); assert.deepEqual(p.primary.cc, []); assert.ok(!p.digest && !p.copy, source);
}
ok('lock-out, career application, celebration and summary mails never reach HR as copies');
const p3 = plan(['atul.dwivedi@maxvoltenergy.com', 'ravi.k@maxvoltenergy.com'], { source: 'mrf-trail', hr_digest: true }, daily);
assert.deepEqual(p3.primary.to, ['ravi.k@maxvoltenergy.com']); assert.ok(p3.digest); ok('routine notice: others get it now, HR in the summary');
const p4 = plan(['atul.dwivedi@maxvoltenergy.com'], { source: 'mrf-trail', hr_digest: true }, daily);
assert.deepEqual(p4.primary.to, []); assert.ok(p4.digest); ok('routine notice to HR alone is only summarised');
const p5 = plan(['atul.dwivedi@maxvoltenergy.com'], { source: 'absence-alert' }, daily);
assert.deepEqual(p5.primary.to, ['atul.dwivedi@maxvoltenergy.com']); ok('mail addressed to HR still goes at once');
