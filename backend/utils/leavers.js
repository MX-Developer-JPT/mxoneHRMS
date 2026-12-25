// Who has left, and until when their attendance belongs on monthly screens and reports. Pure (no database access);
// maxvolt-hr/src/lib/leavers.js mirrors these rules for the browser.
export const LEFT_VALUES = ['left', 'resigned', 'terminated', 'retired', 'relieved', 'absconded'];
const norm = (v) => String(v || '').trim().toLowerCase();
export const isLeaver = (e) => [e?.status, e?.employee_status, e?.employment_status].some((v) => LEFT_VALUES.includes(norm(v)));
export const ymd = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
/** The first day attendance counts for this record: the joining date, or earlier when older attendance was transferred in. */
export const joinedFrom = (e) => [ymd(e?.date_of_joining), ymd(e?.attendance_from)].filter(Boolean).sort()[0] || '';
export const lastWorkingDay = (e, exit) => ymd(e?.exit_date) || ymd(exit?.last_working_date) || ymd(e?.last_working_date);

/** Is this date after the person's last working day? Always false for someone who has not left (a notice-period date). */
export const afterExit = (e, date) => { if (!isLeaver(e)) return false; const l = lastWorkingDay(e); return !!l && date > l; };

/**
 * The people a report for the period starting `from` must list: everyone active, plus anyone who left on or after the
 * first day of the period (so they stay in their last working month and every earlier one). A leaver with no recorded
 * last working day is listed whenever they have attendance in the period (`withRecords` = user ids that do).
 */
export function rosterFor(employees, from, withRecords = new Set()) {
  return (employees || []).filter((e) => {
    if (!isLeaver(e)) return e.status === 'active';
    // attendance moved to the person's new record: list the old one only while it still has records of its own
    if (e.attendance_transferred_to) return withRecords.has(e.user_id);
    const l = lastWorkingDay(e);
    return l ? l >= from : withRecords.has(e.user_id);
  });
}

// Some people have a second, login-only account (e.g. a recruiter login beside their own employee account). Its record
// has no employee code, so it must not appear as another person on attendance reports.
const OPERATOR_ROLES = ['admin', 'hr', 'recruiter', 'gate_admin', 'front_desk_admin', 'ld_trainer'];
export function isLoginOnly(e, role, everyone = []) {
  if (String(e?.employee_code || '').trim()) return false;
  const name = norm(e?.display_name);
  return OPERATOR_ROLES.includes(role) || (!!name && everyone.some((o) => o.user_id !== e.user_id && String(o.employee_code || '').trim() && norm(o.display_name) === name));
}
