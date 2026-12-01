// Offer letter approval rules. Run: node backend/tests/offerApproval.test.mjs
import assert from 'node:assert/strict';
import * as A from '../utils/offerApprovalRules.js';
import { planDistribution, buildDirectory } from '../utils/hrMail.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const input = { full_name: 'Asha Rao', email: 'asha@example.com', designation: 'Executive', department: 'Sales', employment_type: 'Permanent', annual_ctc: 600000, joining_date: '2026-12-15' };
const salary = { rows: { earnings: [['Basic', 300000, 25000]] }, gross_monthly: 45000, net_monthly: 42000, monthly_ctc: 50000 };
const print = A.offerFingerprint(input, salary);
const req = (status, at, extra = {}) => ({ status, requested_at: `2026-12-0${at}T10:00:00Z`, approver_name: 'Vik', fingerprint: print, ...extra });

t('optional until asked; then pending and rejected hold the offer', () => {
  assert.equal(A.sendBlock([], print), '');
  assert.match(A.sendBlock([req('pending', 1)], print), /waiting for approval from Vik/);
  assert.match(A.sendBlock([req('rejected', 1, { remarks: 'CTC high' })], print), /rejected this offer: “CTC high”/);
  assert.equal(A.sendBlock([req('approved', 1)], print), '');
});
t('the newest request decides; replaced, withdrawn and failed ones do not count', () => {
  assert.match(A.sendBlock([req('approved', 1), req('pending', 2)], print), /waiting/);
  assert.equal(A.sendBlock([req('rejected', 1), req('approved', 2)], print), '');
  for (const s of ['replaced', 'cancelled', 'failed']) { assert.equal(A.sendBlock([req(s, 2)], print), ''); assert.match(A.sendBlock([req('rejected', 1), req(s, 2)], print), /rejected/); }
});
t('an approval covers only the terms that were shown', () => {
  for (const change of [{ annual_ctc: 700000 }, { designation: 'Manager' }, { joining_date: '2026-12-16' }, { notes: 'x' }, { attachments: [{ url: 'u' }] }]) {
    assert.match(A.sendBlock([req('approved', 1)], A.offerFingerprint({ ...input, ...change }, salary)), /changed after/, JSON.stringify(change));
  }
  assert.match(A.sendBlock([req('approved', 1)], A.offerFingerprint(input, { ...salary, net_monthly: 41000 })), /changed after/);
  assert.equal(A.offerFingerprint({ ...input, issue_date: '2026-12-03', recipient_email: 'a@b.com', probation_months: 6, notes: '' }, salary), print);
});
t('nobody approves their own request, and the candidate cannot approve', () => {
  const who = { requester_id: 'r', requester_email: 'r@x.com', candidate_emails: ['Asha@Example.com', undefined] };
  assert.equal(A.approverProblem({ id: 'v', name: 'Vik', email: 'v@x.com' }, who), '');
  assert.match(A.approverProblem(null, who), /Choose an active employee/);
  assert.match(A.approverProblem({ id: 'r', name: 'R' }, who), /your own request/);
  assert.match(A.approverProblem({ id: 'v', name: 'Vik', email: '' }, who), /no email/);
  assert.match(A.approverProblem({ id: 'v', name: 'Vik', email: 'R@x.com' }, who), /your own/);
  assert.match(A.approverProblem({ id: 'v', name: 'Vik', email: 'asha@example.com' }, who), /candidate/);
  assert.equal(A.linkExpired({ requested_at: new Date().toISOString() }), false);
  assert.equal(A.linkExpired({ requested_at: '2026-01-01T00:00:00Z' }, Date.parse('2026-03-01T00:00:00Z')), true);
});
t('the HR copy of an approval mail never carries the decision link', () => {
  const dir = buildDirectory([{ id: 'h', email: 'hr@x.com' }], { mappings: { h: { email: 'hr@corp.com' } } });
  const url = `https://app.example.com/api/offer-approval/${'a1'.repeat(24)}/approve`;
  const { primary, copy } = planDistribution({ to: ['v@x.com'], cc: [], subject: 's', html: `<a href="${url}">Approve</a>`, meta: { source: 'offer-approval' } }, dir);
  assert.deepEqual(primary.cc, []);
  assert.ok(copy && !copy.html.includes('offer-approval/'));
});
console.log(`\n${n} passed`);
