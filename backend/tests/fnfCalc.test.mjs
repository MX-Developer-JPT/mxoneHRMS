import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFnF, bonusMonths, leavePerDay, noticePerDay, r2 } from '../utils/fnfCalc.js';
import { draftFnF } from '../utils/exitPolicy.js';

// Made-up figures, worked by hand on the rules of the company's F&F workbook.
test('leaving mid-month: earned pay, EPF, ESI, leave, bonus and an extra deduction', () => {
  const d = draftFnF({ lwd: '2026-11-15', doj: '2025-08-20', salary: { basic: 20000, hra: 8000, conveyance: 6000 }, earnedLeaveDays: 10 });
  d.deductions.other_lines = [{ label: 'Items bought from the company', amount: 1000 }];
  const f = computeFnF(d);
  assert.equal(f.total_earnings_earned, 17000);
  assert.equal(f.deductions.epf, 1200);
  assert.equal(f.deductions.esi, 75);
  assert.equal(f.other_earnings.leave_encashment.amount, 7692.31);
  assert.equal(f.other_earnings.bonus.amount, 7 * 1666 + 833);
  assert.equal(f.net_payable, 34912);
});

test('salary changed during the year, notice short by 15 days and an EPF arrear', () => {
  const months = bonusMonths('2026-04-16', '2026-10-10', 16000);
  assert.deepEqual(months.map((m) => m.days), [15, 31, 30, 31, 31, 30, 10]);
  assert.equal(months[0].amount, Math.round(16000 * 0.0833 * 15 / 30));
  const f = computeFnF({
    total_days_in_month: 31, paid_days: 10,
    earnings: { basic_salary: { actual: 16000 }, hra: { actual: 5000 }, conveyance: { actual: 1000 } },
    deductions: { epf: 619.35, esi: 38.71, epf_arrear: 100, notice_period: r2(15 * noticePerDay(22000, 31)) },
    other_earnings: { leave_encashment: { days: 5, amount: r2(5 * leavePerDay(16000)) }, bonus: { amount: 7000 } },
  });
  assert.equal(f.total_earnings_earned, 7097);
  assert.equal(f.deductions.notice_period, 10645.16);
  assert.equal(f.net_payable, Math.round(7097 - (619.35 + 38.71 + 100 + 10645.16) + 3076.92 + 7000));
});

test('basic pay only, not covered by PF or ESI: just the days worked', () => {
  const f = computeFnF(draftFnF({ lwd: '2026-10-20', doj: '2026-06-04', salary: { basic: 15500 }, pfApplicable: false, esiApplicable: false }));
  f.other_earnings.bonus.amount = 0;
  assert.equal(computeFnF(f).net_payable, 10000);
});

test('the screen uses the same rules as the server', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const body = (p) => read(p).replace(/^\/\/ Copy of backend[^\n]*\n/, '');
  assert.equal(body('../../maxvolt-hr/src/lib/fnf.js'), read('../utils/fnfCalc.js'));
  assert.equal(body('../../maxvolt-hr/src/lib/exitInterview.js'), read('../utils/exitInterviewForm.js'));
});
