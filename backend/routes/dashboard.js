// Dashboard and alert figures (db_* functions): the signed-in person's own attendance, potential LOP, comp off, leave
// balances and open requests; what is waiting for their approval; and the gate desk's counts. Read only.
import { one, all } from '../db.js';
import { viewer, pendingForViewer, balanceFor } from './compOff.js';
import { istToday, lopFor, eligibleDays, attendanceByDate, loadEmployee, compOffPolicy } from '../utils/compOffData.js';
import { withCredited } from '../utils/leaveBalance.js';
import { permissions } from '../utils/gatePassRules.js';

const parse = (rows) => rows.map((r) => ({ ...JSON.parse(r.data), ...(r.id ? { id: r.id } : {}) }));
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const pendingOf = async (type, statuses) => parse(await all(`SELECT id,data FROM entities WHERE type=$1 AND data::jsonb->>'status' = ANY($2)`, [type, statuses]));

/** What is waiting for this person's decision, one line per module that has anything. */
async function approvalQueue(v, role) {
  const manager = (uid) => v.byUser[uid]?.reporting_manager_id === v.id;
  const mine = (uid) => (role === 'management' ? v.inChain(uid) : manager(uid));
  const orgWide = v.isHr;
  const owner = (r) => r.user_id || r.employee_user_id;
  const others = (rows) => rows.filter((r) => owner(r) && owner(r) !== v.id);

  const [leaves, regs, claims, expenses, passes] = await Promise.all([
    pendingOf('Leave', ['pending']), pendingOf('AttendanceRegularisation', ['pending', 'manager_approved']), pendingForViewer(v),
    pendingOf('Reimbursement', ['pending', 'manager_approved']), pendingOf('GatePass', ['pending_approval']),
  ]);
  const count = (rows, test) => others(rows).filter((r) => test(owner(r), r)).length;
  const finalStage = orgWide || role === 'management';
  return [
    // first level waits for the reporting manager (HR only when there is none); after that it is HR's / management's
    { key: 'leave', label: 'Leave requests', page: 'LeaveManagement', count: count(leaves, (u, l) => ((Number(l.current_approval_level) || 1) <= 1
      ? v.inChain(u) || (orgWide && !v.byUser[u]?.reporting_manager_id)
      : orgWide || (role === 'management' && v.inChain(u)))) },
    { key: 'regularisation', label: 'Regularisations', page: 'RegularisationApproval', count: count(regs, (u, r) => (r.status === 'pending' ? orgWide || mine(u) : finalStage && (orgWide || mine(u)))) },
    { key: 'comp_off', label: 'Comp off dates', page: 'CompOff?tab=approvals', count: claims.reduce((a, g) => a + g.items.length, 0) },
    { key: 'gate_pass', label: 'Gate passes', page: 'GatePassApproval', count: count(passes, (u) => orgWide || manager(u)) },
    { key: 'expense', label: 'Expense claims', page: 'Approvals', count: count(expenses, (u, r) => (r.status === 'pending' ? orgWide || mine(u) : finalStage)) },
  ].filter((a) => a.count > 0);
}

async function gateDesk(userId, today) {
  const row = await one("SELECT data FROM entities WHERE type='GateAdminLocation' AND user_id=$1", [userId]);
  const assigned = row ? JSON.parse(row.data).locations ?? null : null;
  const passes = parse(await all("SELECT id,data FROM entities WHERE type='GatePass' AND data::jsonb->>'status' IN ('approved','departed')"));
  const can = passes.map((p) => permissions(p, { id: userId, role: 'gate_admin', assigned, manages: false }));
  const visitors = parse(await all("SELECT id,data FROM entities WHERE type='Visitor' AND data::jsonb->>'status' IN ('approved','checked_in')"))
    .filter((x) => !assigned || assigned.includes(x.location_name));
  return {
    to_exit: can.filter((c) => c.gate_out).length,
    to_return: can.filter((c) => c.gate_in || c.arrive).length,
    visitors_inside: visitors.filter((x) => x.status === 'checked_in').length,
    visitors_expected: visitors.filter((x) => x.status === 'approved' && String(x.expected_arrival || '').slice(0, 10) === today).length,
    locations: assigned,
  };
}

async function summary(v, cu) {
  const u = await one('SELECT role, custom_role FROM users WHERE id=$1', [cu.id]) || {};
  const role = u.custom_role || u.role || 'employee';
  const today = istToday();
  const month = today.slice(0, 7);
  const emp = await loadEmployee(cu.id);
  const isEmployee = !!emp.user_id;

  const part = async (fn, fallback) => { try { return await fn(); } catch (e) { console.error('[dashboard]', e.message); return fallback; } };
  const [lop, eligible, todayRec, balances, compOff, approvals, requests, notifications] = await Promise.all([
    isEmployee ? part(() => lopFor(cu.id, month, today), null) : null,
    isEmployee ? part(() => eligibleDays(cu.id, today), []) : [],
    part(async () => (await attendanceByDate(cu.id, today, today))[today] || null, null),
    part(async () => {
      const policies = parse(await all("SELECT id,data FROM entities WHERE type='LeavePolicy' AND is_active=1"));
      const co = await compOffPolicy();
      return parse(await all("SELECT id,data FROM entities WHERE type='LeaveBalance' AND user_id=$1", [cu.id])).map(withCredited)
        .filter((b) => Number(b.year) === Number(today.slice(0, 4)))
        .map((b) => { const p = policies.find((x) => x.id === b.leave_policy_id); return p ? { policy_id: p.id, code: p.code || '', name: p.name, comp_off: p.id === co?.rowId || p.id === co?.id, available: Number(b.available) || 0, total: Number(b.total_allocated) || 0, pending: Number(b.pending_approval) || 0 } : null; })
        .filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
    }, []),
    isEmployee ? part(() => balanceFor(cu.id), null) : null,
    part(() => approvalQueue(v, role), []),
    part(async () => {
      const mine = async (type, statuses) => (await all(`SELECT 1 FROM entities WHERE type=$1 AND (user_id=$2 OR data::jsonb->>'user_id'=$2 OR data::jsonb->>'employee_user_id'=$2) AND data::jsonb->>'status' = ANY($3)`, [type, cu.id, statuses])).length;
      const [leave, regularisation, comp_off, gate_pass, expense, ticket] = await Promise.all([
        mine('Leave', ['pending']), mine('AttendanceRegularisation', ['pending', 'manager_approved']), mine('CompOff', ['pending']),
        mine('GatePass', ['pending_approval']), mine('Reimbursement', ['pending', 'manager_approved']), mine('Ticket', ['open', 'in_progress', 'escalated']),
      ]);
      return [
        { key: 'leave', label: 'Leave', page: 'Leave', count: leave }, { key: 'regularisation', label: 'Regularisation', page: 'AttendanceRegularisation', count: regularisation },
        { key: 'comp_off', label: 'Comp off', page: 'CompOff?tab=history', count: comp_off }, { key: 'gate_pass', label: 'Gate pass', page: 'GatePassRequest', count: gate_pass },
        { key: 'expense', label: 'Expense', page: 'Reimbursements', count: expense }, { key: 'ticket', label: 'Helpdesk ticket', page: 'Helpdesk', count: ticket },
      ].filter((r) => r.count > 0);
    }, []),
    part(async () => {
      const unread = await one('SELECT COUNT(*)::int AS n FROM notifications WHERE user_id=$1 AND COALESCE(is_read,0)=0', [cu.id]);
      const latest = await all('SELECT id, title, message, link, created_at, is_read FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 5', [cu.id]);
      return { unread: Number(unread?.n) || 0, latest };
    }, { unread: 0, latest: [] }),
  ]);

  return {
    success: true, role, today, month, is_employee: isEmployee,
    attendance: {
      today: todayRec ? { status: todayRec.status || '', check_in: todayRec.check_in_time || null, check_out: todayRec.is_in_progress ? null : todayRec.check_out_time || null, in_progress: !!todayRec.is_in_progress, hours: Number(todayRec.working_hours) || 0 } : null,
    },
    lop: lop ? { month, totals: lop.totals } : null,
    comp_off: compOff ? { eligible_dates: eligible.map((d) => d.date), eligible_days: eligible.reduce((a, d) => a + d.entitlement, 0), available: compOff.available, full: compOff.full, half: compOff.half } : null,
    balances, approvals, requests, notifications,
    gate: role === 'gate_admin' ? await part(() => gateDesk(cu.id, today), null) : null,
  };
}

export async function handleDashboard(name, p, cu, res) {
  if (!cu) return res.status(401).json({ error: 'Unauthorized' });
  const v = await viewer(cu);
  if (name === 'db_summary') return res.json(await summary(v, cu));
  if (name === 'db_lop') {
    const userId = p.user_id || cu.id;
    if (!v.canSee(userId)) return res.status(403).json({ error: 'Not your team member' });
    const month = MONTH.test(p.month || '') ? p.month : istToday().slice(0, 7);
    return res.json({ success: true, ...(await lopFor(userId, month)) });
  }
  return res.status(400).json({ error: `Unknown function ${name}` });
}
