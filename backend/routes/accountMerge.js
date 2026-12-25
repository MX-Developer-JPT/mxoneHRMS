// Admin tool (mg_*): merge two accounts of one person. Everything on the removed account moves to the kept one, the
// removed login is disabled, the original rows are saved with the merge, and the merge can be undone.
import { v4 as uuidv4 } from 'uuid';
import { one, all, withTransaction } from '../db.js';
import { planClashes, mergeEmployee, replaceId, suggestDuplicates } from '../utils/accountMergeRules.js';
import { isLeaver } from '../utils/leavers.js';
import { refreshDisabled } from '../utils/accountAccess.js';
import { clearOvertimeCache } from '../utils/overtimeData.js';

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
const fail = (res, error, code = 200) => res.status(code).json({ success: false, error });
const now = () => new Date().toISOString();
const HISTORY = ['AccountMerge', 'AttendanceTransfer', 'AuditLog'];   // records of what happened: never rewritten
const SKIP_TABLES = ['kra_audit_logs', 'kra_notify_log'];

async function accountsList() {
  const every = await all('SELECT id, email, full_name, role, custom_role, disabled_at FROM users');
  const emps = new Map((await all("SELECT user_id, data FROM entities WHERE type='Employee'")).map((r) => { const d = parse(r.data); return [d.user_id || r.user_id, d]; }));
  const count = new Map((await all('SELECT user_id, COUNT(*) AS n FROM entities WHERE user_id IS NOT NULL GROUP BY 1')).map((r) => [r.user_id, Number(r.n)]));
  const byId = new Map(every.map((u) => [u.id, u]));
  const account = (u) => ({ user_id: u.id, email: u.email, name: u.full_name || '', role: u.custom_role || u.role, emp: emps.get(u.id) || null, records: count.get(u.id) || 0, login: !u.disabled_at });
  // an employee record without a working login still shows as a row on the muster, so it must be offered for merging
  const loose = [...emps].filter(([id, d]) => id && !isLeaver(d) && (!byId.has(id) || byId.get(id).disabled_at))
    .map(([id]) => account(byId.get(id) || { id, email: '', full_name: '', role: '', custom_role: '', disabled_at: 'missing' }));
  return [...every.filter((u) => !u.disabled_at).map(account), ...loose];
}
const view = (a) => ({ user_id: a.user_id, email: a.email, login: a.login, role: a.role, records: a.records, name: a.emp?.display_name || a.name || a.email, code: a.emp?.employee_code || '', department: a.emp?.department || '', has_employee: !!a.emp, left: !!a.emp && isLeaver(a.emp) });

async function pairOf(db, p, actor) {
  if (!p.keep_user_id || !p.remove_user_id) return { error: 'Choose both accounts' };
  if (p.keep_user_id === p.remove_user_id) return { error: 'Choose two different accounts' };
  const users = (await db.query('SELECT id, email, full_name, role, custom_role, disabled_at FROM users WHERE id = ANY($1) FOR UPDATE', [[p.keep_user_id, p.remove_user_id]])).rows;
  const keep = users.find((u) => u.id === p.keep_user_id);
  let remove = users.find((u) => u.id === p.remove_user_id);
  if (!remove) {      // an employee record whose login no longer exists
    const orphan = (await db.query("SELECT 1 FROM entities WHERE type='Employee' AND (user_id=$1 OR data::jsonb->>'user_id'=$1)", [p.remove_user_id])).rows.length;
    if (orphan) remove = { id: p.remove_user_id, email: '', full_name: '', role: '', custom_role: '', missing: true };
  }
  if (!keep || !remove) return { error: 'Account not found' };
  if (keep.disabled_at) return { error: 'The account you are keeping is disabled. Keep the one the person signs in with.' };
  if (remove.id === actor.id) return { error: 'You cannot remove the account you are signed in with' };
  if ([remove.role, remove.custom_role].includes('admin')) return { error: 'An admin account cannot be removed by a merge. Keep it, or change its role first.' };
  if (String(remove.id).length < 4) return { error: 'This account id cannot be merged safely' };
  return { keep, remove };
}

/** Everything that would change, without changing it. */
async function plan(db, keep, remove) {
  const sel = (id) => db.query("SELECT id, type, user_id, status, data FROM entities WHERE NOT (type = ANY($1)) AND (user_id=$2 OR strpos(data, $3) > 0) FOR UPDATE", [HISTORY, id, JSON.stringify(id)]).then((r) => r.rows);
  const owner = (r, d) => d.user_id || d.employee_user_id || r.user_id;
  const movingRows = await sel(remove.id);
  const moving = movingRows.map((r) => ({ ...r, data: parse(r.data), raw: r.data }));
  const own = moving.filter((r) => owner(r, r.data) === remove.id);
  const kept = (await sel(keep.id)).map((r) => ({ ...r, data: parse(r.data), raw: r.data })).filter((r) => owner(r, r.data) === keep.id);
  const { dropMoving, dropKept, clashes } = planClashes(own, kept);

  const empOld = own.find((r) => r.type === 'Employee'), empKeep = kept.find((r) => r.type === 'Employee');
  const merged = empOld && empKeep ? mergeEmployee(empKeep.data, empOld.data) : null;

  const counts = {};
  for (const r of moving) if (!dropMoving.has(r.id)) counts[r.type] = (counts[r.type] || 0) + 1;
  const warnings = [];
  const role = (u) => u.custom_role || u.role;
  if (!remove.missing && role(keep) !== role(remove)) warnings.push(`Roles differ: the kept account stays "${role(keep)}" (the removed one is "${role(remove)}").`);
  if (empOld && empKeep && isLeaver(empKeep.data) && !isLeaver(empOld.data)) warnings.push('The account you are keeping is marked as left, and the one you are removing is not. Check you chose the right way round.');
  if (empKeep && empOld && empOld.data.employee_code && empKeep.data.employee_code !== empOld.data.employee_code) warnings.push(`The kept employee code is ${empKeep.data.employee_code || '(none)'}; ${empOld.data.employee_code} is dropped.`);
  return { moving, dropMoving, dropKept, kept, empOld, empKeep, merged, counts, clashes, warnings };
}

const brief = (c) => {
  const days = (d) => `${d.status || 'no status'}${d.check_in_time ? ' with punches' : ''}`;
  if (c.type === 'Attendance') return `Attendance ${c.key}: ${c.use === 'old' ? 'the removed account’s day is used' : 'the kept account’s day stays'} (kept: ${days(c.kept)}; removed: ${days(c.old)})`;
  if (c.type === 'LeaveBalance') { const b = (d) => `available ${d.available ?? d.balance ?? '—'}, used ${d.used ?? '—'}`; return `Leave balance ${c.old.leave_policy_name || c.old.leave_type || ''} ${c.old.year || ''}: the kept one stays (${b(c.kept)}); the other is not added (${b(c.old)})`; }
  if (c.type === 'Payroll') return `Payroll ${c.key.replace('|', '/')}: both accounts have one; the kept account’s stays`;
  return `${c.type}: both accounts have one; the kept account’s stays`;
};
const summary = (pl) => ({ counts: pl.counts, filled: pl.merged?.filled || [], conflicts: pl.clashes.slice(0, 200).map(brief), conflict_total: pl.clashes.length, warnings: pl.warnings });

async function otherTables(db) {
  const cols = (await db.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' AND data_type='text' AND (table_name LIKE 'kra\\_%' OR table_name IN ('notifications','push_subscriptions','device_tokens','files'))")).rows;
  return cols.filter((c) => !SKIP_TABLES.includes(c.table_name) && /(_id|_by)$/.test(c.column_name) && c.column_name !== 'id' && /^[a-z_]+$/.test(c.table_name + c.column_name));
}

async function merge(p, actor) {
  return withTransaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['account-merge']);
    const { keep, remove, error } = await pairOf(db, p, actor);
    if (error) return { error };
    const pl = await plan(db, keep, remove);
    const batchId = uuidv4();
    const snap = { rows: [], removed: [], tables: [], settings: [], mapping_id: '' };
    const full = async (id) => (await db.query('SELECT id, type, user_id, status, data, created_at, updated_at FROM entities WHERE id=$1', [id])).rows[0];
    const setAside = async (id) => { snap.removed.push(await full(id)); await db.query('DELETE FROM entities WHERE id=$1', [id]); };
    const change = async (row, userId, status, data) => {
      snap.rows.push({ id: row.id, user_id: row.user_id, status: row.status, data: row.raw, after: data });
      await db.query('UPDATE entities SET user_id=$1, status=$2, data=$3, updated_at=NOW()::TEXT WHERE id=$4', [userId, status, data, row.id]);
    };

    for (const id of pl.dropKept) await setAside(id);
    for (const r of pl.moving) {
      if (pl.dropMoving.has(r.id)) { await setAside(r.id); continue; }
      let data = replaceId(r.raw, remove.id, keep.id);
      // show the kept person's employee code on their moved records
      const d = parse(data);
      if (pl.empKeep?.data.employee_code && pl.empOld?.data.employee_code && d.user_id === keep.id && d.employee_code === pl.empOld.data.employee_code) data = JSON.stringify({ ...d, employee_code: pl.empKeep.data.employee_code });
      // only an employee record on one side: it moves to the kept account as it is
      await change(r, r.user_id === remove.id ? keep.id : r.user_id, r.status, data);
    }
    if (pl.merged?.filled.length) {
      const cur = await full(pl.empKeep.id);
      const before = snap.rows.find((x) => x.id === cur.id);
      const data = replaceId(JSON.stringify({ ...parse(cur.data), ...Object.fromEntries(pl.merged.filled.map((k) => [k, pl.merged.data[k]])) }), remove.id, keep.id);
      if (before) { before.after = data; await db.query('UPDATE entities SET data=$1 WHERE id=$2', [data, cur.id]); }
      else await change({ ...cur, raw: cur.data }, cur.user_id, cur.status, data);
    }

    // punches the machine still sends under the old code must reach the kept record
    const oldCode = String(pl.empOld?.data.biometric_id || pl.empOld?.data.employee_code || '').trim();
    const keepCodes = [pl.empKeep?.data.biometric_id, pl.empKeep?.data.employee_code].map((c) => String(c || '').trim().toUpperCase());
    if (oldCode && pl.empKeep && !keepCodes.includes(oldCode.toUpperCase())) {
      const taken = (await db.query("SELECT 1 FROM entities WHERE (type='Employee' AND (UPPER(TRIM(data::jsonb->>'employee_code'))=$1 OR UPPER(TRIM(data::jsonb->>'biometric_id'))=$1)) OR (type='BiometricCodeMapping' AND UPPER(TRIM(data::jsonb->>'biometric_code'))=$1) LIMIT 1", [oldCode.toUpperCase()])).rows.length;
      if (!taken) {
        snap.mapping_id = uuidv4();
        await db.query("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'BiometricCodeMapping',$2,'active',$3)", [snap.mapping_id, keep.id, JSON.stringify({ id: snap.mapping_id, biometric_code: oldCode, user_id: keep.id, employee_code: pl.empKeep.data.employee_code, employee_name: pl.empKeep.data.display_name, note: 'Old code after account merge', created_at: now() })]);
      }
    }

    for (const { table_name: t, column_name: c } of await otherTables(db)) {
      // a table may allow one row per person (e.g. one KRA per cycle): such a row stays with the old account
      await db.query('SAVEPOINT mg');
      try {
        // note which rows are the removed account's before moving them, so an undo moves back only those
        const ids = (await db.query(`SELECT to_jsonb(x)->>'id' AS id FROM ${t} x WHERE ${c}=$1`, [remove.id])).rows.map((r) => r.id);
        if (ids.length) { await db.query(`UPDATE ${t} SET ${c}=$1 WHERE ${c}=$2`, [keep.id, remove.id]); snap.tables.push({ t, c, keys: ids }); }
        await db.query('RELEASE SAVEPOINT mg');
      } catch (e) { await db.query('ROLLBACK TO SAVEPOINT mg'); pl.warnings.push(`Some rows in ${t} stay with the removed account because the kept one already has its own.`); }
    }
    for (const s of (await db.query('SELECT key, value FROM settings WHERE strpos(value, $1) > 0', [JSON.stringify(remove.id)])).rows) {
      snap.settings.push(s);
      await db.query('UPDATE settings SET value=$1 WHERE key=$2', [replaceId(s.value, remove.id, keep.id), s.key]);
    }

    // a record with no login, or one already disabled, has no sign-in to switch off
    const user = remove.missing || remove.disabled_at ? null : (await db.query('SELECT email, password, former_email, disabled_at, disabled_reason FROM users WHERE id=$1', [remove.id])).rows[0];
    if (user) await db.query("UPDATE users SET former_email=$1, email=$2, password=$3, disabled_at=$4, disabled_reason=$5, updated_at=NOW()::TEXT WHERE id=$6",
      [user.email, `${user.email}.merged-${String(remove.id).slice(0, 8)}`, `merged-${uuidv4()}`, now(), `merged into ${keep.email}`, remove.id]);
    snap.user = user;

    const person = (u, emp) => ({ user_id: u.id, email: u.email, name: emp?.data.display_name || u.full_name || u.email, code: emp?.data.employee_code || '' });
    const record = { id: batchId, keep: person(keep, pl.empKeep), remove: person(remove, pl.empOld), ...summary(pl), by: actor.id, by_name: actor.name, created_at: now(), status: 'done', snapshot: snap };
    await db.query("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'AccountMerge',NULL,'done',$2)", [batchId, JSON.stringify(record)]);
    await db.query("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'AuditLog',$2,'active',$3)", [uuidv4(), actor.id, JSON.stringify({ entity_type: 'AccountMerge', entity_id: batchId, change_type: 'accounts_merged', kept: keep.email, removed: remove.email || remove.id, actor_name: actor.name, timestamp: now() })]);
    return { batch_id: batchId, ...summary(pl) };
  });
}

async function undo(batchId, actor) {
  return withTransaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['account-merge']);
    const row = (await db.query("SELECT data FROM entities WHERE type='AccountMerge' AND id=$1 FOR UPDATE", [batchId])).rows[0];
    if (!row) return { error: 'Merge not found' };
    const b = parse(row.data);
    if (b.status !== 'done') return { error: 'This merge has already been undone' };
    const later = (await db.query("SELECT data FROM entities WHERE type='AccountMerge' AND status='done' AND id<>$1", [batchId])).rows.map((r) => parse(r.data))
      .find((x) => x.created_at > b.created_at && [x.keep.user_id, x.remove.user_id].some((u) => [b.keep.user_id, b.remove.user_id].includes(u)));
    if (later) return { error: `Undo the later merge (${later.remove.email} into ${later.keep.email}) first` };
    const s = b.snapshot;
    const taken = s.user && (await db.query('SELECT 1 FROM users WHERE LOWER(email)=LOWER($1) AND id<>$2', [s.user.email, b.remove.user_id])).rows.length;
    if (taken) return { error: `${s.user.email} now belongs to another account, so this merge cannot be undone` };
    let edited = 0;
    for (const r of s.rows) {
      const cur = (await db.query('SELECT data FROM entities WHERE id=$1 FOR UPDATE', [r.id])).rows[0];
      if (!cur) continue;
      if (cur.data !== r.after) { edited++; continue; }     // changed since the merge: leave the newer version alone
      await db.query('UPDATE entities SET user_id=$1, status=$2, data=$3, updated_at=NOW()::TEXT WHERE id=$4', [r.user_id, r.status, r.data, r.id]);
    }
    for (const r of s.removed) await db.query('INSERT INTO entities(id,type,user_id,status,data,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING', [r.id, r.type, r.user_id, r.status, r.data, r.created_at, r.updated_at]);
    for (const x of s.tables) if (x.keys.every(Boolean)) await db.query(`UPDATE ${x.t} SET ${x.c}=$1 WHERE ${x.c}=$2 AND id = ANY($3)`, [b.remove.user_id, b.keep.user_id, x.keys]);
    for (const x of s.settings) await db.query('UPDATE settings SET value=$1 WHERE key=$2', [x.value, x.key]);
    if (s.mapping_id) await db.query("DELETE FROM entities WHERE type='BiometricCodeMapping' AND id=$1", [s.mapping_id]);
    const u = s.user;
    if (u) await db.query('UPDATE users SET email=$1, password=$2, former_email=$3, disabled_at=$4, disabled_reason=$5, updated_at=NOW()::TEXT WHERE id=$6', [u.email, u.password, u.former_email, u.disabled_at, u.disabled_reason, b.remove.user_id]);
    await db.query("UPDATE entities SET status='undone', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify({ ...b, status: 'undone', undone_by_name: actor.name, undone_at: now() }), batchId]);
    await db.query("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'AuditLog',$2,'active',$3)", [uuidv4(), actor.id, JSON.stringify({ entity_type: 'AccountMerge', entity_id: batchId, change_type: 'account_merge_undone', actor_name: actor.name, timestamp: now() })]);
    return { edited };
  });
}

async function afterChange() {
  await refreshDisabled();
  clearOvertimeCache();
  try { const { cacheInvalidate } = await import('./entities.js'); for (const r of await all('SELECT DISTINCT type FROM entities')) cacheInvalidate(r.type); } catch { /* cache is optional */ }
}

export async function handleAccountMerge(name, p, cu, res) {
  if (!cu) return res.status(401).json({ error: 'Unauthorized' });
  const u = (await one('SELECT role, custom_role, full_name FROM users WHERE id=$1', [cu.id])) || {};
  if (![u.role, u.custom_role].includes('admin')) return fail(res, 'Only an administrator can merge accounts', 403);
  const actor = { id: cu.id, name: u.full_name || '' };
  try {
    if (name === 'mg_options') {
      const accounts = await accountsList();
      const history = (await all("SELECT data FROM entities WHERE type='AccountMerge' ORDER BY created_at DESC LIMIT 200")).map((r) => { const { snapshot, ...h } = parse(r.data); return h; });
      return res.json({ success: true, accounts: accounts.map(view), suggestions: suggestDuplicates(accounts), history });
    }
    if (name === 'mg_preview') {
      const out = await withTransaction(async (db) => { const x = await pairOf(db, p, actor); return x.error ? x : summary(await plan(db, x.keep, x.remove)); });
      return out.error ? fail(res, out.error) : res.json({ success: true, ...out });
    }
    if (name === 'mg_merge' || name === 'mg_undo') {
      const out = name === 'mg_merge' ? await merge(p, actor) : await undo(p.batch_id, actor);
      if (out.error) return fail(res, out.error);
      await afterChange();
      return res.json({ success: true, ...out });
    }
    return res.status(400).json({ error: `Unknown function ${name}` });
  } catch (e) { console.error('[account-merge]', e); return fail(res, `Nothing was changed: ${e.message}`); }
}
