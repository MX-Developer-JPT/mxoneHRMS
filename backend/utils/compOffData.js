// Database reads shared by Comp Off, the LOP alert and the dashboards, so every screen works from the same figures.
import { v4 as uuidv4 } from 'uuid';
import { one, all, run } from '../db.js';
import { holidayMapFor, DEFAULT_WORKING_DAYS, lopForMonth, monthDates, addDays } from './lopRules.js';
import { dayState } from './compOffRules.js';
import { dedupeAttendance } from './attendanceHistory.js';
import { joinedFrom, lastWorkingDay } from './leavers.js';

export const POLICY_NAME = 'Compensatory Off';
export const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const parse = (rows) => rows.map((r) => { const d = JSON.parse(r.data); return { ...d, id: d.id || r.id, ...(r.user_id && !d.user_id ? { user_id: r.user_id } : {}) }; });

export async function loadEmployee(userId) {
  const row = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [userId]);
  return row ? JSON.parse(row.data) : {};
}

export async function loadCalendar(emp) {
  const shifts = parse(await all("SELECT id,data FROM entities WHERE type='Shift'"));
  const fallback = shifts.find((s) => s.is_default === true || s.is_default === 'true');
  const shift = shifts.find((s) => s.id === emp.shift_id) || fallback;
  const days = Array.isArray(shift?.days) && shift.days.length ? shift.days : fallback?.days?.length ? fallback.days : DEFAULT_WORKING_DAYS;
  const holidays = holidayMapFor(parse(await all("SELECT id,data FROM entities WHERE type='Holiday'")), emp.department);
  return { workingDays: days, holidays };
}

export async function attendanceByDate(userId, from, to) {
  // two indexed reads (an OR would scan everyone's attendance): rows keyed by the column, and older rows keyed only in data
  const range = "AND data::jsonb->>'date' >= $2 AND data::jsonb->>'date' <= $3";
  const rows = parse(await all(
    `SELECT id,user_id,data FROM entities WHERE type='Attendance' AND user_id=$1 ${range} UNION ALL SELECT id,user_id,data FROM entities WHERE type='Attendance' AND user_id IS NULL AND data::jsonb->>'user_id'=$1 ${range}`,
    [userId, from, to]
  )).map((r) => ({ ...r, user_id: userId }));
  return Object.fromEntries(dedupeAttendance(rows).map((r) => [r.date, r]));
}

export async function claimsFor(userId) {
  return parse(await all("SELECT id,user_id,data FROM entities WHERE type='CompOff' AND user_id=$1 ORDER BY created_at DESC", [userId]));
}

export async function compOffConfig() {
  const row = await one("SELECT data FROM entities WHERE type='CompOffConfig' LIMIT 1");
  const d = row ? JSON.parse(row.data) : {};
  return { claim_window_days: Number(d.claim_window_days) || 0, updated_at: d.updated_at || '', updated_by_name: d.updated_by_name || '' };
}

export async function compOffPolicy() {
  const row = await one("SELECT id,data,is_active FROM entities WHERE type='LeavePolicy' AND data::jsonb->>'name'=$1", [POLICY_NAME]);
  return row ? { rowId: row.id, is_active: row.is_active, ...JSON.parse(row.data) } : null;
}

/** Every day of a month with its comp off state. */
export async function compOffMonth(userId, month, today = istToday()) {
  const emp = await loadEmployee(userId);
  const [cal, claims, cfg] = await Promise.all([loadCalendar(emp), claimsFor(userId), compOffConfig()]);
  const dates = monthDates(month);
  const records = await attendanceByDate(userId, dates[0], dates[dates.length - 1]);
  const joined = String(joinedFrom(emp) || emp.date_of_joining || '').slice(0, 10);
  return dates.map((date) => dayState({ date, today, rec: records[date], claims, ...cal, windowDays: cfg.claim_window_days, joined }));
}

/** Unclaimed days that can be claimed now: this calendar year, or the claim period when HR has set one. */
export async function eligibleDays(userId, today = istToday()) {
  const emp = await loadEmployee(userId);
  const [cal, claims, cfg] = await Promise.all([loadCalendar(emp), claimsFor(userId), compOffConfig()]);
  const from = cfg.claim_window_days > 0 ? new Date(Date.parse(`${today}T00:00:00Z`) - cfg.claim_window_days * 86400000).toISOString().slice(0, 10) : `${today.slice(0, 4)}-01-01`;
  const records = await attendanceByDate(userId, from, today);
  const joined = String(joinedFrom(emp) || emp.date_of_joining || '').slice(0, 10);
  return Object.keys(records).sort().map((date) => dayState({ date, today, rec: records[date], claims, ...cal, windowDays: cfg.claim_window_days, joined })).filter((d) => d.claimable);
}

export async function lopFor(userId, month, today = istToday()) {
  const emp = await loadEmployee(userId);
  const cal = await loadCalendar(emp);
  const dates = monthDates(month);
  const [records, leaves, regs] = await Promise.all([
    attendanceByDate(userId, addDays(dates[0], -1), addDays(dates[dates.length - 1], 1)),   // one day either side, so the first and last Sunday see their real Saturday / Monday
    all("SELECT id,user_id,data FROM entities WHERE type='Leave' AND (user_id=$1 OR data::jsonb->>'user_id'=$1)", [userId]).then(parse),
    all("SELECT id,user_id,data FROM entities WHERE type='AttendanceRegularisation' AND (user_id=$1 OR data::jsonb->>'user_id'=$1)", [userId]).then(parse),
  ]);
  const last = emp.status && emp.status !== 'active' ? String(lastWorkingDay(emp) || '').slice(0, 10) : '';
  return lopForMonth({
    month, today, records, leaves, regularisations: regs, ...cal, exempt: !!emp.is_attendance_exempt,
    joined: String(joinedFrom(emp) || emp.date_of_joining || '').slice(0, 10), lastDay: last,
  });
}

export async function compOffAudit({ userId, claim = {}, action, by = '', byName = '', detail = '' }) {
  const id = uuidv4();
  const d = { id, user_id: userId, comp_off_id: claim.id || '', application_id: claim.application_id || '', work_date: claim.work_date || '', days: claim.days ?? null, action, by, by_name: byName, detail, at: new Date().toISOString() };
  try { await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'CompOffAudit',$2,'active',$3)", [id, userId, JSON.stringify(d)]); }
  catch (e) { console.error('[compoff-audit]', e.message); }
}

/** Records Comp Off balance being used (or given back) through a leave request. Does nothing for other leave types. */
export async function auditCompOffLeave(leave, action, by = '', byName = '') {
  try {
    const policy = await compOffPolicy();
    if (!policy || !leave || ![policy.id, policy.rowId].includes(leave.leave_policy_id)) return;
    await compOffAudit({ userId: leave.user_id, claim: { id: '', work_date: leave.start_date, days: leave.total_days }, action, by, byName, detail: `Leave ${leave.start_date} to ${leave.end_date}, ${leave.total_days} day(s)${leave.id ? ` [${leave.id}]` : ''}` });
  } catch (e) { console.error('[compoff-audit] leave', e.message); }
}
