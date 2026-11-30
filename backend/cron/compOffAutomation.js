// Nightly: tell people who worked a weekly off or holiday in the last few days that they can claim comp off, and record
// in the audit log that the eligibility arose. Each date is announced once.
import { v4 as uuidv4 } from 'uuid';
import { all, run } from '../db.js';
import { eligibleDays, compOffAudit, istToday } from '../utils/compOffData.js';
import { addDays } from '../utils/lopRules.js';

const LOOK_BACK_DAYS = 3;

export async function announceCompOffEligibility(today = istToday()) {
  const from = addDays(today, -LOOK_BACK_DAYS);
  const worked = await all(
    "SELECT DISTINCT COALESCE(user_id, data::jsonb->>'user_id') AS uid FROM entities WHERE type='Attendance' AND data::jsonb->>'date' >= $1 AND data::jsonb->>'date' < $2 AND data::jsonb->>'check_out_time' IS NOT NULL",
    [from, today]
  );
  const active = new Set((await all("SELECT user_id FROM entities WHERE type='Employee' AND status='active'")).map((r) => r.user_id));
  let announced = 0;
  for (const { uid } of worked) {
    if (!uid || !active.has(uid)) continue;
    const days = (await eligibleDays(uid, today)).filter((d) => d.date >= from);
    if (!days.length) continue;
    const seen = new Set((await all("SELECT data::jsonb->>'work_date' AS d FROM entities WHERE type='CompOffAudit' AND user_id=$1 AND data::jsonb->>'action'='eligible'", [uid])).map((r) => r.d));
    const fresh = days.filter((d) => !seen.has(d.date));
    for (const d of fresh) await compOffAudit({ userId: uid, claim: { work_date: d.date, days: d.entitlement }, action: 'eligible', detail: `Worked ${d.minutes} minutes on ${d.name}` });
    if (!fresh.length) continue;
    const total = fresh.reduce((a, d) => a + d.entitlement, 0);
    await run('INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6)', [uuidv4(), uid, 'You can claim Comp Off',
      `You worked on a non-working day! You are eligible to claim Comp Off for ${fresh.map((d) => d.date.split('-').reverse().join('-')).join(', ')} (${total} day${total === 1 ? '' : 's'}). Apply now.`, 'info', '/CompOff']);
    try { const { sendPushToUser } = await import('../utils/push.js'); sendPushToUser(uid, { title: 'You can claim Comp Off', message: 'You worked on a non-working day. Apply now.', type: 'info', link: '/CompOff' }); } catch { /* push is optional */ }
    announced += fresh.length;
  }
  return { announced };
}
