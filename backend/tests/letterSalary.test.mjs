// Increment / revision letters must show the same break-up as the Salary Structure page, to the paisa.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { letterStructure, breakup, annexureRows, comparisonRows, ceilingsFrom } from '../utils/letterSalary.js';

// the page's own calculation, taken from its source so a change there fails this test until the letters follow
const page = fs.readFileSync(new URL('../../maxvolt-hr/src/pages/SalaryStructureManagement.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => { const a = page.indexOf(`function ${name}(`); return page.slice(a, page.indexOf('\n}\n', a) + 3); };
const pageCalc = new Function(`const PF_CEILING = 25000, ESI_CEILING_MONTHLY = 21000; ${fn('calcBonus')} ${fn('calcStructure')} return calcStructure;`)();
const close = (a, b, what) => assert.ok(Math.abs(a - b) < 0.005, `${what}: ${a} vs ${b}`);

let checked = 0;
for (const medical of [0, 750]) {
  for (const ctc of [180000, 240000, 300000, 456789, 504000, 600000, 999999, 1000000, 1000001, 1200000, 1500000, 1800000, 2200000, 2500000, 3600000]) {
    const p = pageCalc(ctc, medical);
    const l = letterStructure({ annualCTC: ctc, current: { medical_contribution: medical } });
    assert.deepEqual(l.errors, [], `${ctc}`);
    for (const k of ['basic_salary', 'hra', 'conveyance', 'performance_bonus', 'pf_contribution', 'employer_pf_contribution', 'esi_contribution', 'employer_esi_contribution', 'medical_contribution']) close(l.values[k], p[k], `${ctc} ${k}`);
    close(l.gross, p.grossMonthly, `${ctc} gross`); close(l.net, p.netMonthly, `${ctc} net`);
    assert.equal(l.ctc_annual, ctc, 'gross + contributions is exactly the CTC');
    checked++;
  }
}

// the new figures come from the revised CTC, never from the old structure
const old = { ctc: 300000, basic_salary: 12500, hra: 5000, conveyance: 3000, medical_contribution: 500, pf_contribution: 1500, employer_pf_contribution: 1625, esi_contribution: 94, employer_esi_contribution: 406, performance_bonus: 1041 };
const up = letterStructure({ annualCTC: 600000, current: old });
assert.equal(up.values.basic_salary, 25000); assert.equal(up.values.hra, 10000); assert.equal(up.values.medical_contribution, 500, 'medical is carried over');
assert.equal(up.values.esi_contribution, 0, 'basic above the ESI ceiling');
assert.equal(letterStructure({ annualCTC: 600000, current: old, overrides: { medical: '0' } }).values.medical_contribution, 0);

// manual changes: the balance goes to Conveyance, PF follows the changed Basic
const man = letterStructure({ annualCTC: 600000, overrides: { basic: '20000' } });
assert.deepEqual(man.errors, []); assert.equal(man.values.pf_contribution, 2400); assert.equal(man.ctc_annual, 600000);
assert.match(letterStructure({ annualCTC: 600000, overrides: { conveyance: '1000' } }).errors.join(), /components add up/);
assert.match(letterStructure({ annualCTC: 600000, overrides: { basic: '60000' } }).errors.join(), /exceed the monthly CTC/);
assert.match(letterStructure({ annualCTC: 0 }).errors.join(), /more than zero/);

// PF not applicable, payroll ceilings, car lease only while it runs
assert.equal(letterStructure({ annualCTC: 600000 }, { pfApplicable: false }).values.employer_pf_contribution, 0);
assert.deepEqual(ceilingsFrom({ pf_ceiling: 15000 }), { pfCeiling: 25000, esiCeiling: 21000 });
const lease = { car_lease_deduction: 5000, car_lease_from: '2027-01', car_lease_to: '2027-06' };
assert.equal(letterStructure({ annualCTC: 1200000, current: lease, effectiveDate: '2027-04-01' }).deductions.some(([l]) => /Car Lease/.test(l)), true);
assert.equal(letterStructure({ annualCTC: 1200000, current: lease, effectiveDate: '2027-08-01' }).deductions.some(([l]) => /Car Lease/.test(l)), false);

// annexures
const html = annexureRows(up);
assert.ok(html.includes('6,00,000.00') && html.includes('3,00,000.00') && html.includes('25,000.00'));
const cmp = comparisonRows(breakup(old), up);
assert.equal((cmp.match(/Bonus|VPP/g) || []).length, 1, 'one bonus row compares old with new');
assert.ok(cmp.includes('12,500.00') && cmp.includes('25,000.00'));

console.log(`letterSalary: ${checked} CTC levels match the Salary Structure page; all checks passed`);
