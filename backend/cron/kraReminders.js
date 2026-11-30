// Daily KRA reminders: on the configured number of days before a deadline (by default 7, 3 and the day itself) the person
// who has to act is reminded; the configured number of days after it (default 2) the matter is escalated to the next level
// and HR. Each reminder goes out once. Dates and intervals all come from the cycle configuration.
import * as R from '../utils/kraRules.js';
import { listCycles, directory, cycleRows, notify } from '../utils/kraStore.js';
import { all } from '../db.js';

export async function sendKraReminders(today = R.istToday()) {
  const dir = await directory();
  let sent = 0;
  for (const cycle of (await listCycles()).filter((c) => c.status === 'active')) {
    const c = cycle.config;
    const rows = (await cycleRows(cycle, dir, today)).filter((r) => r.employee_status === 'active');
    const submitted = new Set((await all('SELECT p.assignment_id, p.period_key FROM kra_progress p JOIN kra_assignments a ON a.id=p.assignment_id WHERE a.cycle_id=$1 GROUP BY 1,2', [cycle.id])).map((x) => `${x.assignment_id}|${x.period_key}`));
    const reviewed = new Set((await all("SELECT r.assignment_id, r.period_key FROM kra_reviews r JOIN kra_assignments a ON a.id=r.assignment_id WHERE a.cycle_id=$1 AND r.status='submitted'", [cycle.id])).map((x) => `${x.assignment_id}|${x.period_key}`));
    const ackDates = Object.fromEntries((await all('SELECT id, submitted_at, effective_from FROM kra_assignments WHERE cycle_id=$1', [cycle.id])).map((a) => [a.id, a]));

    const tasks = [];   // { who, due, key, title, message, level: manager id whose own manager hears about an escalation }
    for (const r of rows) {
      const boss = r.assessor_id || r.manager_id;
      const hr = dir.hrIds;
      if (['not_allocated', 'draft', 'returned'].includes(r.stage) && c.allocation_due) tasks.push({ who: boss ? [boss] : hr, level: boss, due: c.allocation_due, key: `alloc:${r.user_id}`, title: 'KRA creation pending', message: `KRAs for ${r.name} (${cycle.name}) are due by ${c.allocation_due}.` });
      if (!r.assignment_id) continue;
      const info = ackDates[r.assignment_id];
      if (r.stage === 'pending_ack' && info?.submitted_at) { const due = R.addDays(info.submitted_at.slice(0, 10), Number(c.ack_days) || 7); tasks.push({ who: [r.user_id], level: boss, due, key: `ack:${r.assignment_id}:${info.submitted_at.slice(0, 10)}`, title: 'KRA acknowledgement pending', message: `${r.name}: please acknowledge your KRAs by ${due}.` }); }
      if (r.stage === 'pending_approval') tasks.push({ who: hr, level: null, due: R.addDays(info.submitted_at.slice(0, 10), Number(c.ack_days) || 7), key: `approve:${r.assignment_id}`, title: 'KRA approval pending', message: `KRAs of ${r.name} await HR approval.` });
      if (!['active', 'self_open', 'manager_pending'].includes(r.stage)) continue;
      const periods = R.periodsFor(cycle, { effective_from: info?.effective_from }, r.joined);
      for (const p of periods) {
        if (p.type === 'monthly' && !submitted.has(`${r.assignment_id}|${p.key}`)) tasks.push({ who: [r.user_id], level: boss, due: p.due, key: `month:${r.assignment_id}:${p.key}`, title: today > p.due ? 'Progress update overdue' : 'Monthly progress update due', message: `${r.name}: the ${p.label} is due on ${p.due}.` });
        if (p.type !== 'monthly' && boss && !reviewed.has(`${r.assignment_id}|${p.key}`)) tasks.push({ who: [boss], level: boss, due: p.due, key: `review:${r.assignment_id}:${p.key}`, title: p.type === 'quarterly' ? 'Quarterly review due' : 'Half-yearly assessment due', message: `${p.label} of ${r.name} is due on ${p.due}.` });
      }
      if (r.stage === 'self_open') {
        sent += await notify([r.user_id], { title: 'Self-assessment started', message: `Your self-assessment for ${cycle.name} is open${c.self_due ? `, due ${c.self_due}` : ''}.`, key: `selfopen:${r.assignment_id}` }, dir);
        if (c.self_due) tasks.push({ who: [r.user_id], level: boss, due: c.self_due, key: `self:${r.assignment_id}`, title: today > c.self_due ? 'Assessment overdue' : 'Self-assessment due', message: `${r.name}: the self-assessment is due on ${c.self_due}.` });
      }
      if (r.stage === 'manager_pending' && c.manager_due) tasks.push({ who: boss ? [boss] : hr, level: boss, due: c.manager_due, key: `mgrdue:${r.assignment_id}`, title: today > c.manager_due ? 'Assessment overdue' : 'Manager assessment pending', message: `The assessment of ${r.name} is due on ${c.manager_due}.` });
    }
    for (const r of rows.filter((x) => x.stage === 'moderation' && c.moderation_due)) tasks.push({ who: dir.hrIds, level: null, due: c.moderation_due, key: `mod:${r.assignment_id}`, title: 'HR moderation pending', message: `${r.name}'s assessment awaits moderation (due ${c.moderation_due}).` });

    for (const t of tasks) {
      const hit = R.reminderFor(t.due, today, c);
      if (!hit) continue;
      if (hit.kind === 'remind') sent += await notify(t.who, { title: t.title, message: t.message, key: `${t.key}:d${hit.days}` }, dir);
      else {
        // the next level up from the person responsible, and HR
        const up = t.level ? dir.byUser[t.level]?.manager_id : '';
        sent += await notify([...(up ? [up] : []), ...dir.hrIds], { title: `Overdue: ${t.title}`, message: `${t.message} It is ${-hit.days} day(s) overdue.`, key: `${t.key}:esc` }, dir);
        sent += await notify(t.who, { title: `Overdue: ${t.title}`, message: t.message, key: `${t.key}:overdue` }, dir);
      }
    }
  }
  return { sent };
}
