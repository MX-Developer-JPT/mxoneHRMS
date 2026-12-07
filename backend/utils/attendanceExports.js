// Excel exports: attendance regularisation requests, and work-from-home tracking (requests + days worked from home).
import { all } from '../db.js';
import { sheetWithTitle, table, section, label, fmtD } from './misReport.js';

const d10 = (v) => (v ? String(v).slice(0, 10) : '');
const pj = (rows) => rows.map(r => { try { return { ...JSON.parse(r.data), id: r.id, _created: r.created_at ? String(r.created_at).slice(0, 10) : '', _created_ts: r.created_at || '' }; } catch { return null; } }).filter(Boolean);
const t12 = (v) => { if (!v) return ''; const s = String(v); const m = s.match(/(\d{1,2}):(\d{2})/); if (!m) return s; const h = +m[1]; return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`; };
const gapDays = (a, b) => { const x = Date.parse(d10(a)), y = Date.parse(d10(b)); return Number.isFinite(x) && Number.isFinite(y) ? Math.max(0, Math.round((y - x) / 86400000)) + 1 : 1; };

// A stored instant (ISO string, or Postgres CURRENT_TIMESTAMP::TEXT which is UTC, e.g. "2026-12-07 04:30:12.1+00") as
// "07-12-2026 10:00 AM" in India time. A bare date (no time part) is shown as the date only.
const istMs = (v) => {
  if (!v) return NaN;
  if (v instanceof Date) return v.getTime();
  let s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  s = s.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += 'Z';
  return Date.parse(s);
};
const fmtIST = (v) => {
  const ms = istMs(v);
  if (!Number.isFinite(ms)) return v && /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? fmtD(v) : '';
  const d = new Date(ms + 5.5 * 3600000);
  const p2 = (n) => String(n).padStart(2, '0'); const h = d.getUTCHours();
  return `${p2(d.getUTCDate())}-${p2(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${p2(h % 12 || 12)}:${p2(d.getUTCMinutes())} ${h >= 12 ? 'PM' : 'AM'}`;
};
const FINAL = { pending: 'Pending with manager', manager_approved: 'Pending with HR', completed: 'Approved', approved: 'Approved', rejected: 'Rejected', sent_back: 'Sent back to employee', cancelled: 'Cancelled' };
const ACTION = { approve: 'Approved', reject: 'Rejected', send_back: 'Sent back' };
// The approval trail of one request, one entry per stage. Requests acted on since the trail was added carry
// <stage>_action / _action_at / _action_by_name. Older ones only have the times the old code saved
// (manager_approved_at, hr_approved_at, rejected_at) and which comment field it wrote, so "by" stays blank for them.
function stageTrail(r, stage, emp) {
  const has = (k) => Object.prototype.hasOwnProperty.call(r, k);
  const comment = r[`${stage}_comment`] || '';
  if (r[`${stage}_action_at`]) {
    const by = r[`${stage}_action_by`];
    return { action: ACTION[r[`${stage}_action`]] || label(r[`${stage}_action`]), at: r[`${stage}_action_at`], by: (by && emp.byUser[by]?.display_name) || r[`${stage}_action_by_name`] || '', comment };
  }
  if (r[`${stage}_approved_at`]) return { action: 'Approved', at: r[`${stage}_approved_at`], by: '', comment };
  const rejectedHere = r.status === 'rejected' && (stage === 'hr' ? has('hr_comment') : (has('manager_comment') && !has('hr_comment')));
  if (rejectedHere) return { action: 'Rejected', at: r.rejected_at || '', by: '', comment };
  if (stage === 'manager' && r.status === 'sent_back' && has('manager_comment')) return { action: 'Sent back', at: '', by: '', comment };
  return { action: '', at: '', by: '', comment };
}
const historyText = (r) => (r.approval_history || []).map(h => `${fmtIST(h.at)} ${h.stage === 'hr' ? 'HR' : 'Manager'} ${(ACTION[h.action] || h.action).toLowerCase()}${h.by_name ? ' by ' + h.by_name : ''}${h.comment ? ' (' + h.comment + ')' : ''}`).join('; ');

async function people() {
  const emps = pj(await all("SELECT id, data, created_at FROM entities WHERE type='Employee'"));
  const byUser = {}; for (const e of emps) if (e.user_id) byUser[e.user_id] = e;
  return byUser;
}
const ok = (v, f) => !f || f === 'all' || v === f;
const common = (wb, title, sub) => sheetWithTitle(wb, title, title, sub, 12);

export async function buildRegularisationWorkbook({ from, to, department, status }, ExcelJS) {
  const emp = await people();
  const rows = pj(await all("SELECT id, data, created_at FROM entities WHERE type='AttendanceRegularisation'"))
    .filter(r => d10(r.attendance_date || r.date) >= from && d10(r.attendance_date || r.date) <= to)
    .map(r => ({ ...r, e: emp[r.user_id] || {} }))
    .filter(r => ok(r.e.department || 'Unassigned', department) && ok(r.status, status));
  const wb = new ExcelJS.Workbook(); wb.creator = 'Maxvolt One';
  const sub = `Attendance dates ${fmtD(from)} to ${fmtD(to)}  |  ${department && department !== 'all' ? 'Department: ' + department : 'Entire company'}${status && status !== 'all' ? '  |  Status: ' + label(status) : ''}`;
  const ws = common(wb, 'Regularisation requests', sub);
  const who = { byUser: emp };
  table(ws, ['Code', 'Employee', 'Department', 'Attendance date', 'Raised on (IST)', 'Reason category', 'Reason', 'Was (status / in / out)', 'Requested in', 'Requested out',
    'Manager action', 'Manager action on (IST)', 'Manager action by', 'Manager remarks', 'HR action', 'HR action on (IST)', 'HR action by', 'HR remarks',
    'Final status', 'Days to decide', 'Full trail'],
    rows.sort((a, b) => d10(b.attendance_date).localeCompare(d10(a.attendance_date))).map(r => {
      const m = stageTrail(r, 'manager', who), h = stageTrail(r, 'hr', who);
      const raised = r._created_ts || r.created_at;
      const last = ['completed', 'rejected'].includes(r.status) ? (h.at || m.at) : '';
      return [r.e.employee_code || '', r.e.display_name || r.employee_name || '', r.e.department || '', fmtD(r.attendance_date || r.date), fmtIST(raised), label(r.reason_category), r.reason || '',
        `${label(r.existing_status || 'absent')} ${t12(r.existing_check_in)}–${t12(r.existing_check_out)}`.trim(), t12(r.requested_check_in), t12(r.requested_check_out),
        m.action, fmtIST(m.at), m.by, m.comment, h.action, fmtIST(h.at), h.by, h.comment,
        FINAL[r.status] || label(r.status), last ? gapDays(raised, last) - 1 : '', historyText(r)];
    }), [12, 24, 18, 14, 20, 18, 34, 28, 12, 12, 14, 20, 22, 30, 14, 20, 22, 30, 16, 10, 60]);

  const ws2 = common(wb, 'Summary', sub);
  const by = (f) => { const m = {}; for (const r of rows) { const k = f(r); m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  table(ws2, ['Status', 'Requests'], by(r => label(r.status)), [30, 12]);
  section(ws2, 'By department'); table(ws2, ['Department', 'Requests'], by(r => r.e.department || 'Unassigned'), [30, 12]);
  section(ws2, 'By reason'); table(ws2, ['Reason', 'Requests'], by(r => label(r.reason_category) || 'Not stated'), [30, 12]);
  const per = {}; for (const r of rows) { const k = r.user_id; per[k] = per[k] || { n: 0, name: r.e.display_name || '', code: r.e.employee_code || '', dept: r.e.department || '' }; per[k].n++; }
  section(ws2, 'Employees with the most requests'); table(ws2, ['Code', 'Employee', 'Department', 'Requests'], Object.values(per).sort((a, b) => b.n - a.n).slice(0, 25).map(p => [p.code, p.name, p.dept, p.n]), [30, 12, 20, 12]);
  return { buffer: await wb.xlsx.writeBuffer(), filename: `Regularisation_Requests_${from}_to_${to}.xlsx`, counts: { requests: rows.length } };
}

export async function buildWfhWorkbook({ from, to, department }, ExcelJS) {
  const emp = await people();
  const leaves = pj(await all("SELECT id, data, created_at FROM entities WHERE type='Leave'"))
    .filter(l => (l.is_wfh || l.leave_type === 'work_from_home') && d10(l.end_date || l.start_date) >= from && d10(l.start_date) <= to)
    .map(l => ({ ...l, e: emp[l.user_id] || {} })).filter(l => ok(l.e.department || 'Unassigned', department));
  const att = pj(await all("SELECT id, data, created_at FROM entities WHERE type='Attendance'"))
    .filter(a => a.status === 'work_from_home' && d10(a.date) >= from && d10(a.date) <= to)
    .map(a => ({ ...a, e: emp[a.user_id] || {} })).filter(a => ok(a.e.department || 'Unassigned', department));
  const wb = new ExcelJS.Workbook(); wb.creator = 'Maxvolt One';
  const sub = `${fmtD(from)} to ${fmtD(to)}  |  ${department && department !== 'all' ? 'Department: ' + department : 'Entire company'}`;
  const per = {}; for (const a of att) { const k = a.user_id; per[k] = per[k] || { e: a.e, dates: [] }; per[k].dates.push(d10(a.date)); }
  const ws = common(wb, 'WFH summary', sub);
  table(ws, ['Total WFH days', 'Employees', 'Requests'], [[att.length, Object.keys(per).length, leaves.length]], [18, 14, 14]);
  section(ws, 'WFH days by employee');
  table(ws, ['Code', 'Employee', 'Department', 'WFH days', 'Dates'], Object.values(per).sort((a, b) => b.dates.length - a.dates.length).map(p => [p.e.employee_code || '', p.e.display_name || '', p.e.department || '', p.dates.length, p.dates.sort().map(fmtD).join(', ')]), [14, 26, 20, 12, 70]);
  const dm = {}; for (const a of att) { const k = a.e.department || 'Unassigned'; dm[k] = (dm[k] || 0) + 1; }
  section(ws, 'WFH days by department'); table(ws, ['Department', 'WFH days'], Object.entries(dm).sort((a, b) => b[1] - a[1]), [26, 14]);
  const ws2 = common(wb, 'WFH requests', sub);
  table(ws2, ['Code', 'Employee', 'Department', 'From', 'To', 'Days', 'Reason', 'Applied on', 'Status', 'Decided by', 'Decided on'],
    leaves.sort((a, b) => d10(b.start_date).localeCompare(d10(a.start_date))).map(l => [l.e.employee_code || '', l.e.display_name || l.employee_name || '', l.e.department || '', fmtD(l.start_date), fmtD(l.end_date || l.start_date), l.days || l.total_days || gapDays(l.start_date, l.end_date || l.start_date), l.reason || '', fmtD(l.created_at || l._created), label(l.status), l.approved_by_name || l.rejected_by_name || '', fmtD(l.approved_date || l.rejected_at)]),
    [12, 24, 18, 12, 12, 8, 34, 12, 14, 22, 12]);
  const ws3 = common(wb, 'WFH day register', sub);
  table(ws3, ['Date', 'Code', 'Employee', 'Department', 'Check-in', 'Check-out'], att.sort((a, b) => d10(b.date).localeCompare(d10(a.date))).map(a => [fmtD(a.date), a.e.employee_code || '', a.e.display_name || '', a.e.department || '', t12(a.check_in_time), t12(a.check_out_time)]), [12, 12, 26, 20, 12, 12]);
  return { buffer: await wb.xlsx.writeBuffer(), filename: `WFH_Tracking_${from}_to_${to}.xlsx`, counts: { days: att.length, requests: leaves.length } };
}
