/**
 * External Attendance Log API
 * Receives punch events from biometric devices / external attendance apps.
 *
 * Auth: Bearer token using ATTENDANCE_API_KEY env var (set in Railway).
 *
 * POST /api/attendance-log
 * Body (single eBio punch):
 *   { EmployeeCode, LogDate, Direction, DeviceName?, SerialNumber?, VerificationType? }
 * Body (direct format):
 *   { employee_code, punch_time, type: "in"|"out", device_id? }
 * Body (batch):
 *   { records: [...] }
 *
 * All punches are stored as AttendanceLog entities regardless of employee match.
 * If employee is found (by employee_code or biometric_id), Attendance record is also updated.
 */

import { isRuledOd } from '../utils/odRules.js';
import express from 'express';
import { one, all, run } from '../db.js';
import { isManualCheckInOnly, ARRIVAL_WINDOW_MS } from '../utils/manualCheckIn.js';
import { v4 as uuidv4 } from 'uuid';
import { keyedLock } from '../utils/keyedLock.js';
import { canContinuePreviousDay } from '../utils/attendanceRules.js';

const router = express.Router();

const DEDUP_THRESHOLD_MS = 60 * 1000; // 60 seconds — ignore duplicate punches within this window

async function getApiKey() {
  if (process.env.ATTENDANCE_API_KEY) return process.env.ATTENDANCE_API_KEY;
  try {
    const row = await one("SELECT value FROM settings WHERE key='attendance_api_key'");
    return row?.value || null;
  } catch { return null; }
}

async function authMiddleware(req, res, next) {
  const apiKey = await getApiKey();
  if (!apiKey) {
    return res.status(401).json({ error: 'Attendance API key not configured. Generate one in HRMS Settings.' });
  }
  const header = req.headers['authorization'] || req.headers['x-api-key'] || '';
  const token  = header.startsWith('Bearer ') ? header.slice(7) : header;
  if (token !== apiKey) {
    return res.status(401).json({ error: 'Invalid API key', hint: 'Set Authorization: Bearer <key> header' });
  }
  next();
}

// A shift "crosses midnight" (night shift, e.g. 20:00 -> 08:00) when its end
// time is numerically <= its start time on the clock — the end genuinely
// falls on the calendar day AFTER the day the shift started.
export function isOvernightShift(shift) {
  // A shift with no configured start_time/end_time at all (a bare/default
  // placeholder, or a malformed Shift row) must never be treated as
  // overnight — the old `t || '00:00'` fallback silently defaulted BOTH
  // missing times to '00:00', and 0 <= 0 evaluated true, misclassifying
  // any unconfigured shift as overnight. That then fed into every caller
  // of this function (resolveAttendanceRow, the reprocessAttendanceLogs
  // batch grouping, shiftEndDateTime) rerouting that employee's punches to
  // the PREVIOUS day's record whenever one happened to still be open —
  // silently diverting a normal day-shift employee's attendance away from
  // today's date and leaving today's real record untouched by any
  // recompute/reprocess.
  if (!shift?.start_time || !shift?.end_time) return false;
  const toMins = (t) => { const [h, m] = String(t).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  return toMins(shift.end_time) <= toMins(shift.start_time);
}

// Real Date the shift for `dateStr` is expected to END — correctly landing
// on the day AFTER `dateStr` for an overnight shift (e.g. a 20:00 -> 08:00
// shift dated Sep 1 ends 08:00 on Sep 2, not "08:00 Sep 1", which would be
// BEFORE the shift even started). Returned as a real UTC-instant Date built
// from the "store IST digits as UTC" convention timestamps use throughout
// this app, so it can be compared directly against `new Date(Date.now() +
// IST_OFFSET_MS)` the way callers already compute "now" in IST.
export function shiftEndDateTime(dateStr, shift) {
  const [eh, em] = String(shift?.end_time || '18:00').split(':').map(Number);
  const end = new Date(dateStr + 'T00:00:00Z');
  end.setUTCHours(eh || 0, em || 0, 0, 0);
  if (isOvernightShift(shift)) end.setUTCDate(end.getUTCDate() + 1);
  return end;
}

// A punch before this IST hour, with no record yet for its own calendar
// date, is treated as potentially belonging to the PREVIOUS day's session
// rather than starting a new one — see resolveAttendanceRow below. Matches
// this app's existing "no check-out by 5:30 AM next day" convention
// (the Auto-Absent safety net).
export const EARLY_MORNING_CUTOFF_HOUR = 5.5; // 5:30 AM IST

// Which Attendance record does this punch actually belong to?
//
// Previously this only rerouted an early-morning punch to the PREVIOUS
// day's record when the employee's configured shift was classified
// overnight (isOvernightShift) — but that conflates two different things:
// "this employee's REGULAR shift crosses midnight" (a genuine night-shift
// worker) and "this particular session happened to run past midnight" (any
// day-shift employee who simply worked very late one day). A normal 9-to-6
// employee who stays until 12:22 AM deserves the exact same session-
// continuity handling — otherwise that late checkout gets filed as a
// brand-new "check-in" for the next calendar day, and whatever they punch
// next (a genuine fresh check-in hours later) gets wrongly paired with it
// as if it were that same session's checkout — producing a nonsensical
// "checked in at 12:22 AM, checked out at 10:59 AM" record instead of
// correctly closing out the previous day's real ~14-hour session and
// starting a clean new one.
//
// Now keyed purely on TIME (is this punch itself before the early-morning
// cutoff?) and on whether yesterday's record is still genuinely open
// (is_in_progress) — not on shift configuration at all. A fresh check-in
// after the cutoff always starts today's own record regardless of shift,
// and a stale-but-closed previous day is never touched.
async function resolveAttendanceRow(userId, punchIso, punchDate, shift) {
  const sameDay = await one(
    "SELECT id, data FROM entities WHERE type='Attendance' AND user_id=$1 AND data::jsonb->>'date'=$2 LIMIT 1",
    [userId, punchDate]
  );
  if (sameDay) return { date: punchDate, row: sameDay };

  // Stored timestamps use the "IST digits as UTC" convention throughout
  // this app — the UTC fields on this Date ARE the IST clock time.
  const punchDateObj = new Date(punchIso);
  const punchHourIST = punchDateObj.getUTCHours() + punchDateObj.getUTCMinutes() / 60;
  if (punchHourIST >= EARLY_MORNING_CUTOFF_HOUR) return { date: punchDate, row: null };

  const y = new Date(punchDate + 'T00:00:00Z');
  y.setUTCDate(y.getUTCDate() - 1);
  const yesterday = y.toISOString().slice(0, 10);
  const prevDay = await one(
    "SELECT id, data FROM entities WHERE type='Attendance' AND user_id=$1 AND data::jsonb->>'date'=$2 LIMIT 1",
    [userId, yesterday]
  );
  if (prevDay) {
    const pd = JSON.parse(prevDay.data);
    if (canContinuePreviousDay({ date: yesterday, ...pd }, punchIso)) return { date: yesterday, row: prevDay };
  }
  return { date: punchDate, row: null };
}

// Resolve shift for an employee (by shift_id or default shift)
export async function getShift(empData) {
  if (empData?.shift_id) {
    const row = await one("SELECT data FROM entities WHERE type='Shift' AND id=$1", [empData.shift_id]);
    if (row) return JSON.parse(row.data);
  }
  const row = await one(
    "SELECT data FROM entities WHERE type='Shift' AND (data::jsonb->>'is_default'='true' OR data::jsonb->>'is_default'='1') LIMIT 1"
  );
  return row ? JSON.parse(row.data) : { start_time: '09:00', end_time: '18:00', working_hours: 9, grace_period_minutes: 15 };
}

/**
 * Build sessions, breaks, and working-time summary from raw punches.
 *
 * Alternating-position model:
 *   1st punch → Check In (Session 1)
 *   2nd punch → Check Out (Session 1)
 *   3rd punch → Check In (Session 2)  …
 *
 * rawPunches: [{ time: ISO, device_direction: 'IN'|'OUT' }]
 */
export function buildSessions(rawPunches) {
  if (!rawPunches || rawPunches.length === 0) {
    return {
      raw_punches: [], sessions: [], breaks: [], punch_sessions: [],
      total_working_minutes: 0, total_break_minutes: 0,
      session_count: 0, punch_count: 0, is_in_progress: false,
      check_in_time: null, check_out_time: null,
      working_hours: 0, break_hours: 0,
    };
  }

  // Strip punches with missing or unparseable timestamps before sorting.
  // An empty-string or null time would sort before real timestamps (falsy → position 0)
  // and produce sessions[0].check_in = "" → check_in_time = null, which is the root
  // cause of "First In: — / Last Out: 10:06 AM" display bug.
  const validPunches = rawPunches.filter(p => {
    const t = String(p?.time ?? '').trim();
    if (!t || t === 'null' || t === 'undefined') return false;
    const ms = new Date(t.replace(' ', 'T')).getTime();
    if (isNaN(ms) || ms <= 0) return false;
    // Reject exact midnight (00:00:00) — biometric devices write this as a daily-reset or
    // placeholder row when the actual punch time was not captured. These entries sort
    // before any real punch and corrupt sessions: the real arrival ends up at the check_out
    // position instead of check_in, making the all-attendance page show arrival as "Last Out".
    if (/[T ]00:00:00/.test(t)) return false;
    return true;
  });
  if (validPunches.length === 0) {
    return {
      raw_punches: [], sessions: [], breaks: [], punch_sessions: [],
      total_working_minutes: 0, total_break_minutes: 0,
      session_count: 0, punch_count: 0, is_in_progress: false,
      check_in_time: null, check_out_time: null,
      working_hours: 0, break_hours: 0,
    };
  }

  // Sort chronologically — normalise space→T first so mixed-format logs sort correctly
  const sorted = [...validPunches]
    .map(p => ({ ...p, time: String(p.time).trim().replace(' ', 'T') }))
    .sort((a, b) => a.time.localeCompare(b.time));

  // Deduplicate: skip punches within DEDUP_THRESHOLD_MS of the previous accepted punch
  const deduped = [];
  for (const p of sorted) {
    const last = deduped[deduped.length - 1];
    if (last && new Date(p.time).getTime() - new Date(last.time).getTime() < DEDUP_THRESHOLD_MS) continue;
    deduped.push(p);
  }

  // Build in/out pairs (alternating position, not device direction)
  const sessions = [];
  for (let i = 0; i < deduped.length; i += 2) {
    const inP  = deduped[i];
    const outP = deduped[i + 1] || null;
    const duration_minutes = outP
      ? Math.round((new Date(outP.time) - new Date(inP.time)) / 60000)
      : null;
    sessions.push({
      session_number: Math.floor(i / 2) + 1,
      check_in:  inP.time,
      check_out: outP?.time || null,
      duration_minutes,
      is_complete: !!outP,
    });
  }

  // Build breaks between consecutive sessions
  const breaks = [];
  for (let i = 0; i < sessions.length - 1; i++) {
    const prev = sessions[i];
    const next = sessions[i + 1];
    if (prev.check_out && next.check_in) {
      breaks.push({
        break_number: i + 1,
        start: prev.check_out,
        end:   next.check_in,
        duration_minutes: Math.round((new Date(next.check_in) - new Date(prev.check_out)) / 60000),
      });
    }
  }

  const total_working_minutes = sessions.reduce((s, sess) => s + (sess.duration_minutes || 0), 0);
  const total_break_minutes   = breaks.reduce((s, b) => s + b.duration_minutes, 0);
  const is_in_progress        = deduped.length % 2 === 1; // odd punches → last is an open check-in

  const check_in_time  = sessions[0]?.check_in || null;
  const completeSess   = sessions.filter(s => s.is_complete);
  const check_out_time = completeSess.length ? completeSess[completeSess.length - 1].check_out : null;

  // punch_sessions: rich format consumed by AttendanceDetailsDialog
  const punch_sessions = sessions.map((sess, i) => ({
    session_number:    sess.session_number,
    punch_in:          sess.check_in,
    punch_out:         sess.check_out,
    duration_hours:    sess.duration_minutes != null ? Math.round(sess.duration_minutes * 100 / 60) / 100 : null,
    break_before_hours: i > 0 && breaks[i - 1] ? Math.round(breaks[i - 1].duration_minutes * 100 / 60) / 100 : 0,
  }));

  return {
    raw_punches: deduped,
    sessions,
    breaks,
    punch_sessions,
    total_working_minutes,
    total_break_minutes,
    session_count:  sessions.length,
    punch_count:    deduped.length,
    is_in_progress,
    check_in_time,
    // While a session is open the day has no "last out" yet — an earlier session's check-out must not make the day read as
    // finished (dashboards show "Day Complete" / half day) once the employee starts the next session.
    check_out_time: is_in_progress ? null : check_out_time,
    working_hours: Math.round(total_working_minutes / 60 * 100) / 100,
    break_hours:   Math.round(total_break_minutes   / 60 * 100) / 100,
  };
}

/**
 * Given a day's raw punches, finalizes a still-open trailing session (an odd
 * final check-in with no matching check-out) by treating that check-in's own
 * time as the final check-out — the day is over and no real check-out was
 * ever recorded, so the last known activity IS the day's end. The synthetic
 * check-out is offset by just over the dedup window (see DEDUP_THRESHOLD_MS)
 * so buildSessions doesn't discard it as a duplicate of the check-in it's
 * closing; the resulting session is effectively zero-duration and adds no
 * working time. Earlier *completed* sessions that day are untouched.
 *
 * Example A — one session, never checked out: check-in 10:21 AM, no check-
 * out. Result: check_out_time = 10:21 AM (+~1 min), total worked = 0 →
 * status resolves to Absent (see computeStatusFromSessions).
 * Example B — Session 1 10:07 AM → 8:53 PM (10h46m, complete), Session 2
 * 8:56 PM IN with no OUT. Result: check_out_time = 8:56 PM (Session 2's own
 * check-in), total = 10h46m from Session 1 only — Present, with "Last Out"
 * correctly reflecting the later timestamp instead of reverting to Session
 * 1's end.
 *
 * This is a FINALIZATION step, not a live/real-time one: only call this when
 * closing out a day that has actually ended (the nightly/stale-session
 * sweep, historical recalculation) — never for today's still-ongoing
 * session, which needs to stay genuinely open for check-out/geofence-exit
 * detection and the Mark Attendance UI to keep working correctly.
 */
export function closeTrailingOpenSession(rawPunches) {
  const sd = buildSessions(rawPunches);
  if (!sd.is_in_progress) return sd; // already closed — nothing to finalize
  const lastPunch = sd.raw_punches[sd.raw_punches.length - 1];
  // Offset by just over the dedup window so buildSessions doesn't discard
  // this synthetic punch as a duplicate of the check-in it's closing — but
  // that offset is a bookkeeping artifact, not real worked time, so the
  // reported check-out time and this session's duration are corrected back
  // to the true check-in instant / zero minutes below.
  const syntheticOut = { time: new Date(new Date(lastPunch.time).getTime() + DEDUP_THRESHOLD_MS + 1).toISOString(), device_direction: 'OUT' };
  const closed = buildSessions([...sd.raw_punches, syntheticOut]);
  const lastIdx = closed.sessions.length - 1;
  const lastSession = closed.sessions[lastIdx];
  const realWorkedMinutes = closed.total_working_minutes - (lastSession.duration_minutes || 0);
  return {
    ...closed,
    // IMPORTANT: raw_punches/punch_count must stay the REAL punches only —
    // the synthetic punch above is a display-only bookkeeping artifact for
    // finalizing today's summary fields, never something to persist. If it
    // leaks into the saved raw_punches (as it did before this fix, via the
    // `...closed` spread above), the next time a late biometric sync merges
    // a genuine later punch for the same day, it pairs against this fake
    // punch instead of the real one — permanently splitting one continuous
    // work session into two fake ~1-minute sessions with a bogus multi-hour
    // "break" between them, which then gets closed the same broken way
    // again on the next punch. See closeStaleOpenSessions in
    // cron/attendanceAutomation.js, which is what calls this on merge.
    raw_punches: sd.raw_punches,
    punch_count: sd.raw_punches.length,
    check_out_time: lastPunch.time,
    sessions: closed.sessions.map((s, i) => i === lastIdx ? { ...s, check_out: lastPunch.time, duration_minutes: 0 } : s),
    punch_sessions: closed.punch_sessions.map((s, i) => i === lastIdx ? { ...s, punch_out: lastPunch.time, duration_hours: 0 } : s),
    total_working_minutes: realWorkedMinutes,
    working_hours: Math.round(realWorkedMinutes / 60 * 100) / 100,
  };
}

// Looks up whether `date` is a Holiday marked as a half working day (set from
// the Holiday Calendar page) and, if so, the reduced hours that should count
// as a full "present" day. Returns null on an ordinary day/full holiday, so
// callers can tell "no override" apart from "override of 0".
export async function getHalfDayOverrideHours(date, shift) {
  const row = await one(
    "SELECT data FROM entities WHERE type='Holiday' AND data::jsonb->>'date'=$1 AND data::jsonb->>'is_half_day'='true' LIMIT 1",
    [date]
  );
  if (!row) return null;
  const holiday = JSON.parse(row.data);
  const configured = Number(holiday.half_day_hours);
  if (configured > 0) return configured;
  return Number(shift.working_hours || 9) / 2;
}

// Batch version of the above for bulk processors that touch many dates in
// one run (a single query instead of one per row/date). Returns a
// Map<date, configuredHours|null> — null meaning "half day, but use the
// employee's own shift.working_hours/2" since half_day_hours wasn't set.
// Use resolveHalfDayHours() to turn a map lookup + a specific shift into the
// same effectiveShiftHours value getHalfDayOverrideHours() would return.
export async function getHalfDayHolidayMap(fromDate, toDate) {
  const rows = await all(
    "SELECT data FROM entities WHERE type='Holiday' AND data::jsonb->>'is_half_day'='true' AND data::jsonb->>'date' >= $1 AND data::jsonb->>'date' <= $2",
    [fromDate, toDate]
  );
  const map = new Map();
  for (const row of rows) {
    const holiday = JSON.parse(row.data);
    const configured = Number(holiday.half_day_hours);
    map.set(holiday.date, configured > 0 ? configured : null);
  }
  return map;
}

export function resolveHalfDayHours(halfDayMap, date, shift) {
  if (!halfDayMap.has(date)) return null;
  const configured = halfDayMap.get(date);
  return configured > 0 ? configured : Number(shift.working_hours || 9) / 2;
}

/**
 * Derive attendance status + late/early/overtime figures from session summary + shift config.
 *
 * late_minutes / late_arrival(_minutes) — first check-in vs shift start + grace.
 * early_departure(_minutes) — last check-out vs shift end - grace (only once the day is
 * complete, i.e. not still in_progress — an open session isn't "early" yet).
 * overtime_minutes — last check-out beyond shift end + grace.
 *
 * `effectiveShiftHours` — optional override for the hours a "full" day
 * requires, used when the day is a Holiday-Calendar half-day (see
 * getHalfDayOverrideHours above): someone who worked the shorter half-day
 * hours is "present" for the day, not flagged half_day/short_attendance
 * against the shift's normal full-day length.
 */
export function computeStatusFromSessions(sessionData, shift, effectiveShiftHours) {
  const toMins    = (t) => { const [h, m] = String(t || '00:00').split(':').map(Number); return h * 60 + m; };
  const isoToMins = (iso) => toMins(iso ? iso.slice(11, 16) : null);

  const { total_working_minutes, is_in_progress, check_in_time, check_out_time } = sessionData;
  const shiftStart = toMins(shift.start_time || '09:00');
  const shiftEnd   = toMins(shift.end_time   || '18:00');
  const overnight  = shiftEnd <= shiftStart; // e.g. 20:00 -> 08:00 crosses midnight
  const grace      = Number(shift.grace_period_minutes || 15);
  const shiftHours = effectiveShiftHours > 0 ? Number(effectiveShiftHours) : Number(shift.working_hours || 9);

  let status = 'present', late_minutes = 0, early_departure_minutes = 0, overtime_minutes = 0;

  if (is_in_progress) {
    // Still working — don't finalise status yet
    status = 'in_progress';
  } else if (total_working_minutes > 0) {
    const wh = total_working_minutes / 60;
    if (wh >= 8.5)                  status = 'present';   // 8.5+ working hours is always a full present day, whatever the shift length
    else if (wh < shiftHours / 2)   status = 'short_attendance';
    else if (wh < shiftHours * 0.9) status = 'half_day';
    else status = 'present';
  } else {
    // Closed out with zero worked minutes — e.g. the day's only punch was a
    // trailing check-in that closeTrailingOpenSession() had to neutralize
    // into a zero-duration session, with no other real session that day.
    // Must not silently fall through to the 'present' default above.
    status = 'absent';
  }

  if (check_in_time) {
    let firstInMins = isoToMins(check_in_time);
    // Overnight shift, arrived after midnight: a clock-time at or before the
    // shift's own end (e.g. 00:30 for a 20:00->08:00 shift) is really an
    // extremely late arrival on the day AFTER the shift started, not an
    // impossibly-early one — shift it a full day forward so it compares
    // correctly against shiftStart+grace instead of never registering as late.
    // An arrival BEFORE shiftStart same evening (e.g. 19:30, early) is left
    // alone — only the early-morning window is ambiguous enough to need this.
    if (overnight && firstInMins !== null && firstInMins <= shiftEnd) firstInMins += 24 * 60;
    if (firstInMins !== null && firstInMins > shiftStart + grace) {
      late_minutes = firstInMins - shiftStart - grace;
      // Came late but still completed 8.5 working hours or more -> a normal PRESENT day (the late minutes stay recorded).
      if (status === 'present' && !(total_working_minutes >= 8.5 * 60)) status = 'late';
    }
  }

  if (!is_in_progress && check_out_time) {
    const lastOutMins = isoToMins(check_out_time);
    if (lastOutMins !== null) {
      if (lastOutMins < shiftEnd - grace)      early_departure_minutes = shiftEnd - grace - lastOutMins;
      else if (lastOutMins > shiftEnd + grace) overtime_minutes = lastOutMins - shiftEnd - grace;
    }
  }

  return {
    status, late_minutes, early_departure_minutes, overtime_minutes,
    late_arrival: late_minutes > 0,
    late_arrival_minutes: late_minutes,
    early_departure: early_departure_minutes > 0,
  };
}

// Gate pass with outing type "Half Day": when the gate admin marks the employee OUT, the departure time becomes
// the check-out time and the day is marked half-day present — no matter whether the employee ever checks out.
//  • still checked in  → a real OUT punch is added at the departure time (sessions / hours recomputed)
//  • already checked out, or never checked in → nothing is invented; the day is just marked half day
// The record is flagged (gate_pass_half_day) so every later recalculation keeps the half-day status.
export async function applyGatePassHalfDay(pass) {
  if (!pass || pass.outing_type !== 'half_day' || !pass.employee_user_id || !pass.departure_time) return null;
  const dep = String(pass.departure_time).trim().replace(' ', 'T');
  if (isNaN(new Date(dep).getTime())) return null;
  const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [pass.employee_user_id]);
  const emp = empRow ? JSON.parse(empRow.data) : {};
  const shift = await getShift(emp);
  const { date: attDate, row } = await resolveAttendanceRow(pass.employee_user_id, dep, pass.request_date || dep.slice(0, 10), shift);
  const note = 'Gate pass: half day — departure time treated as check-out';
  const flags = { gate_pass_half_day: true, gate_pass_id: pass.id, gate_pass_departure: dep, lop_applicable: true, lop_deduction_days: 0.5, notes: note };

  if (!row) {
    const id = uuidv4();
    const data = { id, user_id: pass.employee_user_id, date: attDate, status: 'half_day', source: 'gate_pass', employee_code: emp?.employee_code, auto_marked: true, ...flags };
    await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Attendance',$2,$3,$4)", [id, pass.employee_user_id, 'half_day', JSON.stringify(data)]);
    return { action: 'created', id };
  }
  const data = JSON.parse(row.data);
  if (data.regularised || data.admin_marked || (data.leave_id && !data.leave_half_day) || data.status === 'leave') return { action: 'skipped_frozen' };

  let punches = Array.isArray(data.raw_punches) ? [...data.raw_punches] : [];
  if (!punches.length && data.check_in_time) {
    punches.push({ time: data.check_in_time, device_direction: 'IN' });
    if (data.check_out_time) punches.push({ time: data.check_out_time, device_direction: 'OUT' });
  }
  let sd = buildSessions(punches);
  let injected = false;
  if (sd.is_in_progress) {
    const lastMs = Math.max(...sd.raw_punches.map(p => new Date(p.time).getTime()));
    if (new Date(dep).getTime() > lastMs) {
      const next = buildSessions([...punches, { time: dep, device_direction: 'OUT' }]);
      if (!next.is_in_progress) { sd = next; punches = [...punches, { time: dep, device_direction: 'OUT' }]; injected = true; }
    }
    if (!injected) sd = closeTrailingOpenSession(punches); // departure within a minute of the check-in — close the day on that punch
  }
  const halfDayHours = await getHalfDayOverrideHours(attDate, shift);
  const result = applyDeclaredStatus({ ...data, gate_pass_half_day: true }, computeStatusFromSessions(sd, shift, halfDayHours));
  const upd = { ...data, ...sd, ...result, ...flags, check_out_source: injected || !data.check_out_source ? 'gate_pass' : data.check_out_source };
  await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3", [upd.status, JSON.stringify(upd), row.id]);
  return { action: injected ? 'checked_out_at_departure' : 'marked_half_day', id: row.id };
}

// The employee came back from a half-day pass within 3 hours (no half-day deduction under the gate pass rule):
// the day is no longer a forced half day. Longer outings keep the half day.
export async function clearGatePassHalfDay(pass) {
  if (!pass || pass.outing_type !== 'half_day' || !pass.employee_user_id) return null;
  const hrs = pass.departure_time && pass.return_time ? (new Date(pass.return_time) - new Date(pass.departure_time)) / 3600000 : null;
  if (hrs === null || hrs > 3) return { action: 'kept' };
  const rows = await all("SELECT id, data FROM entities WHERE type='Attendance' AND user_id=$1 AND data::jsonb->>'gate_pass_id'=$2", [pass.employee_user_id, pass.id]);
  for (const r of rows) {
    const d = JSON.parse(r.data);
    if (!d.gate_pass_half_day) continue;
    await run("UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...d, gate_pass_half_day: false, lop_applicable: false, lop_deduction_days: 0 }), r.id]);
  }
  return { action: 'cleared' };
}

// -- Gate pass outings -> attendance ---------------------------------------------------------------------------------------
//  * official_outing / travelling_to_another_office: full day PRESENT, whatever the check-out time (flag gate_pass_official).
//  * unofficial_outing / short_break / early_leave that never returned by shift end: the DEPARTURE time becomes the check-out
//    and the day is graded by hours actually worked (present / half day / short attendance), never absent.
//  * half_day: handled by applyGatePassHalfDay.
const OFFICIAL_OUTINGS = new Set(['official_outing', 'travelling_to_another_office']);
export const isOfficialOuting = (t) => OFFICIAL_OUTINGS.has(t);

async function loadPassContext(pass, anchorIso) {
  const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [pass.employee_user_id]);
  const emp = empRow ? JSON.parse(empRow.data) : {};
  const shift = await getShift(emp);
  const anchor = anchorIso || `${pass.request_date}T12:00:00.000Z`;
  const { date, row } = await resolveAttendanceRow(pass.employee_user_id, anchor, pass.request_date || String(anchor).slice(0, 10), shift);
  return { emp, shift, date, row };
}

export async function applyGatePassOuting(pass, stage) {
  if (!pass || !pass.employee_user_id) return null;
  const type = pass.outing_type;
  if (isOfficialOuting(type)) {
    if (stage === 'approved_unused') {
      // Approved but the gate admin never recorded the departure: only count the day if the employee was actually in.
      const ctx = await loadPassContext(pass);
      if (!ctx.row || !JSON.parse(ctx.row.data).check_in_time) return { action: 'skipped_no_checkin' };
    }
    const dep = pass.departure_time ? String(pass.departure_time).trim().replace(' ', 'T') : null;
    const { emp, date, row } = await loadPassContext(pass, dep && !isNaN(new Date(dep).getTime()) ? dep : null);
    const note = `Gate pass: ${type === 'official_outing' ? 'official outing' : 'travelling to another office'} - full day present`;
    const flags = { gate_pass_official: true, gate_pass_id: pass.id, lop_applicable: false, lop_deduction_days: 0, notes: note };
    if (!row) {
      const id = uuidv4();
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Attendance',$2,'present',$3)", [id, pass.employee_user_id, JSON.stringify({ id, user_id: pass.employee_user_id, date, status: 'present', source: 'gate_pass', employee_code: emp?.employee_code, auto_marked: true, ...flags })]);
      return { action: 'created_present', id };
    }
    const data = JSON.parse(row.data);
    if (data.regularised || data.admin_marked || data.status === 'leave' || (data.leave_id && !data.leave_half_day) || (['work_from_home', 'on_duty'].includes(data.status) && !isRuledOd(data))) return { action: 'skipped_frozen' };
    const upd = { ...data, ...flags, status: 'present', early_departure: false, early_departure_minutes: 0 };
    await run("UPDATE entities SET status='present', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify(upd), row.id]);
    return { action: 'marked_present', id: row.id };
  }

  if (stage === 'autoclose' && type !== 'half_day') {
    const dep = String(pass.departure_time || '').trim().replace(' ', 'T');
    if (!dep || isNaN(new Date(dep).getTime())) return null;
    const { emp, shift, date, row } = await loadPassContext(pass, dep);
    const flags = { gate_pass_departure_checkout: true, gate_pass_id: pass.id, gate_pass_departure: dep, notes: `Gate pass: ${String(type || 'outing').replace(/_/g, ' ')} - did not return; departure time used as check-out` };
    if (!row) {
      // Never checked in: nothing worked is on record - short attendance (not absent) so HR can regularise it.
      const id = uuidv4();
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Attendance',$2,'short_attendance',$3)", [id, pass.employee_user_id, JSON.stringify({ id, user_id: pass.employee_user_id, date, status: 'short_attendance', source: 'gate_pass', employee_code: emp?.employee_code, auto_marked: true, ...flags })]);
      return { action: 'created_short', status: 'short_attendance', id };
    }
    const data = JSON.parse(row.data);
    if (data.regularised || data.admin_marked || data.status === 'leave' || (data.leave_id && !data.leave_half_day)) return { action: 'skipped_frozen' };
    let punches = Array.isArray(data.raw_punches) ? [...data.raw_punches] : [];
    if (!punches.length && data.check_in_time) { punches.push({ time: data.check_in_time, device_direction: 'IN' }); if (data.check_out_time) punches.push({ time: data.check_out_time, device_direction: 'OUT' }); }
    let sd = buildSessions(punches); let injected = false;
    if (sd.is_in_progress) {
      const lastMs = Math.max(...sd.raw_punches.map(p => new Date(p.time).getTime()));
      if (new Date(dep).getTime() > lastMs) {
        const next = buildSessions([...punches, { time: dep, device_direction: 'OUT' }]);
        if (!next.is_in_progress) { sd = next; injected = true; }
      }
      if (!injected) sd = closeTrailingOpenSession(punches);
    }
    const halfDayHours = await getHalfDayOverrideHours(date, shift);
    const result = applyDeclaredStatus({ ...data, ...flags }, computeStatusFromSessions(sd, shift, halfDayHours));
    const upd = { ...data, ...sd, ...result, ...flags, check_out_source: injected || !data.check_out_source ? 'gate_pass' : data.check_out_source,
      lop_applicable: result.status === 'half_day', lop_deduction_days: result.status === 'half_day' ? 0.5 : 0 };
    await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3", [upd.status, JSON.stringify(upd), row.id]);
    return { action: injected ? 'checked_out_at_departure' : 'closed', status: upd.status, id: row.id };
  }
  return null;
}

// Punches are read-modify-write on one Attendance row per employee/day, so two
// punches for the same employee arriving together (a batch, or a retry racing
// the original) would each read the same row and the second write would drop
// the first punch. Serialise per employee code so every punch is retained.
const _punchLocks = new Map();
function processRecord(record) {
  const key = String(record?.user_id || record?.employee_code || record?.EmployeeCode || '').trim().toUpperCase() || '_';
  const prev = _punchLocks.get(key) || Promise.resolve();
  const held = [];
  const run = prev.catch(() => {}).then(() => processRecordUnlocked(record, held)).finally(() => held.forEach(release => release()));
  const tail = run.catch(() => {});
  _punchLocks.set(key, tail);
  tail.then(() => { if (_punchLocks.get(key) === tail) _punchLocks.delete(key); });
  return run;
}

// A punch the day's summary deliberately does not apply (the day was regularised,
// set by an admin, is full-day leave, or applying it would regress a closed day)
// must still be KEPT on the day's record — never silently dropped. They live in
// `biometric_punches` (chronological, de-duplicated within 1 s) and are shown in the
// attendance details, while sessions/hours/status stay exactly as set.
async function stashBiometricPunch(rowId, data, punch) {
  const list = Array.isArray(data.biometric_punches) ? [...data.biometric_punches] : [];
  const ms = new Date(punch.time).getTime();
  if (list.some(p => Math.abs(new Date(p.time).getTime() - ms) < 1000)) return;
  list.push({ time: punch.time, device_direction: punch.device_direction });
  list.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  await run("UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...data, biometric_punches: list }), rowId]);
}

async function processRecordUnlocked(record, held) {
  // Normalise field names — accept eBio Pascal-case and snake_case formats.
  // Trimmed here (not just lower-cased for the match below) so a stray
  // leading/trailing space from the device doesn't create a distinct
  // AttendanceLog dedup/EmployeeCode identity from the "clean" version.
  const codeStr    = String(record.employee_code || record.EmployeeCode || '').trim();
  const directUid  = record.user_id;
  // When LogDate is explicitly "" (MxOneSync sends this when the eBioServer DB column is NULL),
  // do NOT fall back to DownloadDate — that's the sync timestamp, not the actual punch time.
  // Only use DownloadDate when LogDate is entirely absent (undefined / not sent).
  const logDate    = record.LogDate;
  const punch_time = record.punch_time ||
    (logDate !== undefined ? (logDate || null) : null) ||
    (logDate === undefined ? record.DownloadDate : null);
  const dirRaw     = (record.type || record.Direction || 'IN').toString().toUpperCase();
  const direction  = dirRaw === 'OUT' || dirRaw === 'EXIT' ? 'OUT' : 'IN';
  const deviceName = record.DeviceName || record.device_id || null;
  const serial     = record.SerialNumber || null;
  const verType    = record.VerificationType || null;

  if (!punch_time) return { ok: false, reason: 'punch_time is required' };

  // "Store IST, display IST" — biometric devices send local IST time without timezone info.
  const punchIso = (() => {
    const clean = String(punch_time).trim().replace(' ', 'T');
    if (!/Z$|[+-]\d{2}:?\d{2}$/.test(clean)) {
      return clean.replace(/(\.\d+)?$/, '.000Z');
    }
    const IST_MS = 5.5 * 60 * 60 * 1000;
    return new Date(new Date(clean).getTime() + IST_MS).toISOString();
  })();
  // Skip midnight — the biometric device writes 00:00:00 as a daily-reset or placeholder
  // row when it cannot record the actual punch time. Storing it creates a ghost punch that
  // chronologically precedes the real arrival, pushing the real arrival into the check_out
  // slot in buildSessions and displaying it as "Last Out" instead of "First In".
  //
  // This MUST be `ok: true` (HTTP 200), not `ok: false` (HTTP 400) — a
  // deliberate, expected skip is not a client error. MxOneSync posts one
  // punch at a time and only advances its "last synced log id" cursor past
  // a punch it got a success response for; a 400 here made it retry this
  // exact id forever on every timer tick, permanently stuck and never
  // reaching any real punch after it (confirmed: 40+ minutes of identical
  // retries against the same log id in the sync tool's own log, zero
  // progress). Matches the already-correct "employee not yet mapped" case
  // just below, which is exactly this same kind of legitimate no-op skip.
  if (/T00:00:00\.000Z$/.test(punchIso)) {
    // Still recorded (flagged) so no machine record is ever lost — it just is not applied to the day.
    const mid = String(record.PunchId || '').trim() ? await one("SELECT id FROM entities WHERE type='AttendanceLog' AND data::jsonb->>'PunchId'=$1", [String(record.PunchId).trim()]) : await one("SELECT id FROM entities WHERE type='AttendanceLog' AND data::jsonb->>'EmployeeCode'=$1 AND data::jsonb->>'LogDate'=$2", [codeStr, punchIso]);
    if (!mid) {
      const mId = uuidv4();
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'AttendanceLog',NULL,'active',$2)", [mId, JSON.stringify({ id: mId, EmployeeCode: codeStr, PunchId: record.PunchId ? String(record.PunchId).trim() : null, LogDate: punchIso, Direction: direction, DeviceName: deviceName, SerialNumber: serial, VerificationType: verType, placeholder_midnight: true, off_role: false, ProcessedAt: new Date().toISOString(), source: record.__source || 'webhook' })]);
    }
    return {
      ok: true, log_stored: false, attendance_updated: false,
      note: 'punch_time is midnight (00:00:00) — biometric device placeholder, not a real punch. Skipped.',
    };
  }

  const punchDate = punchIso.slice(0, 10);

  // 1. Resolve employee
  let userId = directUid || null;
  let empData = null;
  if (!userId && codeStr) {
    // Case-insensitive match — the biometric device and the HR-entered
    // employee_code/biometric_id don't reliably agree on case (e.g.
    // "MVE00001" vs "mve00001"), and an exact-string match silently drops
    // the punch (stored as an unmatched AttendanceLog, no Attendance
    // record created) even though it's unambiguously the same employee.
    // The admin's BiometricCodeMapping review UI already matches this way
    // for display — this brings the actual processing logic in line with it.
    const codeUpper = codeStr.toUpperCase();
    const mappingRow = await one(
      "SELECT data FROM entities WHERE type='BiometricCodeMapping' AND UPPER(TRIM(data::jsonb->>'biometric_code'))=$1 LIMIT 1",
      [codeUpper]
    );
    if (mappingRow) {
      const m = JSON.parse(mappingRow.data);
      userId = m.user_id || null;
    }
    if (!userId) {
      const empRow = await one(
        "SELECT user_id, data FROM entities WHERE type='Employee' AND (UPPER(TRIM(data::jsonb->>'employee_code'))=$1 OR UPPER(TRIM(data::jsonb->>'biometric_id'))=$1) LIMIT 1",
        [codeUpper]
      );
      if (empRow) { userId = empRow.user_id; empData = JSON.parse(empRow.data); }
    }
  }
  if (userId && !empData) {
    const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1 LIMIT 1", [userId]);
    if (empRow) empData = JSON.parse(empRow.data);
  }

  // 2. Store raw punch as AttendanceLog (deduplicate by code + exact timestamp)
  let logStored = false;
  // Idempotent: a retried punch (same PunchId, or same code + timestamp) is
  // acknowledged as a success but never stored a second time.
  const punchId = record.PunchId ? String(record.PunchId).trim() : null;
  const syncAttempt = Number(record.SyncAttempt) || 1;
  if (syncAttempt > 1) console.warn(`[attendance-log] retry #${syncAttempt} for punch ${punchId || `${codeStr}@${punchIso}`}`);
  let existingLog = punchId
    ? await one("SELECT id FROM entities WHERE type='AttendanceLog' AND data::jsonb->>'PunchId'=$1", [punchId])
    : null;
  if (!existingLog) existingLog = await one(
    "SELECT id FROM entities WHERE type='AttendanceLog' AND data::jsonb->>'EmployeeCode'=$1 AND data::jsonb->>'LogDate'=$2",
    [codeStr, punchIso]
  );
  if (!existingLog) {
    const logId = uuidv4();
    await run(
      "INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'AttendanceLog',$2,'active',$3)",
      [logId, userId || null, JSON.stringify({
        id: logId,
        EmployeeCode: codeStr,
        PunchId: punchId,
        LogDate: punchIso,
        Direction: direction,
        DeviceName: deviceName,
        SerialNumber: serial,
        VerificationType: verType,
        user_id: userId || null,
        // No employee/mapping owns this code (yet): surfaces on the HR "Off role
        // attendance" page, and drops off it by itself once the code is mapped.
        off_role: !userId,
        ProcessedAt: new Date().toISOString(),
        source: record.__source || 'webhook',
      })]
    );
    logStored = true;
  }

  if (!userId) {
    return {
      ok: true, log_stored: logStored, attendance_updated: false, off_role: true,
      note: `employee_code=${codeStr} not yet mapped — set the Biometric ID on the employee record`,
    };
  }

  held.push(await keyedLock('att:' + userId));   // a selfie / geofence punch for this person must not write at the same moment

  // 3. Find or create the Attendance record this punch belongs to — for an
  // overnight shift that's not always punchDate itself (see resolveAttendanceRow).
  const shift = await getShift(empData);
  const { date: attDate, row } = await resolveAttendanceRow(userId, punchIso, punchDate, shift);
  const halfDayHours = await getHalfDayOverrideHours(attDate, shift);
  const newPunch = { time: punchIso, device_direction: direction };

  if (!row) {
    // First punch of the day — create new Attendance record. The alternating-
    // position model (buildSessions) always makes the day's first punch the
    // check-in, so this side is always 'biometric'; check_out_source is left
    // unset until a closing punch (biometric OR selfie — see the mixed-method
    // note below) actually arrives.
    const sd = buildSessions([newPunch]);
    const statusResult = computeStatusFromSessions(sd, shift, halfDayHours);
    const { status } = statusResult;
    const id = uuidv4();
    const attData = {
      id, user_id: userId, date: attDate,
      source: 'biometric', biometric_synced: true, device_id: deviceName,
      employee_code: empData?.employee_code || codeStr,
      check_in_source: sd.check_in_time ? 'biometric' : null,
      check_out_source: sd.check_out_time ? 'biometric' : null,
      ...sd, ...statusResult,
    };
    await run(
      "INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Attendance',$2,$3,$4)",
      [id, userId, status, JSON.stringify(attData)]
    );
    return { ok: true, punch_id: punchId, sync_status: 'synced', duplicate: !!existingLog, log_stored: logStored, attendance_updated: true, attendance_id: id, action: 'created', status };
  }

  // 4. Update existing — never overwrite a regularised/admin-corrected/
  // leave-driven record. `data.status === 'regularised'` never actually
  // matched anything — nothing sets status to that literal string;
  // applyRegularisationToAttendance sets status to the requested status
  // (e.g. 'present') with a separate `regularised: true` boolean flag — so
  // this guard silently did nothing and a real device punch landing on a
  // regularised day (a queued punch arriving late, or the employee simply
  // badging in again) would merge straight into it and overwrite the
  // regularisation.
  const data = JSON.parse(row.data);
  // A HALF-day leave day still takes real punches (the employee works the other
  // half) — only a full-day leave / regularised / admin-marked day is frozen.
  // An admin who only corrected the CHECK-IN by hand has not set the whole day: the machine's later punches still complete it.
  const manualInOnly = isManualCheckInOnly(data);
  if (data.regularised || (data.admin_marked && !manualInOnly) || (data.leave_id && !data.leave_half_day) || data.status === 'leave') {
    await stashBiometricPunch(row.id, data, newPunch);
    return { ok: true, punch_id: punchId, sync_status: 'synced', duplicate: !!existingLog, log_stored: logStored, attendance_updated: false, attendance_id: row.id, action: 'skipped_regularised' };
  }

  // Left on a half-day gate pass: the departure already closed the day, so a later punch (e.g. the gate reader
  // tapping again) is only kept as a biometric note — it must not reopen the session.
  if (data.gate_pass_half_day && data.gate_pass_departure && new Date(punchIso).getTime() > new Date(data.gate_pass_departure).getTime() + DEDUP_THRESHOLD_MS) {
    await stashBiometricPunch(row.id, data, newPunch);
    return { ok: true, punch_id: punchId, sync_status: 'synced', duplicate: !!existingLog, log_stored: logStored, attendance_updated: false, attendance_id: row.id, action: 'skipped_after_half_day_gate_pass' };
  }

  // Merge new punch into the existing raw_punches list and rebuild sessions
  const existingPunches = data.raw_punches || [];
  // the first machine punch close to the admin's check-in is the arrival tap that check-in replaced: kept on the record, not applied
  if (manualInOnly && existingPunches.length === 1 && Math.abs(new Date(punchIso).getTime() - new Date(String(existingPunches[0].time).replace(' ', 'T')).getTime()) <= ARRIVAL_WINDOW_MS) {
    await stashBiometricPunch(row.id, data, newPunch);
    return { ok: true, punch_id: punchId, sync_status: 'synced', duplicate: !!existingLog, log_stored: logStored, attendance_updated: false, attendance_id: row.id, action: 'skipped_arrival_tap_of_manual_checkin' };
  }
  // Also migrate old punch_sessions format (time/type) if raw_punches not yet present
  if (!existingPunches.length && Array.isArray(data.punch_sessions)) {
    const oldFmt = data.punch_sessions.filter(s => s.time); // old format has .time
    if (oldFmt.length) {
      const inTimes  = data.check_in_time  ? [data.check_in_time]  : [];
      const outTimes = data.check_out_time ? [data.check_out_time] : [];
      // Collect unique times from old sessions
      oldFmt.forEach(s => {
        if (s.type === 'in' && !existingPunches.find(p => p.time === s.time))
          existingPunches.push({ time: s.time, device_direction: 'IN' });
        if (s.type === 'out' && !existingPunches.find(p => p.time === s.time))
          existingPunches.push({ time: s.time, device_direction: 'OUT' });
      });
    }
  }

  // Add new punch if not already present — compare by millisecond value so that
  // "2026-06-29T10:23:40" and "2026-06-29T10:23:40.000Z" are treated as the same punch.
  const punchMs = new Date(punchIso).getTime();
  const alreadyPresent = existingPunches.some(p => {
    const t = String(p?.time ?? '').trim().replace(' ', 'T');
    return Math.abs(new Date(t).getTime() - punchMs) < 1000; // within 1 second = same tap
  });
  const mergedPunches  = alreadyPresent ? existingPunches : [...existingPunches, newPunch];

  const sd = buildSessions(mergedPunches);
  const statusResult = applyDeclaredStatus(data, applyHalfDayLeaveStatus(data, sd, computeStatusFromSessions(sd, shift, halfDayHours)));
  const { status } = statusResult;

  // Mixed methods are allowed (checked in by selfie, checked out by
  // biometric, or vice versa) — only the SIDE this punch would actually
  // change is protected, and only if that side was already deliberately
  // captured by selfie/geofence. A biometric punch that merely fills in the
  // still-open other side (e.g. a biometric checkout on a day that was
  // selfie-checked-in) is exactly the case this must allow, not block; it's
  // only a stray/late punch trying to overwrite an already-recorded side
  // that must be rejected.
  const inChanged  = data.check_in_time  !== sd.check_in_time;
  const outChanged = data.check_out_time !== sd.check_out_time;
  // A biometric punch that opens a NEW session after the day's last punch (e.g. back in after a selfie check-out) is not an overwrite of
  // the selfie side — it only adds a session, so it must be accepted.
  const opensNewSession = punchesOnlyAdded(data.raw_punches, mergedPunches) && (sd.session_count || 0) > (data.session_count ?? (data.sessions || []).length ?? 0);
  if (!opensNewSession && ((inChanged && ['selfie', 'geofence'].includes(data.check_in_source)) ||
      (outChanged && ['selfie', 'geofence'].includes(data.check_out_source)))) {
    await stashBiometricPunch(row.id, data, newPunch);
    return { ok: true, punch_id: punchId, sync_status: 'synced', duplicate: !!existingLog, log_stored: logStored, attendance_updated: false, attendance_id: row.id, action: 'skipped_non_biometric' };
  }

  // Never let merging this punch make an already-complete day WORSE — a
  // day that was already closed out correctly (real checkout, not still
  // open) must not flip back to "still working" or lose a meaningful
  // chunk of its recorded hours just because a single new punch shifted
  // buildSessions' alternating pairing.
  const wasComplete = !!data.check_out_time && !data.is_in_progress;
  const wouldGetWorse = wasComplete && !punchesOnlyAdded(data.raw_punches, mergedPunches) && (sd.is_in_progress || !sd.check_out_time || (sd.working_hours || 0) < (data.working_hours || 0) - 0.5);
  if (wouldGetWorse) {
    await stashBiometricPunch(row.id, data, newPunch);
    return { ok: true, punch_id: punchId, sync_status: 'synced', duplicate: !!existingLog, log_stored: logStored, attendance_updated: false, attendance_id: row.id, action: 'skipped_would_regress' };
  }

  const updated = {
    ...data,
    biometric_synced: true,
    device_id: deviceName || data.device_id,
    employee_code: empData?.employee_code || data.employee_code || codeStr,
    // Per-side attribution: only flip a side's recorded source to
    // 'biometric' when that side's timestamp actually changed as a result
    // of this punch (or never had a source before) — an unchanged side
    // keeps whatever method (selfie/geofence) it already had, so "checked
    // in by selfie, checked out by biometric" is recorded and displayed
    // correctly instead of biometric silently claiming both sides.
    check_in_source: (inChanged || !data.check_in_source) ? 'biometric' : data.check_in_source,
    check_out_source: (outChanged || !data.check_out_source) ? 'biometric' : data.check_out_source,
    ...sd, ...statusResult,
    ...(manualInOnly && sd.check_out_time && !sd.is_in_progress ? { auto_closed_no_checkout: false } : {}),
  };

  await run(
    "UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3",
    [status, JSON.stringify(updated), row.id]
  );
  return { ok: true, punch_id: punchId, sync_status: 'synced', duplicate: !!existingLog, log_stored: logStored, attendance_updated: true, attendance_id: row.id, action: 'updated', status };
}

// Single / batch punch
router.post('/', authMiddleware, async (req, res) => {
  try {
    const body = req.body;

    if (Array.isArray(body.records)) {
      const results = await Promise.all(
        body.records.map(r => processRecord(r).catch(e => ({ ok: false, reason: e.message })))
      );
      const logsStored = results.filter(r => r.ok && r.log_stored).length;
      const attUpdated = results.filter(r => r.ok && r.attendance_updated).length;
      const unmapped   = results.filter(r => r.ok && !r.attendance_updated).length;
      return res.json({
        success: true,
        processed: results.length,
        logs_stored: logsStored,
        attendance_updated: attUpdated,
        unmapped_employees: unmapped,
        results,
      });
    }

    const result = await processRecord(body);
    if (!result.ok) return res.status(400).json({ error: result.reason });
    return res.json({ success: true, ...result });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// Dedicated receiver for OFF-ROLE punches (biometric codes with no employee):
// same record formats and API key as POST /, but the response is about the
// off-role outcome so the sync tool / device bridge can report it clearly.
// A code that DOES belong to an employee is still processed normally (it just
// is not counted as off-role), so pointing a device at this endpoint is safe.
//   POST /api/attendance-log/off-role   { records: [...] }  or a single record
router.post('/off-role', authMiddleware, async (req, res) => {
  try {
    const records = Array.isArray(req.body?.records) ? req.body.records : [req.body];
    const results = await Promise.all(records.map(r => processRecord({ ...r, __source: 'off_role_receiver' }).catch(e => ({ ok: false, reason: e.message }))));
    return res.json({
      success: true,
      received: results.length,
      off_role_logged: results.filter(r => r.ok && r.off_role && r.log_stored).length,
      off_role_duplicates: results.filter(r => r.ok && r.off_role && !r.log_stored).length,
      mapped_and_processed: results.filter(r => r.ok && !r.off_role && r.attendance_updated).length,
      skipped: results.filter(r => r.ok && !r.off_role && !r.attendance_updated).length,
      failed: results.filter(r => !r.ok).length,
      errors: results.filter(r => !r.ok).map(r => r.reason),
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// Reprocess existing AttendanceLogs for a date range into Attendance records
router.post('/reprocess', authMiddleware, async (req, res) => {
  try {
    const { date_from, date_to } = req.body;
    if (!date_from) return res.status(400).json({ error: 'date_from is required (yyyy-MM-dd)' });
    const toDate = date_to || date_from;

    const logRows = await all("SELECT data FROM entities WHERE type='AttendanceLog'");
    const logsInRange = logRows
      .map(r => JSON.parse(r.data))
      .filter(log => {
        const d = log.LogDate ? String(log.LogDate).slice(0, 10) : null;
        return d && d >= date_from && d <= toDate;
      });

    if (logsInRange.length === 0)
      return res.json({ success: true, total_logs: 0, attendance_updated: 0, message: 'No logs found in date range' });

    const results = await Promise.all(logsInRange.map(log => {
      const record = {
        employee_code: log.EmployeeCode || log.employee_code || '',
        user_id: log.user_id || null,
        // processRecord's own normalizer (`punchIso` above) treats a
        // zone-marked timestamp as "genuinely came with an offset, shift
        // it +5.5h into IST" — correct for a fresh device punch, but
        // log.LogDate here has ALREADY been through that exact
        // normalization once (it's what got stored). Feeding it back in
        // as-is applied a SECOND +5.5h shift, silently corrupting every
        // punch this route touched by 5.5 hours. Stripping the trailing
        // Z/offset first makes processRecord take its "no zone marker"
        // branch, which is a no-op re-stringify — passing the already-
        // correct value straight through unchanged.
        punch_time: String(log.LogDate).replace(/Z$|[+-]\d{2}:?\d{2}$/, ''),
        type: (log.Direction || log.type || 'IN').toUpperCase() === 'OUT' ? 'out' : 'in',
        device_id: log.DeviceName || log.device_id || null,
      };
      return processRecord(record).catch(e => ({ ok: false, reason: e.message }));
    }));

    const updated = results.filter(r => r.ok && r.attendance_updated).length;
    const skipped = results.filter(r => r.ok && !r.attendance_updated).length;
    const errors  = results.filter(r => !r.ok).length;

    return res.json({ success: true, total_logs: logsInRange.length, attendance_updated: updated, skipped, errors });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// Put every stored punch of a mapped employee onto its attendance day (dry run unless apply:true). Body: { from?, to?, codes?, apply? }
router.post('/reconcile', authMiddleware, async (req, res) => {
  try {
    const { reconcileBiometricPunches } = await import('../utils/punchReconcile.js');
    const { from, to, codes, apply } = req.body || {};
    const r = await reconcileBiometricPunches({ from, to, codes, apply: apply === true });
    return res.json({ success: true, ...r.stats, unmapped_codes: r.samples.unmapped_codes, status_changes_sample: r.samples.status_changes });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// Docs endpoint
router.get('/', (_req, res) => {
  res.json({
    description: 'Maxvolt One — External Attendance Log API',
    version: '3.0',
    auth: 'Authorization: Bearer <ATTENDANCE_API_KEY>',
    note: 'Punches interpreted by alternating position (1st=In, 2nd=Out, 3rd=In…). Sessions and break times calculated automatically.',
    endpoints: {
      'POST /api/attendance-log': {
        eBio:   { EmployeeCode: 'string', LogDate: 'ISO8601', Direction: 'IN|OUT', DeviceName: 'optional' },
        direct: { employee_code: 'string', punch_time: 'ISO8601', type: '"in"|"out"' },
        batch:  { records: '[{ EmployeeCode, LogDate, Direction }]' },
      },
      'POST /api/attendance-log/reprocess': { date_from: 'yyyy-MM-dd', date_to: 'yyyy-MM-dd (optional)' },
    },
  });
});

export default router;

// True when `merged` only ADDS punches to `existing` (nothing already recorded
// was lost) and — if requireAfterLast — every added punch is later than the
// latest existing one. That's a genuine new punch (a later session on the same
// day), NOT a late/out-of-order arrival that could re-pair the day's history,
// so the "never make a complete day worse" regress guards must let it through.
// Without this, any punch after a first IN/OUT pair (a second/third session
// the same day, all sent as direction IN by the device) looked like "the day
// flipped back to in-progress" and was silently dropped — the attendance
// showed only the first session while the biometric log had every punch.
export function punchesOnlyAdded(existing, merged, requireAfterLast = true) {
  const ms = (p) => new Date(String(p?.time ?? '').trim().replace(' ', 'T')).getTime();
  const ex = (existing || []).map(ms).filter(n => !isNaN(n));
  const mg = (merged || []).map(ms).filter(n => !isNaN(n));
  const has = (list, t) => list.some(x => Math.abs(x - t) < DEDUP_THRESHOLD_MS);
  if (!ex.every(t => has(mg, t))) return false;
  if (!requireAfterLast) return true;
  const lastEx = ex.length ? Math.max(...ex) : -Infinity;
  return mg.every(t => has(ex, t) || t > lastEx);
}

// A day the employee declared as Work From Home / On Duty via the Selfie
// Method's mandatory reason (selfie_reason) must keep reading WFH / OD
// whatever later recomputes its status from punches — a biometric punch
// landing the same day, a geofence event, a re-sync/re-process, the nightly
// auto-close. Returns `result` (a computeStatusFromSessions result)
// untouched for any other day. WFH/OD never count as late / early departure.
export function applyDeclaredStatus(existing, result) {
  // On Duty days are judged like biometric days (including the gate pass rules); a full present day is labelled On Duty.
  if (isRuledOd(existing)) {
    const judged = applyDeclaredStatus({ ...existing, selfie_reason: null }, result);
    return judged.status === 'present' ? { ...judged, status: 'on_duty' } : judged;
  }
  const r = existing?.selfie_reason;
  // A HALF-DAY GATE PASS (outing type "Half Day", marked out by the gate admin) makes the day a half-day present
  // even though the employee never checks out: applyGatePassHalfDay() records the departure as the check-out and
  // sets this flag, and every recalculation (biometric sync, geofence, nightly close) keeps honouring it here.
  // Leaving was approved, so there is no early-departure penalty; WFH/OD (declared above) still win.
  if (existing?.gate_pass_half_day && r !== 'wfh' && r !== 'od') {
    return { ...result, status: 'half_day', early_departure_minutes: 0, early_departure: false };
  }
  // OFFICIAL OUTING / TRAVELLING TO ANOTHER OFFICE (gate pass): the employee was working for the company, so the day is a
  // FULL present day whatever the check-out time is - even with no check-out at shift end (applyGatePassOuting sets the flag).
  if (existing?.gate_pass_official && r !== 'wfh' && r !== 'od' && result.status !== 'leave') {
    return { ...result, status: 'present', early_departure_minutes: 0, early_departure: false };
  }
  // Unofficial outing / short break / early leave that never came back: the departure time was used as the check-out, so the
  // status follows the hours actually worked (present / half day / short attendance) - never absent.
  if (existing?.gate_pass_departure_checkout && r !== 'wfh' && r !== 'od' && result.status === 'absent') {
    return { ...result, status: 'short_attendance' };
  }
  if (r !== 'wfh' && r !== 'od') return result;
  return {
    ...result,
    status: r === 'wfh' ? 'work_from_home' : 'on_duty',
    late_minutes: 0, late_arrival: false, late_arrival_minutes: 0,
    early_departure_minutes: 0, early_departure: false,
  };
}

// A HALF-day leave day (leave_id + leave_half_day, written when the leave is
// approved) counts as a FULL present day once the employee has worked more
// than 2 hours that same day — half covered by leave, the rest actually
// worked. With 2 hours or less it stays a plain half_day. WFH/OD declared
// status (applyDeclaredStatus) is applied on top by callers and still wins.
export function applyHalfDayLeaveStatus(existing, sd, result) {
  if (!(existing?.leave_id && existing.leave_half_day)) return result;
  const workedOver2h = (sd?.total_working_minutes || 0) > 120;
  return {
    ...result,
    status: workedOver2h ? 'present' : 'half_day',
    late_minutes: 0, late_arrival: false, late_arrival_minutes: 0,
    early_departure_minutes: 0, early_departure: false,
  };
}
