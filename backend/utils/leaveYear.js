// Year end: every leave balance except casual leave (and the monthly Roaster holiday, which lapses by its own rule) moves
// into the new year. Casual leave stays on the old year, so it can only be used for dates in that year.
// Safe to run again and again: a row is moved once (closed_on) and a casual lapse is noted once.
import { v4 as uuidv4 } from 'uuid';
import { all, withTransaction } from '../db.js';
import { withCredited } from './leaveBalance.js';
import { recordAllocation } from './leaveAllocation.js';

export const FIRST_NEW_YEAR = 2027;
export const NOT_CARRIED = new Set(['CL', 'ROASTER']);
const num = (v) => Number(v) || 0;
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

export async function rollLeaveYear(toYear = Number(istToday().slice(0, 4))) {
  const out = { year: toYear, carried: 0, days: 0, lapsed: 0, errors: 0 };
  if (toYear < FIRST_NEW_YEAR) return out;
  const policies = new Map((await all("SELECT id,data FROM entities WHERE type='LeavePolicy'")).map((r) => { const d = JSON.parse(r.data); return [d.id || r.id, { ...d, id: d.id || r.id }]; }));
  const rows = await all("SELECT id,user_id,data FROM entities WHERE type='LeaveBalance' AND (data::jsonb->>'year')::int=$1", [toYear - 1]);
  for (const row of rows) {
    const first = JSON.parse(row.data), userId = first.user_id || row.user_id;
    const policy = policies.get(first.leave_policy_id);
    if (!policy || policy.code === 'ROASTER' || first.closed_on || first.lapse_noted) continue;
    try {
      await withTransaction(async (client) => {
        // the same lock as applying for leave, so nothing is reserved while the row moves
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`Leave:${userId}`]);
        const old = JSON.parse((await client.query('SELECT data FROM entities WHERE id=$1', [row.id])).rows[0].data);
        if (old.closed_on || old.lapse_noted) return;
        const save = (id, d) => client.query('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify(d), id]);
        const available = num(old.available), pending = num(old.pending_approval);
        if (NOT_CARRIED.has(policy.code)) {
          await save(row.id, { ...old, lapse_noted: istToday() });
          if (available > 0) {
            await recordAllocation({ user_id: userId, policy, year: toYear - 1, days: -available, kind: 'lapse', reason: `Not carried forward. Usable only for leave dated in ${toYear - 1}.`, balance_after: available }, client);
            out.lapsed++;
          }
          return;
        }
        const mine = (await client.query("SELECT id,data FROM entities WHERE type='LeaveBalance' AND user_id=$1", [userId])).rows.map((r) => ({ id: r.id, d: JSON.parse(r.data) }));
        const next = mine.find((x) => x.d.leave_policy_id === old.leave_policy_id && Number(x.d.year) === toYear);
        const id = next?.id || uuidv4();
        const base = next?.d || { id, user_id: userId, leave_policy_id: old.leave_policy_id, year: toYear, used: 0, pending_approval: 0, available: 0, accrued_this_year: 0, carried_forward: 0 };
        const moved = withCredited({ ...base, available: num(base.available) + available, pending_approval: num(base.pending_approval) + pending, carried_forward: num(base.carried_forward) + available });
        if (next) await save(id, moved);
        else await client.query("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'LeaveBalance',$2,'active',$3)", [id, userId, JSON.stringify(moved)]);
        await save(row.id, withCredited({ ...old, available: 0, pending_approval: 0, carried_out: available, pending_moved: pending, closed_on: istToday() }));
        await recordAllocation({ user_id: userId, policy, year: toYear, days: available, kind: 'carry_forward', reason: `Carried forward from ${toYear - 1}`, balance_after: moved.available }, client);
        out.carried++; out.days += available;
      });
    } catch (e) { out.errors++; console.warn('[leave-year] could not move', row.id, e.message); }
  }
  if (out.carried || out.lapsed || out.errors) console.log('[leave-year]', JSON.stringify(out));
  return out;
}
