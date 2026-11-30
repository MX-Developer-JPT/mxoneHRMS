// KRA Management (every kr_* function). All permissions are decided here from live roles and the live reporting hierarchy:
//   employee — own record;  reporting manager (or assigned assessor) — their people;  secondary reviewer — read and comment;
//   department head — read the department (moderate only when HR allows it);  HR / admin — organisation, configuration;
//   management — read only, when HR allows it.  Nobody allocates, rates, moderates or approves their own record.
import { v4 as uuidv4 } from 'uuid';
import { one, all, run, withTransaction } from '../db.js';
import { keyedLock } from '../utils/keyedLock.js';
import * as R from '../utils/kraRules.js';
import { nowIso, insert, update, numeric, settings, loadCycle, listCycles, directory, itemsOf, audit, notify, syncOwnership, cycleRows } from '../utils/kraStore.js';
import { attendanceByDate } from '../utils/compOffData.js';

class Refuse extends Error { constructor(message, code = 200, extra = {}) { super(message); this.code = code; this.extra = extra; } }
const need = (cond, message, code = 200) => { if (!cond) throw new Refuse(message, code); };
const forbid = (cond, message = 'You are not authorised to do this.') => need(cond, message, 403);
const text = (v, max = 3000) => String(v ?? '').trim().slice(0, max);
const today = () => R.istToday();
const CONFIG_KEYS = Object.keys(R.DEFAULT_CONFIG);
const pickConfig = (src = {}) => Object.fromEntries(CONFIG_KEYS.filter((k) => src[k] !== undefined).map((k) => [k, src[k]]));

async function context(cu) {
  const dir = await directory();
  const u = dir.users[cu.id] || {};
  const roles = [u.role, u.custom_role].filter(Boolean);
  const isHr = roles.some((r) => ['hr', 'admin'].includes(r));
  const headed = new Set(dir.heads.filter((h) => h.user_id === cu.id).map((h) => h.department));
  const team = new Set(Object.values(dir.byUser).filter((e) => e.manager_id === cu.id).map((e) => e.user_id));
  return { id: cu.id, name: dir.name(cu.id) || u.email || '', roles, isHr, isManagement: roles.includes('management'), headed, team, dir };
}
const actor = (v) => ({ id: v.id, name: v.name });

/** The viewer's standing on one person's record. */
function relation(v, userId, a, config) {
  const e = v.dir.byUser[userId] || {};
  const own = userId === v.id;
  const manager = !own && e.manager_id === v.id;
  const evaluator = !own && (a?.assessor_id ? a.assessor_id === v.id : manager);
  const secondary = !own && a?.secondary_reviewer_id === v.id;
  const hod = !own && v.headed.has(String(e.department || '').toLowerCase());
  const hr = v.isHr && !own;
  const management = !own && v.isManagement && config?.management_view !== false;
  return { own, manager, evaluator, secondary, hod, hr, management, view: own || manager || evaluator || secondary || hod || v.isHr || management };
}

async function load(v, assignmentId) {
  const a = assignmentId ? await one('SELECT * FROM kra_assignments WHERE id=$1', [assignmentId]) : null;
  need(a, 'KRA record not found.');
  await syncOwnership([a], v.dir);
  const cycle = await loadCycle(a.cycle_id);
  const rel = relation(v, a.user_id, a, cycle.config);
  forbid(rel.view, 'You do not have access to this KRA record.');
  return { a, cycle, rel };
}
const openCycle = (cycle) => need(cycle.status === 'active', cycle.status === 'draft' ? 'This assessment cycle is not active yet.' : 'This assessment cycle is closed.');
const setAssignment = (a, patch) => { Object.assign(a, patch); return update('kra_assignments', 'id', a.id, { ...patch, updated_at: nowIso() }); };

async function saveItems(assignmentId, version, items) {
  await withTransaction(async (client) => {
    await client.query('DELETE FROM kra_items WHERE assignment_id=$1 AND version=$2', [assignmentId, version]);
    for (const it of items) {
      await client.query(
        `INSERT INTO kra_items(id,assignment_id,version,item_key,position,title,description,kpi,target,target_value,unit,direction,weightage,frequency,start_date,end_date,priority,method,criterion,documents)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [uuidv4(), assignmentId, version, it.item_key, it.position, it.title, it.description, it.kpi, it.target, it.target_value, it.unit, it.direction, it.weightage, it.frequency, it.start_date, it.end_date, it.priority, it.method, it.criterion, JSON.stringify(it.documents || [])]);
    }
  });
}
const slim = (items) => items.map(({ item_key, position, title, description, kpi, target, target_value, unit, direction, weightage, frequency, start_date, end_date, priority, method, criterion, documents }) => ({ item_key, position, title, description, kpi, target, target_value, unit, direction, weightage: Number(weightage), frequency, start_date, end_date, priority, method, criterion, documents }));

async function latestProgress(assignmentId) {
  const rows = (await all('SELECT * FROM kra_progress WHERE assignment_id=$1 ORDER BY submitted_at', [assignmentId])).map((r) => numeric(r, ['progress_pct', 'achievement_value']));
  return { rows, latest: Object.fromEntries(rows.map((r) => [r.item_key, r])) };
}
const evidenceOf = (id) => all('SELECT * FROM kra_evidence WHERE assignment_id=$1 ORDER BY at', [id]);

async function computeScores(a, cycle, v) {
  const items = await itemsOf(a.id, a.version);
  const mgr = await one('SELECT * FROM kra_manager_assessments WHERE assignment_id=$1', [a.id]);
  const ratings = Object.fromEntries((mgr?.items || []).map((i) => [i.item_key, i.rating]));
  const kra = R.weightedScore(items, ratings, cycle.config);
  const comps = R.applicableCompetencies(cycle.config, v.dir.byUser[a.user_id]);
  const compRow = await one("SELECT ratings FROM kra_competency_assessments WHERE assignment_id=$1 AND by_role='manager'", [a.id]);
  const f = R.finalScore(cycle.config, kra.score, compRow?.ratings || {}, comps);
  const row = { kra_score: kra.score, competency_score: f.competency, final_score: f.final, category: f.category, breakdown: kra.rows, updated_at: nowIso() };
  const existing = await one('SELECT assignment_id FROM kra_scores WHERE assignment_id=$1', [a.id]);
  if (existing) await update('kra_scores', 'assignment_id', a.id, row); else await insert('kra_scores', { assignment_id: a.id, ...row });
  return row;
}

async function finalize(a, cycle, v, auto = false) {
  const score = await computeScores(a, cycle, v);
  need(score.final_score !== null, 'Every KRA (and any scored competency) needs a rating before the result can be finalised.');
  await update('kra_scores', 'assignment_id', a.id, { finalized_by: auto ? null : v.id, finalized_at: nowIso() });
  await setAssignment(a, { status: 'completed', moderation_status: 'done' });
  await audit(actor(v), { assignment: a, action: 'Assessment finalised', updated: { score: score.final_score, category: score.category } });
  const mgr = await one('SELECT overall FROM kra_manager_assessments WHERE assignment_id=$1', [a.id]);
  const training = text(mgr?.overall?.training_requirement, 1000);
  if (training) {   // development actions join the existing Training Needs list
    const id = uuidv4();
    await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'TrainingNeed',$2,'open',$3)", [id, a.user_id, JSON.stringify({ id, employee_id: a.user_id, department: v.dir.byUser[a.user_id]?.department || '', skill_gap: training.slice(0, 120), description: training, priority: 'medium', source: 'performance_review', status: 'open', requested_by: mgr?.assessor_id || v.id, notes: `From the ${cycle.name} KRA assessment` })]);
  }
  await notify([a.user_id], { title: 'Assessment completed', message: `Your ${cycle.name} assessment is complete: ${score.final_score} (${score.category}). You can read it, and raise a disagreement with remarks if you wish.` }, v.dir);
}

// ── reading one record ───────────────────────────────────────────────────────────────────────────────────────────────
async function view(v, a, cycle, rel) {
  const c = cycle.config;
  const emp = v.dir.byUser[a.user_id] || {};
  const shownToEmployee = ['pending_ack', 'returned', 'active', 'completed'].includes(a.status);
  const items = rel.own && !rel.hr && !shownToEmployee ? [] : await itemsOf(a.id, a.version);
  const { rows: progress, latest } = await latestProgress(a.id);
  const withProgress = items.map((i) => {
    const p = latest[i.item_key];
    const pct = p?.progress_pct || 0;
    return { ...i, progress_pct: pct, achievement: p?.achievement || '', achievement_value: p?.achievement_value ?? null, health: R.itemHealth(i, pct, today(), c) };
  });
  const reviews = (await all('SELECT * FROM kra_reviews WHERE assignment_id=$1 ORDER BY period_key', [a.id])).map((r) => numeric(r, ['interim_score']))
    .filter((r) => r.status === 'submitted' || !rel.own).map((r) => ({ ...r, reviewer_name: v.dir.name(r.reviewer_id) }));
  const self = await one('SELECT * FROM kra_self_assessments WHERE assignment_id=$1', [a.id]);
  const selfVisible = self && (rel.own || a.self_status === 'submitted');
  const selfComp = await one("SELECT ratings FROM kra_competency_assessments WHERE assignment_id=$1 AND by_role='self'", [a.id]);
  const mgrRow = await one('SELECT * FROM kra_manager_assessments WHERE assignment_id=$1', [a.id]);
  const mgrComp = await one("SELECT ratings FROM kra_competency_assessments WHERE assignment_id=$1 AND by_role='manager'", [a.id]);
  const released = a.status === 'completed';
  const mgrVisible = mgrRow && (rel.evaluator || rel.hr || released || ((rel.hod || rel.management || rel.manager) && a.manager_status === 'submitted'));
  const confidential = rel.evaluator || rel.hr || (rel.hod && c.hod_see_confidential);
  const manager = mgrVisible ? { ...mgrRow, assessor_name: v.dir.name(mgrRow.assessor_id), competencies: mgrComp?.ratings || {}, confidential_note: confidential ? mgrRow.confidential_note || '' : undefined, history: rel.hr || rel.evaluator ? mgrRow.history : undefined } : null;
  const scoreRow = numeric(await one('SELECT * FROM kra_scores WHERE assignment_id=$1', [a.id]), ['kra_score', 'competency_score', 'final_score']);
  const score = scoreRow && (released || rel.hr || rel.evaluator || (rel.hod && c.hod_moderation)) ? { ...scoreRow, moderation: rel.own ? [] : scoreRow.moderation, finalized_by_name: v.dir.name(scoreRow.finalized_by) } : null;
  const acks = (await all('SELECT * FROM kra_acknowledgements WHERE assignment_id=$1 ORDER BY at DESC', [a.id])).map((x) => ({ ...x, name: v.dir.name(x.user_id), responded_by_name: v.dir.name(x.responded_by) }));
  const revisions = (await all('SELECT * FROM kra_revisions WHERE assignment_id=$1 ORDER BY initiated_at DESC', [a.id])).filter((r) => !rel.own || r.status === 'applied').map((r) => ({ ...r, initiator_name: v.dir.name(r.initiated_by), approver_name: v.dir.name(r.decided_by) }));
  const versions = [];
  for (let n = 1; n <= a.version; n++) { const list = n === a.version ? items : await itemsOf(a.id, n); if (list.length && (!rel.own || shownToEmployee)) versions.push({ version: n, items: slim(list) }); }
  const periods = R.periodsFor(cycle, a, emp.joined).map((p) => {
    const done = p.type === 'monthly' ? progress.some((x) => x.period_key === p.key) : reviews.some((x) => x.period_key === p.key && x.status === 'submitted');
    return { ...p, done, open: p.from <= today(), state: done ? 'done' : p.due < today() ? 'overdue' : p.from <= today() ? 'open' : 'upcoming' };
  });
  const stage = R.stageOf(a, cycle, today());
  const active = cycle.status === 'active';
  const acknowledged = !c.require_ack || a.ack_version > 0;
  const tracking = active && acknowledged && (a.status === 'active' || (!c.require_ack && a.status === 'pending_ack'));
  const allocate = rel.evaluator || rel.manager || rel.hr;
  const pendingRevision = revisions.some((r) => r.status === 'pending_hr');
  const can = {
    edit: active && allocate && ['draft', 'returned', 'pending_ack'].includes(a.status) && a.ack_version === 0,
    approve: active && rel.hr && a.status === 'pending_approval',
    acknowledge: active && rel.own && (a.status === 'pending_ack' || (a.status === 'active' && a.ack_version < a.version)),
    raise: active && rel.own && ['pending_ack', 'active'].includes(a.status),
    progress: tracking && rel.own && a.manager_status !== 'submitted',
    feedback: tracking && (rel.evaluator || rel.hr),
    review: tracking && (rel.evaluator || rel.hr),
    comment: active && rel.secondary,
    self: tracking && rel.own && a.self_status === 'pending' && stage === 'self_open',
    supplement: active && rel.own && a.self_status === 'submitted' && a.status !== 'completed',
    open_self: tracking && rel.hr && a.self_status === 'pending',
    waive_self: tracking && rel.hr && a.self_status === 'pending',
    clarify: active && rel.evaluator && a.self_status === 'submitted' && a.status !== 'completed',
    assess: active && rel.evaluator && a.status === 'active' && ['submitted', 'waived'].includes(a.self_status) && a.manager_status !== 'submitted',
    moderate: active && !rel.own && a.manager_status === 'submitted' && a.status !== 'completed' && (rel.hr || (rel.hod && c.hod_moderation)),
    finalize: active && rel.hr && a.manager_status === 'submitted' && a.status !== 'completed',
    reopen_self: active && rel.hr && a.self_status !== 'pending' && a.status !== 'completed' && a.manager_status !== 'submitted',
    reopen_manager: active && rel.hr && a.manager_status === 'submitted',
    revise: active && allocate && a.status === 'active' && a.manager_status !== 'submitted' && !pendingRevision,
    decide_revision: active && rel.hr && pendingRevision,
    dispute: rel.own && a.status === 'completed',
    respond: rel.hr,
    reassign: active && (rel.hr || rel.hod) && a.status !== 'completed',
    confirm_applicability: active && (rel.hr || rel.evaluator) && !!a.flags?.department_changed,
    pip: rel.evaluator || rel.hr,
    evidence: active && (rel.own || rel.evaluator) && a.status !== 'completed',
    history: !rel.own || shownToEmployee,
  };
  let attendance = null;
  if (rel.evaluator || rel.hr || rel.own) {
    try {
      const days = Object.values(await attendanceByDate(a.user_id, cycle.start_date, today() < cycle.end_date ? today() : cycle.end_date));
      const count = (list) => days.filter((d) => list.includes(d.status)).length;
      attendance = { present: count(['present', 'late', 'on_duty', 'work_from_home']), half_day: count(['half_day', 'short_attendance']), leave: count(['leave']), absent: count(['absent']) };
    } catch { /* context only */ }
  }
  const pips = (await all("SELECT data FROM entities WHERE type='PerformanceImprovementPlan' AND data::jsonb->>'kra_assignment_id'=$1", [a.id])).map((r) => JSON.parse(r.data))
    .filter((p) => !rel.own || !['draft', 'pending_hr_review'].includes(p.status));
  return {
    assignment: { ...a, stage, stage_label: R.STAGE_LABEL[stage] || stage, flags: a.flags || {} },
    cycle: { id: cycle.id, name: cycle.name, assessment_year: cycle.assessment_year, start_date: cycle.start_date, end_date: cycle.end_date, status: cycle.status, scale: c.scale, categories: c.categories, require_ack: c.require_ack, moderation: c.moderation, competency: c.competency, self_due: c.self_due, manager_due: c.manager_due },
    employee: { ...emp, manager_name: v.dir.name(emp.manager_id), secondary_name: v.dir.name(a.secondary_reviewer_id), assessor_name: v.dir.name(a.assessor_id || emp.manager_id) },
    relation: rel, can, items: withProgress, progress_overall: R.overallProgress(withProgress), progress: progress.map((p) => ({ ...p, reviewed_by_name: v.dir.name(p.reviewed_by) })), reviews, periods,
    competencies: R.applicableCompetencies(c, emp),
    self: selfVisible ? { ...self, competencies: selfComp?.ratings || {} } : null, manager, score, acks, revisions, versions, evidence: await evidenceOf(a.id), attendance, pips,
  };
}

// ── handlers ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const H = {};

H.kr_overview = async ({ p, v }) => {
  const cycles = (await listCycles()).filter((c) => v.isHr || c.status !== 'draft');
  const cycle = cycles.find((c) => c.id === p.cycle_id) || cycles.find((c) => c.status === 'active') || cycles[0] || null;
  const roles = { hr: v.isHr, manager: v.team.size > 0, hod: v.headed.size > 0, management: v.isManagement, employee: !!v.dir.byUser[v.id] };
  let rows = [], mine = null;
  if (cycle) {
    const everything = await cycleRows(cycle, v.dir);
    rows = everything.map((r) => {
      const rel = relation(v, r.user_id, { assessor_id: r.assessor_id, secondary_reviewer_id: r.secondary_reviewer_id }, cycle.config);
      // unfinalised scores go only to those who may open them on the record itself
      const canScore = rel.hr || rel.evaluator || (rel.hod && cycle.config.hod_moderation);
      return { ...r, rel: { own: rel.own, team: rel.manager || rel.evaluator || rel.secondary, department: rel.hod }, visible: rel.view, canScore };
    }).filter((r) => r.visible).map(({ visible, canScore, ...r }) => (r.rel.own && r.stage !== 'completed' ? { ...r, final_score: null, provisional_score: null, category: '' } : canScore ? r : { ...r, provisional_score: null }));
    mine = rows.find((r) => r.rel.own && r.assignment_id)?.assignment_id || null;
    roles.manager = roles.manager || rows.some((r) => r.rel.team);
  }
  const history = (await all('SELECT a.id, a.status, c.name, c.assessment_year, c.start_date, c.end_date, s.final_score, s.category, s.finalized_at FROM kra_assignments a JOIN kra_cycles c ON c.id=a.cycle_id LEFT JOIN kra_scores s ON s.assignment_id=a.id WHERE a.user_id=$1 ORDER BY c.start_date DESC', [v.id]))
    .map((r) => ({ ...r, final_score: r.finalized_at ? Number(r.final_score) : null, category: r.finalized_at ? r.category : '' }));
  const myRow = rows.find((r) => r.rel.own) || null;
  return {
    me: { id: v.id, name: v.name }, roles, today: today(),
    cycles: cycles.map((c) => ({ id: c.id, name: c.name, assessment_year: c.assessment_year, status: c.status, start_date: c.start_date, end_date: c.end_date })),
    cycle: cycle ? { ...cycle, config: v.isHr ? cycle.config : { scale: cycle.config.scale, categories: cycle.config.categories, periods: cycle.config.periods, self_open: cycle.config.self_open, self_due: cycle.config.self_due, manager_due: cycle.config.manager_due, allocation_due: cycle.config.allocation_due, require_ack: cycle.config.require_ack } } : null,
    rows, mine, my_row: myRow, history,
    people: v.isHr || roles.manager || roles.hod ? Object.values(v.dir.byUser).filter((e) => e.status === 'active').map((e) => ({ user_id: e.user_id, name: e.name, code: e.code, department: e.department })).sort((a, b) => a.name.localeCompare(b.name)) : [],
  };
};

H.kr_get = async ({ p, v }) => { const { a, cycle, rel } = await load(v, p.assignment_id); return view(v, a, cycle, rel); };

// ── allocation ──────────────────────────────────────────────
H.kr_employee_form = async ({ p, v }) => {
  const cycle = await loadCycle(p.cycle_id); need(cycle, 'Choose an assessment cycle.');
  const e = v.dir.byUser[p.user_id]; need(e, 'Employee not found.');
  const a = await one('SELECT * FROM kra_assignments WHERE cycle_id=$1 AND user_id=$2', [cycle.id, p.user_id]);
  const rel = relation(v, p.user_id, a, cycle.config);
  forbid(!rel.own && (rel.manager || rel.evaluator || rel.hr), 'Only the reporting manager or HR can create these KRAs.');
  return {
    cycle: { id: cycle.id, name: cycle.name, assessment_year: cycle.assessment_year, start_date: cycle.start_date, end_date: cycle.end_date, allow_duplicate: cycle.config.allow_duplicate },
    employee: { ...e, manager_name: v.dir.name(e.manager_id) }, assignment: a, items: a ? slim(await itemsOf(a.id, a.version)) : [],
    default_start: [cycle.start_date, e.joined].filter(R.isYmd).sort().pop(),
    concerns: a ? await all("SELECT * FROM kra_acknowledgements WHERE assignment_id=$1 AND action <> 'acknowledged' ORDER BY at DESC LIMIT 5", [a.id]) : [],
  };
};

H.kr_save = async ({ p, v }) => {
  const cycle = await loadCycle(p.cycle_id); need(cycle, 'Choose an assessment cycle.'); openCycle(cycle);
  const e = v.dir.byUser[p.user_id]; need(e && e.status === 'active', 'KRAs can only be created for an active employee.');
  need(!e.joined || e.joined <= cycle.end_date, 'This employee joined after the cycle ended.');
  const release = await keyedLock(`kra:u:${cycle.id}:${p.user_id}`);
  try {
    let a = await one('SELECT * FROM kra_assignments WHERE cycle_id=$1 AND user_id=$2', [cycle.id, p.user_id]);
    const rel = relation(v, p.user_id, a, cycle.config);
    forbid(!rel.own && (rel.manager || rel.evaluator || rel.hr), 'Only the reporting manager or HR can create these KRAs.');
    need(!a || (['draft', 'returned', 'pending_ack'].includes(a.status) && a.ack_version === 0), 'These KRAs are already in force. Use “Revise KRAs” to change them.');
    const items = R.cleanItems(p.items, () => uuidv4().slice(0, 12));
    if (p.submit) {
      const errors = R.validateItems(items, { cycle, allowDuplicate: cycle.config.allow_duplicate && !!p.allow_duplicate });
      if (errors.length) throw new Refuse(errors[0], 200, { errors });
    }
    const effective = [cycle.start_date, e.joined].filter(R.isYmd).sort().pop();
    if (!a) {
      a = await insert('kra_assignments', { id: uuidv4(), cycle_id: cycle.id, user_id: p.user_id, manager_id: e.manager_id || null, department: e.department, status: 'draft', version: 1, ack_version: 0, effective_from: effective, self_status: 'pending', manager_status: 'pending', moderation_status: 'pending', flags: {}, created_at: nowIso() });
    }
    const before = slim(await itemsOf(a.id, a.version));
    // a version that has already been sent to the employee or HR is kept; changes go into the next one
    const version = a.flags?.sent_version === a.version ? a.version + 1 : a.version;
    await saveItems(a.id, version, items);
    const approval = cycle.config.approval_required && !rel.hr;
    const status = p.submit ? (approval ? 'pending_approval' : 'pending_ack') : a.status === 'pending_ack' ? 'returned' : a.status;
    await setAssignment(a, { version, status, ...(p.submit ? { submitted_at: nowIso(), flags: { ...a.flags, sent_version: version } } : {}) });
    await audit(actor(v), { assignment: a, action: p.submit ? 'KRAs submitted' : 'KRA draft saved', previous: before.length ? before : null, updated: slim(items), reason: text(p.reason, 500) });
    if (p.submit) {
      await run("UPDATE kra_acknowledgements SET response='Revised and resubmitted', responded_by=$2, responded_at=$3 WHERE assignment_id=$1 AND response IS NULL AND action <> 'acknowledged'", [a.id, v.id, nowIso()]);
      if (approval) await notify(v.dir.hrIds, { title: 'KRAs awaiting HR approval', message: `${v.name} submitted KRAs for ${e.name} (${cycle.name}).` }, v.dir);
      else await notify([p.user_id], { title: 'Your KRAs are ready', message: `${v.name} has assigned your KRAs for ${cycle.name}. Please read them and acknowledge, or ask for clarification.` }, v.dir);
    }
    return { assignment_id: a.id, status: a.status, version };
  } finally { release(); }
};

H.kr_approve = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.hr, 'Only HR can approve KRAs.');
  need(a.status === 'pending_approval', 'These KRAs are not waiting for approval.');
  const remarks = text(p.remarks, 1000);
  need(p.approve || remarks, 'Enter remarks when returning the KRAs.');
  await setAssignment(a, { status: p.approve ? 'pending_ack' : 'returned' });
  await insert('kra_acknowledgements', { id: uuidv4(), assignment_id: a.id, version: a.version, user_id: v.id, action: p.approve ? 'hr_approved' : 'hr_returned', remarks, response: p.approve ? 'Approved' : null, at: nowIso() });
  await audit(actor(v), { assignment: a, action: p.approve ? 'KRAs approved by HR' : 'KRAs returned by HR', reason: remarks });
  if (p.approve) await notify([a.user_id], { title: 'Your KRAs are ready', message: `Your KRAs for ${cycle.name} are approved. Please read and acknowledge them.` }, v.dir);
  else await notify([a.manager_id], { title: 'KRAs returned by HR', message: `HR returned the KRAs of ${v.dir.name(a.user_id)}: ${remarks}` }, v.dir);
  return {};
};

H.kr_ack = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.own, 'Only the employee can acknowledge their KRAs.');
  const action = p.action;
  need(['acknowledged', 'clarification', 'revision'].includes(action), 'Choose acknowledge, ask for clarification or ask for a revision.');
  const remarks = text(p.remarks, 2000);
  need(action === 'acknowledged' || remarks, 'Describe what you need clarified or changed.');
  const first = a.status === 'pending_ack';
  need(first || (a.status === 'active' && (action !== 'acknowledged' || a.ack_version < a.version)), 'There is nothing waiting for your acknowledgement.');
  await insert('kra_acknowledgements', { id: uuidv4(), assignment_id: a.id, version: a.version, user_id: v.id, action, remarks, at: nowIso() });
  if (action === 'acknowledged') await setAssignment(a, { status: 'active', ack_version: a.version, activated_at: a.activated_at || nowIso() });
  else if (first && action === 'revision' && a.ack_version === 0) await setAssignment(a, { status: 'returned' });
  await audit(actor(v), { assignment: a, action: { acknowledged: 'Employee acknowledged receipt', clarification: 'Employee asked for clarification', revision: 'Employee asked for a revision' }[action], reason: remarks });
  const managers = [a.assessor_id || a.manager_id];
  if (action === 'acknowledged') await notify(managers, { title: 'KRAs acknowledged', message: `${v.name} acknowledged their KRAs (version ${a.version}).` }, v.dir);
  else await notify([...managers, ...(managers[0] ? [] : v.dir.hrIds)], { title: action === 'revision' ? 'KRA revision requested' : 'KRA clarification requested', message: `${v.name}: ${remarks}` }, v.dir);
  return {};
};

H.kr_respond = async ({ p, v }) => {
  const row = await one('SELECT * FROM kra_acknowledgements WHERE id=$1', [p.ack_id]); need(row, 'Request not found.');
  const { a, rel } = await load(v, row.assignment_id);
  const dispute = row.action === 'disagreement';
  forbid(rel.hr || (!dispute && (rel.evaluator || rel.manager)), dispute ? 'Only HR responds to a rating disagreement.' : 'Only the manager or HR can respond.');
  const response = text(p.response, 2000); need(response, 'Enter your response.');
  need(!row.response, 'This has already been answered.');
  await update('kra_acknowledgements', 'id', row.id, { response, responded_by: v.id, responded_at: nowIso() });
  await audit(actor(v), { assignment: a, action: dispute ? 'Disagreement answered' : 'Clarification answered', previous: row.remarks, updated: response });
  await notify([a.user_id], { title: dispute ? 'Response to your disagreement' : 'Response to your KRA question', message: response }, v.dir);
  return {};
};

// ── progress and periodic reviews ───────────────────────────
H.kr_progress_save = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.own, 'Only the employee records their progress.');
  need(!cycle.config.require_ack || a.ack_version > 0, 'Acknowledge your KRAs first.');
  need(a.status === 'active' || (!cycle.config.require_ack && a.status === 'pending_ack'), 'Progress can be recorded once your KRAs are active.');
  need(a.manager_status !== 'submitted', 'Your annual assessment has been submitted; progress is closed.');
  const e = v.dir.byUser[a.user_id] || {};
  const period = R.periodsFor(cycle, a, e.joined).find((x) => x.key === p.period_key && x.type === 'monthly');
  need(period, 'Choose the month you are reporting.');
  need(period.from <= today(), 'That month has not started yet.');
  need(cycle.config.allow_late_updates || today() <= period.due, 'The date for this update has passed.');
  const items = await itemsOf(a.id, a.version);
  const entries = (Array.isArray(p.items) ? p.items : []).filter((x) => items.some((i) => i.item_key === x.item_key));
  const rows = [];
  for (const x of entries) {
    const item = items.find((i) => i.item_key === x.item_key);
    const value = x.achievement_value === '' || x.achievement_value === null || x.achievement_value === undefined ? null : Number(x.achievement_value);
    need(value === null || (Number.isFinite(value) && value >= 0), `Enter a valid achievement for “${item.title}”.`);
    const auto = R.achievementPct(item, value);
    const pct = auto ?? (x.progress_pct === '' || x.progress_pct === null || x.progress_pct === undefined ? null : Number(x.progress_pct));
    if (value === null && pct === null && !text(x.work_done) && !text(x.achievement)) continue;
    need(pct === null || (pct >= 0 && pct <= 200), `The progress of “${item.title}” must be between 0 and 200%.`);
    need(text(x.work_done) || text(x.achievement) || value !== null, `Describe the work done on “${item.title}”.`);
    rows.push({ item, value, pct: pct ?? 0, x });
  }
  need(rows.length, 'Fill in at least one KRA.');
  for (const { item, value, pct, x } of rows) {
    const old = await one('SELECT * FROM kra_progress WHERE assignment_id=$1 AND period_key=$2 AND item_key=$3', [a.id, period.key, item.item_key]);
    need(!old?.reviewed_at, `Your manager has already reviewed “${item.title}” for this month; it can no longer be changed.`);
    const row = { version: a.version, achievement: text(x.achievement) || (value !== null ? `${value} ${item.unit}` : ''), achievement_value: value, progress_pct: pct, work_done: text(x.work_done), pending_work: text(x.pending_work), challenges: text(x.challenges), remarks: text(x.remarks), submitted_by: v.id, submitted_at: nowIso() };
    if (old) await update('kra_progress', 'id', old.id, row); else await insert('kra_progress', { id: uuidv4(), assignment_id: a.id, period_key: period.key, item_key: item.item_key, ...row });
    await audit(actor(v), { assignment: a, action: `Progress ${old ? 'updated' : 'submitted'}: ${item.title} (${period.label})`, previous: old ? { achievement: old.achievement, progress_pct: Number(old.progress_pct) } : null, updated: { achievement: row.achievement, progress_pct: pct } });
  }
  await notify([a.assessor_id || a.manager_id], { title: 'Progress update received', message: `${v.name} submitted the ${period.label}.`, key: `prog:${a.id}:${period.key}` }, v.dir);
  return { saved: rows.length };
};

H.kr_progress_feedback = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.evaluator || rel.hr, 'Only the reporting manager or HR gives feedback on updates.');
  const feedback = text(p.feedback, 2000); need(feedback, 'Enter your feedback.');
  const rows = await all('SELECT * FROM kra_progress WHERE assignment_id=$1 AND period_key=$2', [a.id, p.period_key]);
  need(rows.length, 'There is no update for that month yet.');
  await run('UPDATE kra_progress SET manager_feedback=$3, reviewed_by=$4, reviewed_at=$5 WHERE assignment_id=$1 AND period_key=$2', [a.id, p.period_key, feedback, v.id, nowIso()]);
  await audit(actor(v), { assignment: a, action: `Monthly update reviewed (${p.period_key})`, previous: rows[0].manager_feedback, updated: feedback });
  await notify([a.user_id], { title: 'Feedback on your progress update', message: feedback }, v.dir);
  return {};
};

H.kr_review_save = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.evaluator || rel.hr, 'Only the reporting manager (or assigned assessor) or HR records a review.');
  need(a.status === 'active' || (!cycle.config.require_ack && a.status === 'pending_ack'), 'Reviews start once the KRAs are active.');
  const period = R.periodsFor(cycle, a, v.dir.byUser[a.user_id]?.joined).find((x) => x.key === p.period_key && x.type !== 'monthly');
  need(period, 'Choose a quarterly or half-yearly review period.');
  need(period.from <= today(), 'That period has not started yet.');
  const old = await one('SELECT * FROM kra_reviews WHERE assignment_id=$1 AND period_key=$2', [a.id, period.key]);
  need(old?.status !== 'submitted', 'This review has been submitted. Previous reviews are kept as they are.');
  const items = await itemsOf(a.id, a.version);
  const entries = items.map((i) => {
    const x = (p.items || []).find((y) => y.item_key === i.item_key) || {};
    const rating = x.rating === '' || x.rating === null || x.rating === undefined ? null : Number(x.rating);
    need(rating === null || R.validRating(cycle.config, rating), 'Choose a rating from the rating scale.');
    return { item_key: i.item_key, title: i.title, target: i.target, weightage: i.weightage, achievement: text(x.achievement), achievement_pct: x.achievement_pct === '' || x.achievement_pct === undefined || x.achievement_pct === null ? null : Number(x.achievement_pct), comment: text(x.comment), rating };
  });
  const score = R.weightedScore(items, Object.fromEntries(entries.map((x) => [x.item_key, x.rating])), cycle.config).score;
  if (p.submit) {
    need(entries.every((x) => x.achievement && x.comment), 'Record the achievement and your comment for every KRA.');
    need(period.type !== 'half_yearly' || score !== null, 'A half-yearly assessment needs a rating for every KRA.');
    need(text(p.summary), 'Add the overall review summary.');
  }
  const row = { type: period.type, version: a.version, items: entries, gaps: text(p.gaps), corrective_actions: text(p.corrective_actions), summary: text(p.summary), interim_score: score, status: p.submit ? 'submitted' : 'draft', reviewer_id: v.id, submitted_at: p.submit ? nowIso() : null, updated_at: nowIso() };
  if (old) await update('kra_reviews', 'id', old.id, row); else await insert('kra_reviews', { id: uuidv4(), assignment_id: a.id, period_key: period.key, ...row });
  await audit(actor(v), { assignment: a, action: `${period.label} ${p.submit ? 'submitted' : 'saved'}`, previous: old ? { items: old.items, interim_score: old.interim_score } : null, updated: { items: entries, interim_score: score } });
  if (p.submit) await notify([a.user_id], { title: `${period.label} recorded`, message: `Your ${period.label.toLowerCase()} has been recorded. Open KRA Management to read the feedback.` }, v.dir);
  return { interim_score: score };
};

H.kr_review_comment = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.secondary, 'Only the secondary reviewer adds this comment.');
  const row = await one("SELECT * FROM kra_reviews WHERE assignment_id=$1 AND period_key=$2 AND status='submitted'", [a.id, p.period_key]);
  need(row, 'Comments can be added to a submitted review.');
  const comment = text(p.comment, 2000); need(comment, 'Enter your comment.');
  await update('kra_reviews', 'id', row.id, { secondary_comment: comment, secondary_by: v.id });
  await audit(actor(v), { assignment: a, action: `Secondary reviewer comment (${p.period_key})`, previous: row.secondary_comment, updated: comment });
  return {};
};

H.kr_evidence_add = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.own || rel.evaluator, 'Only the employee or the assessor attaches evidence.');
  need(a.status !== 'completed', 'The assessment is complete.');
  const url = text(p.url, 800), name = text(p.name, 160);
  need(url && /^(https?:\/\/|\/)/i.test(url) && name, 'Attach a file or enter a web link with a name.');
  await insert('kra_evidence', { id: uuidv4(), assignment_id: a.id, item_key: text(p.item_key, 60) || null, context: text(p.context, 40) || (rel.own ? 'employee' : 'manager'), name, url, uploaded_by: v.id, at: nowIso() });
  await audit(actor(v), { assignment: a, action: `Evidence attached: ${name}` });
  return {};
};

// ── self-assessment ─────────────────────────────────────────
H.kr_open_self = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.hr, 'Only HR opens a self-assessment early.');
  need(a.status === 'active' && a.self_status === 'pending', 'The self-assessment cannot be opened for this record.');
  await setAssignment(a, { flags: { ...a.flags, self_open: true } });
  await audit(actor(v), { assignment: a, action: 'Self-assessment opened' });
  await notify([a.user_id], { title: 'Self-assessment started', message: `Your self-assessment for ${cycle.name} is open${cycle.config.self_due ? `, due ${cycle.config.self_due}` : ''}.` }, v.dir);
  return {};
};
H.kr_waive_self = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.hr, 'Only HR can waive a self-assessment.');
  need(a.status === 'active' && a.self_status === 'pending', 'The self-assessment cannot be waived for this record.');
  const reason = text(p.reason, 1000); need(reason, 'Give the reason.');
  await setAssignment(a, { self_status: 'waived' });
  await audit(actor(v), { assignment: a, action: 'Self-assessment waived', reason });
  await notify([a.assessor_id || a.manager_id], { title: 'Manager assessment pending', message: `HR waived the self-assessment of ${v.dir.name(a.user_id)}; you can assess now.` }, v.dir);
  return {};
};

const SELF_OVERALL = ['achievements', 'improvements', 'skills', 'responsibilities', 'training', 'goals'];
H.kr_self_save = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.own, 'Only the employee writes the self-assessment.');
  need(a.self_status === 'pending', 'Your self-assessment has been submitted and is locked. You can add a supplementary comment.');
  need(a.status === 'active' && R.stageOf(a, cycle, today()) === 'self_open', 'The self-assessment is not open yet.');
  const items = await itemsOf(a.id, a.version);
  const entries = items.map((i) => {
    const x = (p.items || []).find((y) => y.item_key === i.item_key) || {};
    const value = x.actual_value === '' || x.actual_value === null || x.actual_value === undefined ? null : Number(x.actual_value);
    const auto = R.achievementPct(i, value);
    const pct = auto ?? (x.achievement_pct === '' || x.achievement_pct === null || x.achievement_pct === undefined ? null : Number(x.achievement_pct));
    const rating = x.rating === '' || x.rating === null || x.rating === undefined ? null : Number(x.rating);
    need(rating === null || R.validRating(cycle.config, rating), 'Choose a rating from the rating scale.');
    need(pct === null || (pct >= 0 && pct <= 200), `The achievement of “${i.title}” must be between 0 and 200%.`);
    return { item_key: i.item_key, title: i.title, target: i.target, actual: text(x.actual), actual_value: value, achievement_pct: pct, accomplishments: text(x.accomplishments), challenges: text(x.challenges), shortfall_reason: text(x.shortfall_reason), additional: text(x.additional), rating };
  });
  const overall = Object.fromEntries(SELF_OVERALL.map((k) => [k, text(p.overall?.[k])]));
  if (p.submit) {
    for (const x of entries) {
      need(x.actual || x.actual_value !== null, `Enter the actual achievement for “${x.title}”.`);
      need(x.achievement_pct !== null, `Enter the percentage of target achieved for “${x.title}”.`);
      need(x.accomplishments, `Describe your key accomplishments for “${x.title}”.`);
      need(x.rating !== null, `Give your own rating for “${x.title}”.`);
      need(x.achievement_pct >= 100 || x.shortfall_reason, `Explain the shortfall on “${x.title}”.`);
    }
    need(overall.achievements, 'Describe your major achievements during the year.');
  }
  const old = await one('SELECT * FROM kra_self_assessments WHERE assignment_id=$1', [a.id]);
  const row = { items: entries, overall, updated_at: nowIso(), submitted_at: p.submit ? nowIso() : null };
  if (old) await update('kra_self_assessments', 'assignment_id', a.id, row); else await insert('kra_self_assessments', { assignment_id: a.id, supplements: [], history: [], ...row });
  if (p.competencies) await saveCompetency(a.id, 'self', p.competencies, cycle, v);
  if (p.submit) {
    await setAssignment(a, { self_status: 'submitted' });
    await audit(actor(v), { assignment: a, action: 'Self-assessment submitted', updated: { items: entries, overall } });
    await notify([a.assessor_id || a.manager_id, ...(a.assessor_id || a.manager_id ? [] : v.dir.hrIds)], { title: 'Manager assessment pending', message: `${v.name} submitted their self-assessment. Please complete your assessment${cycle.config.manager_due ? ` by ${cycle.config.manager_due}` : ''}.` }, v.dir);
  }
  return {};
};

async function saveCompetency(assignmentId, role, ratings, cycle, v) {
  const a = await one('SELECT user_id FROM kra_assignments WHERE id=$1', [assignmentId]);
  const allowed = R.applicableCompetencies(cycle.config, v.dir.byUser[a.user_id]);
  const clean = Object.fromEntries(allowed.map((c) => [c.id, Number(ratings?.[c.id])]).filter(([, r]) => R.validRating(cycle.config, r)));
  await run('INSERT INTO kra_competency_assessments(assignment_id,by_role,ratings,updated_by,updated_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT (assignment_id,by_role) DO UPDATE SET ratings=$3, updated_by=$4, updated_at=$5', [assignmentId, role, JSON.stringify(clean), v.id, nowIso()]);
  return { allowed, clean };
}

H.kr_self_supplement = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.own, 'Only the employee adds a supplementary comment.');
  need(a.self_status === 'submitted' && a.status !== 'completed', 'Supplementary comments apply to a submitted self-assessment.');
  const comment = text(p.comment, 2000); need(comment, 'Enter your comment.');
  const row = await one('SELECT supplements FROM kra_self_assessments WHERE assignment_id=$1', [a.id]);
  await update('kra_self_assessments', 'assignment_id', a.id, { supplements: [...(row?.supplements || []), { by: v.id, name: v.name, comment, at: nowIso() }] });
  await audit(actor(v), { assignment: a, action: 'Supplementary comment added', updated: comment });
  await notify([a.assessor_id || a.manager_id], { title: 'Supplementary comment', message: `${v.name}: ${comment}` }, v.dir);
  return {};
};
H.kr_clarify = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.evaluator, 'Only the assessor asks for clarification.');
  need(a.self_status === 'submitted' && a.status !== 'completed', 'Clarification applies to a submitted self-assessment.');
  const question = text(p.question, 2000); need(question, 'Enter your question.');
  const row = await one('SELECT supplements FROM kra_self_assessments WHERE assignment_id=$1', [a.id]);
  await update('kra_self_assessments', 'assignment_id', a.id, { supplements: [...(row?.supplements || []), { by: v.id, name: v.name, question, at: nowIso() }] });
  await audit(actor(v), { assignment: a, action: 'Clarification requested on the self-assessment', updated: question });
  await notify([a.user_id], { title: 'Your manager asked for clarification', message: question }, v.dir);
  return {};
};

// ── manager assessment, moderation, result ──────────────────
H.kr_manager_save = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.evaluator, 'Only the reporting manager (or the assigned assessor) can assess.');
  need(a.status === 'active', 'This record is not open for assessment.');
  need(['submitted', 'waived'].includes(a.self_status), 'The self-assessment has not been submitted yet. HR can waive it if needed.');
  need(a.manager_status !== 'submitted', 'Your assessment has been submitted. HR can reopen it.');
  const items = await itemsOf(a.id, a.version);
  const self = await one('SELECT items FROM kra_self_assessments WHERE assignment_id=$1', [a.id]);
  const old = await one('SELECT * FROM kra_manager_assessments WHERE assignment_id=$1', [a.id]);
  const previous = old?.history?.length ? old.history[old.history.length - 1].items : null;
  const entries = items.map((i) => {
    const x = (p.items || []).find((y) => y.item_key === i.item_key) || {};
    const s = (self?.items || []).find((y) => y.item_key === i.item_key);
    const value = x.verified_value === '' || x.verified_value === null || x.verified_value === undefined ? null : Number(x.verified_value);
    const auto = R.achievementPct(i, value);
    const pct = auto ?? (x.achievement_pct === '' || x.achievement_pct === null || x.achievement_pct === undefined ? null : Number(x.achievement_pct));
    const rating = x.rating === '' || x.rating === null || x.rating === undefined ? null : Number(x.rating);
    need(rating === null || R.validRating(cycle.config, rating), 'Choose a rating from the rating scale.');
    const overrides = !!s && pct !== null && s.achievement_pct !== null && Math.abs(pct - s.achievement_pct) > 0.05;
    const before = previous?.find((y) => y.item_key === i.item_key);
    return { item_key: i.item_key, title: i.title, target: i.target, weightage: i.weightage, verified: text(x.verified), verified_value: value, achievement_pct: pct, rating, remarks: text(x.remarks), strengths: text(x.strengths), improvements: text(x.improvements), development: text(x.development), overrides, justification: text(x.justification), rating_changed_from: before && before.rating !== rating ? before.rating : null, change_reason: text(x.change_reason) };
  });
  const overall = Object.fromEntries(['summary', 'strengths', 'improvements', 'development', 'training_requirement'].map((k) => [k, text(p.overall?.[k])]));
  const comp = await saveCompetency(a.id, 'manager', p.competencies || {}, cycle, v);
  if (p.submit) {
    for (const x of entries) {
      need(x.verified || x.verified_value !== null, `Enter the verified achievement for “${x.title}”.`);
      need(x.achievement_pct !== null, `Enter the achievement percentage for “${x.title}”.`);
      need(x.rating !== null, `Rate “${x.title}”.`);
      need(x.remarks, `Add your remarks on “${x.title}”.`);
      need(!x.overrides || x.justification, `You changed the employee's reported achievement on “${x.title}” — give the justification.`);
      need(x.rating_changed_from === null || x.change_reason, `You changed the rating of “${x.title}” — give the reason.`);
    }
    need(overall.summary, 'Add your overall remarks.');
    need(!(cycle.config.competency?.enabled && Number(cycle.config.competency.weight) > 0) || comp.allowed.every((c) => comp.clean[c.id]), 'Rate every competency: they count towards the final score.');
  }
  const row = { assessor_id: v.id, items: entries, overall, confidential_note: text(p.confidential_note), updated_at: nowIso(), submitted_at: p.submit ? nowIso() : null };
  if (old) await update('kra_manager_assessments', 'assignment_id', a.id, row); else await insert('kra_manager_assessments', { assignment_id: a.id, history: [], ...row });
  const score = await computeScores(a, cycle, v);
  if (p.submit) {
    await setAssignment(a, { manager_status: 'submitted', moderation_status: 'pending' });
    await audit(actor(v), { assignment: a, action: 'Manager assessment submitted', previous: previous ? { items: previous } : null, updated: { items: entries, score: score.final_score } });
    if (cycle.config.moderation) await notify(v.dir.hrIds, { title: 'HR moderation pending', message: `${v.name} assessed ${v.dir.name(a.user_id)} (${cycle.name}).` }, v.dir);
    else await finalize(a, cycle, v, true);
  }
  return { score: score.final_score };
};

H.kr_moderate = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(!rel.own && (rel.hr || (rel.hod && cycle.config.hod_moderation)), 'You do not have moderation permission for this record.');
  need(a.manager_status === 'submitted' && a.status !== 'completed', 'Moderation happens after the manager assessment and before the result is final.');
  const row = await one('SELECT * FROM kra_manager_assessments WHERE assignment_id=$1', [a.id]);
  const changes = (p.changes || []).filter((c) => row.items.some((i) => i.item_key === c.item_key && Number(c.rating) !== Number(i.rating)));
  need(changes.length, 'Change at least one rating.');
  for (const c of changes) { need(R.validRating(cycle.config, c.rating), 'Choose a rating from the rating scale.'); need(text(c.reason), 'Every rating change requires a reason.'); }
  const log = [];
  const items = row.items.map((i) => {
    const c = changes.find((x) => x.item_key === i.item_key);
    if (!c) return i;
    log.push({ item_key: i.item_key, title: i.title, from: i.rating, to: Number(c.rating), reason: text(c.reason, 1000), by: v.id, by_name: v.name, at: nowIso() });
    return { ...i, original_rating: i.original_rating ?? i.rating, rating: Number(c.rating) };
  });
  await update('kra_manager_assessments', 'assignment_id', a.id, { items, updated_at: nowIso() });
  const score = await computeScores(a, cycle, v);
  const existing = await one('SELECT moderation FROM kra_scores WHERE assignment_id=$1', [a.id]);
  await update('kra_scores', 'assignment_id', a.id, { moderation: [...(existing?.moderation || []), ...log] });
  for (const l of log) await audit(actor(v), { assignment: a, action: `Rating moderated: ${l.title}`, previous: l.from, updated: l.to, reason: l.reason });
  await notify([row.assessor_id], { title: 'Ratings moderated', message: `${v.name} moderated ${log.length} rating(s) for ${v.dir.name(a.user_id)}.` }, v.dir);
  return { score: score.final_score };
};
H.kr_finalize = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.hr, 'Only HR finalises results.');
  need(a.manager_status === 'submitted' && a.status !== 'completed', 'There is no assessment waiting to be finalised.');
  await finalize(a, cycle, v);
  return {};
};
H.kr_reopen = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.hr, 'Only HR can reopen a submitted assessment.');
  const reason = text(p.reason, 1000); need(reason, 'Give the reason for reopening.');
  if (p.which === 'self') {
    need(a.self_status !== 'pending' && a.manager_status !== 'submitted', 'The self-assessment cannot be reopened now.');
    const row = await one('SELECT * FROM kra_self_assessments WHERE assignment_id=$1', [a.id]);
    if (row) await update('kra_self_assessments', 'assignment_id', a.id, { history: [...row.history, { items: row.items, overall: row.overall, submitted_at: row.submitted_at, reopened_at: nowIso(), reason }], submitted_at: null });
    await setAssignment(a, { self_status: 'pending', flags: { ...a.flags, self_open: true } });
    await notify([a.user_id], { title: 'Self-assessment reopened', message: reason }, v.dir);
  } else {
    need(a.manager_status === 'submitted', 'The manager assessment has not been submitted.');
    const row = await one('SELECT * FROM kra_manager_assessments WHERE assignment_id=$1', [a.id]);
    const score = numeric(await one('SELECT * FROM kra_scores WHERE assignment_id=$1', [a.id]), ['final_score']);
    await update('kra_manager_assessments', 'assignment_id', a.id, { history: [...row.history, { items: row.items, overall: row.overall, submitted_at: row.submitted_at, final_score: score?.final_score ?? null, reopened_at: nowIso(), reason }], submitted_at: null });
    await update('kra_scores', 'assignment_id', a.id, { finalized_at: null, finalized_by: null });
    await setAssignment(a, { manager_status: 'pending', status: 'active', moderation_status: 'pending' });
    await notify([row.assessor_id], { title: 'Assessment reopened', message: `${v.dir.name(a.user_id)}: ${reason}` }, v.dir);
  }
  await audit(actor(v), { assignment: a, action: `${p.which === 'self' ? 'Self' : 'Manager'} assessment reopened`, reason });
  return {};
};
H.kr_dispute = async ({ p, v }) => {
  const { a, rel } = await load(v, p.assignment_id);
  forbid(rel.own, 'Only the employee can raise a disagreement.');
  need(a.status === 'completed', 'A disagreement can be raised once the result is final.');
  const remarks = text(p.remarks, 3000); need(remarks.length >= 10, 'Explain what you disagree with.');
  need(!(await one("SELECT id FROM kra_acknowledgements WHERE assignment_id=$1 AND action='disagreement' AND response IS NULL", [a.id])), 'Your disagreement is already with HR.');
  await insert('kra_acknowledgements', { id: uuidv4(), assignment_id: a.id, version: a.version, user_id: v.id, action: 'disagreement', remarks, at: nowIso() });
  await audit(actor(v), { assignment: a, action: 'Rating disagreement raised', updated: remarks });
  await notify(v.dir.hrIds, { title: 'Rating disagreement', message: `${v.name} disagrees with their assessment: ${remarks}` }, v.dir);
  return {};
};

// ── revisions, reassignment, transfers ──────────────────────
async function applyRevision(a, cycle, rev, v) {
  const version = a.version + 1;
  await saveItems(a.id, version, rev.proposed);
  await setAssignment(a, { version, flags: { ...a.flags, sent_version: version, department_changed: null }, submitted_at: nowIso(), ...(cycle.config.require_ack ? {} : { ack_version: version }) });
  await update('kra_revisions', 'id', rev.id, { status: 'applied', to_version: version, decided_at: nowIso(), decided_by: v.id, effective_from: rev.effective_from || today() });
  await notify([a.user_id], { title: 'Your KRAs were revised', message: `Revised KRAs are effective from ${rev.effective_from || today()}: ${rev.reason}. Please read and acknowledge them.` }, v.dir);
}
H.kr_revise = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.evaluator || rel.manager || rel.hr, 'Only the reporting manager or HR can revise KRAs.');
  need(a.status === 'active', 'Only KRAs in force are revised this way.');
  need(a.manager_status !== 'submitted', 'The annual assessment is submitted; KRAs can no longer change.');
  need(!(await one("SELECT id FROM kra_revisions WHERE assignment_id=$1 AND status='pending_hr'", [a.id])), 'A revision is already waiting for HR.');
  const reason = text(p.reason, 2000); need(reason, 'A reason is required for a revision.');
  const effective = text(p.effective_from, 10) || today(); need(R.isYmd(effective) && effective >= cycle.start_date && effective <= cycle.end_date, 'Choose an effective date inside the cycle.');
  const previous = slim(await itemsOf(a.id, a.version));
  const proposed = R.cleanItems(p.items, () => uuidv4().slice(0, 12));
  const errors = R.validateItems(proposed, { cycle, allowDuplicate: cycle.config.allow_duplicate && !!p.allow_duplicate });
  if (errors.length) throw new Refuse(errors[0], 200, { errors });
  need(JSON.stringify(previous) !== JSON.stringify(slim(proposed)), 'Nothing has been changed.');
  const rev = await insert('kra_revisions', { id: uuidv4(), assignment_id: a.id, from_version: a.version, status: 'pending_hr', reason, previous, proposed, effective_from: effective, initiated_by: v.id, initiated_at: nowIso() });
  await audit(actor(v), { assignment: a, action: 'KRA revision proposed', previous, updated: slim(proposed), reason });
  if (!cycle.config.revision_approval || rel.hr) await applyRevision(a, cycle, rev, v);
  else await notify(v.dir.hrIds, { title: 'KRA revision awaiting approval', message: `${v.name} proposed a revision for ${v.dir.name(a.user_id)}: ${reason}` }, v.dir);
  return { applied: !cycle.config.revision_approval || rel.hr };
};
H.kr_revision_decide = async ({ p, v }) => {
  const rev = await one('SELECT * FROM kra_revisions WHERE id=$1', [p.revision_id]); need(rev, 'Revision not found.');
  const { a, cycle, rel } = await load(v, rev.assignment_id); openCycle(cycle);
  forbid(rel.hr && rev.initiated_by !== v.id, 'Another HR user must decide this revision.');
  need(rev.status === 'pending_hr', 'This revision has been decided.');
  const remarks = text(p.remarks, 1000); need(p.approve || remarks, 'Enter remarks when rejecting.');
  await update('kra_revisions', 'id', rev.id, { remarks });
  if (p.approve) await applyRevision(a, cycle, rev, v);
  else { await update('kra_revisions', 'id', rev.id, { status: 'rejected', decided_by: v.id, decided_at: nowIso() }); await notify([rev.initiated_by], { title: 'KRA revision rejected', message: `${v.dir.name(a.user_id)}: ${remarks}` }, v.dir); }
  await audit(actor(v), { assignment: a, action: p.approve ? 'KRA revision approved' : 'KRA revision rejected', reason: remarks });
  return {};
};
H.kr_reassign = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.hr || rel.hod, 'Only HR or the department head reassigns assessment responsibility.');
  need(a.status !== 'completed', 'The assessment is complete.');
  const reason = text(p.reason, 1000); need(reason, 'Give the reason.');
  const check = (id) => { if (!id) return null; need(v.dir.byUser[id]?.status === 'active' || v.dir.users[id], 'Choose an active colleague.'); need(id !== a.user_id, 'An employee cannot assess themselves.'); return id; };
  const patch = {};
  if (p.assessor_id !== undefined) patch.assessor_id = check(p.assessor_id);
  if (p.secondary_reviewer_id !== undefined) patch.secondary_reviewer_id = check(p.secondary_reviewer_id);
  need(Object.keys(patch).length, 'Nothing to change.');
  const before = { assessor: v.dir.name(a.assessor_id || a.manager_id), secondary: v.dir.name(a.secondary_reviewer_id) };
  await setAssignment(a, patch);
  await audit(actor(v), { assignment: a, action: 'Assessment responsibility changed', previous: before, updated: { assessor: v.dir.name(a.assessor_id || a.manager_id), secondary: v.dir.name(a.secondary_reviewer_id) }, reason });
  await notify([patch.assessor_id, patch.secondary_reviewer_id], { title: 'KRA review assigned to you', message: `${v.dir.name(a.user_id)} (${cycle.name}): ${reason}` }, v.dir);
  return {};
};
H.kr_confirm_applicability = async ({ p, v }) => {
  const { a, cycle, rel } = await load(v, p.assignment_id); openCycle(cycle);
  forbid(rel.hr || rel.evaluator, 'Only the manager or HR confirms this.');
  need(a.flags?.department_changed, 'There is no transfer to confirm.');
  const remarks = text(p.remarks, 1000); need(remarks, 'Record why the existing KRAs still apply.');
  await audit(actor(v), { assignment: a, action: 'Existing KRAs confirmed after transfer', previous: a.flags.department_changed, reason: remarks });
  await setAssignment(a, { flags: { ...a.flags, department_changed: null } });
  return {};
};

// ── performance improvement plans (the existing PIP records) ─
const PIP_MOVES = {
  draft: ['pending_hr_review'], pending_hr_review: ['active', 'draft', 'closed'], active: ['under_review', 'extended', 'successfully_completed', 'not_satisfactory', 'closed'],
  under_review: ['active', 'extended', 'successfully_completed', 'not_satisfactory', 'closed'], extended: ['under_review', 'successfully_completed', 'not_satisfactory', 'closed'],
  successfully_completed: ['closed'], not_satisfactory: ['extended', 'closed'], closed: [],
};
H.kr_pip_save = async ({ p, v }) => {
  const { a, rel } = await load(v, p.assignment_id);
  forbid(rel.evaluator || rel.hr, 'Only the reporting manager or HR can recommend a plan.');
  const old = p.pip_id ? await one("SELECT data FROM entities WHERE type='PerformanceImprovementPlan' AND id=$1 AND data::jsonb->>'kra_assignment_id'=$2", [p.pip_id, a.id]) : null;
  const prev = old ? JSON.parse(old.data) : null;
  need(!p.pip_id || prev, 'Plan not found.');
  need(!prev || prev.status === 'draft', 'Only a draft plan can be edited.');
  const items = await itemsOf(a.id, a.version);
  const chosen = items.filter((i) => (p.item_keys || []).includes(i.item_key));
  const data = {
    id: prev?.id || uuidv4(), source: 'kra', kra_assignment_id: a.id, employee_user_id: a.user_id, manager_user_id: prev?.manager_user_id || a.assessor_id || a.manager_id || v.id,
    kra_item_keys: chosen.map((i) => i.item_key), performance_gaps: text(p.performance_gaps), reason: text(p.reason), expected_improvement: text(p.expected_improvement), improvement_targets: text(p.improvement_targets),
    start_date: text(p.start_date, 10), end_date: text(p.end_date, 10), review_frequency: text(p.review_frequency, 60), manager_remarks: text(p.manager_remarks), hr_remarks: prev?.hr_remarks || '', final_outcome: '',
    pip_goals: chosen.map((i) => ({ goal_description: i.title, target_outcome: text(p.improvement_targets, 500), timeline: text(p.end_date, 10), status: 'pending' })),
    review_checkpoints: prev?.review_checkpoints || [], status: p.submit ? 'pending_hr_review' : 'draft', history: prev?.history || [],
  };
  if (p.submit) {
    need(chosen.length, 'Select the KRAs that are not being met.');
    for (const [k, label] of [['performance_gaps', 'performance gaps'], ['reason', 'reason and documented justification'], ['expected_improvement', 'expected improvement'], ['improvement_targets', 'measurable targets'], ['review_frequency', 'review frequency'], ['manager_remarks', 'manager remarks']]) need(data[k], `Enter the ${label}.`);
    need(R.isYmd(data.start_date) && R.isYmd(data.end_date) && data.end_date > data.start_date, 'Enter the improvement period.');
  }
  data.history = [...data.history, { at: nowIso(), by: v.id, by_name: v.name, status: data.status }];
  if (prev) await run("UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3", [JSON.stringify(data), data.status, data.id]);
  else await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'PerformanceImprovementPlan',$2,$3,$4)", [data.id, a.user_id, data.status, JSON.stringify(data)]);
  await audit(actor(v), { assignment: a, action: `Improvement plan ${p.submit ? 'sent to HR' : 'saved'}`, previous: prev, updated: data, reason: data.reason });
  if (p.submit) await notify(v.dir.hrIds, { title: 'Improvement plan awaiting HR review', message: `${v.name} recommended a plan for ${v.dir.name(a.user_id)}.` }, v.dir);
  return { pip_id: data.id };
};
H.kr_pip_action = async ({ p, v }) => {
  const row = await one("SELECT data FROM entities WHERE type='PerformanceImprovementPlan' AND id=$1", [p.pip_id]); need(row, 'Plan not found.');
  const pip = JSON.parse(row.data); need(pip.source === 'kra', 'Manage this plan on the PIP page.');
  const { a, rel } = await load(v, pip.kra_assignment_id);
  const to = p.status;
  need((PIP_MOVES[pip.status] || []).includes(to), 'That step is not possible from the current status.');
  const hrStep = pip.status === 'pending_hr_review' || ['successfully_completed', 'not_satisfactory', 'closed', 'extended'].includes(to);
  forbid(hrStep ? rel.hr : rel.hr || rel.evaluator, hrStep ? 'This step needs HR.' : 'Only the manager or HR can do this.');
  const remarks = text(p.remarks); need(remarks, 'Enter remarks for this step.');
  if (to === 'extended') need(R.isYmd(p.end_date) && p.end_date > pip.end_date, 'Choose a later end date.');
  const next = { ...pip, status: to, ...(rel.hr ? { hr_remarks: remarks } : { manager_remarks: remarks }), ...(to === 'extended' ? { end_date: p.end_date } : {}), ...(['successfully_completed', 'not_satisfactory', 'closed'].includes(to) ? { final_outcome: remarks } : {}),
    review_checkpoints: [...(pip.review_checkpoints || []), { review_date: today(), outcome: to, notes: remarks }], history: [...(pip.history || []), { at: nowIso(), by: v.id, by_name: v.name, status: to, remarks }] };
  await run("UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3", [JSON.stringify(next), to, pip.id]);
  await audit(actor(v), { assignment: a, action: 'Improvement plan status changed', previous: pip.status, updated: to, reason: remarks });
  await notify([...(to === 'draft' || to === 'pending_hr_review' ? [] : [a.user_id]), pip.manager_user_id], { title: 'Improvement plan update', message: `${v.dir.name(a.user_id)}: ${to.replace(/_/g, ' ')} — ${remarks}` }, v.dir);
  return {};
};
H.kr_pips = async ({ v }) => {
  const rows = (await all("SELECT data FROM entities WHERE type='PerformanceImprovementPlan' AND data::jsonb->>'source'='kra' ORDER BY created_at DESC")).map((r) => JSON.parse(r.data));
  const visible = rows.filter((x) => v.isHr || x.manager_user_id === v.id || v.team.has(x.employee_user_id) || (x.employee_user_id === v.id && !['draft', 'pending_hr_review'].includes(x.status)));
  return { pips: visible.map((x) => ({ ...x, employee_name: v.dir.name(x.employee_user_id), department: v.dir.byUser[x.employee_user_id]?.department || '', manager_name: v.dir.name(x.manager_user_id) })) };
};

// ── configuration (HR) ──────────────────────────────────────
const hrOnly = (v) => forbid(v.isHr, 'HR or admin access is required.');
H.kr_settings_get = async ({ v }) => { hrOnly(v); return { settings: await settings(), departments: R.DEPARTMENT_TEMPLATES }; };
H.kr_settings_save = async ({ p, v }) => {
  hrOnly(v);
  const before = await settings();
  const next = { ...before, ...pickConfig(p.settings), periods: [] };
  const errors = R.validateConfig(next, '', '');
  if (errors.length) throw new Refuse(errors[0], 200, { errors });
  await run("INSERT INTO kra_settings(id,data,updated_at) VALUES('default',$1,$2) ON CONFLICT (id) DO UPDATE SET data=$1, updated_at=$2", [JSON.stringify(next), nowIso()]);
  await audit(actor(v), { action: 'KRA settings changed', previous: before, updated: next });
  return {};
};
H.kr_cycle_save = async ({ p, v }) => {
  hrOnly(v);
  const old = p.cycle_id ? await loadCycle(p.cycle_id) : null;
  need(!p.cycle_id || old, 'Cycle not found.');
  need(!old || ['draft', 'active'].includes(old.status), 'A closed cycle is kept as it is.');
  const name = text(p.name, 160), year = text(p.assessment_year, 40), start = text(p.start_date, 10), end = text(p.end_date, 10);
  need(name && year, 'Enter the cycle name and assessment year.');
  need(R.isYmd(start) && R.isYmd(end) && end > start, 'Enter the cycle start and end dates.');
  need(!old || old.status === 'draft' || (old.start_date === start && old.end_date === end), 'The dates of an active cycle cannot change.');
  const config = { ...(old?.config || await settings()), ...pickConfig(p.config) };
  if (p.rebuild_periods || !config.periods?.length) config.periods = R.buildPeriods(start, end, config);
  const errors = R.validateConfig(config, start, end);
  if (errors.length) throw new Refuse(errors[0], 200, { errors });
  if (old) {
    const started = await one('SELECT 1 AS x FROM kra_scores s JOIN kra_assignments a ON a.id=s.assignment_id WHERE a.cycle_id=$1 AND s.finalized_at IS NOT NULL LIMIT 1', [old.id]);
    need(!started || (JSON.stringify(old.config.scale) === JSON.stringify(config.scale) && JSON.stringify(old.config.categories) === JSON.stringify(config.categories) && JSON.stringify(old.config.competency) === JSON.stringify(config.competency)), 'Results are already final in this cycle, so the rating scale, categories and competency share are fixed.');
    await update('kra_cycles', 'id', old.id, { name, assessment_year: year, start_date: start, end_date: end, config, updated_at: nowIso() });
    await audit(actor(v), { cycle_id: old.id, action: 'Cycle configuration changed', previous: { name: old.name, config: old.config }, updated: { name, config } });
    return { cycle_id: old.id };
  }
  const row = await insert('kra_cycles', { id: uuidv4(), name, assessment_year: year, start_date: start, end_date: end, status: 'draft', config, created_by: v.id, created_at: nowIso() });
  await audit(actor(v), { cycle_id: row.id, action: 'Cycle created', updated: { name, assessment_year: year, start_date: start, end_date: end } });
  return { cycle_id: row.id };
};
H.kr_cycle_status = async ({ p, v }) => {
  hrOnly(v);
  const cycle = await loadCycle(p.cycle_id); need(cycle, 'Cycle not found.');
  const to = p.status;
  const allowed = { draft: ['active'], active: ['closed'], closed: ['archived', 'active'], archived: [] };
  need(allowed[cycle.status].includes(to), 'That change is not possible.');
  const reason = text(p.reason, 1000);
  if (cycle.status === 'closed' && to === 'active') need(reason, 'Give the reason for reopening the cycle.');
  if (to === 'closed') {
    const pending = (await cycleRows(cycle, v.dir)).filter((r) => r.employee_status === 'active' && r.stage !== 'completed');
    if (pending.length && !(p.force && reason)) throw new Refuse(`${pending.length} employee(s) still have mandatory reviews pending. The cycle cannot be closed unless you record an exception.`, 200, { pending: pending.length, needs_exception: true, names: pending.slice(0, 20).map((r) => `${r.name} — ${r.stage_label}`) });
  }
  await update('kra_cycles', 'id', cycle.id, { status: to, closed_at: to === 'closed' ? nowIso() : cycle.closed_at, closure_note: reason || cycle.closure_note, updated_at: nowIso() });
  await audit(actor(v), { cycle_id: cycle.id, action: `Cycle ${to === 'active' ? (cycle.status === 'closed' ? 'reopened' : 'activated') : to}`, previous: cycle.status, updated: to, reason });
  if (to === 'active' && cycle.status === 'draft') {
    const managers = Object.values(v.dir.byUser).filter((e) => e.status === 'active' && e.manager_id).map((e) => e.manager_id);
    await notify(managers, { title: 'KRA creation pending', message: `${cycle.name} is open. Create and submit KRAs for your team${cycle.config.allocation_due ? ` by ${cycle.config.allocation_due}` : ''}.`, key: `open:${cycle.id}` }, v.dir);
  }
  return {};
};
H.kr_templates = async ({ v }) => {
  forbid(v.isHr || v.team.size > 0, 'Only managers and HR use KRA templates.');
  const rows = await all('SELECT * FROM kra_templates ORDER BY department, name');
  return { templates: v.isHr ? rows : rows.filter((t) => t.active), departments: R.DEPARTMENT_TEMPLATES };
};
H.kr_template_save = async ({ p, v }) => {
  hrOnly(v);
  const name = text(p.name, 160), department = text(p.department, 80);
  need(name && department, 'Enter the template name and department.');
  const items = R.cleanItems(p.items, () => uuidv4().slice(0, 12)).filter((i) => i.title);
  need(items.length, 'Add at least one KRA with a title.');
  if (p.template_id) {
    const old = await one('SELECT * FROM kra_templates WHERE id=$1', [p.template_id]); need(old, 'Template not found.');
    await update('kra_templates', 'id', old.id, { name, department, items, active: p.active !== false, updated_at: nowIso() });
    await audit(actor(v), { action: `Template changed: ${name}`, previous: old.items, updated: items });
  } else {
    await insert('kra_templates', { id: uuidv4(), name, department, items, active: true, created_by: v.id, updated_at: nowIso() });
    await audit(actor(v), { action: `Template created: ${name}`, updated: items });
  }
  return {};
};
H.kr_template_delete = async ({ p, v }) => {
  hrOnly(v);
  const old = await one('SELECT * FROM kra_templates WHERE id=$1', [p.template_id]); need(old, 'Template not found.');
  await run('DELETE FROM kra_templates WHERE id=$1', [old.id]);
  await audit(actor(v), { action: `Template deleted: ${old.name}`, previous: old.items });
  return {};
};
H.kr_audit = async ({ p, v }) => {
  if (p.assignment_id) { const { rel } = await load(v, p.assignment_id); forbid(rel.hr || rel.evaluator, 'Only HR and the assessor read the audit trail of a record.'); }
  else hrOnly(v);
  const where = [], args = [];
  if (p.assignment_id) { args.push(p.assignment_id); where.push(`assignment_id=$${args.length}`); }
  if (p.cycle_id) { args.push(p.cycle_id); where.push(`(cycle_id=$${args.length} OR cycle_id IS NULL)`); }
  if (p.q) { args.push(`%${text(p.q, 80)}%`); where.push(`(action ILIKE $${args.length} OR actor_name ILIKE $${args.length})`); }
  const offset = Math.max(0, Number(p.offset) || 0);
  const rows = await all(`SELECT * FROM kra_audit_logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC LIMIT 50 OFFSET ${offset}`, args);
  return { log: rows.map((r) => ({ ...r, employee_name: v.dir.name(r.employee_id) })), offset };
};
H.kr_send_reminders = async ({ v }) => { hrOnly(v); const { sendKraReminders } = await import('../cron/kraReminders.js'); return sendKraReminders(); };
H.kr_export = async ({ p, v }) => {
  const { buildReport } = await import('../utils/kraReports.js');
  const cycle = await loadCycle(p.cycle_id); need(cycle, 'Choose an assessment cycle.');
  const rows = (await cycleRows(cycle, v.dir)).filter((r) => {
    const rel = relation(v, r.user_id, { assessor_id: r.assessor_id, secondary_reviewer_id: r.secondary_reviewer_id }, cycle.config);
    return rel.view;
  });
  const out = await buildReport({ report: p.report, format: p.format === 'pdf' ? 'pdf' : 'xlsx', cycle, rows, filters: p.filters || {}, v, relationOf: (r) => relation(v, r.user_id, { assessor_id: r.assessor_id, secondary_reviewer_id: r.secondary_reviewer_id }, cycle.config) });
  need(!out.error, out.error);
  await audit(actor(v), { cycle_id: cycle.id, action: `Report downloaded: ${out.title} (${out.count} row(s))` });
  return out;
};

// functions that change one record are handled one at a time
const SERIAL = new Set(['kr_approve', 'kr_ack', 'kr_respond', 'kr_progress_save', 'kr_progress_feedback', 'kr_review_save', 'kr_review_comment', 'kr_open_self', 'kr_waive_self', 'kr_self_save', 'kr_self_supplement', 'kr_clarify', 'kr_manager_save', 'kr_moderate', 'kr_finalize', 'kr_reopen', 'kr_dispute', 'kr_revise', 'kr_revision_decide', 'kr_reassign', 'kr_confirm_applicability', 'kr_pip_save', 'kr_pip_action']);

export async function handleKra(name, p, cu, res) {
  if (!cu) return res.status(401).json({ error: 'Unauthorized' });
  const fn = H[name];
  if (!fn) return res.status(400).json({ error: `Unknown function ${name}` });
  const release = SERIAL.has(name) ? await keyedLock(`kra:${p.assignment_id || p.revision_id || p.ack_id || p.pip_id || name}`) : null;
  try {
    const v = await context(cu);
    return res.json({ success: true, ...(await fn({ p: p || {}, v })) });
  } catch (e) {
    if (e instanceof Refuse) return res.status(e.code).json({ success: false, error: e.message, ...e.extra });
    console.error(`[kra/${name}]`, e);
    return res.status(500).json({ success: false, error: 'Something went wrong. Please try again.' });
  } finally { release?.(); }
}
