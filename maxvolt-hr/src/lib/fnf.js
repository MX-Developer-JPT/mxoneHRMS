// Copy of backend/utils/fnfCalc.js — change both together (backend/tests/fnfCalc.test.mjs checks).
// Full & final settlement rules, as worked in the company's "FNF sheet for Employees" workbook:
//   earned       = ROUND(monthly figure ÷ days in the month × paid days), for each salary component
//   EPF          = 12% of earned basic (wage ceiling applies)
//   ESI          = 0.75% of earned basic
//   notice       = monthly gross ÷ days in the month × days short
//   leave        = basic ÷ 26 × earned-leave days (one day earned for every 20 worked)
//   bonus / VPP  = 8.33% of basic for each month, pro-rated on the days of that month, rounded month by month
//   net payable  = ROUND(earned − deductions + leave + bonus + gratuity + OT + others)
// Pure functions, no database — the screen mirrors computeFnF in maxvolt-hr/src/lib/fnf.js.

export const BONUS_RATE = 0.0833;
export const EARN_KEYS = ['basic_salary', 'hra', 'special_allowances', 'conveyance', 'gwi', 'others'];
export const DED_KEYS = ['epf', 'esi', 'medical_insurance', 'tax', 'advance', 'notice_period', 'epf_arrear', 'paid_amount'];

export const num = (v) => Number(v) || 0;
export const r2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;

export const daysInMonth = (ym) => { const [y, m] = String(ym).split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
export const leavePerDay = (basic) => num(basic) / 26;
export const noticePerDay = (gross, totalDays) => (num(totalDays) > 0 ? num(gross) / num(totalDays) : 0);
export const bonusForMonth = (basic, days, inMonth) => (num(inMonth) > 0 ? Math.round(num(basic) * BONUS_RATE * num(days) / num(inMonth)) : 0);

/** The financial year's 1 April on or before a date. */
export const fyStart = (ymd) => { const y = Number(ymd.slice(0, 4)); return `${Number(ymd.slice(5, 7)) >= 4 ? y : y - 1}-04-01`; };

/** One row per month from `from` to `to` (both included), days counted on the calendar. */
export function bonusMonths(from, to, basic) {
  const out = [];
  if (!from || !to || from > to) return out;
  let ym = from.slice(0, 7);
  while (ym <= to.slice(0, 7) && out.length < 36) {
    const inMonth = daysInMonth(ym);
    const first = ym === from.slice(0, 7) ? Number(from.slice(8, 10)) : 1;
    const last = ym === to.slice(0, 7) ? Number(to.slice(8, 10)) : inMonth;
    const days = Math.max(0, last - first + 1);
    out.push({ month: ym, basic: num(basic), days, in_month: inMonth, amount: bonusForMonth(basic, days, inMonth) });
    const [y, m] = ym.split('-').map(Number);
    ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  }
  return out;
}

/** The totals of a settlement. Never trusts totals sent by the screen. */
export function computeFnF(fnf = {}) {
  const totalDays = num(fnf.total_days_in_month) || 30;
  const paidDays = num(fnf.paid_days);
  const earnings = {};
  let totalActual = 0, totalEarned = 0;
  for (const k of EARN_KEYS) {
    const actual = num(fnf.earnings?.[k]?.actual);
    const earned = Math.round(actual / totalDays * paidDays);
    earnings[k] = { actual, earned };
    totalActual += actual; totalEarned += earned;
  }
  const deductions = {};
  let totalDed = 0;
  for (const k of DED_KEYS) { deductions[k] = r2(fnf.deductions?.[k]); totalDed += deductions[k]; }
  const lines = (Array.isArray(fnf.deductions?.other_lines) ? fnf.deductions.other_lines : [])
    .map((l) => ({ label: String(l?.label || '').slice(0, 80), amount: r2(l?.amount) })).filter((l) => l.label || l.amount);
  deductions.other_lines = lines;
  totalDed += lines.reduce((s, l) => s + l.amount, 0);

  const o = fnf.other_earnings || {};
  const bonus = { eligibility_period: o.bonus?.eligibility_period || '', amount: r2(o.bonus?.amount), ...(o.bonus?.months?.length ? { months: o.bonus.months } : {}) };
  const gratuity = { years: num(o.gratuity?.years), amount: r2(o.gratuity?.amount) };
  const leave = { days: num(o.leave_encashment?.days), amount: r2(o.leave_encashment?.amount) };
  const ot = r2(o.ot), others = r2(o.others);
  return {
    ...fnf,
    total_days_in_month: totalDays, paid_days: paidDays,
    earnings, total_earnings_actual: totalActual, total_earnings_earned: totalEarned,
    deductions, total_deductions: r2(totalDed),
    other_earnings: { bonus, gratuity, leave_encashment: leave, ot, others, others_label: String(o.others_label || '').slice(0, 80) },
    net_payable: Math.round(totalEarned - totalDed + bonus.amount + gratuity.amount + leave.amount + ot + others),
  };
}
