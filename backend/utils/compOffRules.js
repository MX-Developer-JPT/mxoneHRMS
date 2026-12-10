// Compensatory Off: who earns it, how much, and what a day or an application currently stands at. Pure: no database.
// More than 5 worked hours on a non-working day earns a full day; any worked time up to and including 5 hours earns half.
import { DEFAULT_WORKING_DAYS, weekdayOf, addDays } from './lopRules.js';

export const FULL_DAY_OVER_MINUTES = 300;
export const LIVE = ['pending', 'approved', 'redeemed'];     // a date with one of these cannot be claimed again

export const entitlementFor = (minutes) => (minutes > FULL_DAY_OVER_MINUTES ? 1 : minutes >= 1 ? 0.5 : 0);

export function nonWorkingDay(date, { workingDays = DEFAULT_WORKING_DAYS, holidays = new Map() } = {}) {
  const holiday = holidays.get(date);
  if (holiday) return { type: 'holiday', name: holiday.name || 'Holiday' };
  const weekday = weekdayOf(date);
  const works = Array.isArray(workingDays) && workingDays.length ? workingDays : DEFAULT_WORKING_DAYS;
  return works.includes(weekday) ? null : { type: weekday === 'Sunday' ? 'sunday' : 'week_off', name: weekday === 'Sunday' ? 'Sunday' : `${weekday} (weekly off)` };
}

const stamp = (v) => { const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : null; };

/** The verified attendance of a day: punch-in, punch-out, worked minutes and what they earn. */
export function workedAttendance(rec) {
  const none = (reason, extra = {}) => ({ ok: false, reason, minutes: 0, entitlement: 0, check_in: rec?.check_in_time || null, check_out: rec?.check_out_time || null, ...extra });
  if (!rec) return none('No attendance recorded');
  if (rec.attendance_exempt || (rec.auto_marked && !rec.check_in_time)) return none('No punches recorded');
  if (['leave', 'approved_leave', 'absent'].includes(rec.status) && !(rec.check_in_time && rec.check_out_time)) return none('No qualifying attendance');
  if (!rec.check_in_time) return none('No punch-in recorded');
  if (rec.is_in_progress || !rec.check_out_time) return none('Check-out is missing', { open: true });
  const a = stamp(rec.check_in_time), b = stamp(rec.check_out_time);
  const span = a !== null && b !== null && b > a ? Math.round((b - a) / 60000) : 0;
  const minutes = Number(rec.total_working_minutes) > 0 ? Math.round(Number(rec.total_working_minutes)) : Number(rec.working_hours) > 0 ? Math.round(Number(rec.working_hours) * 60) : span;
  const entitlement = entitlementFor(minutes);
  if (!entitlement) return none('No worked time between the punches');
  return { ok: true, reason: '', minutes, entitlement, check_in: rec.check_in_time, check_out: rec.check_out_time };
}

/** Days after which a worked day can no longer be claimed (0 = no limit). */
export const claimExpired = (date, today, windowDays) => Number(windowDays) > 0 && addDays(date, Number(windowDays)) < today;

/**
 * What one calendar day is. state: working | off | in_progress | awaiting_checkout | eligible | expired | pending |
 * approved | rejected (rejected days that still qualify can be claimed again: claimable = true).
 */
export function dayState({ date, today, rec, claims = [], workingDays, holidays, windowDays = 0, joined = '' }) {
  const nw = nonWorkingDay(date, { workingDays, holidays });
  const att = workedAttendance(rec);
  const mine = claims.filter((c) => c.work_date === date);
  const live = mine.find((c) => LIVE.includes(c.status));
  const rejected = !live ? mine.filter((c) => c.status === 'rejected').sort((a, b) => String(b.requested_at).localeCompare(String(a.requested_at)))[0] : null;
  const base = {
    date, weekday: weekdayOf(date), non_working: nw ? nw.type : '', name: nw?.name || '',
    check_in: att.check_in, check_out: att.check_out, minutes: att.minutes, entitlement: nw && att.ok ? att.entitlement : 0,
    claim_id: live?.id || rejected?.id || '', claim_status: live?.status || rejected?.status || '', claimable: false, reason: '',
  };
  if (live) {
    const days = Number(live.days) || 1;
    const drifted = live.status === 'approved' && !!live.attendance && !live.corrected_at && nw && (att.ok ? att.entitlement : 0) !== days;
    return { ...base, state: live.status === 'redeemed' ? 'approved' : live.status, entitlement: days, discrepancy: !!drifted };
  }
  if (!nw) return { ...base, state: 'working' };
  if ((joined && date < joined) || date > today) return { ...base, state: 'off', reason: date > today ? 'Not yet worked' : 'Before joining' };
  if (date === today) return { ...base, state: rec?.check_in_time ? 'in_progress' : 'off', entitlement: 0, reason: 'Can be claimed from tomorrow' };
  if (!att.ok) return { ...base, state: att.open ? 'awaiting_checkout' : rejected ? 'rejected' : 'off', reason: rec ? att.reason : '' };
  if (claimExpired(date, today, windowDays)) return { ...base, state: 'expired', reason: `The ${windowDays} day claim period has passed` };
  return { ...base, state: rejected ? 'rejected' : 'eligible', claimable: true, reason: rejected?.decision_note || '' };
}

/**
 * How much the comp off balance of a year changed after a moment (a backup being restored): days credited by approvals
 * since then, less days taken back by cancellations, plus HR corrections. Leave taken is counted separately.
 */
export function compOffChangeSince(claims, since, year) {
  const later = (at) => stamp(at) !== null && stamp(at) > since;
  let total = 0;
  for (const c of claims) {
    if (String(c.decided_at || '').slice(0, 4) !== String(year)) continue;
    const reversed = Number(c.credit_reversed) || 0;
    const cancelled = c.status === 'cancelled' && reversed + (Number(c.credit_not_recovered) || 0) > 0;   // it had been approved
    if (!['approved', 'redeemed'].includes(c.status) && !cancelled) continue;
    if (later(c.decided_at)) total += Number(c.days) || 1;
    else for (const h of c.approval_history || []) {
      if (h.action !== 'corrected' || !later(h.at)) continue;
      const change = /^([\d.]+) → ([\d.]+)/.exec(h.note || '');
      if (change) total += Number(change[2]) - Number(change[1]);
    }
    if (cancelled && later(c.cancelled_at)) total -= reversed;
  }
  return Math.round(total * 100) / 100;
}

export function applicationStatus(items) {
  const states = new Set(items.map((i) => (i.status === 'redeemed' ? 'approved' : i.status)));
  if (states.has('pending')) return states.size > 1 ? 'partially_decided' : 'pending';
  if (states.size === 1) return [...states][0];
  if (states.has('approved')) return 'partially_approved';
  return states.has('rejected') ? 'rejected' : 'cancelled';
}

const sum = (list) => Math.round(list.reduce((a, c) => a + (Number(c.days) || 0), 0) * 100) / 100;

/** Claim records grouped into the applications they were submitted as (older single claims are one application each). */
export function groupApplications(claims) {
  const groups = new Map();
  for (const c of claims) {
    const key = c.application_id || c.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  return [...groups.entries()].map(([application_id, items]) => {
    items.sort((a, b) => a.work_date.localeCompare(b.work_date));
    const decided = items.filter((i) => i.decided_at).sort((a, b) => String(b.decided_at).localeCompare(String(a.decided_at)))[0];
    return {
      application_id, user_id: items[0].user_id, applied_at: items[0].requested_at, reason: items[0].reason || '', items,
      status: applicationStatus(items), total_claimed: sum(items),
      full_days: items.filter((i) => Number(i.days) === 1).length, half_days: items.filter((i) => Number(i.days) === 0.5).length,
      total_approved: sum(items.filter((i) => ['approved', 'redeemed'].includes(i.status))),
      decided_at: decided?.decided_at || '', decided_by: decided?.decided_by || '', remarks: [...new Set(items.map((i) => i.decision_note).filter(Boolean))].join('; '),
    };
  }).sort((a, b) => String(b.applied_at).localeCompare(String(a.applied_at)));
}

/**
 * The available days split into full-day and half-day credits. Approved claims add credits of their own size; Comp Off
 * leave (taken or awaiting approval) uses a matching credit first. The stored leave balance remains the figure that
 * counts: any difference (an import, an old credit) is absorbed here so full + half / 2 always equals it.
 */
export function splitBalance({ claims = [], leaves = [], available = 0 }) {
  let full = 0, half = 0;
  for (const c of claims) if (['approved', 'redeemed'].includes(c.status)) (Number(c.days) === 0.5 ? half++ : full++);
  const used = leaves.filter((l) => ['approved', 'pending', 'manager_approved'].includes(l.status))
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
  for (const l of used) {
    let need = Math.round((Number(l.total_days) || 0) * 2);       // in half days
    if (l.half_day && need === 1) { if (half > 0) half--; else if (full > 0) { full--; half++; } continue; }
    while (need >= 2 && full > 0) { full--; need -= 2; }
    while (need > 0 && half > 0) { half--; need--; }
    while (need > 0 && full > 0) { full--; if (need === 1) half++; need -= Math.min(need, 2); }
  }
  const target = Math.max(0, Math.round((Number(available) || 0) * 2));
  let diff = target - (full * 2 + half);
  while (diff < 0) { if (half > 0) { half--; diff++; } else if (full > 0) { full--; diff += 2; } else break; }
  if (diff > 0) { full += Math.floor(diff / 2); half += diff % 2; }       // also the half left over from breaking a full credit
  return { full, half };
}
