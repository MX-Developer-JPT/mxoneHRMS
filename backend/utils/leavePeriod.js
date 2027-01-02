import { sickLeaveEligible } from './leaveGrantRules.js';

// Leave taken and balances for a chosen year or month, worked out from the app's own records (with the imported Leave Book
// for the months it covers). Pure — no database.
const num = (v) => Number(v) || 0;
const r2 = (v) => Math.round(v * 100) / 100;
const day = (v) => String(v || '').slice(0, 10);
const addDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LEDGER_KEY = { EL: 'el', CL: 'cl', SL: 'sl' };

export const periodOf = (year, month) => (month
  ? { start: `${year}-${String(month).padStart(2, '0')}-01`, end: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) }
  : { start: `${year}-01-01`, end: `${year}-12-31` });

/** The dates a leave is charged for, each with its share of the days (Sundays and holidays inside a longer leave are free). */
export function chargedDays(leave, holidays = new Set()) {
  const from = day(leave.start_date), to = day(leave.end_date) || from;
  if (!from) return [];
  const total = leave.half_day ? 0.5 : num(leave.total_days);
  const dates = [];
  for (let d = from, i = 0; d <= to && i < 400; d = addDay(d), i++) {
    if (from !== to && (holidays.has(d) || new Date(`${d}T00:00:00Z`).getUTCDay() === 0)) continue;
    dates.push(d);
  }
  if (!dates.length) dates.push(from);
  let left = total || dates.length;
  return dates.map((date, i) => { const days = i === dates.length - 1 ? left : Math.min(1, left); left = r2(left - days); return { date, days }; }).filter((x) => x.days > 0);
}

export function leavePeriod({ year, month = 0, toDate = false, today, employees, policies, balances, leaves, credits, ledger, holidays = new Set() }) {
  // year to date: the running year stops at today; a year that is over is the whole of it
  const whole = periodOf(year, month);
  const { start } = whole, end = toDate && !month && today < whole.end ? today : whole.end;
  const yearEnd = `${year}-12-31`;
  const types = policies.filter((p) => p.code !== 'ROASTER' && (p.is_active !== false || balances.some((b) => b.leave_policy_id === p.id && num(b.year) === year)));
  const codeOf = new Map(policies.map((p) => [p.id, p.code]));
  const by = (list) => list.reduce((m, x) => (m.set(x.user_id, [...(m.get(x.user_id) || []), x]), m), new Map());
  const balanceBy = by(balances), leaveBy = by(leaves.filter((l) => !l.is_wfh && l.leave_type !== 'work_from_home')), creditBy = by(credits);
  const ledgerBy = new Map(ledger.filter((l) => num(l.year) === year).map((l) => [l.user_id, l]));

  const rows = [];
  for (const emp of employees) {
    const uid = emp.user_id;
    const mine = (leaveBy.get(uid) || []).map((l) => ({ ...l, code: codeOf.get(l.leave_policy_id) || '', charged: chargedDays(l, holidays) }));
    const inPeriod = mine.filter((l) => l.charged.some((c) => c.date >= start && c.date <= end));
    const book = ledgerBy.get(uid);
    // a month of the Leave Book counts once working days were entered in it
    const bookMonth = month ? (book?.months || []).find((m) => m.month === MONTHS[month - 1] && num(m.working_day) > 0) : null;
    const balanceRows = (balanceBy.get(uid) || []).filter((b) => num(b.year) === year);
    const left = ['resigned', 'terminated', 'retired'].includes(emp.status);
    if (left && !inPeriod.length && !bookMonth) continue;

    const leaveTypes = {};
    for (const p of types) {
      // no sick leave below Manager: nothing shown unless some was actually taken
      const noSick = p.code === 'SL' && !sickLeaveEligible(emp);
      const row = balanceRows.find((b) => b.leave_policy_id === p.id);
      const used = (l) => l.leave_policy_id === p.id && ['approved', 'pending'].includes(l.status);
      let taken = r2(mine.filter((l) => l.leave_policy_id === p.id && l.status === 'approved').flatMap((l) => l.charged).filter((c) => c.date >= start && c.date <= end).reduce((s, c) => s + c.days, 0));
      let balance = null, source = 'app';
      if (row) {
        balance = num(row.closed_on ? row.carried_out : row.available);
        // a month that is over: put back leave dated after it and take out credits given after it
        if (month && end < today) {
          const after = mine.filter((l) => used(l) && !(row.closed_on && day(l.created_date) >= row.closed_on))
            .flatMap((l) => l.charged).filter((c) => c.date > end && c.date <= yearEnd).reduce((s, c) => s + c.days, 0);
          const given = (creditBy.get(uid) || []).filter((c) => num(c.year) === year && c.kind !== 'lapse' && (c.leave_policy_id === p.id || c.code === p.code) && day(c.date) > end)
            .reduce((s, c) => s + num(c.days), 0);
          balance += after - given;
        }
        balance = r2(balance);
      }
      const key = LEDGER_KEY[p.code];
      if (key && bookMonth && bookMonth[`balance_${key}`] != null) { balance = num(bookMonth[`balance_${key}`]); source = 'book'; }
      if (key && bookMonth && !taken && num(bookMonth[`taken_${key}`])) taken = num(bookMonth[`taken_${key}`]);
      // the year's account: carried forward + granted − used − awaiting approval = balance
      let account = null;
      if (row) {
        const pending = row.closed_on ? 0 : num(row.pending_approval);
        const total = r2(num(row.closed_on ? row.carried_out : row.available) + num(row.used) + pending);
        const carried = r2(Math.min(num(row.carried_forward), total));
        account = { carried, granted: r2(total - carried), used: r2(num(row.used)), pending: r2(pending), balance: r2(num(row.closed_on ? row.carried_out : row.available)), closed: !!row.closed_on };
      }
      if (noSick) { if (taken) leaveTypes[p.code] = { taken, balance: null, source: 'app' }; continue; }
      if (balance !== null || taken) leaveTypes[p.code] = { taken, balance, source, ...(account ? { account } : {}) };
    }

    rows.push({
      user_id: uid, name: emp.display_name || '', employee_code: emp.employee_code || '', department: emp.department || '', designation: emp.designation || '', left,
      types: leaveTypes,
      leaves: inPeriod.sort((a, b) => day(a.start_date).localeCompare(day(b.start_date))).map((l) => ({
        id: l.id, code: l.code, from: day(l.start_date), to: day(l.end_date), days: r2(l.charged.filter((c) => c.date >= start && c.date <= end).reduce((s, c) => s + c.days, 0)), status: l.status, reason: l.reason || '',
      })),
      book_months: book?.months || [],
    });
  }
  return { start, end, codes: types.map((p) => p.code), employees: rows.sort((a, b) => a.name.localeCompare(b.name)) };
}
