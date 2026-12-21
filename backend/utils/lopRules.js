// Potential Loss of Pay for one employee's month. The day charges are the payroll run's own (processPayroll in
// routes/functions.js): absent / short attendance 1 day (plus any gate pass deduction), an unexplained half day 0.5, a
// Sunday off between two absences 1. Scheduled weekly offs and holidays are never shown as absence. A pending leave or
// regularisation does NOT remove the charge; it is only reported as awaiting approval. Pure: no database.
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DEFAULT_WORKING_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PRESENT = ['present', 'late', 'on_duty', 'work_from_home', 'in_progress'];

export const weekdayOf = (date) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const monthDates = (month) => {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
};

/** Full holidays that apply to a department, by date. A half-day holiday is still a working day. */
export function holidayMapFor(holidays, department) {
  const dept = String(department || '').trim().toLowerCase();
  const map = new Map();
  for (const h of holidays || []) {
    if (!h?.date || h.is_half_day === true || h.is_half_day === 'true') continue;
    const only = Array.isArray(h.applicable_departments) ? h.applicable_departments.map((d) => String(d).trim().toLowerCase()) : [];
    if (only.length && !only.includes(dept)) continue;
    map.set(String(h.date).slice(0, 10), h);
  }
  return map;
}

export const isPresentForSandwich = (r) => {
  if (!r) return false;
  if (['present', 'late', 'on_duty', 'work_from_home', 'half_day'].includes(r.status)) return true;
  return !r.status && !!(r.check_in_time || r.biometric_synced);
};

/** A day that is covered by a leave or a regularisation (approved, or applied for and waiting): not an unexplained absence. */
export const isExcusedRecord = (r) => !!r && (['leave', 'approved_leave'].includes(r.status) || !!r.leave_id || !!r.regularised);
/** Dates (YYYY-MM-DD) per user covered by a leave or a regularisation that is approved or still waiting, from the raw requests. */
export function excusedDaysByUser(leaves = [], regularisations = []) {
  const out = {};
  const add = (u, d) => { if (!u || !d) return; (out[u] = out[u] || new Set()).add(d); };
  for (const l of leaves) {
    if (!['approved', 'pending', 'manager_approved'].includes(l.status) || l.is_wfh) continue;
    const st = String(l.start_date || '').slice(0, 10), en = String(l.end_date || l.start_date || '').slice(0, 10);
    if (!st) continue;
    for (let d = st, n = 0; d <= en && n < 400; d = addDays(d, 1), n++) add(l.user_id, d);
  }
  for (const g of regularisations) if (['approved', 'pending', 'manager_approved'].includes(g.status)) add(g.user_id, String(g.attendance_date || g.date || '').slice(0, 10));
  return out;
}

/**
 * Sunday sandwich: an unrecorded Sunday off is lost pay only when BOTH neighbouring days (Saturday and Monday) are genuine absences,
 * with no leave and no regularisation applied for them. A neighbour protects the Sunday when the employee worked it, it is a holiday,
 * a leave or regularisation covers it (approved or applied for), it falls outside their employment, or it has not finished yet
 * (today or later: a Monday that has not happened cannot be judged). A neighbour in the adjacent month counts like one inside the month.
 * get(date) returns that day's attendance record; isHoliday(date) tells whether it is a holiday; isExcused(date) whether a leave or
 * regularisation request covers it.
 */
export function sundaySandwiched({ date, get, isHoliday = () => false, isExcused = () => false, today, joined = '', lastDay = '' }) {
  const protects = (d) => (today && d >= today) || (joined && d < joined) || (lastDay && d > lastDay) || isHoliday(d) || isPresentForSandwich(get(d)) || isExcusedRecord(get(d)) || isExcused(d);
  return !protects(addDays(date, -1)) && !protects(addDays(date, 1));
}

export function recordCharge(r) {
  const s = r?.status;
  if (!r) return 1;
  if (s === 'half_day') return r.leave_id ? 0 : 0.5;
  if (PRESENT.includes(s) && s !== 'in_progress') return 0;
  if (['absent', 'lop', 'short_attendance'].includes(s)) return 1 + (Number(r.lop_deduction_days) || 0);
  if (['week_off', 'holiday', 'leave', 'approved_leave'].includes(s)) return 0;
  return r.check_in_time ? 0 : 1;
}

const coversDate = (l, date) => String(l.start_date || '').slice(0, 10) <= date && String(l.end_date || l.start_date || '').slice(0, 10) >= date;
const isWfh = (l) => !!(l.is_wfh || l.leave_type === 'work_from_home');
const r2 = (v) => Math.round(v * 100) / 100;

/**
 * records: { 'YYYY-MM-DD': attendance }, leaves: leave requests, regularisations: requests (attendance_date),
 * holidays: Map from holidayMapFor, today: IST date (today and later are not charged: the day has not ended).
 */
export function lopForMonth({ month, today, records = {}, leaves = [], regularisations = [], holidays = new Map(), workingDays = DEFAULT_WORKING_DAYS, joined = '', lastDay = '', exempt = false }) {
  const works = Array.isArray(workingDays) && workingDays.length ? workingDays : DEFAULT_WORKING_DAYS;
  const approved = leaves.filter((l) => l.status === 'approved' && !isWfh(l));
  const pendingLeaves = leaves.filter((l) => ['pending', 'manager_approved'].includes(l.status) && !isWfh(l));
  const pendingRegs = new Set(regularisations.filter((g) => ['pending', 'manager_approved'].includes(g.status)).map((g) => String(g.attendance_date || g.date || '').slice(0, 10)));
  const excusedAll = {}; for (const set of Object.values(excusedDaysByUser(leaves.map((l) => ({ ...l, user_id: 'x' })), regularisations.map((g) => ({ ...g, user_id: 'x' }))))) for (const d of set) excusedAll[d] = true;
  const totals = { lop: 0, unregularised: 0, pending: 0, pending_leave: 0, pending_regularisation: 0, approved_leave: 0, week_off: 0, holiday: 0, present: 0 };

  const days = monthDates(month).map((date) => {
    const weekday = weekdayOf(date);
    const rec = records[date];
    const holiday = holidays.get(date);
    const off = !works.includes(weekday);
    const day = { date, weekday, status: rec?.status || '', kind: 'present', lop: 0, pending: 0, note: '' };
    if ((joined && date < joined) || (lastDay && date > lastDay)) return { ...day, kind: 'not_employed' };
    const leave = approved.find((l) => coversDate(l, date));
    if (date >= today) return { ...day, kind: leave ? 'approved_leave' : holiday ? 'holiday' : off ? 'week_off' : 'upcoming', note: holiday?.name || '' };

    if (off && weekday === 'Sunday' && !rec && !exempt) {
      if (sundaySandwiched({ date, get: (d) => records[d], isHoliday: (d) => holidays.has(d), isExcused: (d) => !!excusedAll[d], today, joined, lastDay })) { day.kind = 'sandwich'; day.lop = 1; day.note = 'Sunday between two days without attendance'; return day; }
      return { ...day, kind: holiday ? 'holiday' : 'week_off', note: holiday?.name || '' };
    }
    if (holiday || off) return { ...day, kind: holiday ? 'holiday' : 'week_off', note: holiday?.name || (rec?.check_in_time ? 'Worked on a non-working day' : '') };

    let charge = exempt ? 0 : recordCharge(rec);
    if (leave && !rec?.check_in_time) charge = leave.half_day ? Math.max(0, charge - 0.5) : 0;
    if (!charge) {
      const onLeave = !!leave || !!rec?.leave_id || ['leave', 'approved_leave'].includes(rec?.status);
      return { ...day, kind: onLeave ? 'approved_leave' : rec?.status === 'holiday' ? 'holiday' : rec?.status === 'week_off' ? 'week_off' : 'present' };
    }
    day.lop = charge;
    day.kind = rec?.status === 'half_day' ? 'half_day' : rec?.status === 'short_attendance' ? 'short_attendance' : 'absent';
    const waitingLeave = pendingLeaves.find((l) => coversDate(l, date));
    if (pendingRegs.has(date)) { day.pending = charge; day.kind = 'pending_regularisation'; }
    else if (waitingLeave) { day.pending = Math.min(charge, waitingLeave.half_day ? 0.5 : charge); day.kind = 'pending_leave'; }
    return day;
  });

  for (const d of days) {
    totals.lop += d.lop; totals.pending += d.pending; totals.unregularised += d.lop - d.pending;
    if (d.kind === 'pending_leave') totals.pending_leave += d.pending;
    if (d.kind === 'pending_regularisation') totals.pending_regularisation += d.pending;
    if (d.kind === 'approved_leave') totals.approved_leave += 1;
    if (d.kind === 'week_off') totals.week_off += 1;
    if (d.kind === 'holiday') totals.holiday += 1;
    if (d.kind === 'present' || d.kind === 'half_day') totals.present += d.kind === 'half_day' ? 0.5 : 1;
  }
  for (const k of Object.keys(totals)) totals[k] = r2(totals[k]);
  return { month, days, totals };
}

export const dayWord = (n) => `${n} day${n === 1 ? '' : 's'}`;
