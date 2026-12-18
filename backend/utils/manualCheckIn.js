// A day where an admin only corrected the CHECK-IN by hand (Manual Attendance editor) is not a day the admin fully set:
// the machine's punches must still complete it. Pure functions, shared by the live punch path, the self-healing sync and the
// punch reconcile, so all three give the same answer.

// The machine's first punch counts as the arrival tap the manual check-in replaced only when it is close to that check-in.
// A punch hours later (an employee who was out on duty and punched only on the way home) is the check-OUT.
export const ARRIVAL_WINDOW_MS = 3 * 3600 * 1000;
const ms = (t) => new Date(String(t).replace(' ', 'T')).getTime();

export function isManualCheckInOnly(d) {
  if (!d || !d.admin_marked || d.check_in_source !== 'manual' || d.check_out_source === 'manual') return false;
  if (d.regularised || d.status === 'leave' || (d.leave_id && !d.leave_half_day) || d.gate_pass_half_day) return false;
  if (['holiday', 'week_off', 'weekly_off', 'on_leave'].includes(d.status)) return false;
  // a status pinned by an admin stays pinned; a day the employee began with their own OD/WFH selfie is not pinned
  if (['on_duty', 'work_from_home'].includes(d.status) && !d.selfie_reason && !d.auto_closed_no_checkout) return false;
  return true;
}

/** The punches of the day: the admin's check-in, then the machine's punches (its arrival tap dropped only when it is near the check-in). */
export function mergeManualCheckIn(manualPunch, machinePunches) {
  const bio = [...machinePunches].sort((a, b) => String(a.time).localeCompare(String(b.time)));
  if (bio.length && Math.abs(ms(bio[0].time) - ms(manualPunch.time)) <= ARRIVAL_WINDOW_MS) return [manualPunch, ...bio.slice(1)];
  return [manualPunch, ...bio];
}
