// VPP is a share of the GROSS salary by CTC slab; up to ₹10L a Bonus of 8.33% of Basic. Run: node backend/tests/vppOnGross.test.mjs
import assert from 'node:assert/strict';
import { bonusFor, vppSlab, buildSalaryStructure } from '../utils/salaryStructure.js';
import { computeOfferSalary } from '../utils/offerSalary.js';

const slabs = [[1000000, null], [1000001, 0.05], [1500000, 0.05], [1500001, 0.08], [2000000, 0.08], [2000001, 0.12], [2500000, 0.12], [2500001, 0.15], [3000000, 0.15], [3600000, 0.15]];
for (const [ctc, pct] of slabs) assert.equal(vppSlab(ctc)?.pct ?? null, pct, `slab at ${ctc}`);

for (const ctc of [1200000, 1800000, 2200000, 2800000]) {
  const pct = vppSlab(ctc).pct;
  for (const medical of [0, 750]) {
    const o = computeOfferSalary(ctc, medical);
    assert.ok(Math.abs(o.bonus_monthly - pct * o.gross_monthly) <= 1, `offer ${ctc}: VPP ${o.bonus_monthly} is ${pct * 100}% of gross ${o.gross_monthly}`);
    assert.match(o.bonusType, new RegExp(`${pct * 100}% of Gross`));
    assert.equal(o.gross_annual + o.contribution_annual, ctc, 'offer still adds up to the CTC');
    const s = buildSalaryStructure({ ctc, medical_contribution: medical });
    assert.ok(Math.abs(s.values.performance_bonus - pct * s.summary.gross_monthly) <= 1, `structure ${ctc}`);
    assert.equal(s.summary.ctc_from_components, ctc);
  }
}
// up to 10 lakh: Bonus 8.33% of Basic, as before
assert.deepEqual(bonusFor(900000), { amount: Math.round(37500 * 0.0833), type: 'Bonus (8.33% of Basic)' });
assert.match(computeOfferSalary(900000).bonusType, /Bonus/);
console.log('vppOnGross: all checks passed');
