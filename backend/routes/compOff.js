// Compensatory Off (co_* functions, plus the older requestCompOff / decideCompOff / getCompOffData / listCompOffs /
// cancelCompOff names still used by installed apps). One CompOff record per worked date; dates submitted together share an
// application_id. Entitlement always comes from the server's reading of attendance. An approved date is credited to the
// "Compensatory Off" leave balance, which the ordinary leave screen then spends.
import { v4 as uuidv4 } from 'uuid';
import { one, all, run, withTransaction } from '../db.js';
import { dayState, workedAttendance, nonWorkingDay, groupApplications, splitBalance, LIVE } from '../utils/compOffRules.js';
import { istToday, loadEmployee, loadCalendar, attendanceByDate, claimsFor, compOffConfig, compOffPolicy, compOffMonth, eligibleDays, compOffAudit, POLICY_NAME } from '../utils/compOffData.js';
import { withCredited, openYear } from '../utils/leaveBalance.js';
import { recordAllocation } from '../utils/leaveAllocation.js';

const HR = ['hr', 'admin'];
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DATES = 62;
const fail = (res, error, code = 200) => res.status(code).json({ success: false, error });
const parse = (rows) => rows.map((r) => ({ ...JSON.parse(r.data), ...(r.id ? { id: r.id } : {}) }));
const nice = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

async function notify(userId, title, message, type = 'info', link = '/CompOff') {
  if (!userId) return;
  try {
    await run('INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6)', [uuidv4(), userId, title, message, type, link]);
    const { sendPushToUser } = await import('../utils/push.js');
    sendPushToUser(userId, { title, message, type, link });
  } catch (e) { console.error('[compoff] notify:', e.message); }
}

/** Who the signed-in person is, and who they may act for. Roles are read live, never from the token. */
export async function viewer(cu) {
  const u = await one('SELECT role, custom_role, full_name, email FROM users WHERE id=$1', [cu.id]) || {};
  const roles = [u.role, u.custom_role].filter(Boolean);
  const employees = parse(await all("SELECT data FROM entities WHERE type='Employee'"));
  const byUser = Object.fromEntries(employees.filter((e) => e.user_id).map((e) => [e.user_id, e]));
  const inChain = (userId) => {
    const seen = new Set();
    let cur = byUser[userId];
    while (cur?.reporting_manager_id && !seen.has(cur.reporting_manager_id)) {
      if (cur.reporting_manager_id === cu.id) return true;
      seen.add(cur.reporting_manager_id);
      cur = byUser[cur.reporting_manager_id];
    }
    return false;
  };
  const isHr = roles.some((r) => HR.includes(r));
  const wfRow = await one("SELECT data FROM entities WHERE type='ApprovalWorkflow' AND data::jsonb->>'module'='comp_off'");
  const wf = wfRow ? JSON.parse(wfRow.data) : null;
  const steps = wf?.is_active && Array.isArray(wf.steps) && wf.steps.length ? wf.steps : null;
  const isAdmin = roles.includes('admin');
  const canDecide = (claim) => {
    if (claim.user_id === cu.id) return false;                       // nobody decides their own claim
    if (!steps) return isHr || inChain(claim.user_id);
    const step = steps[claim.approval_level || 0];
    if (!step) return isHr;                                          // the workflow was shortened mid-way
    return isAdmin || (step.approver_type === 'reporting_manager' && inChain(claim.user_id)) || (step.approver_type === 'hr' && isHr)
      || (step.approver_type === 'specific_user' && step.specific_user_id === cu.id);
  };
  const name = byUser[cu.id]?.display_name || u.full_name || u.email || '';
  return { id: cu.id, name, isHr, isAdmin, byUser, inChain, canSee: (userId) => userId === cu.id || isHr || inChain(userId), canDecide, steps };
}

const nameOf = async (v, userId) => v.byUser[userId]?.display_name || (await one('SELECT full_name FROM users WHERE id=$1', [userId]))?.full_name || '';

export async function balanceFor(userId) {
  const policy = await compOffPolicy();
  const year = Number(istToday().slice(0, 4));
  const empty = { available: 0, pending: 0, used: 0, credited: 0, full: 0, half: 0, year, policy_id: policy?.id || '', utilisation: [] };
  if (!policy) return empty;
  const ids = [policy.id, policy.rowId];
  const bal = parse(await all("SELECT data FROM entities WHERE type='LeaveBalance' AND user_id=$1", [userId])).map(withCredited)
    .find((b) => ids.includes(b.leave_policy_id) && Number(b.year) === year);
  const leaves = parse(await all("SELECT id,data FROM entities WHERE type='Leave' AND (user_id=$1 OR data::jsonb->>'user_id'=$1)", [userId]))
    .filter((l) => ids.includes(l.leave_policy_id) && String(l.start_date || '').slice(0, 4) === String(year) && ['approved', 'pending', 'manager_approved'].includes(l.status));
  const claims = (await claimsFor(userId)).filter((c) => String(c.decided_at || '').slice(0, 4) === String(year));
  const available = Number(bal?.available) || 0;
  return {
    ...empty, available, pending: Number(bal?.pending_approval) || 0, used: Number(bal?.used) || 0, credited: Number(bal?.total_allocated) || 0,
    ...splitBalance({ claims, leaves, available }),
    utilisation: leaves.sort((a, b) => String(b.start_date).localeCompare(String(a.start_date))).map((l) => ({ id: l.id, start_date: l.start_date, end_date: l.end_date, days: l.total_days, half_day: !!l.half_day, status: l.status })),
  };
}

/** The Compensatory Off leave type, created (or repaired) so the leave screen can offer it. */
async function ensurePolicy() {
  const found = await compOffPolicy();
  if (found) {
    if (!found.is_active || found.is_active === '0') {
      const { rowId, is_active, ...data } = found;
      await run("UPDATE entities SET is_active=1, data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...data, is_active: true }), rowId]);
    }
    return found.id || found.rowId;
  }
  const id = uuidv4();
  const policy = { id, name: POLICY_NAME, code: 'CO', total_days: 0, accrual: 'earned', carry_forward: false, description: 'Earned by working on weekly offs and company holidays. Credited when a comp off application is approved.', is_active: true };
  await run("INSERT INTO entities(id,type,user_id,status,is_active,data) VALUES($1,'LeavePolicy',NULL,'active',1,$2)", [id, JSON.stringify(policy)]);
  return id;
}

/** Adds (or, with a negative figure, removes) comp off days, inside the caller's transaction. Returns what was applied. */
async function adjustBalance(client, userId, policyId, forYear, delta) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`Leave:${userId}`]);
  const rows = (await client.query("SELECT id,data FROM entities WHERE type='LeaveBalance' AND user_id=$1", [userId])).rows;
  const mine = rows.map((r) => ({ rowId: r.id, d: JSON.parse(r.data) })), year = openYear(mine.map((x) => x.d), policyId, forYear);
  const hit = mine.find((x) => x.d.leave_policy_id === policyId && Number(x.d.year) === year);
  const note = (days, after) => recordAllocation({ user_id: userId, policy_id: policyId, code: 'CO', year, days, kind: 'grant', reason: days > 0 ? 'Comp off approved' : 'Comp off reversed', balance_after: after }, client);
  if (!hit) {
    if (delta <= 0) return 0;
    const id = uuidv4();
    const d = { id, user_id: userId, leave_policy_id: policyId, year, total_allocated: delta, accrued_this_year: delta, used: 0, pending_approval: 0, available: delta, carried_forward: 0 };
    await client.query("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'LeaveBalance',$2,'active',$3)", [id, userId, JSON.stringify(d)]);
    await note(delta, delta);
    return delta;
  }
  const applied = delta >= 0 ? delta : -Math.min(-delta, Math.max(0, Number(hit.d.available) || 0));   // used or reserved days are not clawed back
  const next = withCredited({ ...hit.d, available: (Number(hit.d.available) || 0) + applied, accrued_this_year: Math.max(0, (Number(hit.d.accrued_this_year) || 0) + applied) });
  await client.query('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify(next), hit.rowId]);
  await note(applied, next.available);
  return applied;
}

const saveClaim = (client, claim) => client.query("UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3", [JSON.stringify(claim), claim.status, claim.id]);

async function apply(p, v, res) {
  const dates = [...new Set((Array.isArray(p.dates) ? p.dates : []).map((d) => String(d).slice(0, 10)))].sort();
  if (!dates.length) return fail(res, 'Select at least one worked day.');
  if (dates.length > MAX_DATES || dates.some((d) => !YMD.test(d))) return fail(res, `Select up to ${MAX_DATES} valid dates.`);
  const userId = v.id;                                               // an application is always the employee's own
  const eligible = new Map();
  for (const month of [...new Set(dates.map((d) => d.slice(0, 7)))]) for (const d of await compOffMonth(userId, month)) eligible.set(d.date, d);
  const problems = dates.filter((d) => !eligible.get(d)?.claimable).map((d) => {
    const x = eligible.get(d);
    if (!x || x.state === 'working') return `${nice(d)} is a working day`;
    if (['pending', 'approved'].includes(x.state)) return `a claim for ${nice(d)} already exists`;
    return `${nice(d)}: ${x.reason || 'no qualifying attendance on a non-working day'}`;
  });
  if (problems.length) return fail(res, `Comp off cannot be claimed — ${problems.join('; ')}.`);

  const applicationId = uuidv4();
  const now = new Date().toISOString();
  const reason = String(p.reason || '').trim().slice(0, 500);
  let created;
  try {
    created = await withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`CompOff:${userId}`]);
      const taken = (await client.query("SELECT data FROM entities WHERE type='CompOff' AND user_id=$1", [userId])).rows.map((r) => JSON.parse(r.data))
        .filter((c) => LIVE.includes(c.status) && dates.includes(c.work_date));
      if (taken.length) throw Object.assign(new Error(`A claim for ${nice(taken[0].work_date)} already exists.`), { expose: true });
      const out = [];
      for (const date of dates) {
        const d = eligible.get(date);
        const id = uuidv4();
        const claim = {
          id, application_id: applicationId, user_id: userId, work_date: date, day_type: d.non_working, holiday_name: d.name, reason, days: d.entitlement,
          attendance: { check_in: d.check_in, check_out: d.check_out, minutes: d.minutes }, status: 'pending', approval_level: 0, requested_at: now,
        };
        await client.query("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'CompOff',$2,'pending',$3)", [id, userId, JSON.stringify(claim)]);
        out.push(claim);
      }
      return out;
    });
  } catch (e) { if (e.expose) return fail(res, e.message); throw e; }
  for (const c of created) await compOffAudit({ userId, claim: c, action: 'applied', by: v.id, byName: v.name, detail: `Worked ${c.attendance.minutes} minutes` });

  const total = created.reduce((a, c) => a + c.days, 0);
  const first = v.steps?.[0];
  let approvers = [];
  if (first?.approver_type === 'specific_user') approvers = [first.specific_user_id];
  else if (!first || first.approver_type === 'reporting_manager') approvers = [v.byUser[userId]?.reporting_manager_id];
  approvers = approvers.filter((a) => a && a !== userId);
  if (!approvers.length) approvers = (await all("SELECT id FROM users WHERE COALESCE(NULLIF(custom_role,''), role) IN ('hr','admin')")).map((r) => r.id).filter((a) => a !== userId);
  for (const a of approvers) await notify(a, 'Comp off application', `${v.name || 'An employee'} claimed ${days(total)} of comp off for ${created.length} worked day(s).`);
  return res.json({ success: true, application_id: applicationId, total, comp_offs: created, comp_off: created[0] });
}

/** Pending claims the viewer may decide, grouped by application, each date with the attendance as it stands now. */
export async function pendingForViewer(v) {
  const pending = parse(await all("SELECT id,data FROM entities WHERE type='CompOff' AND data::jsonb->>'status'='pending'")).filter((c) => v.canDecide(c));
  const calendars = new Map();
  for (const c of pending) {
    if (!calendars.has(c.user_id)) calendars.set(c.user_id, await loadCalendar(v.byUser[c.user_id] || {}));
    const cal = calendars.get(c.user_id);
    const rec = (await attendanceByDate(c.user_id, c.work_date, c.work_date))[c.work_date];
    const att = workedAttendance(rec);
    const nw = nonWorkingDay(c.work_date, cal);
    c.current = { check_in: att.check_in, check_out: att.check_out, minutes: att.minutes, entitlement: nw && att.ok ? att.entitlement : 0, qualifies: !!(nw && att.ok), reason: !nw ? 'This is a working day for the employee' : att.reason };
    c.current_level = (c.approval_level || 0) + 1;
    c.total_levels = v.steps?.length || 1;
  }
  return groupApplications(pending).map((g) => withPerson(v, g));
}

const withPerson = (v, g) => { const e = v.byUser[g.user_id] || {}; return { ...g, employee_name: e.display_name || 'Employee', employee_code: e.employee_code || '', department: e.department || '', manager_id: e.reporting_manager_id || '' }; };

async function decide(decisions, v, res) {
  if (!Array.isArray(decisions) || !decisions.length || decisions.length > 200) return fail(res, 'Nothing to decide.');
  if (decisions.some((d) => !d?.id || !['approve', 'reject'].includes(d.action))) return fail(res, 'Each decision needs the claim and approve or reject.');
  if (decisions.some((d) => d.action === 'reject' && !String(d.note || '').trim())) return fail(res, 'Remarks are required when rejecting.');
  const rows = parse(await all("SELECT id,data FROM entities WHERE type='CompOff' AND id = ANY($1)", [decisions.map((d) => d.id)]));
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  if (decisions.some((d) => !byId[d.id])) return fail(res, 'Comp off request not found.');
  if (rows.some((r) => !v.canDecide(r))) return fail(res, 'You are not the approver for this comp off request.', 403);

  const policyId = decisions.some((d) => d.action === 'approve') ? await ensurePolicy() : '';
  const year = Number(istToday().slice(0, 4));
  const results = [], errors = [];
  for (const d of decisions) {
    const note = String(d.note || '').trim().slice(0, 500);
    const before = byId[d.id];
    let recalculated = null;
    // verify the attendance behind an approval again: a correction since the application changes what was earned
    if (d.action === 'approve' && before.attendance && !before.corrected_at) {
      const cal = await loadCalendar(await loadEmployee(before.user_id));
      const now = dayState({ date: before.work_date, today: istToday(), rec: (await attendanceByDate(before.user_id, before.work_date, before.work_date))[before.work_date], claims: [], ...cal });
      if (!now.claimable) { errors.push({ id: d.id, error: `${nice(before.work_date)} no longer qualifies: ${now.reason || 'no qualifying attendance'}.` }); continue; }
      recalculated = now;
    }
    const out = await withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`CompOff:${before.user_id}`]);
      const row = (await client.query('SELECT data FROM entities WHERE id=$1 FOR UPDATE', [d.id])).rows[0];
      const claim = { ...JSON.parse(row.data), id: d.id };
      if (claim.status !== 'pending') return { error: `${nice(claim.work_date)} is already ${claim.status}.` };
      if (!v.canDecide(claim)) return { error: `${nice(claim.work_date)} has moved to another approver.` };
      const was = Number(claim.days) || 1;
      if (recalculated && recalculated.entitlement !== was) claim.days = recalculated.entitlement;
      if (recalculated) claim.attendance = { check_in: recalculated.check_in, check_out: recalculated.check_out, minutes: recalculated.minutes };
      const level = claim.approval_level || 0;
      const final = d.action === 'reject' || !v.steps || level >= v.steps.length - 1;
      const at = new Date().toISOString();
      claim.approval_history = [...(claim.approval_history || []), { level: level + 1, approver_id: v.id, approver_name: v.name, action: d.action, note, at }];
      if (final) Object.assign(claim, { status: d.action === 'approve' ? 'approved' : 'rejected', decided_by: v.id, decided_by_name: v.name, decided_at: at, decision_note: note });
      else claim.approval_level = level + 1;
      if (final && d.action === 'approve') claim.credited = await adjustBalance(client, claim.user_id, policyId, year, Number(claim.days) || 1);
      await saveClaim(client, claim);
      return { claim, was, final };
    });
    if (out.error) { errors.push({ id: d.id, error: out.error }); continue; }
    if (out.was !== out.claim.days) await compOffAudit({ userId: out.claim.user_id, claim: out.claim, action: 'recalculated', by: v.id, byName: v.name, detail: `Entitlement changed from ${out.was} to ${out.claim.days} after attendance was corrected` });
    await compOffAudit({ userId: out.claim.user_id, claim: out.claim, action: d.action === 'reject' ? 'rejected' : out.final ? 'approved' : 'level_approved', by: v.id, byName: v.name, detail: note });
    results.push({ id: d.id, work_date: out.claim.work_date, user_id: out.claim.user_id, status: out.claim.status, days: out.claim.days, level: out.claim.approval_level || 0, final: out.final, action: d.action });
  }

  for (const userId of [...new Set(results.map((r) => r.user_id))]) {
    const mine = results.filter((r) => r.user_id === userId);
    const approved = mine.filter((r) => r.status === 'approved'), rejected = mine.filter((r) => r.status === 'rejected'), moved = mine.filter((r) => !r.final);
    const parts = [];
    if (approved.length) parts.push(`${days(approved.reduce((a, r) => a + r.days, 0))} approved and added to your Comp Off balance (${approved.map((r) => nice(r.work_date)).join(', ')})`);
    if (rejected.length) parts.push(`rejected: ${rejected.map((r) => nice(r.work_date)).join(', ')} — ${[...new Set(decisions.filter((d) => rejected.some((r) => r.id === d.id)).map((d) => String(d.note).trim()))].join('; ')}`);
    if (moved.length) parts.push(`${moved.length} date(s) cleared one approval level and moved to the next approver`);
    await notify(userId, rejected.length && !approved.length ? 'Comp off rejected' : approved.length ? 'Comp off approved' : 'Comp off update', `${parts.join('. ')}.`, approved.length ? 'success' : rejected.length ? 'warning' : 'info');
  }
  if (!results.length) return fail(res, errors.map((e) => e.error).join(' '));
  return res.json({ success: true, results, errors, status: results.length === 1 ? results[0].status : undefined, ...(results.length === 1 && !results[0].final ? { advanced_to_level: results[0].level + 1 } : {}) });
}

async function cancel(p, v, res) {
  if (!v.isHr) return res.status(403).json({ error: 'HR/Admin access required' });
  const row = p.comp_off_id ? await one("SELECT id,data FROM entities WHERE id=$1 AND type='CompOff'", [p.comp_off_id]) : null;
  if (!row) return fail(res, 'Comp off request not found');
  const policy = await compOffPolicy();
  const out = await withTransaction(async (client) => {
    const claim = { ...JSON.parse((await client.query('SELECT data FROM entities WHERE id=$1 FOR UPDATE', [row.id])).rows[0].data), id: row.id };
    if (!['pending', 'approved'].includes(claim.status)) return { error: `A ${claim.status} comp off cannot be cancelled` };
    let reversed = 0, unrecovered = 0;
    if (claim.status === 'approved') {
      const credit = Number(claim.days) || 1;
      const year = Number(String(claim.decided_at || new Date().toISOString()).slice(0, 4));
      reversed = policy ? -(await adjustBalance(client, claim.user_id, policy.id, year, -credit)) || 0 : 0;
      unrecovered = credit - reversed;
    }
    const at = new Date().toISOString();
    Object.assign(claim, { status: 'cancelled', cancelled_by: v.id, cancelled_at: at, cancel_reason: p.reason || '', credit_reversed: reversed, credit_not_recovered: unrecovered });
    claim.approval_history = [...(claim.approval_history || []), { approver_id: v.id, approver_name: v.name, action: 'cancelled', note: p.reason || '', at }];
    await saveClaim(client, claim);
    return { claim, reversed, unrecovered };
  });
  if (out.error) return fail(res, out.error);
  await compOffAudit({ userId: out.claim.user_id, claim: out.claim, action: 'cancelled', by: v.id, byName: v.name, detail: `${p.reason || ''} (days taken back: ${out.reversed}, not recovered: ${out.unrecovered})`.trim() });
  await notify(out.claim.user_id, 'Comp off cancelled', `Your comp off for ${nice(out.claim.work_date)} was cancelled by HR${p.reason ? `: ${p.reason}` : ''}. You can claim that date again.`, 'warning');
  return res.json({ success: true, credit_reversed: out.reversed, credit_not_recovered: out.unrecovered });
}

/** HR corrects the entitlement of a pending or approved date; an approved one moves the balance by the difference. */
async function correct(p, v, res) {
  if (!v.isHr) return res.status(403).json({ error: 'HR/Admin access required' });
  const value = Number(p.days);
  const reason = String(p.reason || '').trim().slice(0, 500);
  if (![0.5, 1].includes(value)) return fail(res, 'The entitlement is either 0.5 or 1 day.');
  if (!reason) return fail(res, 'Give the reason for the correction.');
  const row = p.comp_off_id ? await one("SELECT id,data FROM entities WHERE id=$1 AND type='CompOff'", [p.comp_off_id]) : null;
  if (!row) return fail(res, 'Comp off request not found');
  if (JSON.parse(row.data).user_id === v.id) return fail(res, 'You cannot correct your own comp off.', 403);
  const policy = await compOffPolicy();
  const out = await withTransaction(async (client) => {
    const claim = { ...JSON.parse((await client.query('SELECT data FROM entities WHERE id=$1 FOR UPDATE', [row.id])).rows[0].data), id: row.id };
    if (!['pending', 'approved'].includes(claim.status)) return { error: `A ${claim.status} comp off cannot be corrected` };
    const was = Number(claim.days) || 1;
    if (was === value) return { error: `It is already ${days(value)}.` };
    if (claim.status === 'approved') {
      const delta = value - was;
      const year = Number(String(claim.decided_at || new Date().toISOString()).slice(0, 4));
      const applied = policy ? await adjustBalance(client, claim.user_id, policy.id, year, delta) : 0;
      if (applied !== delta) throw Object.assign(new Error('Those days are already used or reserved by a leave request, so they cannot be taken back.'), { expose: true });
    }
    const at = new Date().toISOString();
    Object.assign(claim, { days: value, corrected_by: v.id, corrected_by_name: v.name, corrected_at: at, correction_reason: reason });
    claim.approval_history = [...(claim.approval_history || []), { approver_id: v.id, approver_name: v.name, action: 'corrected', note: `${was} → ${value}: ${reason}`, at }];
    await saveClaim(client, claim);
    return { claim, was };
  }).catch((e) => { if (e.expose) return { error: e.message }; throw e; });
  if (out.error) return fail(res, out.error);
  await compOffAudit({ userId: out.claim.user_id, claim: out.claim, action: 'corrected', by: v.id, byName: v.name, detail: `${out.was} → ${value}: ${reason}` });
  await notify(out.claim.user_id, 'Comp off corrected', `HR changed your comp off for ${nice(out.claim.work_date)} from ${days(out.was)} to ${days(value)}: ${reason}.`);
  return res.json({ success: true, comp_off: out.claim });
}

export const COMP_OFF_LEGACY = ['requestCompOff', 'decideCompOff', 'getCompOffData', 'listCompOffs', 'cancelCompOff'];

export async function handleCompOff(name, p, cu, res) {
  if (!cu) return res.status(401).json({ error: 'Unauthorized' });
  const v = await viewer(cu);
  // a Compensatory Off leave type created before it was marked active could not be picked on the leave screen
  if ((name === 'co_calendar' || name === 'getCompOffData') && await compOffPolicy()) await ensurePolicy();

  if (name === 'co_apply') return apply(p, v, res);
  if (name === 'requestCompOff') return p.work_date ? apply({ dates: [p.work_date], reason: p.reason }, v, res) : fail(res, 'work_date required');
  if (name === 'co_decide') return decide(p.decisions, v, res);
  if (name === 'decideCompOff') return decide([{ id: p.comp_off_id, action: p.action, note: p.note }], v, res);
  if (name === 'co_cancel' || name === 'cancelCompOff') return cancel(p, v, res);
  if (name === 'co_correct') return correct(p, v, res);

  if (name === 'co_calendar') {
    const userId = p.user_id || v.id;
    if (!v.canSee(userId)) return res.status(403).json({ error: 'Not your team member' });
    const month = /^\d{4}-\d{2}$/.test(p.month || '') ? p.month : istToday().slice(0, 7);
    const [monthDays, eligible, claims, balance, config] = await Promise.all([compOffMonth(userId, month), eligibleDays(userId), claimsFor(userId), balanceFor(userId), compOffConfig()]);
    const applications = groupApplications(claims).map((g) => ({ ...g, approver_name: g.decided_by ? v.byUser[g.decided_by]?.display_name || g.items.find((i) => i.decided_by_name)?.decided_by_name || '' : v.byUser[v.byUser[userId]?.reporting_manager_id]?.display_name || '' }));
    const queue = await pendingForViewer(v);
    return res.json({ success: true, month, days: monthDays, eligible, applications, balance, config, approvals: queue, is_hr: v.isHr, employee_name: await nameOf(v, userId) });
  }
  if (name === 'co_eligible') {
    const eligible = await eligibleDays(v.id);
    return res.json({ success: true, days: eligible, total: eligible.reduce((a, d) => a + d.entitlement, 0) });
  }
  if (name === 'co_approvals') return res.json({ success: true, applications: await pendingForViewer(v) });
  if (name === 'getCompOffData') {
    const [mine, balance, queue] = await Promise.all([claimsFor(v.id), balanceFor(v.id), pendingForViewer(v)]);
    const approvals = queue.flatMap((g) => g.items.map((i) => ({ ...i, employee_name: g.employee_name, employee_code: g.employee_code, department: g.department })));
    return res.json({ success: true, mine, balance: balance.available, approvals, can_approve: v.isHr || approvals.length > 0 });
  }
  if (name === 'co_all' || name === 'listCompOffs') {
    if (!v.isHr) return res.status(403).json({ error: 'HR/Admin access required' });
    const claims = parse(await all("SELECT id,data FROM entities WHERE type='CompOff' ORDER BY created_at DESC LIMIT 2000"));
    const flat = claims.map((c) => { const e = v.byUser[c.user_id] || {}; return { ...c, employee_name: e.display_name || '', employee_code: e.employee_code || '', department: e.department || '' }; });
    return res.json({ success: true, comp_offs: flat, applications: groupApplications(claims).map((g) => withPerson(v, g)), config: await compOffConfig() });
  }
  if (name === 'co_audit') {
    const userId = p.user_id || v.id;
    if (!v.canSee(userId)) return res.status(403).json({ error: 'Not your team member' });
    const log = parse(await all("SELECT data FROM entities WHERE type='CompOffAudit' AND user_id=$1", [userId]))
      .filter((a) => !p.comp_off_id || a.comp_off_id === p.comp_off_id).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 300);
    return res.json({ success: true, log });
  }
  if (name === 'co_config_save') {
    if (!v.isHr) return res.status(403).json({ error: 'HR/Admin access required' });
    const windowDays = Number(p.claim_window_days);
    if (!Number.isInteger(windowDays) || windowDays < 0 || windowDays > 730) return fail(res, 'Enter the claim period in days (0 for no limit, at most 730).');
    const data = { id: 'comp-off-config', claim_window_days: windowDays, updated_at: new Date().toISOString(), updated_by: v.id, updated_by_name: v.name };
    await run("INSERT INTO entities(id,type,status,data) VALUES('comp-off-config','CompOffConfig','active',$1) ON CONFLICT (id) DO UPDATE SET data=$1, updated_at=NOW()::TEXT", [JSON.stringify(data)]);
    await compOffAudit({ userId: v.id, action: 'policy_changed', by: v.id, byName: v.name, detail: `Claim period set to ${windowDays || 'no limit'}` });
    return res.json({ success: true, config: await compOffConfig() });
  }
  return res.status(400).json({ error: `Unknown function ${name}` });
}
