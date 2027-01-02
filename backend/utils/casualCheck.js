// The 3-day casual leave limit against the database (the rule itself is in casualLimit.js).
import { all } from '../db.js';
import { offDayLookup } from './offDays.js';
import { breaksCasualRun, CL_RUN_MESSAGE } from './casualLimit.js';

/** The message to show if this request is not allowed, otherwise ''. Pass `client` to read inside a transaction. */
export async function casualRunError(data, client, selfId) {
  if (!data.user_id || !data.leave_policy_id || !data.start_date) return '';
  const q = async (sql, params) => (client ? (await client.query(sql, params)).rows : await all(sql, params));
  const pol = await q("SELECT data FROM entities WHERE type='LeavePolicy' AND id=$1", [data.leave_policy_id]);
  if (!pol.length || JSON.parse(pol[0].data).code !== 'CL') return '';
  const existing = (await q("SELECT id, data FROM entities WHERE type='Leave' AND user_id=$1 AND data::jsonb->>'leave_policy_id'=$2", [data.user_id, data.leave_policy_id]))
    .filter((r) => r.id !== selfId && r.id !== data.id).map((r) => JSON.parse(r.data));
  const emp = await q("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [data.user_id]);
  const offFor = await offDayLookup((sql) => q(sql));   // same connection as the transaction
  return breaksCasualRun({ leave: data, existing, isOff: offFor(emp.length ? JSON.parse(emp[0].data) : {}) }) ? CL_RUN_MESSAGE : '';
}
