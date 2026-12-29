// The reminder sent to the Reporting Manager exactly 15 days before an employee's confirmation due date, with every HR
// mailbox in CC. Runs daily (see server.js). One reminder per employee per due date.
import { one, all, run } from '../db.js';
import { reminderDue, pendingStage, onProbation } from '../utils/confirmationRules.js';
import { mails, deliver } from '../utils/confirmationMail.js';

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
const istToday = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

export async function sendConfirmationDueReminders({ today = istToday(), send = deliver } = {}) {
  const employees = (await all("SELECT user_id, data FROM entities WHERE type='Employee' AND status='active'")).map((r) => { const d = parse(r.data); return { ...d, user_id: d.user_id || r.user_id }; }).filter((e) => e.user_id);
  const cases = (await all("SELECT data FROM entities WHERE type='ConfirmationCase'")).map((r) => parse(r.data)).filter((c) => c.status !== 'cancelled');
  const users = Object.fromEntries((await all('SELECT id, full_name, email, disabled_at FROM users')).map((u) => [u.id, u]));
  let checked = 0, sent = 0, failed = 0;
  const forHr = [];
  for (const e of employees) {
    const c = cases.filter((x) => x.user_id === e.user_id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    const due = reminderDue(e, c, today);
    if (!due) continue;
    checked++;
    // The id is fixed by employee and due date, so two runs (or two servers) can never both send it.
    const id = `cfr15-${e.user_id}-${due.due}`;
    const claim = await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'ConfirmationReminderLog',$2,'sending',$3) ON CONFLICT (id) DO NOTHING", [id, e.user_id, JSON.stringify({ id, user_id: e.user_id, kind: 'due_15', probation_end_date: due.due, at: new Date().toISOString() })]);
    const claimed = claim?.rowCount ?? claim?.changes;
    if (claimed === 0) continue;
    const manager = users[e.reporting_manager_id];
    const result = await send(manager && !manager.disabled_at ? manager.email : '', mails.reminder({
      name: e.display_name || users[e.user_id]?.full_name || '', code: e.employee_code || '', department: e.department || '', designation: e.designation || '',
      joined: e.date_of_joining, due: due.due, daysLeft: due.days_left, managerName: manager?.full_name || '', started: c?.status === 'pending_manager',
    }), undefined, { hrCopy: false });
    if (result.status !== 'sent') {
      failed++;
      await run("DELETE FROM entities WHERE type='ConfirmationReminderLog' AND id=$1", [id]);   // tried again by the next run in the catch-up window
      continue;
    }
    sent++;
    if (manager && !manager.disabled_at) forHr.push({ name: e.display_name || users[e.user_id]?.full_name || '', note: `Due on ${due.due}; reminder sent to ${manager.full_name || 'the reporting manager'}${c ? '' : ' (HR has not started the request yet)'}` });
    await run("UPDATE entities SET status='sent', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ id, user_id: e.user_id, kind: 'due_15', probation_end_date: due.due, ...result }), id]);
    if (c) {
      const row = await one("SELECT data FROM entities WHERE type='ConfirmationCase' AND id=$1", [c.id]);
      if (row) {
        const d = parse(row.data);
        d.history = [...(d.history || []), { at: result.at, actor_id: null, actor_name: 'System', action: 'email_sent', detail: `15-day reminder to ${result.to.join(', ')}${result.cc.length ? ` (CC ${result.cc.join(', ')})` : ''}` }];
        await run('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify(d), c.id]);
      }
    }
    if (manager) {
      try { await run('INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6)', [`${id}-n`, manager.id, 'Confirmation due in 15 days', `${e.display_name || 'A team member'} is due for confirmation on ${due.due}.`, 'warning', '/ConfirmationManagement']); } catch { /* already notified */ }
    }
  }
  if (forHr.length) await send('', mails.hr_list({ items: forHr }));
  return { checked, sent, failed };
}

// ── Requests waiting for the reporting manager ──
// From day 3 after HR started the request the manager is e-mailed every day (HR in CC); on day 5 the Head of Department is told that
// the manager did not respond. A request is nudged once per day and escalated once per round: the log ids below are fixed, so two runs
// or two servers can never both send the same mail.
const notifyUser = (id, userId, title, message) => run('INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING', [id, userId, title, message, 'warning', '/ConfirmationManagement']).catch(() => {});

async function claimLog(id, userId, data) {
  const claim = await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'ConfirmationReminderLog',$2,'sending',$3) ON CONFLICT (id) DO NOTHING", [id, userId, JSON.stringify({ id, user_id: userId, ...data })]);
  return (claim?.rowCount ?? claim?.changes) !== 0;
}
async function noteOnCase(caseId, action, detail) {
  const row = await one("SELECT data FROM entities WHERE type='ConfirmationCase' AND id=$1", [caseId]);
  if (!row) return;
  const d = parse(row.data);
  d.history = [...(d.history || []), { at: new Date().toISOString(), actor_id: null, actor_name: 'System', action, detail }];
  await run('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify(d), caseId]);
}

export async function sendPendingDecisionNudges({ today = istToday(), send = deliver } = {}) {
  const cases = (await all("SELECT data FROM entities WHERE type='ConfirmationCase'")).map((r) => parse(r.data)).filter((c) => c.status === 'pending_manager');
  if (!cases.length) return { reminders: 0, escalations: 0 };
  const users = Object.fromEntries((await all('SELECT id, full_name, email, former_email, disabled_at FROM users')).map((u) => [u.id, u]));
  const emps = Object.fromEntries((await all("SELECT user_id, data FROM entities WHERE type='Employee'")).map((r) => { const d = parse(r.data); return [d.user_id || r.user_id, d]; }));
  const depts = (await all("SELECT data FROM entities WHERE type='Department'")).map((r) => parse(r.data));
  const emailOf = (u) => (u && !u.disabled_at ? (u.former_email || u.email || '') : '');
  let reminders = 0, escalations = 0;
  const forHr = [];
  for (const c of cases) {
    const e = emps[c.user_id];
    const stage = pendingStage(c, today);
    if (!e || !stage || !onProbation(e)) continue;
    const manager = users[c.manager_id];
    const info = { name: e.display_name || c.employee_name || '', code: e.employee_code || '', department: e.department || '', designation: e.designation || '', joined: e.date_of_joining, due: c.due_date, managerName: manager?.full_name || c.manager_name || '', since: c.initiated_at, days: stage.days };

    if (stage.remind && emailOf(manager)) {
      const id = `cfn-${c.id}-${c.round}-${today}`;
      if (await claimLog(id, c.user_id, { kind: 'pending_reminder', case_id: c.id, day: today })) {
        const r = await send(emailOf(manager), mails.pending_reminder(info), undefined, { hrCopy: false });
        if (r.status !== 'sent') await run("DELETE FROM entities WHERE type='ConfirmationReminderLog' AND id=$1", [id]);
        else {
          reminders++;
          forHr.push({ name: info.name, note: `Waiting ${stage.days} days for ${info.managerName || 'the reporting manager'}` });
          await run("UPDATE entities SET status='sent', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ id, user_id: c.user_id, kind: 'pending_reminder', case_id: c.id, day: today, ...r }), id]);
          await noteOnCase(c.id, 'email_sent', `Reminder (day ${stage.days}) to ${r.to.join(', ')}${r.cc?.length ? ` (CC ${r.cc.join(', ')})` : ''}`);
          await notifyUser(`${id}-n`, manager.id, 'Confirmation decision pending', `${info.name}'s confirmation has been waiting for your decision for ${stage.days} days.`);
        }
      }
    }

    if (stage.escalate) {
      const id = `cfe-${c.id}-${c.round}`;
      if (!(await claimLog(id, c.user_id, { kind: 'escalation', case_id: c.id, day: today }))) continue;
      const dept = depts.find((d) => String(d.name || '').trim().toLowerCase() === String(e.department || '').trim().toLowerCase());
      let hod = dept?.head_user_id ? users[dept.head_user_id] : null;
      if (hod && (hod.disabled_at || hod.id === c.manager_id || hod.id === c.user_id)) hod = null;   // nobody above the manager to tell
      const r = await send(hod ? emailOf(hod) : '', mails.escalation({ ...info, hodName: hod?.full_name || '', noHod: !hod }));
      if (r.status !== 'sent') { await run("DELETE FROM entities WHERE type='ConfirmationReminderLog' AND id=$1", [id]); continue; }
      escalations++;
      await run("UPDATE entities SET status='sent', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ id, user_id: c.user_id, kind: 'escalation', case_id: c.id, day: today, hod_id: hod?.id || null, ...r }), id]);
      await noteOnCase(c.id, 'escalated', hod ? `No decision from ${info.managerName} after ${stage.days} days; escalated to ${hod.full_name} (Head of Department)` : `No decision from ${info.managerName} after ${stage.days} days; no Head of Department is set, so HR was told`);
      if (hod) await notifyUser(`${id}-n`, hod.id, 'Confirmation decision overdue', `${info.managerName} has not decided ${info.name}'s confirmation after ${stage.days} days.`);
    }
  }
  if (forHr.length) await send('', mails.hr_list({ items: forHr }));
  if (reminders || escalations) console.log(`[confirmation-nudges] ${reminders} reminder(s), ${escalations} escalation(s)`);
  return { reminders, escalations };
}
