// Salary structure of an offer from an annual CTC (pure). Defaults match the organisation's Salary Structure rules:
// Basic 50% of CTC, HRA 40% of Basic, Conveyance = balance, PF on Basic up to the wage ceiling, ESI when Basic is within
// the ESI ceiling, Bonus 8.33% of Basic up to ₹10L else VPP by slab on the Gross. HR may fix components; whatever is left
// goes into one balancing component, so that Gross × 12 + Contributions × 12 is always exactly the CTC.
import { bonusFor, vppSlab } from './salaryStructure.js';

export const ESI_CEILING = 21000;
export const GRATUITY_RATE = 0.0481;   // 15/26 of a month's Basic per year

const given = (v) => v !== undefined && v !== null && v !== '';
const money = (v) => Math.round(Number(v) || 0);
const lines = (list) => (Array.isArray(list) ? list : []).map((x) => ({ name: String(x?.name || '').trim().slice(0, 60), monthly: money(x?.monthly) })).filter((x) => x.name && x.monthly);

// Automatic components move with the CTC (Basic is half of it), so follow them until the components and the CTC agree.
// Nothing is suggested when they never do (a threshold such as ESI or a VPP slab in the way).
function settledCTC(start, medical, overrides, opts) {
  let ctc = start;
  for (let i = 0; i < 80; i++) {
    const r = computeOfferSalary(ctc, medical, overrides, { ...opts, settle: false });
    if (!r.problems.length) return ctc;
    if (r.components_annual === ctc) break;
    ctc = r.components_annual;
  }
  return null;
}

export function computeOfferSalary(annualCTC, medicalContribution = 0, overrides = {}, { pfCeiling = 25000, settle = true } = {}) {
  const o = overrides || {};
  const ctc = money(annualCTC);
  const monthlyCTC = ctc / 12;
  const problems = [];
  // every component has an automatic value; whatever HR types replaces it (0 means nil), a blank keeps it automatic
  const set = (k) => given(o[k]) && Number.isFinite(Number(o[k]));
  const pick = (k, auto) => (set(k) ? money(o[k]) : auto);
  const basicAuto = Math.round(monthlyCTC * 0.5);
  const basicM = pick('basic', basicAuto);
  const hraAuto = Math.round(basicM * 0.4);
  const hraM = pick('hra', hraAuto);
  const allowances = lines(o.allowances), otherDeductions = lines(o.deductions);
  const pfOn = o.pf !== false;
  const pfBase = Math.min(basicM, pfCeiling);
  const pfEmpAuto = pfOn ? Math.round(pfBase * 0.12) : 0;
  const pfEmployerAuto = pfOn ? Math.round(pfBase * 0.13) : 0;
  const pfEmpM = pfOn ? pick('pf_emp', pfEmpAuto) : 0;
  const pfEmployerM = pfOn ? pick('pf_employer', pfEmployerAuto) : 0;
  const esiDue = basicM <= ESI_CEILING;
  const esiEmpAuto = esiDue ? Math.round(basicM * 0.0075) : 0;
  const esiEmployerAuto = esiDue ? Math.round(basicM * 0.0325) : 0;
  const esiEmpM = pick('esi_emp', esiEmpAuto);
  const esiEmployerM = pick('esi_employer', esiEmployerAuto);
  const isESI = esiDue || esiEmpM > 0 || esiEmployerM > 0;
  const medicalM = money(medicalContribution);
  const gratuityM = o.gratuity ? Math.round(basicM * GRATUITY_RATE) : 0;
  const isVpp = !!vppSlab(ctc);
  // up to ₹10L a Bonus of 8.33% of Basic; above it VPP as a share of the gross, by CTC slab (the Salary Structure rule)
  const otherContribM = pfEmployerM + esiEmployerM + medicalM + gratuityM;
  let { amount: bonusM, type: bonusType } = bonusFor(ctc, otherContribM, basicM);
  const bonusAuto = bonusM;
  if (set('bonus')) { bonusM = money(o.bonus); bonusType = isVpp ? 'VPP' : 'Bonus'; }
  const contribM = otherContribM + bonusM;

  const convFixed = set('conveyance');
  // an offer letter has no special allowance row: with a typed conveyance the components have to add up to the CTC themselves
  const noSpecial = o.special === false;
  const allowM = allowances.reduce((s, a) => s + a.monthly, 0);
  const fixedM = basicM + hraM + (convFixed ? money(o.conveyance) : 0) + allowM;
  // the balance is worked out on the year, so the annual figures reconcile to the rupee even when CTC is not divisible by 12
  let balanceA = ctc - (contribM + fixedM) * 12;
  if (balanceA < 0 && balanceA > -12 && !(convFixed && noSpecial)) balanceA = 0;
  const balanceM = Math.round(balanceA / 12);
  const rounding = convFixed && noSpecial && Math.abs(balanceA) < 12 ? balanceA : 0;
  const mismatch = convFixed && noSpecial && !rounding && balanceA !== 0;
  const convM = convFixed ? money(o.conveyance) : Math.max(balanceM, 0);
  const convA = convFixed ? convM * 12 + rounding : Math.max(balanceA, 0);
  const specialM = convFixed && !noSpecial ? Math.max(balanceM, 0) : 0;
  const specialA = convFixed && !noSpecial ? Math.max(balanceA, 0) : 0;
  const grossM = basicM + hraM + convM + specialM + allowM;
  const grossA = (basicM + hraM + allowM) * 12 + convA + specialA;
  const otherDedM = otherDeductions.reduce((s, a) => s + a.monthly, 0);
  const totalDedM = pfEmpM + esiEmpM + otherDedM;
  const netM = grossM - totalDedM;

  if (!(ctc > 0)) problems.push('Enter the annual CTC.');
  if (ctc > 0 && !(basicM > 0)) problems.push('Basic salary cannot be zero.');
  // the CTC at which the typed components would fit, offered to HR as a one-click correction
  const total = (contribM + fixedM) * 12;
  const suggested = settle && (mismatch || (balanceA < 0 && !rounding)) ? settledCTC(total, medicalContribution, o, { pfCeiling }) : null;
  if (balanceA < 0 && !rounding) problems.push(`The fixed components and contributions exceed the CTC by ₹${Math.abs(balanceA).toLocaleString('en-IN')} a year.`);
  else if (mismatch) problems.push(`The components are ₹${balanceA.toLocaleString('en-IN')} a year short of the CTC. Clear Conveyance so that it takes the balance, or change the amounts.`);
  if ([basicM, hraM, convM, bonusM, medicalM, pfEmpM, pfEmployerM, esiEmpM, esiEmployerM, ...allowances.map((a) => a.monthly), ...otherDeductions.map((a) => a.monthly)].some((v) => v < 0)) problems.push('Amounts cannot be negative.');
  if (netM < 0) problems.push('Deductions exceed the monthly gross salary.');

  const row = (label, monthly, annual = monthly * 12) => [label, annual, monthly];
  const earnings = [
    row(set('basic') ? 'Basic Salary' : 'Basic (50% of CTC)', basicM),
    row(set('hra') ? 'House Rent Allowance' : 'HRA (40% of Basic)', hraM),
    row(convFixed ? 'Conveyance Allowance' : 'Conveyance Allowance (Balance)', convM, convA),
    ...(specialM || specialA ? [row('Special Allowance (Balance)', specialM, specialA)] : []),
    ...allowances.map((a) => row(a.name, a.monthly)),
  ];
  const deductions = [
    ...(pfOn ? [row(set('pf_emp') ? 'PF Employee Contribution' : `PF Employee Contribution (12% on Basic, max ₹${pfCeiling.toLocaleString('en-IN')})`, pfEmpM)] : []),
    ...(isESI ? [row(set('esi_emp') ? 'ESI Employee Contribution' : 'ESI Employee Contribution (0.75% on Basic)', esiEmpM)] : []),
    ...otherDeductions.map((a) => row(a.name, a.monthly)),
  ];
  const contributions = [
    ...(pfOn ? [row('PF Employer Contribution', pfEmployerM)] : []),
    ...(isESI ? [row(set('esi_employer') ? 'ESI Employer Contribution' : 'ESI Employer Contribution (3.25% on Basic)', esiEmployerM)] : []),
    ...(medicalM > 0 ? [row('Medical Contribution', medicalM)] : []),
    ...(gratuityM > 0 ? [row('Gratuity (4.81% of Basic)', gratuityM)] : []),
    row(bonusType, bonusM),
  ];

  return {
    monthly_ctc: Math.round(monthlyCTC), annual_ctc: ctc,
    basic_monthly: basicM, basic_annual: basicM * 12,
    hra_monthly: hraM, hra_annual: hraM * 12,
    conveyance_monthly: convM, conveyance_annual: convA,
    special_monthly: specialM, special_annual: specialA,
    allowances, other_deductions: otherDeductions,
    gross_monthly: grossM, gross_annual: grossA,
    pf_emp_monthly: pfEmpM, pf_emp_annual: pfEmpM * 12,
    esi_emp_monthly: esiEmpM, esi_emp_annual: esiEmpM * 12,
    pf_employer_monthly: pfEmployerM, pf_employer_annual: pfEmployerM * 12,
    esi_employer_monthly: esiEmployerM, esi_employer_annual: esiEmployerM * 12,
    medical_monthly: medicalM, medical_annual: medicalM * 12,
    gratuity_monthly: gratuityM, gratuity_annual: gratuityM * 12,
    bonus_monthly: bonusM, bonus_annual: bonusM * 12, bonusType,
    deduction_monthly: totalDedM, deduction_annual: totalDedM * 12,
    contribution_monthly: contribM, contribution_annual: contribM * 12,
    net_monthly: netM, net_annual: grossA - totalDedM * 12,
    isESI, rows: { earnings, deductions, contributions }, problems,
    usedOverrides: Object.fromEntries(['basic', 'hra', 'conveyance', 'bonus', 'pf_emp', 'pf_employer', 'esi_emp', 'esi_employer'].map((k) => [k, set(k)])),
    auto: { basic: basicAuto, hra: hraAuto, conveyance: Math.max(Math.round((ctc - (contribM + basicM + hraM + allowM) * 12) / 12), 0), bonus: bonusAuto, pf_emp: pfEmpAuto, pf_employer: pfEmployerAuto, esi_emp: esiEmpAuto, esi_employer: esiEmployerAuto },
    suggested_ctc: suggested,
    components_annual: total,
  };
}
