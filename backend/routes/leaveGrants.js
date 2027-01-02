// lg_* — when leave will next be credited, and the record of everything credited.
import { one, all } from '../db.js';
import { nextGrants, addDays, GRANT_START_DATE, WORK_RULES, WORK_START } from '../utils/leaveGrantRules.js';
import { offDayLookup } from '../utils/offDays.js';
import { leavePeriod } from '../utils/leavePeriod.js';

const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const parse = (rows) => rows.map((r) => JSON.parse(r.data));

async function load(userId) {
  const only = userId ? ' AND user_id=$1' : '', args = userId ? [userId] : [];
  const employees = parse(await all(`SELECT data FROM entities WHERE type='Employee' AND status='active'${only}`, args)).filter((e) => e.user_id);
  const states = new Map(parse(await all(`SELECT data FROM entities WHERE type='LeaveGrantState'${only}`, args)).map((s) => [s.user_id, s]));
  const byUser = {};
  const att = await all(`SELECT data FROM entities WHERE type='Attendance' AND data::jsonb->>'date'>=$1${userId ? ' AND user_id=$2' : ''}`, userId ? [WORK_START, userId] : [WORK_START]);
  for (const a of parse(att)) ((byUser[a.user_id] ||= {})[a.date] ||= []).push(a);
  return { employees, states, byUser };
}

/** Records kept since the allocation log began, plus the automatic credits made before it (from the grant state). */
async function history(userId, states, policies) {
  const rows = parse(await all(`SELECT data FROM entities WHERE type='LeaveAllocation'${userId ? ' AND user_id=$1' : ''}`, userId ? [userId] : []));
  for (const s of states.values()) {
    for (const l of s.log || []) {
      if (l.recorded || l.date < GRANT_START_DATE) continue;
      rows.push({ user_id: s.user_id, code: l.code, leave_policy_id: policies.find((p) => p.code === l.code)?.id || '', year: Number(String(l.month || l.date).slice(0, 4)), days: l.days, kind: 'grant', reason: l.note ? 'Top-up after a rule change' : 'Automatic credit', by: 'System', date: l.date, at: l.date });
    }
  }
  return rows.sort((a, b) => String(b.at || b.date).localeCompare(String(a.at || a.date)));
}

/** Leave taken and balances for a past (or the current) year or month — HR / admin. */
async function periodView(p, only = null) {
  const year = Number(p.year) || Number(istToday().slice(0, 4)), month = Math.min(12, Math.max(0, Number(p.month) || 0));
  const load1 = async (type, where = '', args = []) => (await all(`SELECT id, user_id, data FROM entities WHERE type='${type}'${where}`, args)).map((r) => { const d = JSON.parse(r.data); return { ...d, id: d.id || r.id, user_id: d.user_id || r.user_id }; })
    .filter((d) => !only || ['LeavePolicy', 'Holiday'].includes(type) || d.user_id === only);   // an employee's own view
  const policies = await load1('LeavePolicy');
  const states = new Map((await load1('LeaveGrantState')).map((s) => [s.user_id, s]));
  return leavePeriod({
    year, month, toDate: !!p.to_date, today: istToday(), policies,
    employees: (await load1('Employee')).filter((e) => e.user_id),
    balances: await load1('LeaveBalance'),
    leaves: await load1('Leave', " AND LEFT(data::jsonb->>'start_date',10) <= $1 AND LEFT(data::jsonb->>'end_date',10) >= $2", [`${year}-12-31`, `${year}-01-01`]),
    credits: await history(only, states, policies),
    ledger: await load1('LeaveHistory'),
    holidays: new Set((await load1('Holiday')).map((h) => String(h.date || '').slice(0, 10))),
  });
}

export async function handleLeaveGrants(name, p, cu, res) {
  if (!cu) return res.status(401).json({ error: 'Sign in first' });
  const role = await one('SELECT role, custom_role FROM users WHERE id=$1', [cu.id]);
  const hr = ['hr', 'admin'].includes(role?.custom_role || role?.role);
  // HR / admin see everyone; anyone else only themselves (p.mine also narrows HR to their own page)
  if (name === 'lg_period') return res.json({ success: true, ...(await periodView(p, !hr || p.mine ? cu.id : null)) });
  const userId = name === 'lg_all' ? null : String(p.user_id || cu.id);
  if (!hr && userId !== cu.id) return res.status(403).json({ error: 'HR or admin access required' });
  if (!['lg_status', 'lg_all'].includes(name)) return res.status(404).json({ error: 'Unknown function' });

  const { employees, states, byUser } = await load(userId);
  const offFor = await offDayLookup();
  const today = istToday();
  const policies = parse(await all("SELECT data FROM entities WHERE type='LeavePolicy'"));
  const next = (e) => nextGrants({ emp: e, byDate: byUser[e.user_id] || {}, isOff: offFor(e), today, state: states.get(e.user_id) }).filter((g) => policies.some((x) => x.code === g.code && x.is_active !== false));
  const rows = await history(userId, states, policies);
  const rules = Object.entries(WORK_RULES).map(([code, r]) => ({ code, every: r.every, cap: r.yearCap }));

  if (name === 'lg_status') return res.json({ success: true, rules, starts_on: WORK_START, next: employees[0] ? next(employees[0]) : [], history: rows.slice(0, 200) });
  const names = new Map(parse(await all("SELECT data FROM entities WHERE type='Employee'")).map((e) => [e.user_id, { name: e.display_name || '', employee_code: e.employee_code || '', department: e.department || '' }]));
  return res.json({
    success: true, rules, starts_on: WORK_START,
    employees: employees.map((e) => ({ user_id: e.user_id, ...names.get(e.user_id), next: next(e) })),
    history: rows.slice(0, 5000).map((r) => ({ ...r, ...names.get(r.user_id) })),
  });
}
