// Comp Off entitlement / states and the potential-LOP calculation. Run: node backend/tests/compOffLop.test.mjs
import assert from 'node:assert/strict';
import { entitlementFor, workedAttendance, dayState, applicationStatus, groupApplications, splitBalance, compOffChangeSince } from '../utils/compOffRules.js';
import { lopForMonth, holidayMapFor } from '../utils/lopRules.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };

// November 2026: 1, 8, 15, 22, 29 are Sundays
const att = (date, inT, outT, extra = {}) => ({ date, status: 'present', check_in_time: `${date}T${inT}:00.000Z`, check_out_time: outT ? `${date}T${outT}:00.000Z` : null, ...extra });
const holidays = holidayMapFor([{ date: '2026-11-10', name: 'Govardhan Puja' }, { date: '2026-11-11', name: 'Half', is_half_day: true }, { date: '2026-11-12', name: 'Plant only', applicable_departments: ['Production'] }], 'Finance');
const state = (date, rec, extra = {}) => dayState({ date, today: '2026-11-30', rec, holidays, ...extra });

t('more than 5 hours is a full day; 5 hours or less is half; nothing worked earns nothing', () => {
  assert.deepEqual([0, 1, 240, 299, 300, 301, 450].map(entitlementFor), [0, 0.5, 0.5, 0.5, 0.5, 1, 1]);
  assert.equal(workedAttendance(att('2026-11-08', '09:00', '14:00')).entitlement, 0.5);
  assert.equal(workedAttendance(att('2026-11-08', '09:00', '14:01')).entitlement, 1);
});
t('hours come from the sessions, and a day needs both punches', () => {
  assert.equal(workedAttendance(att('2026-11-08', '09:00', '18:00', { total_working_minutes: 200 })).entitlement, 0.5);
  assert.equal(workedAttendance(att('2026-11-08', '09:00', '')).ok, false);
  assert.equal(workedAttendance(att('2026-11-08', '09:00', '18:00', { is_in_progress: true })).open, true);
  assert.equal(workedAttendance({ status: 'present', auto_marked: true }).ok, false);
  assert.equal(workedAttendance({ status: 'present', attendance_exempt: true, check_in_time: 'x' }).ok, false);
  assert.equal(workedAttendance(undefined).ok, false);
});
t('only non-working days with attendance can be claimed, and not twice', () => {
  const rec = att('2026-11-08', '09:00', '16:30');
  assert.deepEqual([state('2026-11-08', rec).state, state('2026-11-08', rec).entitlement], ['eligible', 1]);
  assert.equal(state('2026-11-09', att('2026-11-09', '09:00', '18:00')).state, 'working');
  assert.equal(state('2026-11-10', att('2026-11-10', '09:00', '18:00')).claimable, true);             // holiday
  assert.equal(state('2026-11-11', att('2026-11-11', '09:00', '18:00')).state, 'working');            // half-day holiday
  assert.equal(state('2026-11-12', att('2026-11-12', '09:00', '18:00')).state, 'working');            // another department's holiday
  assert.equal(state('2026-11-15', undefined).claimable, false);
  const saturdayOff = state('2026-11-07', att('2026-11-07', '09:00', '13:00'), { workingDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'] });
  assert.deepEqual([saturdayOff.non_working, saturdayOff.entitlement], ['week_off', 0.5]);
  for (const status of ['pending', 'approved']) assert.equal(state('2026-11-08', rec, { claims: [{ id: 'c', work_date: '2026-11-08', status, days: 1 }] }).claimable, false);
  const again = state('2026-11-08', rec, { claims: [{ id: 'c', work_date: '2026-11-08', status: 'rejected', days: 1, requested_at: 'a' }] });
  assert.deepEqual([again.state, again.claimable], ['rejected', true]);
});
t('today waits until tomorrow, and a claim period expires old days', () => {
  assert.equal(dayState({ date: '2026-11-29', today: '2026-11-29', rec: att('2026-11-29', '09:00', '18:00'), holidays }).claimable, false);
  assert.equal(state('2026-11-01', att('2026-11-01', '09:00', '18:00'), { windowDays: 14 }).state, 'expired');
  assert.equal(state('2026-11-22', att('2026-11-22', '09:00', '18:00'), { windowDays: 14 }).state, 'eligible');
});
t('an approved date whose attendance later changed is flagged', () => {
  const claims = [{ id: 'c', work_date: '2026-11-08', status: 'approved', days: 1, attendance: {} }];
  assert.equal(state('2026-11-08', att('2026-11-08', '09:00', '12:00'), { claims }).discrepancy, true);
  assert.equal(state('2026-11-08', att('2026-11-08', '09:00', '17:00'), { claims }).discrepancy, false);
});
t('an application shows its totals and a partial approval', () => {
  const items = [['2026-11-01', 1, 'approved'], ['2026-11-08', 0.5, 'approved'], ['2026-11-15', 1, 'approved'], ['2026-11-22', 0.5, 'rejected']]
    .map(([work_date, days, status], i) => ({ id: `c${i}`, application_id: 'A', user_id: 'u', work_date, days, status, requested_at: 'x', decided_at: 'y' }));
  const [g] = groupApplications(items);
  assert.deepEqual([g.total_claimed, g.total_approved, g.full_days, g.half_days, g.status], [3, 2.5, 2, 2, 'partially_approved']);
  assert.equal(applicationStatus([{ status: 'pending' }, { status: 'approved' }]), 'partially_decided');
  assert.equal(applicationStatus([{ status: 'rejected' }]), 'rejected');
});
t('full and half credits always add up to the available balance', () => {
  const claims = [{ status: 'approved', days: 1 }, { status: 'approved', days: 1 }, { status: 'approved', days: 0.5 }];
  assert.deepEqual(splitBalance({ claims, available: 2.5 }), { full: 2, half: 1 });
  assert.deepEqual(splitBalance({ claims, leaves: [{ status: 'approved', half_day: true, total_days: 0.5, start_date: 'a' }], available: 2 }), { full: 2, half: 0 });
  assert.deepEqual(splitBalance({ claims, leaves: [{ status: 'approved', total_days: 1, start_date: 'a' }], available: 1.5 }), { full: 1, half: 1 });
  for (const available of [0, 0.5, 3.5, 7]) { const s = splitBalance({ claims, available }); assert.equal(s.full + s.half / 2, available); }
});

const month = (records, extra = {}) => lopForMonth({ month: '2026-11', today: '2026-11-07', records, holidays: new Map(), ...extra });
const filled = (over) => Object.fromEntries(['02', '03', '04', '05', '06'].map((d) => [`2026-11-${d}`, att(`2026-11-${d}`, '09:00', '18:00')]).concat(Object.entries(over)));
const base = { '2026-11-01': att('2026-11-01', '09:00', '18:00') };

t('1.5 days of unregularised absence: a full day plus a half day', () => {
  const r = month(filled({ ...base, '2026-11-03': { status: 'absent' }, '2026-11-04': { status: 'half_day', check_in_time: 'x' } }));
  assert.deepEqual([r.totals.lop, r.totals.unregularised, r.totals.pending], [1.5, 1.5, 0]);
});
t('approved leave removes the charge; a pending leave or regularisation does not', () => {
  const records = filled({ ...base, '2026-11-03': { status: 'absent' }, '2026-11-04': { status: 'absent' } });
  const pending = month(records, { leaves: [{ status: 'pending', start_date: '2026-11-03', end_date: '2026-11-03' }], regularisations: [{ status: 'pending', attendance_date: '2026-11-04' }] });
  assert.deepEqual([pending.totals.lop, pending.totals.pending, pending.totals.unregularised, pending.totals.pending_leave, pending.totals.pending_regularisation], [2, 2, 0, 1, 1]);
  const done = month(filled({ ...base, '2026-11-03': { status: 'leave', leave_id: 'l' }, '2026-11-04': { status: 'present', regularised: true } }));
  assert.equal(done.totals.lop, 0);
  assert.equal(done.totals.approved_leave, 1);
});
t('half-day leave covers half a missing day, pending or approved', () => {
  const records = filled(base); delete records['2026-11-05'];
  const half = (status) => month(records, { leaves: [{ status, half_day: true, start_date: '2026-11-05', end_date: '2026-11-05' }] }).totals;
  assert.deepEqual([half('approved').lop, half('pending').lop, half('pending').pending, half('rejected').lop], [0.5, 1, 0.5, 1]);
});
t('short attendance, gate pass deductions and the open day follow payroll', () => {
  const r = month(filled({ ...base, '2026-11-02': { status: 'short_attendance' }, '2026-11-03': { status: 'absent', lop_deduction_days: 0.5 }, '2026-11-07': { status: 'absent' } }));
  assert.equal(r.totals.lop, 2.5);
});
t('holidays, weekly offs, future days and days before joining are not absence', () => {
  const r = lopForMonth({ month: '2026-11', today: '2026-11-12', records: {}, holidays: holidayMapFor([{ date: '2026-11-10', name: 'H' }]), joined: '2026-11-09', workingDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'] });
  const kind = Object.fromEntries(r.days.map((d) => [d.date.slice(8), d.kind]));
  assert.deepEqual([kind['06'], kind['09'], kind['10'], kind['11'], kind['12'], kind['14']], ['not_employed', 'absent', 'holiday', 'absent', 'upcoming', 'week_off']);
  assert.equal(r.totals.lop, 2);
});
t('a Sunday off between two absences is charged, as in payroll', () => {
  const r = lopForMonth({ month: '2026-11', today: '2026-11-10', records: {}, holidays: new Map() });
  assert.equal(r.days[7].kind, 'sandwich');
  const kept = lopForMonth({ month: '2026-11', today: '2026-11-10', records: { '2026-11-07': att('2026-11-07', '09:00', '18:00') }, holidays: new Map() });
  assert.equal(kept.days[7].kind, 'week_off');
  const waiting = lopForMonth({ month: '2026-11', today: '2026-11-09', records: {}, holidays: new Map() });
  assert.equal(waiting.days[7].kind, 'week_off');
});
t('the last Sunday of a month is judged on its real Monday in the next month, and one day of leave never triggers the sandwich', () => {
  // 2026-11-29 is a Sunday; Saturday 28 is on approved leave (an attendance record 'leave'), Monday 30 Nov worked -> protected
  const sunday = (records, today = '2026-12-05', extra = {}) => lopForMonth({ month: '2026-11', today, records, holidays: new Map(), ...extra }).days[28];
  assert.equal(sunday({ '2026-11-28': { status: 'leave' }, '2026-11-30': att('2026-11-30', '09:00', '18:00') }).kind, 'week_off');
  // the first Sunday: Saturday 31 Oct worked, Monday 2 Nov absent -> protected (the Saturday is in the previous month)
  const first = lopForMonth({ month: '2026-11', today: '2026-11-20', records: { '2026-10-31': att('2026-10-31', '09:00', '18:00') }, holidays: new Map() }).days[0];
  assert.equal(first.kind, 'week_off');
  // 2026-05-31 is a Sunday: Saturday 30 May leave, Monday 1 Jun worked
  const may31 = lopForMonth({ month: '2026-05', today: '2026-06-10', records: { '2026-05-30': { status: 'leave' }, '2026-06-01': att('2026-06-01', '09:00', '18:00') }, holidays: new Map() }).days[30];
  assert.equal(may31.weekday, 'Sunday'); assert.equal(may31.kind, 'week_off');
  // Saturday on leave, Monday unworked: a leave is applied, so the Sunday is protected; Saturday and Monday both plain absences -> sandwich
  const both = lopForMonth({ month: '2026-05', today: '2026-06-10', records: { '2026-05-30': { status: 'leave' } }, holidays: new Map() }).days[30];
  assert.equal(both.kind, 'week_off');
  const bare = lopForMonth({ month: '2026-05', today: '2026-06-10', records: {}, holidays: new Map() }).days[30];
  assert.equal(bare.kind, 'sandwich');
  // an applied (pending) leave or regularisation on one side also stops it; a rejected one does not
  const pend = lopForMonth({ month: '2026-05', today: '2026-06-10', records: {}, leaves: [{ status: 'pending', start_date: '2026-06-01', end_date: '2026-06-01' }], holidays: new Map() }).days[30];
  assert.equal(pend.kind, 'week_off');
  const reg = lopForMonth({ month: '2026-05', today: '2026-06-10', records: {}, regularisations: [{ status: 'pending', attendance_date: '2026-05-30' }], holidays: new Map() }).days[30];
  assert.equal(reg.kind, 'week_off');
  const rej = lopForMonth({ month: '2026-05', today: '2026-06-10', records: {}, leaves: [{ status: 'rejected', start_date: '2026-06-01', end_date: '2026-06-01' }], holidays: new Map() }).days[30];
  assert.equal(rej.kind, 'sandwich');
  // Monday in the next month has not happened yet: the Sunday is not charged
  const open = lopForMonth({ month: '2026-05', today: '2026-06-01', records: { '2026-05-30': { status: 'leave' } }, holidays: new Map() }).days[30];
  assert.equal(open.kind, 'week_off');
});
t('Sunday 20 Dec 2026: Saturday 19 absent and Monday 21 still open on the 21st is not charged; it is charged once Monday is over without attendance', () => {
  const sun = (today, records = {}) => lopForMonth({ month: '2026-12', today, records, holidays: new Map() }).days[19];
  assert.equal(sun('2026-12-21').weekday, 'Sunday');
  assert.equal(sun('2026-12-21').kind, 'week_off');
  assert.equal(sun('2026-12-21', { '2026-12-19': att('2026-12-19', '09:00', '18:00') }).kind, 'week_off');
  assert.equal(sun('2026-12-22').kind, 'sandwich');
  assert.equal(sun('2026-12-22', { '2026-12-21': att('2026-12-21', '09:00', '18:00') }).kind, 'week_off');
});
t('an attendance-exempt employee has no charge', () => assert.equal(lopForMonth({ month: '2026-11', today: '2026-11-30', exempt: true }).totals.lop, 0));
t('restoring a leave backup keeps comp off credited or taken back after it was taken', () => {
  const since = Date.parse('2026-11-20T00:00:00Z');
  const claim = (status, decided, extra = {}) => ({ status, decided_at: `${decided}T05:00:00.000Z`, days: 1, ...extra });
  const change = (...claims) => compOffChangeSince(claims, since, 2026);
  assert.equal(change(claim('approved', '2026-11-23')), 1);                                   // approved after the backup: kept
  assert.equal(change(claim('approved', '2026-11-11', { days: 0.5 })), 0);                    // already in the backup
  assert.equal(change(claim('rejected', '2026-11-23'), claim('pending', '2026-11-23')), 0);
  assert.equal(change(claim('cancelled', '2026-11-11', { days: 0.5, credit_reversed: 0.5, cancelled_at: '2026-11-28T06:00:00Z' })), -0.5);
  assert.equal(change(claim('cancelled', '2026-11-23', { credit_reversed: 1, cancelled_at: '2026-11-27T10:00:00Z' })), 0);
  assert.equal(change(claim('cancelled', '2026-11-23', { cancelled_at: '2026-11-27T10:00:00Z' })), 0);   // cancelled while pending
  assert.equal(change(claim('approved', '2026-11-11', { days: 0.5, approval_history: [{ action: 'corrected', note: '1 → 0.5: short day', at: '2026-11-25T05:00:00Z' }] })), -0.5);
  assert.equal(compOffChangeSince([claim('approved', '2026-11-23')], since, 2025), 0);
});
console.log(`\n${n} passed`);
