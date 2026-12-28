// Exit clearance: who gives each department's clearance, the one-screen list an owner works from, asset returns and the
// cancelling of the leaver's asset handover letters.
//   ex_my_clearances { exit_id? }                        cases waiting for me (or one case, with everything I may see of it)
//   ex_return_asset  { exit_id, asset_id, condition }    take back one asset: good | damaged | missing
//
// Owners:
//   working department  the employee's reporting manager
//   Admin / Facilities  everyone with the front desk admin role (plus anyone added in Admin Panel)
//   IT                  everyone whose employee department is IT (plus anyone added in Admin Panel)
//   any other           the people chosen in Admin Panel → Exit Clearance Config; with nobody chosen, HR
// For a test case (@exit.test) only the test logins own anything, so no real person sees it.
import { one, all, run } from '../db.js';
import { isItDept } from '../utils/joiningForms.js';
import { itPeople } from './joiningForms.js';
import { TEST_DOMAIN, testUserIds } from '../utils/exitTest.js';
import { logAssetActivity, auditLog } from '../utils/assetAudit.js';

const OPEN = ['in_notice', 'clearance_pending', 'clearance_done'];
const ENDED = ['withdrawn', 'cancelled', 'manager_rejected', 'hr_rejected', 'completed', 'submitted', 'manager_approved'];
const DONE = ['cleared', 'not_applicable'];
const jparse = (s) => { try { return JSON.parse(s); } catch { return {}; } };

export const deptKind = (key, label = '') => {
  if (key === 'working_department') return 'working';
  if (key === 'admin' || /^\s*(admin|facilit)/i.test(label)) return 'admin';
  if (key === 'it' || isItDept(label)) return 'it';
  return 'chosen';
};

/** Everything needed to work out owners, loaded once per request. */
export async function ownerDirectory() {
  const users = await all('SELECT id, email, role, custom_role FROM users WHERE disabled_at IS NULL');
  const configs = (await all("SELECT data FROM entities WHERE type='ExitClearanceConfig'")).map((r) => jparse(r.data));
  const test = await testUserIds();
  return {
    test,
    active: new Set(users.map((u) => u.id)),
    frontDesk: users.filter((u) => u.role === 'front_desk_admin' || u.custom_role === 'front_desk_admin').map((u) => u.id),
    it: (await itPeople()).map((u) => u.id),
    chosen: new Map(configs.map((c) => [c.dept_key, c.owner_user_ids || []])),
    testLogin: (name) => users.filter((u) => u.email === `${name}@${TEST_DOMAIN}`).map((u) => u.id),
  };
}

/** User ids who clear this department for this person. Empty means HR does. */
export function ownersOf(dir, key, label, { userId, managerId }) {
  const kind = deptKind(key, label);
  let ids;
  if (kind === 'working') ids = [managerId];
  else if (dir.test.has(userId)) ids = kind === 'admin' ? dir.testLogin('frontdesk') : kind === 'it' ? dir.testLogin('it') : (dir.chosen.get(key) || []).filter((id) => dir.test.has(id));
  else {
    const auto = kind === 'admin' ? dir.frontDesk : kind === 'it' ? dir.it : [];
    ids = [...auto, ...(dir.chosen.get(key) || [])].filter((id) => !dir.test.has(id));
  }
  return [...new Set(ids)].filter((id) => id && id !== userId && dir.active.has(id));
}

async function employeeOf(userId) {
  const r = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [userId]);
  return r ? jparse(r.data) : {};
}

export async function assetsHeld(userId) {
  return (await all("SELECT id, data FROM entities WHERE type='Asset' AND data::jsonb->>'assigned_to_user_id'=$1", [userId]))
    .map((r) => ({ ...jparse(r.data), id: r.id }));
}

/** Cancel every live handover letter of someone who is leaving. Returns the letter numbers cancelled. */
export async function cancelAssetLetters(userId, by, byName, reason) {
  const rows = await all("SELECT id, data FROM entities WHERE type='AssetLetter' AND user_id=$1", [userId]);
  const refs = [];
  const at = new Date().toISOString();
  for (const row of rows) {
    const l = jparse(row.data);
    if (!l.id || ['superseded', 'cancelled'].includes(l.status)) continue;
    const upd = { ...l, status: 'cancelled', cancelled_at: at, cancelled_by_name: byName, cancel_reason: reason, history: [...(l.history || []), { at, by, by_name: byName, action: 'cancelled', note: reason }] };
    await run('UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3', [JSON.stringify(upd), 'cancelled', row.id]);
    await auditLog('AssetLetter', row.id, by, 'cancel', { ref_no: l.ref_no, reason });
    refs.push(l.ref_no);
  }
  return refs;
}

async function caseView(x, dir, cu, roles) {
  const ex = jparse(x.data);
  const emp = await employeeOf(x.user_id);
  const who = { userId: x.user_id, managerId: emp.reporting_manager_id };
  const own = cu.id === x.user_id;
  const isHR = !own && roles.some((r) => ['hr', 'admin'].includes(r));
  const overseer = !own && (isHR || roles.includes('management'));
  const departments = Object.entries(ex.clearance_checklist || {}).map(([key, d]) => {
    const owners = ownersOf(dir, key, d.label, who);
    const mine = !own && (owners.includes(cu.id) || (isHR && !owners.length));
    return {
      key, kind: deptKind(key, d.label), label: d.label || key, status: d.status || 'pending', mandatory: d.mandatory !== false,
      items: (d.checklist_items || []).map((i) => ({ id: i.id, label: i.label, checked: !!i.checked })),
      remarks: d.remarks || '', by: d.authorized_by_name || '', at: d.cleared_at || '', mine, can_act: mine || overseer, owner_count: owners.length,
    };
  });
  const sees = (kind) => departments.some((d) => d.kind === kind && d.can_act);
  const held = sees('admin') || sees('it') ? await assetsHeld(x.user_id) : [];
  const access = sees('it') ? (ex.access_checklist || []).filter((i) => i.key !== 'maxvolt_one') : [];
  const letters = sees('admin') ? Number((await one("SELECT COUNT(*) AS n FROM entities WHERE type='AssetLetter' AND user_id=$1 AND COALESCE(status,'') NOT IN ('superseded','cancelled')", [x.user_id])).n) : 0;
  const open = OPEN.includes(ex.status);
  const todo = departments.some((d) => d.mine && open && !DONE.includes(d.status)) || departments.some((d) => d.mine && d.kind === 'it') && access.some((i) => i.status === 'pending');
  return {
    exit_id: x.id, user_id: x.user_id, reference_no: ex.reference_no || '', status: ex.status, open,
    name: ex.employee_snapshot?.name || emp.display_name || 'Employee', code: emp.employee_code || '', designation: emp.designation || '', department: emp.department || '',
    last_working_date: ex.last_working_date || '', departments, todo,
    assets: held.map((a) => ({ id: a.id, name: a.asset_name || 'Asset', code: a.asset_id || '', serial_no: a.serial_number || a.serial_no || '' })),
    returned: (ex.assets || []).filter((a) => a.asset_entity_id).map((a) => ({ name: a.name, condition: a.condition, returned_by: a.returned_by, returned_date: a.returned_date })),
    access, active_letters: letters,
    kt_pending: (ex.kt_items || []).filter((i) => i.v === 2 && i.status !== 'verified').length,
  };
}

export async function handleExitClearance(name, p, cu, res) {
  if (!cu) return res.status(401).json({ error: 'Unauthorized' });
  const u = await one('SELECT role, custom_role, full_name FROM users WHERE id=$1', [cu.id]);
  const roles = [u?.role, u?.custom_role].filter(Boolean);
  const dir = await ownerDirectory();

  if (name === 'ex_my_clearances') {
    const rows = p.exit_id
      ? await all("SELECT id, user_id, data FROM entities WHERE type='Exit' AND id=$1", [p.exit_id])
      : await all("SELECT id, user_id, data FROM entities WHERE type='Exit' ORDER BY created_at DESC");
    const cases = [];
    for (const x of rows) {
      const status = jparse(x.data).status;
      if (!p.exit_id && ENDED.includes(status)) continue;
      // real and test cases never mix in an owner's list
      if (!p.exit_id && dir.test.has(x.user_id) !== dir.test.has(cu.id) && dir.test.has(cu.id)) continue;
      const v = await caseView(x, dir, cu, roles);
      if (p.exit_id) {
        if (!v.departments.some((d) => d.can_act)) return res.json({ success: true, cases: [] });
        cases.push(v);
      } else if (v.departments.some((d) => d.mine) && (v.open || v.todo)) cases.push({ ...v, departments: v.departments.filter((d) => d.mine) });
    }
    cases.sort((a, b) => (b.todo - a.todo) || String(a.last_working_date).localeCompare(String(b.last_working_date)));
    return res.json({ success: true, cases });
  }

  if (name === 'ex_return_asset') {
    const row = await one("SELECT id, user_id, data FROM entities WHERE type='Exit' AND id=$1", [p.exit_id]);
    if (!row) return res.json({ success: false, error: 'Exit case not found' });
    const ex = jparse(row.data);
    if (ENDED.includes(ex.status) && ex.status !== 'completed') return res.json({ success: false, error: 'Assets are taken back once the resignation is approved' });
    const view = await caseView(row, dir, cu, roles);
    if (!view.departments.some((d) => ['admin', 'it'].includes(d.kind) && d.can_act)) return res.status(403).json({ error: 'Only the front desk, IT or HR can take assets back' });
    const condition = String(p.condition || '');
    if (!['good', 'damaged', 'missing'].includes(condition)) return res.json({ success: false, error: 'Say whether the asset came back good, damaged or is missing' });
    const asset = (await assetsHeld(row.user_id)).find((a) => a.id === p.asset_id);
    if (!asset) return res.json({ success: false, error: 'This asset is no longer with the employee' });
    const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    const by = u.full_name || '';
    const missing = condition === 'missing';
    const note = `${missing ? 'Not returned' : 'Returned'} at exit by ${view.name} on ${today}.${p.notes ? ` ${String(p.notes).slice(0, 300)}` : ''}`;
    const { id, ...data } = asset;
    const upd = {
      ...data, id, status: missing ? 'lost' : 'available', assigned_to_user_id: '', return_notes: note, notes: data.notes ? `${data.notes}\n${note}` : note,
      ...(missing ? {} : { condition, returned_condition: condition, returned_date: today }),
    };
    await run('UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3', [JSON.stringify(upd), upd.status, id]);
    await logAssetActivity({ asset_id: id, asset_name: data.asset_name, asset_identifier: data.asset_id, previous_status: data.status || 'assigned', new_status: upd.status, assigned_to_user_id: row.user_id, assigned_to_name: view.name, changed_by_user_id: cu.id, changed_by_name: by, notes: note });
    const record = { id, asset_entity_id: id, name: data.asset_name || 'Asset', serial_no: data.serial_number || data.serial_no || data.asset_id || '', condition, status: missing ? 'missing' : 'returned', returned_date: missing ? '' : today, returned_by: by, notes: String(p.notes || '') };
    const next = { ...ex, assets: [...(ex.assets || []).filter((a) => a.asset_entity_id && a.asset_entity_id !== id), record], audit_log: [...(ex.audit_log || []), { actor_id: cu.id, actor_name: by, action: `Asset ${missing ? 'marked missing' : 'returned'}: ${record.name}`, comment: String(p.notes || ''), timestamp: new Date().toISOString() }] };
    await run('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify(next), row.id]);
    const left = (await assetsHeld(row.user_id)).length;
    const cancelled = left ? [] : await cancelAssetLetters(row.user_id, cu.id, by, 'All assets returned at exit');
    return res.json({ success: true, remaining: left, cancelled_letters: cancelled });
  }
  return res.status(404).json({ error: `Unknown function ${name}` });
}
