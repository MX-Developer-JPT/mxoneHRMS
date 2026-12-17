import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingStage } from '../utils/confirmationRules.js';
import { mails } from '../utils/confirmationMail.js';

const at = (ymd) => `${ymd}T05:00:00.000Z`;   // 10:30 IST on that day
test('pending request: reminders from day 3, escalation from day 5', () => {
  const c = { status: 'pending_manager', initiated_at: at('2026-12-10') };
  const s = (d) => pendingStage(c, d);
  assert.deepEqual([s('2026-12-12').remind, s('2026-12-12').escalate], [false, false]);
  assert.deepEqual([s('2026-12-13').remind, s('2026-12-13').escalate], [true, false]);
  assert.deepEqual([s('2026-12-14').remind, s('2026-12-14').escalate], [true, false]);
  assert.deepEqual([s('2026-12-15').remind, s('2026-12-15').escalate], [true, true]);
  assert.equal(s('2026-12-20').days, 10);
  assert.equal(pendingStage({ status: 'confirmed', initiated_at: at('2026-12-10') }, '2026-12-20'), null);
});
test('the escalation says the reporting manager did not respond', () => {
  const m = mails.escalation({ name: 'Asha', code: 'MVE1', managerName: 'Meera', hodName: 'Hari', days: 5, since: at('2026-12-10'), department: 'Sales' });
  assert.match(m.subject, /Meera has not responded/); assert.match(m.text, /did not respond to the confirmation decision/);
  assert.match(mails.escalation({ name: 'A', code: 'x', managerName: 'M', noHod: true, department: 'Sales', days: 5, since: at('2026-12-10') }).text, /No Head of Department is set/);
});
