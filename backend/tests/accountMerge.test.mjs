// Account merge rules. Run: node backend/tests/accountMerge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { planClashes, mergeEmployee, replaceId, suggestDuplicates } from '../utils/accountMergeRules.js';

const rec = (id, type, data, status) => ({ id, type, data, status });

test('kept account wins a clash, except real attendance over a placeholder', () => {
  const old = [rec('o1', 'Attendance', { date: '2026-12-01', status: 'present', check_in_time: '09:00' }), rec('o2', 'Attendance', { date: '2026-12-02', status: 'present', check_in_time: '09:00' }), rec('o3', 'Attendance', { date: '2026-12-03', status: 'present' }), rec('o4', 'LeaveBalance', { leave_policy_id: 'p', year: 2026 }), rec('o5', 'Leave', { start_date: '2026-12-01' })];
  const kept = [rec('k1', 'Attendance', { date: '2026-12-01', status: 'absent' }), rec('k2', 'Attendance', { date: '2026-12-02', status: 'present', check_in_time: '10:00' }), rec('k4', 'LeaveBalance', { leave_policy_id: 'p', year: 2026 }), rec('k5', 'Leave', { start_date: '2026-12-01' })];
  const p = planClashes(old, kept);
  assert.deepEqual([...p.dropKept], ['k1']);
  assert.deepEqual([...p.dropMoving].sort(), ['o2', 'o4']);
  assert.equal(p.clashes.length, 3);
});

test('blank details are filled, identity is not copied', () => {
  const m = mergeEmployee({ user_id: 'k', employee_code: 'N1', status: 'active', phone: '' }, { user_id: 'o', employee_code: 'O1', status: 'resigned', phone: '999', exit_date: '2026-01-01', pan_number: 'X' });
  assert.deepEqual(m.data, { user_id: 'k', employee_code: 'N1', status: 'active', phone: '999', pan_number: 'X' });
});

test('only whole ids are replaced', () => {
  assert.equal(replaceId('{"a":"u-1","b":"u-12","u-1":1}', 'u-1', 'k'), '{"a":"k","b":"u-12","k":1}');
});

test('suggests same identity or same name; a shared mobile alone is ignored', () => {
  const a = (id, emp) => ({ user_id: id, email: `${id}@x.test`, records: 0, emp });
  const s = suggestDuplicates([a('1', { display_name: 'Ravi Kumar', status: 'active' }), a('2', null), a('3', { display_name: 'Sita', phone: '9999999999' }), a('4', { display_name: 'Gita', phone: '9999999999' }), { user_id: '5', email: 'r@x.test', name: 'ravi kumar', records: 0, emp: null }]);
  assert.equal(s.length, 1); assert.equal(s[0].keep_user_id, '1'); assert.equal(s[0].remove_user_id, '5');
});
