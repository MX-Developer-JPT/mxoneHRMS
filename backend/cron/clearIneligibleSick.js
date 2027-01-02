// One-time (asked for on 2027-01-02): sick leave balances of people below Manager are set to zero. The old figure stays on
// each row (cleared_available) and every removal is written to the leave allocation record, so it can be put back.
import { withTransaction } from '../db.js';
import { sickLeaveEligible } from '../utils/leaveGrantRules.js';
import { recordAllocation } from '../utils/leaveAllocation.js';
import { withCredited } from '../utils/leaveBalance.js';

const MARKER = 'migration-clear-ineligible-sick-leave';
const istDate = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

export async function clearIneligibleSickLeave() {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [MARKER]);
    if ((await client.query('SELECT 1 FROM entities WHERE id=$1', [MARKER])).rows.length) return null;
    const load = async (type) => (await client.query(`SELECT id, user_id, data FROM entities WHERE type='${type}'`)).rows.map((r) => ({ rowId: r.id, userId: r.user_id, d: JSON.parse(r.data) }));
    const sick = new Map((await load('LeavePolicy')).filter((p) => p.d.code === 'SL').map((p) => [p.d.id || p.rowId, { ...p.d, id: p.d.id || p.rowId }]));
    // someone with neither a job title nor a tier on record is left alone: we cannot tell what they are
    const employees = new Map((await load('Employee')).filter((e) => e.d.user_id && (e.d.designation || e.d.designation_tier || e.d.employment_type === 'intern')).map((e) => [e.d.user_id, e.d]));
    const out = { balances: 0, days: 0, people: new Set() };
    for (const row of await load('LeaveBalance')) {
      const userId = row.d.user_id || row.userId, policy = sick.get(row.d.leave_policy_id), emp = employees.get(userId);
      const available = Number(row.d.available) || 0;
      if (!policy || !emp || available <= 0 || sickLeaveEligible(emp)) continue;
      // LeaveBalance ids are locked per person, the same way as applying for leave
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`Leave:${userId}`]);
      const d = withCredited({ ...row.d, available: 0, cleared_available: available, cleared_on: istDate() });
      await client.query('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify(d), row.rowId]);
      await recordAllocation({ user_id: userId, policy, year: d.year, days: -available, kind: 'manual', reason: 'Set to zero: sick leave is for Manager and above only', by: 'HR', balance_after: 0 }, client);
      out.balances++; out.days += available; out.people.add(userId);
    }
    const summary = { balances: out.balances, people: out.people.size, days: Math.round(out.days * 100) / 100 };
    await client.query("INSERT INTO entities(id,type,status,data) VALUES($1,'SystemMigration','done',$2)", [MARKER, JSON.stringify({ id: MARKER, ran_on: istDate(), ...summary })]);
    return summary;
  });
}
