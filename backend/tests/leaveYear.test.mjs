// Leave from 2027: earned by present days; casual leave is not carried. Run: node backend/tests/leaveYear.test.mjs
import assert from 'node:assert/strict';
import { workTally, workGrants, nextGrants, addDays } from '../utils/leaveGrantRules.js';
import { openYear } from '../utils/leaveBalance.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const isOff = (ds) => new Date(ds + 'T00:00:00Z').getUTCDay() === 0;
const emp = (x = {}) => ({ user_id: 'u', designation: 'Manager', employee_status: 'confirmation', confirmation_date: '2025-01-01', date_of_joining: '2024-06-01', ...x });
// `count` working days of one status from 1 January 2027
const days = (count, status = 'present', from = '2027-01-01') => { const o = {}; for (let ds = from, i = 0; i < count; ds = addDays(ds, 1)) if (!isOff(ds)) { o[ds] = [{ status }]; i++; } return o; };
const last = (o) => Object.keys(o).sort().at(-1);
const policies = { EL: {}, CL: {}, SL: {} };
const earned = (e, byDate, upTo = last(byDate), state = { grants_by_year: {} }) => Object.fromEntries(workGrants({ emp: e, byDate, isOff, state, upTo, policies }).map((g) => [`${g.code}${g.year}`, g.days]));

t('EL every 20 present days, CL and SL every 40', () => {
  assert.deepEqual(earned(emp(), days(39)), { EL2027: 1 });
  assert.deepEqual(earned(emp(), days(40)), { EL2027: 2, CL2027: 1, SL2027: 1 });
});
t('leave, absence, week offs and holidays do not count; half days count half', () => {
  for (const s of ['leave', 'absent', 'week_off', 'holiday', 'short_attendance']) assert.deepEqual(earned(emp(), days(60, s)), {}, s);
  const sundays = { '2027-01-03': [{ status: 'present' }], '2027-01-10': [{ status: 'present' }] };
  assert.equal(workTally({ emp: emp(), byDate: sundays, isOff, upTo: '2027-01-31' }).EL.progress, 0);
  assert.deepEqual(earned(emp(), days(40, 'half_day')), { EL2027: 1 });
});
t('nothing before 1 January 2027 counts', () => assert.deepEqual(earned(emp(), days(60, 'present', '2026-10-01'), '2026-12-31'), {}));
t('yearly limits are 15, 7 and 7, and a second run gives nothing more', () => {
  const byDate = days(310), state = { grants_by_year: {} };
  assert.deepEqual(earned(emp(), byDate, last(byDate), state), { EL2027: 15, CL2027: 7, SL2027: 7 });
  assert.deepEqual(earned(emp(), byDate, last(byDate), state), {});
});
t('a day regularised later is picked up', () => {
  const byDate = days(20), state = { grants_by_year: {} }, upTo = last(byDate), first = Object.keys(byDate)[0];
  byDate[first] = [{ status: 'absent' }];
  assert.deepEqual(earned(emp(), byDate, upTo, state), {});
  byDate[first] = [{ status: 'present', is_regularised: true }];
  assert.deepEqual(earned(emp(), byDate, upTo, state), { EL2027: 1 });
});
t('part-earned days carry into the next year for EL and SL, not for CL', () => {
  const byDate = days(30), y28 = workTally({ emp: emp(), byDate, isOff, upTo: '2028-01-01' });
  assert.equal(y28.EL.progress, 10); assert.equal(y28.SL.progress, 30); assert.equal(y28.CL.progress, 0);
});
t('eligibility: below manager no SL; probation earns CL but no EL', () => {
  assert.deepEqual(earned(emp({ designation: 'Engineer' }), days(40)), { EL2027: 2, CL2027: 1 });
  assert.deepEqual(earned(emp({ designation: 'Engineer', employee_status: 'probation', confirmation_date: '' }), days(40)), { CL2027: 1 });
});
t('next credit date counts working days from today', () => {
  const [el, cl] = nextGrants({ emp: emp(), byDate: {}, isOff, today: '2026-12-31', state: {} });
  const twenty = days(20); assert.equal(el.next_on, addDays(last(twenty), 1)); assert.equal(cl.next_on, addDays(last(days(40)), 1));
});
t('a carried-forward year points at the next one; casual leave stays in its year', () => {
  const rows = [{ leave_policy_id: 'el', year: 2026, closed_on: '2027-01-01' }, { leave_policy_id: 'el', year: 2027 }, { leave_policy_id: 'cl', year: 2026 }];
  assert.equal(openYear(rows, 'el', 2026), 2027); assert.equal(openYear(rows, 'cl', 2026), 2026);
});
console.log(`\n${n} passed`);
