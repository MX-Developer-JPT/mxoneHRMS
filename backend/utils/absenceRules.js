// Which days count as "absent with nothing said", for the 3-day account lock (pure; cron/absenceSuspension.js applies it).
export const DAYS_NEEDED = 3;
const day = (s) => String(s || '').slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** Did the person show up, or does the day already say something (week off, holiday, on duty, WFH, leave …)? */
export function accountedFor(records) {
  return (records || []).some((r) => r.check_in_time || r.check_out_time || r.raw_punches?.length || r.sessions?.length || r.biometric_punches?.length
    || r.regularised || r.leave_id
    || r.gate_pass_official || ['od', 'wfh'].includes(String(r.selfie_reason || '').toLowerCase()) || !['', 'absent', 'auto_marked'].includes(String(r.status || '')));
}

/**
 * The person's last DAYS_NEEDED working days before `today` if every one of them is absent with no leave or
 * regularisation applied; otherwise null. Non-working days are stepped over: they neither count nor break the run.
 *   isWorkingDay(date), recordsOf(date) -> attendance rows, covered(date) -> leave / regularisation / travel on that day
 *   from: the first day that may be counted (feature start, joining, or the day after the last reactivation)
 */
export function absentStreak(args) {
  const days = trailingAbsent(args, DAYS_NEEDED);
  return days.length === DAYS_NEEDED ? days : null;
}

/** The unbroken run of absent working days that ends yesterday (oldest first, at most `max`). */
export function trailingAbsent({ today, from, isWorkingDay, recordsOf, covered }, max = 30) {
  const days = [];
  for (let d = addDays(today, -1), n = 0; n < 45 && d >= from && days.length < max; d = addDays(d, -1), n++) {
    if (covered(d)) break;
    if (accountedFor(recordsOf(d).filter((r) => isWorkingDay(d) || r.check_in_time))) break;
    if (isWorkingDay(d)) days.unshift(d);
  }
  return days;
}

/**
 * Days the person was on duty or punched, whatever the attendance row says: official / inter-office gate passes not
 * refused, field-duty trips, and machine punches that never reached the attendance record. These count as present.
 */
export function presentDays({ passes = [], trips = [], punches = [] }) {
  const days = new Set();
  for (const p of passes) {
    if (!['official_outing', 'travelling_to_another_office'].includes(p.outing_type) || !stillOpen(p.status)) continue;
    const from = day(p.departure_time || p.request_date);
    if (!from) continue;
    // an inter-office trip also covers the next day (overnight travel), and every day up to a later arrival
    let to = p.outing_type === 'travelling_to_another_office' ? addDays(from, 1) : from;
    if (day(p.arrival_time) > to) to = day(p.arrival_time);
    for (let d = from, n = 0; d <= to && n < 15; d = addDays(d, 1), n++) days.add(d);
  }
  for (const t of trips) if (day(t.date)) days.add(day(t.date));
  for (const l of punches) if (!l.placeholder_midnight && day(l.LogDate)) days.add(day(l.LogDate));
  return days;
}

/** Leave or regularisation that has been applied and not refused. */
export const stillOpen = (status) => !['rejected', 'cancelled', 'canceled', 'withdrawn'].includes(String(status || '').toLowerCase());
export const spans = (rec, date) => { const a = day(rec.start_date || rec.attendance_date || rec.date), b = day(rec.end_date) || a; return !!a && a <= date && date <= b; };
export const dayAfter = (d) => addDays(day(d), 1);
