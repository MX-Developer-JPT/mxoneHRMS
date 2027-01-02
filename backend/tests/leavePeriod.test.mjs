// Leave taken and balances for a past year or month. Run: node backend/tests/leavePeriod.test.mjs
import assert from 'node:assert/strict';
import { leavePeriod, chargedDays } from '../utils/leavePeriod.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const base = {
  today: '2027-01-02', policies: [{ id: 'el', code: 'EL' }, { id: 'cl', code: 'CL' }],
  employees: [{ user_id: 'u', display_name: 'A', status: 'active' }],
  balances: [{ user_id: 'u', leave_policy_id: 'el', year: 2026, available: 0, carried_out: 10, closed_on: '2027-01-01' }, { user_id: 'u', leave_policy_id: 'cl', year: 2026, available: 3 }, { user_id: 'u', leave_policy_id: 'el', year: 2027, available: 10 }],
  leaves: [{ id: 'l1', user_id: 'u', leave_policy_id: 'el', start_date: '2026-12-11', end_date: '2026-12-14', total_days: 3, status: 'approved' }, { id: 'l2', user_id: 'u', leave_policy_id: 'cl', start_date: '2026-11-05', end_date: '2026-11-05', total_days: 1, status: 'approved' }, { id: 'l3', user_id: 'u', leave_policy_id: 'cl', start_date: '2026-12-20', end_date: '2026-12-20', total_days: 1, status: 'rejected' }],
  credits: [{ user_id: 'u', code: 'EL', year: 2026, days: 1, kind: 'grant', date: '2026-12-15' }], ledger: [],
};
const run = (year, month, extra = {}) => leavePeriod({ ...base, ...extra, year, month }).employees[0];

t('Sunday inside a longer leave is not charged', () => assert.deepEqual(chargedDays(base.leaves[0]).map((x) => x.date), ['2026-12-11', '2026-12-12', '2026-12-14']));
t('December 2026 shows its leave, with the closing balance', () => {
  const e = run(2026, 12);
  assert.deepEqual({ ...e.types.EL, account: undefined }, { taken: 3, balance: 10, source: 'app', account: undefined });
  assert.equal(e.types.CL.balance, 3); assert.equal(e.leaves.length, 2);
});
t('end of November puts back December leave and removes December credits', () => { const e = run(2026, 11); assert.equal(e.types.EL.balance, 12); assert.equal(e.types.CL.taken, 1); assert.equal(e.types.CL.balance, 3); });
t('whole year 2026', () => { const e = run(2026, 0); assert.equal(e.types.EL.taken, 3); assert.equal(e.types.EL.balance, 10); assert.equal(e.types.CL.taken, 1); });
t('the Leave Book wins for a month it has', () => {
  const ledger = [{ user_id: 'u', year: 2026, months: [{ month: 'November', working_day: 22, balance_el: 7, balance_cl: 2, taken_el: 0, taken_cl: 1 }] }];
  assert.deepEqual([run(2026, 11, { ledger }).types.EL.balance, run(2026, 11, { ledger }).types.EL.source], [7, 'book']);
  assert.equal(run(2026, 12, { ledger }).types.EL.balance, 10);
});
t('year to date stops at today and shows the balance now', () => {
  const r = leavePeriod({ ...base, today: '2026-11-30', year: 2026, month: 0, toDate: true });
  assert.equal(r.end, '2026-11-30'); assert.equal(r.employees[0].types.EL.taken, 0); assert.equal(r.employees[0].types.CL.taken, 1); assert.equal(r.employees[0].types.CL.balance, 3);
  assert.equal(leavePeriod({ ...base, year: 2026, toDate: true }).end, '2026-12-31');
});
t('the year account adds up', () => {
  const balances = [{ user_id: 'u', leave_policy_id: 'el', year: 2026, available: 6, used: 4, pending_approval: 1, carried_forward: 2 }];
  assert.deepEqual(run(2026, 0, { balances }).types.EL.account, { carried: 2, granted: 9, used: 4, pending: 1, balance: 6, closed: false });
});
t('no sick leave is shown below Manager', () => {
  const extra = { policies: [{ id: 'sl', code: 'SL' }], balances: [{ user_id: 'u', leave_policy_id: 'sl', year: 2026, available: 5 }], leaves: [] };
  assert.equal(run(2026, 0, { ...extra, employees: [{ user_id: 'u', designation: 'Team Leader' }] }).types.SL, undefined);
  assert.equal(run(2026, 0, { ...extra, employees: [{ user_id: 'u', designation: 'Manager' }] }).types.SL.balance, 5);
});
console.log(`\n${n} passed`);
