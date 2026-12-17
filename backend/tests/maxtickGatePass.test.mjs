// Gate pass approval over WhatsApp (MAXTICK): the pure rules. Run: node backend/tests/maxtickGatePass.test.mjs
// The whole flow against a pretend MAXTICK was exercised separately on a local server.
import assert from 'node:assert/strict';
import * as M from '../utils/maxtickGatePass.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };

t('only the Management department counts', () => {
  assert.ok(M.isManagementDepartment(' management ')); assert.ok(!M.isManagementDepartment('Management Accounts')); assert.ok(!M.isManagementDepartment(''));
});
t('phone numbers are normalised and compared by their last ten digits', () => {
  assert.equal(M.e164('98765 43210'), '+919876543210'); assert.equal(M.e164('09876543210'), '+919876543210'); assert.equal(M.e164('+91-98765-43210'), '+919876543210'); assert.equal(M.e164('12345'), '');
  assert.ok(M.samePhone('+919876543210', '9876543210')); assert.ok(!M.samePhone('+919876543210', '9876543211')); assert.ok(!M.samePhone('', ''));
});
t('the request carries who, what, why and the two buttons keyed to the pass', () => {
  const pass = { id: 'aaaaaaaa-1111', outing_type: 'travelling_to_another_office', current_location: 'Head Office', destination_location: 'Plant 2', reason: 'Audit', expected_arrival_time: '2026-12-14T16:30' };
  const m = M.requestMessage({ pass, employee: { name: 'Asha Rao', code: 'MX1', department: 'Finance' }, passNo: 'GP-1', link: 'https://x/Approvals' });
  for (const s of ['Asha Rao (MX1)', 'Travel to another office', 'From: Head Office', 'To: Plant 2', 'Reason: Audit', '4:30 PM', 'GP-1']) assert.ok(m.body.includes(s), s);
  assert.deepEqual(m.buttons, [{ id: 'gp:approve:aaaaaaaa-1111', title: 'Approve' }, { id: 'gp:reject:aaaaaaaa-1111', title: 'Reject' }]);
  assert.equal(M.templateParams({ pass, employee: { name: 'Asha Rao' }, passNo: 'GP-1' }).length, 4);
});
t('replies are read from the button id or the typed words', () => {
  assert.deepEqual(M.readReply({ id: 'gp:reject:aaaaaaaa-1111' }), { decision: 'rejected', passId: 'aaaaaaaa-1111', passNo: '', kind: 'gatepass' });
  assert.equal(M.readReply({ text: 'Approve' }).decision, 'approved'); assert.equal(M.readReply({ text: ' reject. ' }).decision, 'rejected');
  assert.equal(M.readReply({ text: 'approve gp-261214-ab12c' }).passNo, 'GP-261214-AB12C');
  assert.equal(M.readReply({ text: 'what is this' }), null); assert.equal(M.readReply({ text: 'I do not approve of this' }), null);
});
t('a bare answer is accepted only when exactly one request waits', () => {
  const open = [{ pass_id: 'a', pass_no: 'GP-A' }, { pass_id: 'b', pass_no: 'GP-B' }];
  assert.equal(M.matchRequest({ passId: '', passNo: '' }, open), null); assert.equal(M.matchRequest({ passId: '', passNo: '' }, [open[0]]).pass_id, 'a');
  assert.equal(M.matchRequest({ passId: 'b' }, open).pass_id, 'b'); assert.equal(M.matchRequest({ passNo: 'GP-A' }, open).pass_id, 'a'); assert.equal(M.matchRequest({ passId: 'zz' }, open), null);
  assert.equal(M.matchRequest({ passId: '', passNo: '' }, [{ ...open[0], whatsapp_message_id: 'wamid.A' }, { ...open[1], whatsapp_message_id: 'wamid.B' }], 'wamid.B').pass_id, 'b');
  assert.equal(M.matchRequest({ passId: '', passNo: '' }, open, 'wamid.none'), null);
});
t('signatures: right secret passes; wrong secret, altered body and old timestamps fail', () => {
  const body = '{"a":1}', now = 1_800_000_000, h = M.sign(body, 's3cret', now);
  assert.ok(M.verifySignature(h, body, 's3cret', now + 10)); assert.ok(!M.verifySignature(h, body, 'other', now)); assert.ok(!M.verifySignature(h, body + ' ', 's3cret', now));
  assert.ok(!M.verifySignature(h, body, 's3cret', now + 400)); assert.ok(!M.verifySignature('', body, 's3cret', now)); assert.ok(!M.verifySignature(h, body, '', now));
});
console.log(`\n${n} passed`);
