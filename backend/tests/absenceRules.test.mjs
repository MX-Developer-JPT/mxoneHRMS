// Three-day absence rules. Run: node backend/tests/absenceRules.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { absentStreak } from '../utils/absenceRules.js';

const sunday = (d) => new Date(d + 'T00:00:00Z').getUTCDay() === 0;
const run = ({ rec = {}, covered = [], from = '2026-12-01', today = '2026-12-10' } = {}) =>
  absentStreak({ today, from, isWorkingDay: (d) => !sunday(d), recordsOf: (d) => rec[d] || [], covered: (d) => covered.includes(d) });

test('three working days absent; Sunday is stepped over', () => {
  assert.deepEqual(run(), ['2026-12-07', '2026-12-08', '2026-12-09']);
  assert.deepEqual(run({ today: '2026-12-08' }), ['2026-12-04', '2026-12-05', '2026-12-07']);
});
test('a punch, a leave or a marked status breaks the run', () => {
  assert.equal(run({ rec: { '2026-12-08': [{ status: 'absent', check_in_time: 'x' }] } }), null);
  assert.equal(run({ rec: { '2026-12-09': [{ status: 'on_duty' }] } }), null);
  assert.equal(run({ covered: ['2026-12-07'] }), null);
  assert.ok(run({ rec: { '2026-12-08': [{ status: 'absent', auto_marked: true }] } }));
});
test('working on the Sunday in between breaks the run; days before the start are not counted', () => {
  assert.equal(run({ today: '2026-12-08', rec: { '2026-12-06': [{ check_in_time: 'x' }] } }), null);
  assert.equal(run({ from: '2026-12-08' }), null);
});

const { isLoginOnly } = await import('../utils/leavers.js');
test('a login-only second account is not a separate person on reports', () => {
  const emp = { user_id: 'a', employee_code: 'E1', display_name: 'Prerna Tyagi' }, rec = { user_id: 'b', display_name: 'prerna tyagi' };
  assert.equal(isLoginOnly(rec, 'recruiter', [emp, rec]), true);
  assert.equal(isLoginOnly(rec, 'employee', [emp, rec]), true);
  assert.equal(isLoginOnly(emp, 'recruiter', [emp, rec]), false);
  assert.equal(isLoginOnly({ user_id: 'c', display_name: 'New Person' }, 'employee', [emp]), false);
});

const { presentDays } = await import('../utils/absenceRules.js');
test('OD counts as present: OD marked at check-in, official gate passes, field trips and machine punches', () => {
  assert.equal(run({ rec: { '2026-12-08': [{ status: 'absent', selfie_reason: 'od' }] } }), null);
  assert.equal(run({ rec: { '2026-12-08': [{ status: 'absent', gate_pass_official: true }] } }), null);
  const d = presentDays({
    passes: [{ outing_type: 'official_outing', status: 'approved', request_date: '2026-12-07' },
      { outing_type: 'travelling_to_another_office', status: 'completed', departure_time: '2026-12-01T20:00', arrival_time: '2026-12-03T09:00' },
      { outing_type: 'official_outing', status: 'rejected', request_date: '2026-12-08' },
      { outing_type: 'unofficial_outing', status: 'approved', request_date: '2026-12-09' }],
    trips: [{ date: '2026-12-04' }],
    punches: [{ LogDate: '2026-12-05T09:10:00.000Z' }, { LogDate: '2026-12-10T00:00:00.000Z', placeholder_midnight: true }],
  });
  assert.deepEqual([...d].sort(), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-07']);
});
