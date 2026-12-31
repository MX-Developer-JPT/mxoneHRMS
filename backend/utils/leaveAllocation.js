// The record of every day of leave given, carried forward, lapsed or changed by HR.
import { v4 as uuidv4 } from 'uuid';
import { run } from '../db.js';

const istDate = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

/** kind: grant | carry_forward | lapse | manual | import. Never stops the operation it records. */
export async function recordAllocation({ user_id, policy, policy_id, code, year, days, kind, reason = '', by = 'System', balance_after = null }, client = null) {
  if (!user_id || !Number(days)) return;
  const id = uuidv4();
  const d = { id, user_id, leave_policy_id: policy?.id || policy_id || '', code: policy?.code || code || '', year: Number(year), days: Math.round(Number(days) * 100) / 100, kind, reason, by, date: istDate(), at: new Date().toISOString(), balance_after };
  const sql = "INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'LeaveAllocation',$2,'active',$3)";
  try {
    if (client) await client.query(sql, [id, user_id, JSON.stringify(d)]);
    else await run(sql, [id, user_id, JSON.stringify(d)]);
  } catch (e) {
    if (client) throw e;
    console.warn('[leave-allocation] not recorded:', e.message);
  }
}
