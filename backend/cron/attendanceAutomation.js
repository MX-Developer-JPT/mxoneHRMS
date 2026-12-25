// Nightly attendance automation — runs unattended (see server.js for the schedule).
// 1. Employees with no Attendance row at all on a completed working day → marked absent.
// 2. Employees who checked in but never checked out before 2 AM the next day → marked absent.
import { isRuledOd, OD_RULES_FROM, absentForNoCheckout } from '../utils/odRules.js';
import { isManualCheckInOnly, mergeManualCheckIn } from '../utils/manualCheckIn.js';
import { v4 as uuidv4 } from 'uuid';
import { one, all, run } from '../db.js';
import { buildSessions, applyDeclaredStatus, applyHalfDayLeaveStatus, computeStatusFromSessions, closeTrailingOpenSession, getHalfDayOverrideHours, isOvernightShift, shiftEndDateTime } from '../routes/attendancelog.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// "Today" in IST as YYYY-MM-DD, optionally shifted by a number of whole days.
function istDateString(dayOffset = 0) {
  return new Date(Date.now() + IST_OFFSET_MS + dayOffset * 86400000).toISOString().slice(0, 10);
}

// Grace window after an overnight shift's real (next-day) end time before
// the "forgot to check out" sweeps below are willing to force-close it —
// otherwise a night-shift employee legitimately still mid-shift (e.g. their
// 20:00->08:00 shift's Sep-1-dated record, checked at 2 AM Sep 2 while
// they're still hours from checkout) would get auto-closed hours before
// their shift even ends. Matches the ~2h the day-shift "2 AM cutoff" already
// gives an 18:00 shift end before this job would otherwise run into it.
const OVERNIGHT_CLOSE_GRACE_MS = 2 * 60 * 60 * 1000;

// True if an open (still in-progress) session belonging to this shift+date
// hasn't actually reached its own shift end yet — i.e. the sweep calling
// this should leave it alone rather than force-closing a legitimately
// still-open overnight shift.
function stillWithinOvernightShift(dateStr, shift) {
  if (!isOvernightShift(shift)) return false;
  const expectedEnd = shiftEndDateTime(dateStr, shift).getTime();
  const nowIST = Date.now() + IST_OFFSET_MS;
  return nowIST < expectedEnd + OVERNIGHT_CLOSE_GRACE_MS;
}

export async function getDefaultShift() {
  const row = await one("SELECT data FROM entities WHERE type='Shift' AND (data::jsonb->>'is_default'='true' OR data::jsonb->>'is_default'='1') LIMIT 1");
  return row ? JSON.parse(row.data) : {
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    start_time: '09:00', end_time: '18:00', grace_period_minutes: 15,
  };
}

export async function getShiftForEmployee(emp, defaultShift) {
  if (emp.shift_id) {
    const row = await one("SELECT data FROM entities WHERE type='Shift' AND id=$1", [emp.shift_id]);
    if (row) return JSON.parse(row.data);
  }
  return defaultShift;
}

// Mark employees absent when they have zero Attendance record for a working day
// that has already ended. Skips holidays, the employee's scheduled off-days
// (per their Shift's `days` list), approved leave, and pre-joining dates.
export async function markMissingAttendanceAsAbsent(targetDate, onlyUserId) {
  const date = targetDate || istDateString(-1);
  const weekday = WEEKDAY_NAMES[new Date(date + 'T00:00:00Z').getUTCDay()];

  // A half-day holiday is still a (partially) working day — only a FULL
  // holiday skips absence-marking entirely, otherwise nobody who simply
  // never showed up on a half day would ever get flagged.
  const holidayRow = await one("SELECT id FROM entities WHERE type='Holiday' AND data::jsonb->>'date'=$1 AND data::jsonb->>'is_half_day' IS DISTINCT FROM 'true'", [date]);
  if (holidayRow) return { date, checked: 0, marked: 0, reason: 'company holiday' };

  const employees = (await all("SELECT data FROM entities WHERE type='Employee' AND status='active'"))
    .map(r => JSON.parse(r.data))
    .filter(e => e.user_id && !e.is_attendance_exempt && (!onlyUserId || e.user_id === onlyUserId))
    .filter(e => !e.date_of_joining || e.date_of_joining <= date);

  if (employees.length === 0) return { date, checked: 0, marked: 0 };

  const defaultShift = await getDefaultShift();

  const approvedLeaves = (await all(
    "SELECT data FROM entities WHERE type='Leave' AND status='approved' AND data::jsonb->>'start_date'<=$1 AND data::jsonb->>'end_date'>=$1",
    [date]
  )).map(r => JSON.parse(r.data));
  const onLeaveUserIds = new Set(approvedLeaves.map(l => l.user_id));

  // Someone on an inter-office trip over this date (left that day or the day before, and had not arrived before it) is
  // travelling, not absent. A trip left open longer than that no longer shields them.
  const dayBefore = new Date(new Date(date + 'T00:00:00Z').getTime() - 86400000).toISOString().slice(0, 10);
  const travelling = await all(
    "SELECT data::jsonb->>'employee_user_id' AS uid FROM entities WHERE type='GatePass' AND data::jsonb->>'outing_type'='travelling_to_another_office' AND LEFT(data::jsonb->>'departure_time',10) BETWEEN $1 AND $2 AND (status='departed' OR (status='completed' AND LEFT(data::jsonb->>'arrival_time',10) >= $2))",
    [dayBefore, date]
  );
  for (const t of travelling) onLeaveUserIds.add(t.uid);

  let marked = 0;
  for (const emp of employees) {
    if (onLeaveUserIds.has(emp.user_id)) continue;

    const shift = await getShiftForEmployee(emp, defaultShift);
    const workingDays = Array.isArray(shift.days) && shift.days.length ? shift.days : defaultShift.days;
    if (workingDays && !workingDays.includes(weekday)) continue; // scheduled off-day, not absence

    const existing = await one(
      "SELECT id FROM entities WHERE type='Attendance' AND user_id=$1 AND data::jsonb->>'date'=$2 LIMIT 1",
      [emp.user_id, date]
    );
    if (existing) continue;

    const id = uuidv4();
    const attData = {
      id,
      user_id: emp.user_id,
      date,
      status: 'absent',
      employee_code: emp.employee_code || '',
      auto_marked: true,
      auto_marked_reason: 'No attendance record found for this working day',
      source: 'auto_cron',
    };
    await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Attendance',$2,'absent',$3)", [id, emp.user_id, JSON.stringify(attData)]);
    marked++;
  }
  return { date, checked: employees.length, marked };
}

// Employees flagged is_attendance_exempt never punch, and every other
// automation here deliberately skips them — so they previously ended up with
// NO Attendance row at all, which payroll/muster/reports read as absent.
// Marks every exempt employee 'present' for every calendar day from
// fromDate through toDate (weekends/holidays included — "all days"), never
// touching a day that already has a record (approved leave, regularisation,
// a manual correction). Idempotent, so safe to re-run over the same range.
export async function markExemptEmployeesPresent(fromDate, toDate, onlyUserId) {
  const to = toDate || istDateString(0);
  const from = fromDate || to;
  const exempts = (await all("SELECT data FROM entities WHERE type='Employee' AND status='active'"))
    .map(r => JSON.parse(r.data))
    .filter(e => e.user_id && e.is_attendance_exempt && (!onlyUserId || e.user_id === onlyUserId));
  if (!exempts.length) return { from, to, checked: 0, marked: 0 };

  const defaultShift = await getDefaultShift();
  let marked = 0;
  for (const emp of exempts) {
    const shift = await getShiftForEmployee(emp, defaultShift);
    const hours = Number(shift.working_hours) || 9;
    // from === 'joining' → this employee's own joining date (their whole
    // history), else 1 Jan 2024 if none is recorded.
    const empFrom = from === 'joining' ? (emp.date_of_joining || '2024-01-01') : from;
    if (empFrom > to) continue;
    const existingRows = await all(
      "SELECT id, data FROM entities WHERE type='Attendance' AND user_id=$1 AND data::jsonb->>'date' >= $2 AND data::jsonb->>'date' <= $3",
      [emp.user_id, empFrom, to]
    );
    const existingDates = new Set();
    for (const r of existingRows) {
      const d = JSON.parse(r.data);
      existingDates.add(d.date);
      // An auto-marked absent left over from before this person was exempted
      // (nobody punched, no leave/regularisation) becomes present too.
      if (d.status === 'absent' && d.auto_marked && !d.regularised && !d.admin_marked && !d.leave_id && !d.check_in_time) {
        const fixed = { ...d, status: 'present', working_hours: hours, total_working_minutes: hours * 60, attendance_exempt: true, auto_marked_reason: 'Exempted from attendance — auto-marked present' };
        await run("UPDATE entities SET status='present', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify(fixed), r.id]);
        marked++;
      }
    }
    for (let t = new Date(empFrom + 'T00:00:00Z').getTime(); t <= new Date(to + 'T00:00:00Z').getTime(); t += 86400000) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (existingDates.has(date)) continue;
      if (emp.date_of_joining && date < emp.date_of_joining) continue;
      const id = uuidv4();
      const attData = {
        id, user_id: emp.user_id, date, status: 'present',
        employee_code: emp.employee_code || '',
        working_hours: hours, total_working_minutes: hours * 60,
        attendance_exempt: true, auto_marked: true,
        auto_marked_reason: 'Exempted from attendance — auto-marked present',
        source: 'auto_cron',
      };
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Attendance',$2,'present',$3)", [id, emp.user_id, JSON.stringify(attData)]);
      marked++;
    }
  }
  return { from, to, checked: exempts.length, marked };
}

// Force-close any Attendance row that's still "in progress" (a session
// checked in but never checked out) once the 2 AM cutoff has passed.
//
// Previously this blanket-marked the ENTIRE day 'absent' whenever the final
// session was left open — discarding any real hours already worked in
// earlier sessions that day (e.g. a normal 9-6 shift, then a forgotten
// supplementary check-in at 8 PM that was never checked out, wiped the whole
// day to absent instead of just flagging the stray trailing punch). Now the
// trailing open session is closed as zero-duration (see
// closeTrailingOpenSession) and the day's status is recomputed from
// whatever was actually, legitimately worked.
// Auto-ends whichever FieldTrip THIS attendance record auto-started (via
// markSelfieAttendance's OD flow) if it's still active when the day gets
// force-closed by one of the safety-net jobs below — a forgotten checkout
// must not leave Field Duty Tracking running indefinitely. Never touches a
// trip the employee started manually and hasn't linked to this attendance id.
async function closeLinkedFieldTrip(userId, attendanceId) {
  if (!attendanceId) return;
  const row = await one(
    "SELECT id,data FROM entities WHERE type='FieldTrip' AND user_id=$1 AND data::jsonb->>'status'='active' AND data::jsonb->>'linked_attendance_id'=$2",
    [userId, attendanceId]
  );
  if (!row) return;
  const trip = JSON.parse(row.data);
  await run("UPDATE entities SET data=$1, status='completed' WHERE id=$2", [
    JSON.stringify({ ...trip, status: 'completed', end_time: new Date().toISOString(), auto_closed: true }), row.id,
  ]);
}

// Days the auto-close sweeps must leave alone. A declared Work-From-Home /
// On-Duty day is NOT one of them even though it usually carries a marker the
// other kinds of day use as a "hands off" signal: an approved WFH request writes
// `leave_id` onto the day's record, and an admin-set WFH/OD day carries
// `admin_marked`. Skipping on those meant such a day, once the employee
// checked in and never checked out, stayed "in progress" forever (plain selfie
// WFH/OD days were already closed). Regularised days and full-day leave stay
// frozen exactly as before.
function isDeclaredWfhOd(d) {
  return d.status === 'work_from_home' || d.status === 'on_duty' || d.selfie_reason === 'wfh' || d.selfie_reason === 'od';
}
function skipAutoClose(d) {
  if (d.regularised || d.status === 'leave') return true;
  return (d.admin_marked || d.leave_id) && !isDeclaredWfhOd(d);
}

export async function closeUnfinishedSessions(targetDate) {
  const date = targetDate || istDateString(-1);
  const rows = await all("SELECT id, data FROM entities WHERE type='Attendance' AND data::jsonb->>'date'=$1", [date]);

  const defaultShift = await getDefaultShift();
  const empCache = {};
  let marked = 0;

  for (const row of rows) {
    const d = JSON.parse(row.data);
    // A regularised/admin-corrected/leave-driven day must never be swept up
    // by this safety net — checking `d.status === 'regularised'` was always
    // wrong (nothing ever actually sets status to the literal string
    // 'regularised'; applyRegularisationToAttendance sets status to the
    // requested status, e.g. 'present', with a SEPARATE `regularised: true`
    // boolean flag), so this check never matched a real regularised record
    // and this function happily recomputed — and overwrote — its status
    // from raw punch data, undoing the whole regularisation the moment the
    // record's is_in_progress flag was still true (e.g. the employee's
    // original check-out was still missing and the regularisation only
    // corrected the check-in time).
    if (skipAutoClose(d)) continue;

    // Older records may predate the multi-session model and only carry
    // check_in_time/check_out_time — seed raw_punches from those so this
    // still finalizes them correctly instead of skipping.
    let rawPunches = Array.isArray(d.raw_punches) && d.raw_punches.length ? d.raw_punches : [];
    if (!rawPunches.length && d.check_in_time) {
      rawPunches = [{ time: d.check_in_time, device_direction: 'IN' }];
      if (d.check_out_time) rawPunches.push({ time: d.check_out_time, device_direction: 'OUT' });
    }
    if (!rawPunches.length) continue;

    const currentSd = buildSessions(rawPunches);
    if (!currentSd.is_in_progress) continue; // already fully checked out

    if (!(d.user_id in empCache)) {
      const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [d.user_id]);
      empCache[d.user_id] = empRow ? JSON.parse(empRow.data) : {};
    }
    const shift = await getShiftForEmployee(empCache[d.user_id], defaultShift);
    if (stillWithinOvernightShift(date, shift)) continue; // legitimately still mid-shift, not forgotten
    const halfDayHours = await getHalfDayOverrideHours(date, shift);

    const sessionData = closeTrailingOpenSession(rawPunches);
    const statusResult = applyDeclaredStatus(d, computeStatusFromSessions(sessionData, shift, halfDayHours));   // gate pass flags (official outing = present) survive the auto-close
    // A WFH/OD day the employee forgot to check out of must stay WFH/OD —
    // not silently revert to whatever present/late/half-day the raw punch
    // timeline alone computes to.
    // Preserve WFH/OD however it was set — via the employee's own selfie
    // flow (selfie_reason) or an admin manually pinning the status in the
    // Manual Attendance editor (d.status) — so a day left "in progress"
    // (check-in given, no check-out) doesn't get silently recomputed back
    // to present/late/half-day when this safety net closes it out.
    // A declared WFH/OD day that was never checked out of is NOT a worked day:
    // with no real check-out there is no proof of the day's hours, so it is
    // marked absent (regularisation can still restore it).
    const declaredWfhOd = isDeclaredWfhOd(d);
    // with an earlier session, the last check-in is the check-out; only a day never checked out of at all is absent
    const noCheckout = declaredWfhOd && absentForNoCheckout(d.date, sessionData.sessions.length);
    const finalStatus = noCheckout ? 'absent' : declaredWfhOd && !d.selfie_reason ? d.status : statusResult.status;
    const updated = {
      ...d, ...sessionData, ...statusResult, status: finalStatus,
      ...(declaredWfhOd ? { auto_closed_no_checkout: noCheckout } : {}),
      ...(noCheckout ? { late_minutes: 0, late_arrival: false, late_arrival_minutes: 0 } : {}),
      auto_closed_at: new Date().toISOString(),
      auto_closed_reason: 'Final session of the day was never checked out before the 2 AM cutoff — closed as a zero-duration session at the last recorded punch; status reflects hours actually worked in completed sessions.',
    };
    await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3", [finalStatus, JSON.stringify(updated), row.id]);
    await closeLinkedFieldTrip(d.user_id, d.id);
    marked++;
  }
  return { date, checked: rows.length, marked };
}

// Sweep EVERY Attendance row still "in progress" whose date is before today
// (IST), regardless of how many days old — not just yesterday's date like
// closeUnfinishedSessions above. Two ways a stale session can end up here
// beyond a single missed nightly run:
//   1. It genuinely never got processed (server was mid-deploy at 2 AM the
//      night it was due, so that date's one-shot window passed silently).
//   2. It WAS closed by a previous run, but a late-arriving biometric sync
//      batch (devices can queue and upload punches hours/days late) merged
//      a fresh punch into the day afterward, silently reopening it — with
//      no further nightly run ever revisiting that specific past date again.
// Runs on the frequent cron (see server.js) so either case self-heals within
// the run interval instead of staying stuck indefinitely.
export async function closeStaleOpenSessions() {
  await healAttendanceFromLogs().catch(e => console.warn('[attendance-heal] failed:', e.message));
  await fixAutoClosedWfhOd().catch(e => console.warn('[attendance-cron] fixAutoClosedWfhOd:', e.message));
  const todayIST = istDateString(0);
  const rows = await all(
    "SELECT id, data FROM entities WHERE type='Attendance' AND data::jsonb->>'is_in_progress'='true' AND data::jsonb->>'date' < $1",
    [todayIST]
  );
  if (rows.length === 0) return { checked: 0, marked: 0 };

  const defaultShift = await getDefaultShift();
  const empCache = {};
  let marked = 0;

  for (const row of rows) {
    const d = JSON.parse(row.data);
    // Same fix/reasoning as closeUnfinishedSessions above — this checked
    // `d.status === 'regularised'`, which nothing ever actually sets, so a
    // regularised/admin-corrected/leave-driven record still carrying
    // is_in_progress:true (e.g. only the check-in was corrected, the
    // original checkout was never captured) got silently recomputed and
    // overwritten by this sweep, undoing the regularisation entirely.
    if (skipAutoClose(d)) continue;

    let rawPunches = Array.isArray(d.raw_punches) && d.raw_punches.length ? d.raw_punches : [];
    if (!rawPunches.length && d.check_in_time) {
      rawPunches = [{ time: d.check_in_time, device_direction: 'IN' }];
      if (d.check_out_time) rawPunches.push({ time: d.check_out_time, device_direction: 'OUT' });
    }
    if (!rawPunches.length) continue;

    const currentSd = buildSessions(rawPunches);
    if (!currentSd.is_in_progress) continue; // already fully checked out

    if (!(d.user_id in empCache)) {
      const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [d.user_id]);
      empCache[d.user_id] = empRow ? JSON.parse(empRow.data) : {};
    }
    const shift = await getShiftForEmployee(empCache[d.user_id], defaultShift);
    if (stillWithinOvernightShift(d.date, shift)) continue; // legitimately still mid-shift, not forgotten
    const halfDayHours = await getHalfDayOverrideHours(d.date, shift);

    const sessionData = closeTrailingOpenSession(rawPunches);
    const statusResult = applyDeclaredStatus(d, computeStatusFromSessions(sessionData, shift, halfDayHours));   // gate pass flags survive the auto-close
    // Preserve WFH/OD however it was set — via the employee's own selfie
    // flow (selfie_reason) or an admin manually pinning the status in the
    // Manual Attendance editor (d.status) — so a day left "in progress"
    // (check-in given, no check-out) doesn't get silently recomputed back
    // to present/late/half-day when this safety net closes it out.
    // A declared WFH/OD day that was never checked out of is NOT a worked day:
    // with no real check-out there is no proof of the day's hours, so it is
    // marked absent (regularisation can still restore it).
    const declaredWfhOd = isDeclaredWfhOd(d);
    // with an earlier session, the last check-in is the check-out; only a day never checked out of at all is absent
    const noCheckout = declaredWfhOd && absentForNoCheckout(d.date, sessionData.sessions.length);
    const finalStatus = noCheckout ? 'absent' : declaredWfhOd && !d.selfie_reason ? d.status : statusResult.status;
    const updated = {
      ...d, ...sessionData, ...statusResult, status: finalStatus,
      ...(declaredWfhOd ? { auto_closed_no_checkout: noCheckout } : {}),
      ...(noCheckout ? { late_minutes: 0, late_arrival: false, late_arrival_minutes: 0 } : {}),
      auto_closed_at: new Date().toISOString(),
      auto_closed_reason: 'Checked in but never checked out for a past day — the last recorded check-in was treated as the final check-out; status reflects hours actually worked in completed sessions.',
    };
    await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3", [finalStatus, JSON.stringify(updated), row.id]);
    await closeLinkedFieldTrip(d.user_id, d.id);
    marked++;
  }
  return { checked: rows.length, marked };
}

// Mid-day safety net for geofence-driven check-ins. Exit is normally detected
// client-side (JS watcher or the native Android headless service) the moment
// a phone reports leaving the radius — but if tracking silently dies after
// check-in (GPS disabled, an OEM battery killer force-stopping the service,
// location permission revoked, app crash) no exit event ever fires, and the
// employee would otherwise stay "checked in" until the *next* day's 2 AM
// cleanup (closeUnfinishedSessions) — a 20+ hour window with an
// incorrect status the whole time. Runs frequently (see server.js) and
// force-closes any GEOFENCE-driven open session that's been running
// implausibly long for one continuous stretch, checking out "now" and
// flagging why. Manual/biometric/selfie check-ins are left alone — this is
// specifically a geofence-tracking-reliability net, not a general
// "forgot to punch out" sweep (that stays the nightly job's responsibility).
const STALE_GEOFENCE_SESSION_HOURS = 10;

export async function closeStaleGeofenceSessions() {
  const date = istDateString(0);
  const rows = await all(
    "SELECT id, data FROM entities WHERE type='Attendance' AND data::jsonb->>'date'=$1 AND data::jsonb->>'is_in_progress'='true' AND data::jsonb->>'auto_geofence'='true'",
    [date]
  );
  if (rows.length === 0) return { date, checked: 0, closed: 0 };

  const defaultShift = await getDefaultShift();
  const empCache = {};
  // Every punch timestamp in this app (buildSessions, nativeGeofenceEvent,
  // markSelfieAttendance, processRecord) is stored using the "IST digits
  // mislabeled as UTC" convention — a 9:00 AM IST punch is stored as
  // "...T09:00:00.000Z". This function was the one exception: it stored
  // real, un-shifted UTC as the checkout time (wrong displayed time/hours),
  // AND compared that real UTC "now" against the IST-labeled check-in time
  // when computing hoursOpen — inflating the elapsed time by 5.5h, so the
  // "10 hour" stale threshold actually fired after only ~4.5 real hours.
  const nowIST = new Date(Date.now() + 5.5 * 3600000);
  const nowIso = nowIST.toISOString();
  let closed = 0;

  for (const row of rows) {
    const d = JSON.parse(row.data);
    // Same fix/reasoning as closeUnfinishedSessions/closeStaleOpenSessions
    // above — `d.status === 'regularised'` never actually matches a real
    // regularised record.
    if (d.regularised || d.admin_marked || d.leave_id || d.status === 'leave') continue;
    const openSession = (d.sessions || [])[d.sessions.length - 1];
    if (!openSession?.check_in) continue;
    const openedMs = new Date(openSession.check_in).getTime();
    if (!isFinite(openedMs)) continue;
    const hoursOpen = (nowIST.getTime() - openedMs) / 3600000;

    if (!(d.user_id in empCache)) {
      const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [d.user_id]);
      empCache[d.user_id] = empRow ? JSON.parse(empRow.data) : {};
    }
    const shift = await getShiftForEmployee(empCache[d.user_id], defaultShift);
    // A flat 10h threshold wrongly flags a normal overnight shift (e.g.
    // 20:00->08:00 = 12h) as "stale" hours before it's actually done —
    // use whichever is longer: the default threshold, or this employee's
    // own scheduled shift length plus a couple hours' buffer.
    const staleThresholdHours = Math.max(STALE_GEOFENCE_SESSION_HOURS, Number(shift?.working_hours || 9) + 2);
    if (hoursOpen < staleThresholdHours) continue;
    if (stillWithinOvernightShift(date, shift)) continue; // legitimately still mid-shift, not stale
    const halfDayHours = await getHalfDayOverrideHours(date, shift);

    const rawPunches = [...(d.raw_punches || []), { time: nowIso, device_direction: 'OUT' }];
    const sessionData = buildSessions(rawPunches);
    const statusResult = applyDeclaredStatus(d, computeStatusFromSessions(sessionData, shift, halfDayHours));
    const updated = {
      ...d, ...sessionData, ...statusResult,
      auto_closed_at: nowIso,
      auto_closed_reason: `Geofence tracking appears to have stopped (session open ${Math.round(hoursOpen)}h with no exit detected) — auto-checked-out for review`,
    };
    await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3", [statusResult.status, JSON.stringify(updated), row.id]);
    closed++;
  }
  return { date, checked: rows.length, closed };
}

// ── Shift start / forgot-to-checkout push reminders ──────────────────────
// Two independent nags, both fire-and-forget push (+ in-app notification):
//   1. Shift started and the employee still has no Attendance record at all
//      for today (i.e. hasn't checked in) — reminds them shortly after their
//      shift's grace period elapses, once per user per day.
//   2. Shift ended and the employee is still "in progress" (checked in, never
//      checked out) — reminds them once, a short grace period after their
//      shift's end time.
// Overnight shifts (end_time < start_time, crossing midnight) aren't
// supported here — same limitation as the rest of this file's shift-window
// logic (see markMissingAttendanceAsAbsent / getShiftForEmployee callers).
const END_REMINDER_GRACE_MIN    = 15; // minutes after shift end before nagging about checkout
const END_REMINDER_WINDOW_MIN   = 30; // width of the checkout-reminder window
const REPEAT_REMINDER_GAP_MIN   = 15; // how often the "still haven't checked in" nudge repeats

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

// Minutes since IST midnight, "now".
function nowISTMinutes() {
  const nowIST = new Date(Date.now() + IST_OFFSET_MS);
  return nowIST.getUTCHours() * 60 + nowIST.getUTCMinutes();
}

async function notifyUser(userId, { title, message, type = 'info', link = '' }) {
  if (!userId) return;
  try {
    await run(
      "INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6)",
      [uuidv4(), userId, title, message, type, link || null]
    );
    const { sendPushToUser } = await import('../utils/push.js');
    sendPushToUser(userId, { title, message, type, link }); // fire-and-forget
  } catch (e) { console.error('[shift-reminders] notify failed:', e.message); }
}

// Dedup log for shift reminders — one ShiftReminderLog row per
// (user, date, reminder_type), tracking when it last fired. Recency-based
// (not "has this ever fired today") so the post-shift "you haven't checked
// in" nudge can repeat every N minutes until the employee actually checks
// in, while the once-daily pre-shift reminder just uses a gap wider than a
// single day so it only ever fires once.
async function alreadyRemindedRecently(userId, date, reminderType, minGapMinutes) {
  const row = await one(
    "SELECT id,data FROM entities WHERE type='ShiftReminderLog' AND user_id=$1 AND data::jsonb->>'date'=$2 AND data::jsonb->>'reminder_type'=$3",
    [userId, date, reminderType]
  );
  if (!row) return { already: false, rowId: null };
  const d = JSON.parse(row.data);
  const elapsedMin = (Date.now() - new Date(d.sent_at).getTime()) / 60000;
  return { already: elapsedMin < minGapMinutes, rowId: row.id };
}

async function markReminded(userId, date, reminderType, rowId) {
  const now = new Date().toISOString();
  if (rowId) {
    await run(
      "UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2",
      [JSON.stringify({ id: rowId, user_id: userId, date, reminder_type: reminderType, sent_at: now }), rowId]
    );
  } else {
    const id = uuidv4();
    await run(
      "INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'ShiftReminderLog',$2,'sent',$3)",
      [id, userId, JSON.stringify({ id, user_id: userId, date, reminder_type: reminderType, sent_at: now })]
    );
  }
}

export async function sendShiftStartReminders() {
  const date = istDateString(0);
  const weekday = WEEKDAY_NAMES[new Date(date + 'T00:00:00Z').getUTCDay()];
  const nowMin = nowISTMinutes();

  const holidayRow = await one("SELECT id FROM entities WHERE type='Holiday' AND data::jsonb->>'date'=$1 AND data::jsonb->>'is_half_day' IS DISTINCT FROM 'true'", [date]);
  if (holidayRow) return { date, checked: 0, sent: 0, reason: 'company holiday' };

  const employees = (await all("SELECT data FROM entities WHERE type='Employee' AND status='active'"))
    .map(r => JSON.parse(r.data))
    .filter(e => e.user_id && !e.is_attendance_exempt)
    .filter(e => !e.date_of_joining || e.date_of_joining <= date);
  if (employees.length === 0) return { date, checked: 0, sent: 0 };

  const defaultShift = await getDefaultShift();
  const approvedLeaves = (await all(
    "SELECT data FROM entities WHERE type='Leave' AND status='approved' AND data::jsonb->>'start_date'<=$1 AND data::jsonb->>'end_date'>=$1",
    [date]
  )).map(r => JSON.parse(r.data));
  const onLeaveUserIds = new Set(approvedLeaves.map(l => l.user_id));

  let checked = 0, sent = 0;
  for (const emp of employees) {
    if (onLeaveUserIds.has(emp.user_id)) continue;

    const shift = await getShiftForEmployee(emp, defaultShift);
    const workingDays = Array.isArray(shift.days) && shift.days.length ? shift.days : defaultShift.days;
    if (workingDays && !workingDays.includes(weekday)) continue; // scheduled off-day

    const startMin = toMinutes(shift.start_time || defaultShift.start_time);
    const grace = Number(shift.grace_period_minutes ?? defaultShift.grace_period_minutes ?? 15);
    const windowStart = startMin + grace;
    // No upper bound on the window — keeps repeating (throttled to once per
    // REPEAT_REMINDER_GAP_MIN below) for as long as the employee still
    // hasn't checked in, rather than firing once in a narrow window after
    // grace and then falling silent for the rest of the day.
    if (nowMin < windowStart) continue;
    checked++;

    const existing = await one(
      "SELECT id FROM entities WHERE type='Attendance' AND user_id=$1 AND data::jsonb->>'date'=$2 LIMIT 1",
      [emp.user_id, date]
    );
    if (existing) continue; // already has a record (checked in, regularised, etc.)

    const { already, rowId } = await alreadyRemindedRecently(emp.user_id, date, 'post_shift_checkin', REPEAT_REMINDER_GAP_MIN);
    if (already) continue;

    await notifyUser(emp.user_id, {
      title: 'Your shift has started',
      message: `Your shift started at ${shift.start_time || defaultShift.start_time} and you haven't checked in yet.`,
      type: 'warning',
      link: '/Attendance',
    });
    await markReminded(emp.user_id, date, 'post_shift_checkin', rowId);
    sent++;
  }
  return { date, checked, sent };
}

// ── Pre-shift "starting soon" reminder — fires once, ~10 minutes before
// each employee's shift starts. Runs alongside sendShiftStartReminders on
// the same 5-minute cron tick; PRE_SHIFT_LEAD_MIN's window is sized to the
// cron cadence so it can't be skipped between ticks.
const PRE_SHIFT_LEAD_MIN = 10;
export async function sendPreShiftReminders() {
  const date = istDateString(0);
  const weekday = WEEKDAY_NAMES[new Date(date + 'T00:00:00Z').getUTCDay()];
  const nowMin = nowISTMinutes();

  const holidayRow = await one("SELECT id FROM entities WHERE type='Holiday' AND data::jsonb->>'date'=$1 AND data::jsonb->>'is_half_day' IS DISTINCT FROM 'true'", [date]);
  if (holidayRow) return { date, checked: 0, sent: 0, reason: 'company holiday' };

  const employees = (await all("SELECT data FROM entities WHERE type='Employee' AND status='active'"))
    .map(r => JSON.parse(r.data))
    .filter(e => e.user_id && !e.is_attendance_exempt)
    .filter(e => !e.date_of_joining || e.date_of_joining <= date);
  if (employees.length === 0) return { date, checked: 0, sent: 0 };

  const defaultShift = await getDefaultShift();
  const approvedLeaves = (await all(
    "SELECT data FROM entities WHERE type='Leave' AND status='approved' AND data::jsonb->>'start_date'<=$1 AND data::jsonb->>'end_date'>=$1",
    [date]
  )).map(r => JSON.parse(r.data));
  const onLeaveUserIds = new Set(approvedLeaves.map(l => l.user_id));

  let checked = 0, sent = 0;
  for (const emp of employees) {
    if (onLeaveUserIds.has(emp.user_id)) continue;

    const shift = await getShiftForEmployee(emp, defaultShift);
    const workingDays = Array.isArray(shift.days) && shift.days.length ? shift.days : defaultShift.days;
    if (workingDays && !workingDays.includes(weekday)) continue;

    const startMin = toMinutes(shift.start_time || defaultShift.start_time);
    const targetMin = startMin - PRE_SHIFT_LEAD_MIN;
    // A 5-minute-wide window matching the cron cadence — wide enough that
    // one tick always lands inside it, narrow enough it only fires once.
    if (nowMin < targetMin || nowMin >= targetMin + 5) continue;
    checked++;

    const { already, rowId } = await alreadyRemindedRecently(emp.user_id, date, 'pre_shift', 12 * 60);
    if (already) continue;

    await notifyUser(emp.user_id, {
      title: 'Your shift starts soon',
      message: `Your shift starts at ${shift.start_time || defaultShift.start_time} in about ${PRE_SHIFT_LEAD_MIN} minutes.`,
      type: 'info',
      link: '/Attendance',
    });
    await markReminded(emp.user_id, date, 'pre_shift', rowId);
    sent++;
  }
  return { date, checked, sent };
}

export async function sendShiftEndReminders() {
  const date = istDateString(0);
  // A still-open record from YESTERDAY needs checking too — an overnight
  // shift (e.g. 20:00 -> 08:00) files its record under the day it STARTED,
  // so by the time its end time actually arrives, istDateString(0) has
  // already rolled over to the next calendar day and a today-only query
  // would never find it, meaning this reminder simply never fired for any
  // overnight-shift employee.
  const yesterday = istDateString(-1);

  const rows = await all(
    "SELECT id, data FROM entities WHERE type='Attendance' AND data::jsonb->>'date' = ANY($1) AND data::jsonb->>'is_in_progress'='true'",
    [[date, yesterday]]
  );
  if (rows.length === 0) return { date, checked: 0, sent: 0 };

  const defaultShift = await getDefaultShift();
  const empCache = {};
  let sent = 0;
  const nowMs = Date.now() + IST_OFFSET_MS;

  for (const row of rows) {
    const d = JSON.parse(row.data);
    if (d.regularised || d.admin_marked || d.leave_id || d.status === 'leave' || d.checkout_reminder_sent) continue;

    if (!(d.user_id in empCache)) {
      const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [d.user_id]);
      empCache[d.user_id] = empRow ? JSON.parse(empRow.data) : {};
    }
    const shift = await getShiftForEmployee(empCache[d.user_id], defaultShift);
    // Real datetime comparison (not clock-minutes-of-day) — correctly
    // anchors an overnight shift's end to the day AFTER d.date, and works
    // identically for a same-day shift (shiftEndDateTime is a no-op then).
    const endMs = shiftEndDateTime(d.date, shift).getTime();
    const windowStart = endMs + END_REMINDER_GRACE_MIN * 60000;
    const windowEnd = windowStart + END_REMINDER_WINDOW_MIN * 60000;
    if (nowMs < windowStart || nowMs >= windowEnd) continue;

    await notifyUser(d.user_id, {
      title: "Don't forget to check out",
      message: `Your shift ended at ${shift.end_time || defaultShift.end_time} and you're still checked in.`,
      type: 'warning',
      link: '/Attendance',
    });
    await run("UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2", [
      JSON.stringify({ ...d, checkout_reminder_sent: true }), row.id,
    ]);
    sent++;
  }
  return { date, checked: rows.length, sent };
}

// ── Repeated-lateness alert to HR/admin + reporting manager ──────────────
// Runs once daily. Counts each employee's 'late' Attendance days within the
// current IST week (Monday–today) and, once someone crosses the threshold,
// notifies HR/admin plus their reporting manager — once per employee per
// week, even if they rack up further late days afterward.
const LATE_THRESHOLD_PER_WEEK = 3;

async function getHrAdminUserIds() {
  const rows = await all("SELECT id FROM users WHERE COALESCE(NULLIF(custom_role,''), role) IN ('hr','admin')");
  return rows.map(r => r.id);
}

// Monday of the IST week containing `date` (YYYY-MM-DD).
function istWeekStart(date) {
  const d = new Date(date + 'T00:00:00Z');
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

export async function checkRepeatedLateArrivals() {
  const today = istDateString(0);
  const weekStart = istWeekStart(today);

  const lateRows = await all(
    "SELECT user_id FROM entities WHERE type='Attendance' AND data::jsonb->>'status'='late' AND data::jsonb->>'date'>=$1 AND data::jsonb->>'date'<=$2",
    [weekStart, today]
  );
  if (lateRows.length === 0) return { weekStart, checked: 0, flagged: 0 };

  const countByUser = new Map();
  for (const r of lateRows) countByUser.set(r.user_id, (countByUser.get(r.user_id) || 0) + 1);

  const candidateIds = [...countByUser.entries()].filter(([, c]) => c >= LATE_THRESHOLD_PER_WEEK).map(([id]) => id);
  if (candidateIds.length === 0) return { weekStart, checked: countByUser.size, flagged: 0 };

  const hrAdminIds = await getHrAdminUserIds();
  let flagged = 0;

  for (const userId of candidateIds) {
    const already = await one(
      "SELECT id FROM entities WHERE type='LateArrivalAlertLog' AND user_id=$1 AND data::jsonb->>'week_start'=$2",
      [userId, weekStart]
    );
    if (already) continue;

    const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [userId]);
    const emp = empRow ? JSON.parse(empRow.data) : {};
    const count = countByUser.get(userId);
    const name = emp.display_name || emp.full_name || 'An employee';
    const message = `${name} has been late ${count} times this week (since ${weekStart}).`;

    const recipients = new Set(hrAdminIds);
    if (emp.reporting_manager_id) recipients.add(emp.reporting_manager_id);
    recipients.delete(userId); // don't alert the late employee about themselves

    for (const rid of recipients) {
      await notifyUser(rid, {
        title: 'Repeated Late Arrivals',
        message,
        type: 'warning',
        link: '/AllAttendance',
      });
    }

    const logId = uuidv4();
    await run(
      "INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'LateArrivalAlertLog',$2,'sent',$3)",
      [logId, userId, JSON.stringify({ id: logId, user_id: userId, week_start: weekStart, late_count: count, sent_at: new Date().toISOString() })]
    );
    flagged++;
  }
  return { weekStart, checked: countByUser.size, flagged };
}

// Half-day leave day where the employee then worked more than 2 hours reads
// as a full present day. Live punch paths apply this as they merge; this
// sweep also fixes days approved/worked before that rule existed and any
// that drifted, over the last `days` days. Idempotent.
export async function fixHalfDayLeaveDays(days = 45) {
  const from = istDateString(-days);
  const rows = await all(
    "SELECT id, data FROM entities WHERE type='Attendance' AND status='half_day' AND data::jsonb->>'date' >= $1 AND data::jsonb->>'leave_half_day'='true'",
    [from]
  );
  let fixed = 0;
  for (const r of rows) {
    const d = JSON.parse(r.data);
    if (!d.leave_id || d.selfie_reason === 'wfh' || (d.selfie_reason === 'od' && !isRuledOd(d)) || d.auto_closed_no_checkout) continue;
    const mins = d.total_working_minutes || Math.round((d.working_hours || 0) * 60);
    if (mins <= 120) continue;
    const upd = { ...d, status: 'present', late_minutes: 0, late_arrival: false, late_arrival_minutes: 0, early_departure_minutes: 0, early_departure: false };
    await run("UPDATE entities SET status='present', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify(upd), r.id]);
    fixed++;
  }
  return { checked: rows.length, fixed };
}

// Days auto-closed before the "no check-out = absent" rule existed are still
// stored as on_duty / work_from_home. Re-mark them absent (idempotent).
// Self-healing sync: every biometric punch is stored as an AttendanceLog, but a
// punch can fail to reach the day's Attendance row (arrived while the day was
// being closed, hit a transient error, row created later, …). This merges any
// stored punch the day's record is missing — e.g. a check-out that exists in the
// logs but not on the attendance record — and recomputes sessions/status.
// Idempotent; never touches regularised / admin-marked / leave days or overnight
// shifts, and never overwrites a side captured by selfie/geofence.
export async function healAttendanceFromLogs(days = 5) {
  const from = istDateString(-days);
  const today = istDateString(0);
  const logRows = await all("SELECT data FROM entities WHERE type='AttendanceLog' AND data::jsonb->>'LogDate' >= $1", [from]);
  if (!logRows.length) return { logs: 0, healed: 0 };

  const emps = (await all("SELECT data FROM entities WHERE type='Employee'")).map(r => JSON.parse(r.data));
  const codeMap = {}, empByUser = {};
  for (const e of emps) {
    if (!e.user_id) continue;
    empByUser[e.user_id] = e;
    for (const c of [e.employee_code, e.biometric_id]) if (c) codeMap[String(c).trim().toLowerCase()] = e.user_id;
  }
  (await all("SELECT data FROM entities WHERE type='BiometricCodeMapping'")).forEach(r => {
    const m = JSON.parse(r.data);
    if (m.biometric_code && m.user_id) codeMap[String(m.biometric_code).trim().toLowerCase()] = m.user_id;
  });

  const groups = new Map();
  for (const r of logRows) {
    const l = JSON.parse(r.data);
    const uid = l.user_id || codeMap[String(l.EmployeeCode || '').trim().toLowerCase()];
    const t = String(l.LogDate || '').trim().replace(' ', 'T');
    if (!uid || !t || /T00:00:00/.test(t)) continue;
    const dir = ['OUT', 'EXIT'].includes(String(l.Direction || 'IN').toUpperCase()) ? 'OUT' : 'IN';
    const key = uid + '|' + t.slice(0, 10);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ time: t, device_direction: dir });
  }

  const defaultShift = await getDefaultShift();
  let healed = 0;
  for (const [key, punches] of groups) {
    const [uid, date] = key.split('|');
    const row = await one("SELECT id, data FROM entities WHERE type='Attendance' AND user_id=$1 AND data::jsonb->>'date'=$2 LIMIT 1", [uid, date]);
    if (!row) continue; // no row yet — the normal punch path creates it
    const d = JSON.parse(row.data);
    // An admin who only corrected the CHECK-IN by hand (Manual Attendance editor) has
    // not overridden the whole day: biometric punches must still complete it. Anything
    // else the admin pinned (a status, a manual check-out, leave/WFH/OD) stays frozen.
    const manualInOnly = isManualCheckInOnly(d);
    if (d.regularised || (d.admin_marked && !manualInOnly) || d.status === 'leave' || (d.leave_id && !d.leave_half_day)) {
      // Frozen day: the summary stays as set, but every machine punch is still kept on the record.
      const kept = Array.isArray(d.biometric_punches) ? [...d.biometric_punches] : [];
      let added = false;
      for (const pch of punches) {
        const ms = new Date(pch.time).getTime();
        if (!kept.some(k => Math.abs(new Date(k.time).getTime() - ms) < 1000)) { kept.push(pch); added = true; }
      }
      if (added) {
        kept.sort((a, b) => String(a.time).localeCompare(String(b.time)));
        await run("UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...d, biometric_punches: kept }), row.id]);
        healed++;
      }
      continue;
    }

    let existing = Array.isArray(d.raw_punches) ? [...d.raw_punches] : [];
    if (!existing.length && d.check_in_time) {
      existing.push({ time: d.check_in_time, device_direction: 'IN' });
      if (d.check_out_time) existing.push({ time: d.check_out_time, device_direction: 'OUT' });
    }
    let merged = [];
    if (manualInOnly && existing.length) {
      // The admin's manual check-in IS the day's arrival, so it replaces the machine's first
      // punch of the day (otherwise the arrival tap would pair as a check-out). Later punches
      // alternate normally after it. Recomputed from the logs each run, so it stays correct.
      const bio = [...punches].sort((x, y) => String(x.time).localeCompare(String(y.time)));
      if (!bio.length) continue;
      merged = mergeManualCheckIn(existing[0], bio);
      const same = merged.length === existing.length && merged.every((m, i) => String(m.time) === String(existing[i].time));
      if (same) continue;
    } else {
      for (const pch of [...existing, ...punches].sort((a, b) => String(a.time).localeCompare(String(b.time)))) {
        const ms = new Date(String(pch.time).replace(' ', 'T')).getTime();
        if (!merged.some(m => Math.abs(new Date(String(m.time).replace(' ', 'T')).getTime() - ms) < 1000)) merged.push(pch);
      }
      if (merged.length <= existing.length) continue; // nothing the record is missing
    }

    const emp = empByUser[uid] || {};
    const shift = await getShiftForEmployee(emp, defaultShift);
    if (isOvernightShift(shift)) continue;

    const open = buildSessions(merged);
    const sd = (date < today && open.is_in_progress) ? closeTrailingOpenSession(merged) : open;
    const halfDayHours = await getHalfDayOverrideHours(date, shift);
    const result = applyDeclaredStatus(d, applyHalfDayLeaveStatus(d, sd, computeStatusFromSessions(sd, shift, halfDayHours)));
    const inChanged = d.check_in_time !== sd.check_in_time;
    const outChanged = d.check_out_time !== sd.check_out_time;
    if ((inChanged && ['selfie', 'geofence'].includes(d.check_in_source)) || (outChanged && ['selfie', 'geofence'].includes(d.check_out_source))) continue;

    const upd = {
      ...d, ...sd, ...result, biometric_synced: true,
      check_in_source: (inChanged || !d.check_in_source) ? 'biometric' : d.check_in_source,
      check_out_source: (outChanged || !d.check_out_source) ? (sd.check_out_time ? 'biometric' : d.check_out_source) : d.check_out_source,
      healed_from_logs_at: new Date().toISOString(),
    };
    if (sd.is_in_progress) upd.check_out_time = null;
    if (manualInOnly && hasRealCheckout(upd)) upd.auto_closed_no_checkout = false;   // the day did get its check-out
    await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3", [result.status, JSON.stringify(upd), row.id]);
    healed++;
  }
  if (healed) console.log(`[attendance-heal] merged missing biometric punches into ${healed} attendance day(s)`);
  return { logs: logRows.length, healed };
}

// True when the day ends in a genuine check-out (a closing punch that is after
// the session's check-in) — as opposed to the zero-duration session the
// auto-closers synthesise for a forgotten check-out. A biometric check-out that
// syncs late (after the nightly close) turns an auto-closed day into one of these.
function hasRealCheckout(d) {
  const sd = buildSessions(d.raw_punches || []);
  const last = sd.sessions[sd.sessions.length - 1];
  return !sd.is_in_progress && !!last && !!last.check_out && new Date(last.check_out) - new Date(last.check_in) > 0;
}

export async function fixAutoClosedWfhOd(days = 90) {
  const from = istDateString(-days);
  let fixed = 0, restored = 0;

  // 1) Days auto-closed before the "no check-out = absent" rule existed.
  const rows = await all(
    "SELECT id, data FROM entities WHERE type='Attendance' AND status IN ('on_duty','work_from_home') AND data::jsonb->>'date' >= $1 AND data::jsonb->>'auto_closed_at' IS NOT NULL",
    [from]
  );
  for (const r of rows) {
    const d = JSON.parse(r.data);
    if (d.regularised || d.auto_closed_no_checkout) continue;
    if (!/^(Final session of the day was never checked out|Checked in but never checked out)/.test(d.auto_closed_reason || '')) continue;
    if (hasRealCheckout(d)) continue; // the check-out did arrive (e.g. late biometric sync) — a worked day
    if (!absentForNoCheckout(d.date, buildSessions(d.raw_punches || []).sessions.length)) continue; // last check-in is the check-out
    const upd = { ...d, status: 'absent', auto_closed_no_checkout: true, late_minutes: 0, late_arrival: false, late_arrival_minutes: 0 };
    await run("UPDATE entities SET status='absent', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify(upd), r.id]);
    fixed++;
  }

  // On Duty: a day closed for want of a check-out stays absent for the whole day, even if a later recalculation (another
  // punch arriving, a re-sync) gave it a worked status while it still has no check-out.
  const reopened = await all(
    "SELECT id, data FROM entities WHERE type='Attendance' AND status <> 'absent' AND data::jsonb->>'selfie_reason'='od' AND data::jsonb->>'auto_closed_no_checkout'='true' AND data::jsonb->>'date' >= $1",
    [from > OD_RULES_FROM ? from : OD_RULES_FROM]
  );
  for (const r of reopened) {
    const d = JSON.parse(r.data);
    if (d.regularised || d.admin_marked || d.status === 'leave' || d.gate_pass_official || d.gate_pass_half_day || d.gate_pass_departure_checkout) continue;
    if (hasRealCheckout(d) || !absentForNoCheckout(d.date, buildSessions(d.raw_punches || []).sessions.length)) {
      await run("UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...d, auto_closed_no_checkout: false }), r.id]);
      continue;
    }
    await run("UPDATE entities SET status='absent', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...d, status: 'absent', late_minutes: 0, late_arrival: false, late_arrival_minutes: 0 }), r.id]);
    fixed++;
  }

  // 2) Undo it where a real check-out turned out to exist: re-derive the status
  //    from the day's actual punches (worked hours decide Present / Half Day).
  const flagged = await all(
    "SELECT id, data FROM entities WHERE type='Attendance' AND status='absent' AND data::jsonb->>'auto_closed_no_checkout'='true' AND data::jsonb->>'date' >= $1",
    [from]
  );
  if (flagged.length) {
    const defaultShift = await getDefaultShift();
    const empCache = {};
    for (const r of flagged) {
      const d = JSON.parse(r.data);
      const lastInIsOut = !hasRealCheckout(d) && !absentForNoCheckout(d.date, buildSessions(d.raw_punches || []).sessions.length);
      if (d.regularised || d.admin_marked || !(hasRealCheckout(d) || lastInIsOut)) continue;
      if (!(d.user_id in empCache)) {
        const empRow = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [d.user_id]);
        empCache[d.user_id] = empRow ? JSON.parse(empRow.data) : {};
      }
      const shift = await getShiftForEmployee(empCache[d.user_id], defaultShift);
      const sd = lastInIsOut ? closeTrailingOpenSession(d.raw_punches) : buildSessions(d.raw_punches);
      const halfDayHours = await getHalfDayOverrideHours(d.date, shift);
      const computed = computeStatusFromSessions(sd, shift, halfDayHours);
      const result = applyDeclaredStatus(d, isRuledOd(d) ? applyHalfDayLeaveStatus(d, sd, computed) : computed);
      const upd = { ...d, ...sd, ...result, auto_closed_no_checkout: false };
      await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3", [result.status, JSON.stringify(upd), r.id]);
      restored++;
    }
  }
  return { checked: rows.length, fixed, restored };
}

export async function runNightlyAttendanceAutomation(targetDate) {
  const date = targetDate || istDateString(-1);
  const noRecord = await markMissingAttendanceAsAbsent(date);
  await healAttendanceFromLogs().catch(e => console.warn('[attendance-heal] failed:', e.message));
  // every punch of a mapped employee from the last 10 days must be on its day's record (creates missing days, keeps punches on frozen days)
  await import('../utils/punchReconcile.js').then(m => m.reconcileBiometricPunches({ from: istDateString(-10), apply: true }))
    .then(r => { const s = r.stats; if (s.punches_missing) console.log(`[punch-reconcile] applied ${s.punches_missing} missing punch(es): ${s.days_created} day(s) created, ${s.days_merged} merged, ${s.days_kept_only} kept on frozen days, ${s.days_hr_status_kept} HR-status days filled`); })
    .catch(e => console.warn('[punch-reconcile] failed:', e.message));
  const unclosed = await closeUnfinishedSessions(date);
  // Exempt employees: backfill from each one's joining date through today (so
  // newly-exempted employees and any missed runs self-heal) — today is
  // included so their present shows up immediately, not a day later.
  const today = istDateString(0);
  const exempt = await markExemptEmployeesPresent('joining', today);
  const halfLeave = await fixHalfDayLeaveDays();
  await fixAutoClosedWfhOd().catch(e => console.warn('[attendance-cron] fixAutoClosedWfhOd:', e.message));
  console.log(`[attendance-cron] ${date} — no-record absent: ${noRecord.marked}/${noRecord.checked}, unclosed sessions closed: ${unclosed.marked}/${unclosed.checked}, exempt marked present: ${exempt.marked}, half-day-leave days made present: ${halfLeave.fixed}`);
  return { date, noRecord, unclosed, exempt, halfLeave };
}
