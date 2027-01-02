// Casual leave: no more than 3 days in a row. Run: node backend/tests/casualLimit.test.mjs
import assert from 'node:assert/strict';
import { breaksCasualRun } from '../utils/casualLimit.js';
const isOff = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;   // Sundays
const L = (a, b = a, extra = {}) => ({ start_date: a, end_date: b, status: 'approved', ...extra });
const over = (leave, ...existing) => breaksCasualRun({ leave, existing, isOff });
// 2027-01-04 is a Monday
assert.equal(over(L('2027-01-04', '2027-01-06')), false);
assert.equal(over(L('2027-01-04', '2027-01-07')), true);
assert.equal(over(L('2027-01-07'), L('2027-01-04', '2027-01-06')), true, 'split requests');
assert.equal(over(L('2027-01-04'), L('2027-01-05', '2027-01-07')), true, 'before existing leave');
assert.equal(over(L('2027-01-11'), L('2027-01-07', '2027-01-09')), true, 'Sunday does not break the run');
assert.equal(over(L('2027-01-08', '2027-01-11')), false, 'Sunday inside is not a leave day');
assert.equal(over(L('2027-01-08'), L('2027-01-04', '2027-01-06')), false, 'a working day in between');
assert.equal(over(L('2027-01-07'), L('2027-01-04', '2027-01-06', { status: 'rejected' })), false);
assert.equal(over(L('2027-01-07', '2027-01-07', { half_day: true }), L('2027-01-04', '2027-01-06')), true);
console.log('casual limit: all passed');
