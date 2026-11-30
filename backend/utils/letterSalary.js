// The salary break-up of increment / salary-revision letters (pure). The figures come from the Salary Structure module's
// rules (utils/salaryStructure.js), so a letter, its preview and the structure saved from it are always the same numbers.
import { buildSalaryStructure } from './salaryStructure.js';

const given = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const num = (v) => Number(v) || 0;
export const rupees = (n) => num(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n) => Math.round(num(n)).toLocaleString('en-IN');

/** Wage ceilings from Payroll Settings. 15000 is the old PF ceiling still stored in some configurations. */
export const ceilingsFrom = (cfg = {}) => ({
  pfCeiling: num(cfg.pf_ceiling) && num(cfg.pf_ceiling) !== 15000 ? num(cfg.pf_ceiling) : 25000,
  esiCeiling: num(cfg.esi_wage_ceiling) || 21000,
});

// what HR may fix on a letter → the structure's field
const OVERRIDES = { basic: 'basic_salary', hra: 'hra', conveyance: 'conveyance', bonus: 'performance_bonus' };

function leaseFor(s, date) {
  const ym = String(date || '').slice(0, 7);
  if (!(num(s.car_lease_deduction) > 0)) return 0;
  if (ym && ((s.car_lease_from && ym < s.car_lease_from) || (s.car_lease_to && ym > s.car_lease_to))) return 0;
  return num(s.car_lease_deduction);
}

/** The break-up of a saved (or newly worked out) structure, as monthly rows and totals. */
export function breakup(s, { effectiveDate = '', pfCeiling = 25000, esiCeiling = 21000, bonusType = '' } = {}) {
  const row = (label, monthly, always = false) => (always || num(monthly) ? [label, num(monthly)] : null);
  const earnings = [
    row('Basic', s.basic_salary ?? s.basic, true), row('HRA', s.hra, true), row('Conveyance Allowance', s.conveyance, true),
    row('LTA', s.lta), row('Special Allowance', s.special_allowance), row('Other Allowance', s.other_allowance),
  ].filter(Boolean);
  const deductions = [
    row(`PF Employee Contribution (12% on Basic, max ₹${pfCeiling.toLocaleString('en-IN')})`, s.pf_contribution),
    row(`ESI Employee Contribution (0.75% on Basic up to ₹${esiCeiling.toLocaleString('en-IN')})`, s.esi_contribution),
    row('Car Lease Deduction', leaseFor(s, effectiveDate)),
  ].filter(Boolean);
  const contributions = [
    row('PF Employer Contribution', s.employer_pf_contribution), row('ESI Employer Contribution (3.25% on Basic)', s.employer_esi_contribution),
    row('Medical Contribution', s.medical_contribution), row(bonusType || 'Bonus / VPP', s.performance_bonus, true),
  ].filter(Boolean);
  const sum = (list) => list.reduce((a, [, m]) => a + m, 0);
  const gross = sum(earnings), deduction = sum(deductions), contribution = sum(contributions);
  return { earnings, deductions, contributions, gross, deduction, net: gross - deduction, contribution, ctc_annual: Math.round((gross + contribution) * 1200) / 100 };
}

/**
 * A new structure for the revised CTC. `current` (the structure on file) supplies the medical contribution and any car
 * lease unless HR types a medical amount. Returns { errors } or { errors: [], values, summary, ...breakup }.
 */
export function letterStructure({ annualCTC, overrides = {}, current = null, effectiveDate = '' }, { pfCeiling = 25000, esiCeiling = 21000, pfApplicable = true } = {}) {
  const manual = {};
  for (const [from, to] of Object.entries(OVERRIDES)) if (given(overrides[from])) manual[to] = overrides[from];
  const lease = num(current?.car_lease_deduction) > 0 ? { amount: current.car_lease_deduction, from: current.car_lease_from, to: current.car_lease_to, note: current.car_lease_note } : undefined;
  const built = buildSalaryStructure({
    ctc: annualCTC, medical_contribution: given(overrides.medical) ? overrides.medical : current?.medical_contribution,
    manual: Object.keys(manual).length > 0, overrides: manual, car_lease: lease,
  }, { pfCeiling, esiCeiling, pfApplicable });
  if (!built.values) return { errors: built.errors };
  const parts = breakup(built.values, { effectiveDate, pfCeiling, esiCeiling, bonusType: built.summary.bonus_type });
  const errors = [...built.errors];
  if (!errors.length && Math.abs(parts.ctc_annual - num(annualCTC)) > 12) {
    errors.push(`The components add up to ₹${whole(parts.ctc_annual)} a year, not the CTC of ₹${whole(annualCTC)}. Leave Conveyance blank to take the balance.`);
  }
  return { errors, values: built.values, summary: built.summary, ...parts };
}

const CELL = 'padding:4px 8px;border:1px solid #999;';
const td = (text, right, bold) => `<td style="${CELL}${right ? 'text-align:right;' : ''}${bold ? 'font-weight:bold;' : ''}">${text}</td>`;
const section = (label, cols) => `<tr><td colspan="${cols}" style="padding:3px 8px;border:1px solid #999;font-weight:bold;text-decoration:underline;">${label}</td></tr>`;

/** Rows of the increment annexure: Salary head | Annually | Monthly, in the Salary Structure's order. */
export function annexureRows(b) {
  const tr = (label, monthly, bold) => `<tr>${td(label, false, bold)}${td(rupees(monthly * 12), true, bold)}${td(rupees(monthly), true, bold)}</tr>`;
  const list = (rows) => rows.map(([l, m]) => tr(l, m)).join('');
  return [
    section('Earnings', 3), list(b.earnings), tr('Total Gross Salary (A)', b.gross, true),
    section('Deduction', 3), list(b.deductions), tr('Total Deduction (B)', b.deduction, true), tr('Total Net Salary (A-B)', b.net, true),
    section('Contribution', 3), list(b.contributions), tr('Total Contribution (C)', b.contribution, true),
    tr('Annually CTC (A+C)', b.ctc_annual / 12, true),
  ].join('');
}

/** Rows of the revision annexure: Component | Previous monthly | Revised monthly | Revised annual. */
export function comparisonRows(previous, revised) {
  const money = (v) => (v === undefined ? '—' : rupees(v));
  const tr = (label, old, now, bold) => `<tr>${td(label, false, bold)}${td(money(old), true, bold)}${td(money(now), true, bold)}${td(money(now === undefined ? undefined : now * 12), true, bold)}</tr>`;
  // match rows by what they are, not by their wording (the bonus line names its slab)
  const kind = (l) => (/bonus|vpp/i.test(l) ? 'bonus' : l);
  const merged = (key) => {
    const old = new Map((previous?.[key] || []).map(([l, m]) => [kind(l), [l, m]]));
    const now = new Map(revised[key].map(([l, m]) => [kind(l), [l, m]]));
    return [...new Set([...now.keys(), ...old.keys()])].map((k) => tr((now.get(k) || old.get(k))[0], previous ? old.get(k)?.[1] ?? 0 : undefined, now.get(k)?.[1] ?? 0)).join('');
  };
  const total = (label, key) => tr(label, previous?.[key], revised[key], true);
  return [
    section('Earnings', 4), merged('earnings'), total('Total Gross Salary (A)', 'gross'),
    section('Deduction', 4), merged('deductions'), total('Total Deduction (B)', 'deduction'), total('Total Net Salary (A-B)', 'net'),
    section('Contribution', 4), merged('contributions'), total('Total Contribution (C)', 'contribution'),
    tr('Monthly CTC (A+C)', previous ? previous.ctc_annual / 12 : undefined, revised.ctc_annual / 12, true),
  ].join('');
}
