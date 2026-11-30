// Reads and writes shared by the KRA functions, reports and reminders. People and the reporting hierarchy are read live from
// the existing employee records.
import { v4 as uuidv4 } from 'uuid';
import { one, all, run } from '../db.js';
import { sendEmail } from './email.js';
import { validEmail } from './hrMail.js';
import * as R from './kraRules.js';

export const nowIso = () => new Date().toISOString();
const n = (v) => (v === null || v === undefined ? null : Number(v));
export const numeric = (row, keys) => { if (row) for (const k of keys) row[k] = n(row[k]); return row; };

export async function insert(table, row) {
  const keys = Object.keys(row);
  const vals = keys.map((k) => (row[k] !== null && typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k]));
  await run(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(',')})`, vals);
  return row;
}
export async function update(table, keyColumn, key, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const vals = keys.map((k) => (patch[k] !== null && typeof patch[k] === 'object' ? JSON.stringify(patch[k]) : patch[k]));
  await run(`UPDATE ${table} SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE ${keyColumn}=$${keys.length + 1}`, [...vals, key]);
}

export async function settings() {
  const row = await one("SELECT data FROM kra_settings WHERE id='default'");
  return { ...R.DEFAULT_CONFIG, ...(row?.data || {}) };
}
const withConfig = (c) => (c ? { ...c, config: { ...R.DEFAULT_CONFIG, ...(c.config || {}) } } : null);
export const loadCycle = async (id) => withConfig(await one('SELECT * FROM kra_cycles WHERE id=$1', [id]));
export const listCycles = async () => (await all('SELECT * FROM kra_cycles ORDER BY start_date DESC, created_at DESC')).map(withConfig);

export async function directory() {
  const users = Object.fromEntries((await all('SELECT id, email, former_email, full_name, role, custom_role FROM users')).map((u) => [u.id, u]));
  const byUser = {};
  for (const row of await all("SELECT user_id, data FROM entities WHERE type='Employee'")) {
    let d; try { d = JSON.parse(row.data); } catch { continue; }
    const uid = row.user_id || d.user_id;
    if (!uid) continue;
    byUser[uid] = {
      user_id: uid, name: d.display_name || users[uid]?.full_name || '', code: d.employee_code || '', department: d.department || '', designation: d.designation || '',
      location: d.work_location || d.location || '', grade: d.employee_grade || d.grade || '', joined: String(d.date_of_joining || '').slice(0, 10), status: d.status || 'active',
      manager_id: d.reporting_manager_id || '', employment_type: d.employment_type || '', probation: /probation/i.test(`${d.confirmation_status || ''} ${d.employee_status || ''}`),
    };
  }
  const heads = [];
  for (const row of await all("SELECT data FROM entities WHERE type='Department'")) {
    try { const d = JSON.parse(row.data); if (d.head_user_id && d.name) heads.push({ department: String(d.name).trim().toLowerCase(), user_id: d.head_user_id }); } catch { /* skip */ }
  }
  const name = (uid) => byUser[uid]?.name || users[uid]?.full_name || '';
  const hrIds = Object.values(users).filter((u) => ['hr', 'admin'].includes(u.custom_role || u.role)).map((u) => u.id);
  return { users, byUser, heads, name, hrIds };
}

export async function itemsOf(assignmentId, version) {
  const rows = await all('SELECT * FROM kra_items WHERE assignment_id=$1 AND version=$2 ORDER BY position', [assignmentId, version]);
  return rows.map((r) => numeric(r, ['weightage', 'target_value']));
}

export async function audit(who, { assignment = null, cycle_id = '', employee_id = '', action, previous = null, updated = null, reason = '' }) {
  await insert('kra_audit_logs', {
    id: uuidv4(), cycle_id: assignment?.cycle_id || cycle_id || null, assignment_id: assignment?.id || null, employee_id: assignment?.user_id || employee_id || null,
    actor_id: who?.id || null, actor_name: who?.name || 'System', action, previous: previous === null ? null : { value: previous }, updated: updated === null ? null : { value: updated }, reason: reason || null, at: nowIso(),
  });
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** In-app notification, push and e-mail to the person's own address. `key` makes a reminder go out only once. */
export async function notify(userIds, { title, message, link = '/KRAManagement', key = '' }, dir = null) {
  const d = dir || await directory();
  let sent = 0;
  for (const uid of [...new Set((userIds || []).filter(Boolean))]) {
    try {
      if (key) {
        const ins = await run('INSERT INTO kra_notify_log(key, at) VALUES($1,$2) ON CONFLICT (key) DO NOTHING', [`${key}:${uid}`, nowIso()]);
        if (!ins.rowCount) continue;
      }
      await run("INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,'info',$5)", [uuidv4(), uid, title, message, link]);
      import('./push.js').then((m) => m.sendPushToUser(uid, { title, message, type: 'info', link })).catch(() => {});
      const u = d.users[uid];
      const email = u?.email;
      if (email && validEmail(email)) {
        sendEmail({ to: email, subject: `KRA: ${title}`, meta: { source: 'kra' }, html: `<p>Dear ${esc(d.name(uid) || 'colleague')},</p><p>${esc(message)}</p><p><a href="https://maxone.maxvoltenergy.com${link}">Open KRA Management in Maxvolt One</a></p>` })
          .catch((e) => console.warn('[kra] email not sent:', e.message));
      }
      sent++;
    } catch (e) { console.warn('[kra] notify failed:', e.message); }
  }
  return sent;
}

/** Keeps ownership in step with the organisation: a new reporting manager takes over, a department move is flagged for review. */
export async function syncOwnership(assignments, dir) {
  for (const a of assignments) {
    const e = dir.byUser[a.user_id];
    if (!e || a.status === 'completed') continue;
    const patch = {};
    if ((e.manager_id || '') !== (a.manager_id || '')) {
      patch.manager_id = e.manager_id || null;
      patch.assessor_id = null;                         // a temporary reassignment ends when the reporting line changes
      patch.flags = { ...a.flags, previous_managers: [...(a.flags?.previous_managers || []), { id: a.manager_id, name: dir.name(a.manager_id), until: R.istToday() }] };
      await audit(null, { assignment: a, action: 'Reporting manager changed', previous: dir.name(a.manager_id), updated: dir.name(e.manager_id) });
      if (e.manager_id) await notify([e.manager_id], { title: 'KRAs transferred to you', message: `${e.name}'s KRAs and history are now with you as the reporting manager.`, key: `mgr:${a.id}:${e.manager_id}` }, dir);
    }
    if (a.department && e.department && a.department !== e.department) {
      patch.department = e.department;
      patch.flags = { ...(patch.flags || a.flags), department_changed: { from: a.department, to: e.department, on: R.istToday() } };
      await audit(null, { assignment: a, action: 'Department changed — KRAs to be confirmed or revised', previous: a.department, updated: e.department });
    }
    if (Object.keys(patch).length) { await update('kra_assignments', 'id', a.id, { ...patch, updated_at: nowIso() }); Object.assign(a, patch); }
  }
  return assignments;
}

/** One line per person for a cycle, used by every dashboard, report and reminder. */
export async function cycleRows(cycle, dir, today = R.istToday()) {
  const assignments = await syncOwnership(await all('SELECT * FROM kra_assignments WHERE cycle_id=$1', [cycle.id]), dir);
  const ids = assignments.map((a) => a.id);
  const load = async (sql) => (ids.length ? all(sql, [ids]) : []);
  const [items, progress, reviews, scores, acks, selfs, revisions] = await Promise.all([
    load('SELECT * FROM kra_items WHERE assignment_id = ANY($1) ORDER BY position'),
    load('SELECT * FROM kra_progress WHERE assignment_id = ANY($1) ORDER BY submitted_at'),
    load('SELECT * FROM kra_reviews WHERE assignment_id = ANY($1)'),
    load('SELECT * FROM kra_scores WHERE assignment_id = ANY($1)'),
    load("SELECT * FROM kra_acknowledgements WHERE assignment_id = ANY($1) AND action <> 'acknowledged' AND response IS NULL"),
    load('SELECT assignment_id, submitted_at FROM kra_self_assessments WHERE assignment_id = ANY($1)'),
    load("SELECT assignment_id, id FROM kra_revisions WHERE assignment_id = ANY($1) AND status='pending_hr'"),
  ]);
  const group = (list) => list.reduce((m, r) => ((m[r.assignment_id] ||= []).push(r), m), {});
  const [gi, gp, gr, ga, gs, gv] = [items, progress, reviews, acks, selfs, revisions].map(group);
  const sc = Object.fromEntries(scores.map((s) => [s.assignment_id, numeric(s, ['kra_score', 'competency_score', 'final_score'])]));
  const byUser = Object.fromEntries(assignments.map((a) => [a.user_id, a]));
  const eligible = Object.values(dir.byUser).filter((e) => e.status === 'active' && (!e.joined || e.joined <= cycle.end_date)).map((e) => e.user_id);
  const everyone = [...new Set([...eligible, ...assignments.map((a) => a.user_id)])];
  return everyone.map((uid) => {
    const e = dir.byUser[uid] || { user_id: uid, name: dir.name(uid), status: 'left' };
    const a = byUser[uid] || null;
    const mine = a ? (gi[a.id] || []).filter((i) => i.version === a.version).map((i) => numeric(i, ['weightage', 'target_value'])) : [];
    const latest = {};
    for (const p of (a ? gp[a.id] || [] : [])) latest[p.item_key] = numeric(p, ['progress_pct', 'achievement_value']);
    const withPct = mine.map((i) => ({ ...i, progress_pct: latest[i.item_key]?.progress_pct || 0 }));
    const health = withPct.map((i) => R.itemHealth(i, i.progress_pct, today, cycle.config));
    const periods = a && ['active', 'completed'].includes(a.status) ? R.periodsFor(cycle, a, e.joined) : [];
    const monthly = periods.filter((p) => p.type === 'monthly' && p.to < today);
    const submittedMonths = new Set((a ? gp[a.id] || [] : []).map((p) => p.period_key));
    const reviewDone = new Set((a ? gr[a.id] || [] : []).filter((r) => r.status === 'submitted').map((r) => r.period_key));
    const reviewsDue = periods.filter((p) => ['quarterly', 'half_yearly'].includes(p.type) && p.to < today);
    const quarterlyDue = reviewsDue.filter((p) => p.type === 'quarterly');
    const stage = R.stageOf(a, cycle, today);
    // once the manager has assessed, no further monthly update can be sent, so none is pending
    const overdueUpdates = ['moderation', 'completed'].includes(stage) ? 0 : monthly.filter((p) => p.due < today && !submittedMonths.has(p.key)).length;
    const lastReview = (a ? gr[a.id] || [] : []).filter((r) => r.submitted_at).map((r) => r.submitted_at).sort().pop() || '';
    const score = a ? sc[a.id] : null;
    const late = !a && cycle.config.allocation_due && today > cycle.config.allocation_due;
    const flags = [];
    if (!e.manager_id) flags.push('No reporting manager');
    if (late || (a && ['draft', 'returned'].includes(a.status) && cycle.config.allocation_due && today > cycle.config.allocation_due)) flags.push('Allocation overdue');
    if (a?.flags?.department_changed) flags.push('Department changed');
    if (a && (ga[a.id] || []).length) flags.push('Concern raised');
    if (a && (gv[a.id] || []).length) flags.push('Revision awaiting HR');
    if (a && a.status === 'active' && a.ack_version < a.version) flags.push('Revision not acknowledged');
    if (e.status !== 'active') flags.push('Left the company');
    if (e.probation) flags.push('On probation');
    return {
      user_id: uid, name: e.name || 'Employee', code: e.code || '', department: e.department || '', designation: e.designation || '', location: e.location || '', grade: e.grade || '',
      joined: e.joined || '', employee_status: e.status, manager_id: e.manager_id || '', manager_name: dir.name(e.manager_id), eligible: eligible.includes(uid),
      assignment_id: a?.id || '', status: a?.status || 'not_allocated', stage, stage_label: R.STAGE_LABEL[stage] || stage, kra_count: mine.length, weight: R.totalWeight(mine),
      progress: mine.length ? R.overallProgress(withPct) : 0,
      health: !mine.length || !['active', 'completed'].includes(a.status) ? '' : stage === 'completed' ? 'completed' : ['overdue', 'at_risk', 'needs_attention'].find((h) => health.includes(h)) || (health.every((h) => h === 'completed') ? 'completed' : 'on_track'),
      next_due: withPct.filter((i) => i.progress_pct < 100 && i.end_date >= today).map((i) => i.end_date).sort()[0] || '',
      monthly_due: monthly.length, monthly_done: monthly.filter((p) => submittedMonths.has(p.key)).length, overdue_updates: overdueUpdates,
      unreviewed_updates: (a ? gp[a.id] || [] : []).filter((p) => !p.reviewed_at).length,
      reviews_due: reviewsDue.length, reviews_done: reviewsDue.filter((p) => reviewDone.has(p.key)).length, quarterly_due: quarterlyDue.length, quarterly_done: quarterlyDue.filter((p) => reviewDone.has(p.key)).length,
      last_review: lastReview, self_status: a?.self_status || 'pending', self_submitted_at: a ? gs[a.id]?.[0]?.submitted_at || '' : '', manager_status: a?.manager_status || 'pending',
      secondary_reviewer_id: a?.secondary_reviewer_id || '', assessor_id: a?.assessor_id || '', assessor_name: dir.name(a?.assessor_id || e.manager_id),
      final_score: score?.finalized_at ? score.final_score : null, provisional_score: score && !score.finalized_at ? score.final_score : null, category: score?.finalized_at ? score.category : '', flags,
    };
  }).sort((x, y) => x.name.localeCompare(y.name));
}
