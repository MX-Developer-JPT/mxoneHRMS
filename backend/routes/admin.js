import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { one, all, run } from '../db.js';
import { JWT_SECRET } from './auth.js';
import { clearUsersCache } from './functions.js';
import { cacheInvalidate } from './entities.js';
import { createUserDirect } from '../utils/directUser.js';
import { isAdminUser, ADMIN_ONLY_MESSAGE } from '../utils/adminProtect.js';
import { sendEmail, verifyEmail, emailTemplates, getEmailConfig } from '../utils/email.js';
import { CONFIG_KEY, OPTIONAL_TYPES, HR_USERS_SQL, validEmail, clearHrMailCache } from '../utils/hrMail.js';
import { registerWorkEmailRoutes } from './workEmails.js';

const router = Router();

// ── Admin auth middleware ──────────────────────────────────
// Re-checks the CURRENT role from the database on every request rather than
// trusting decoded.role from the JWT alone — tokens are valid for 30 days,
// so trusting the embedded role let a demoted admin/HR user keep full
// admin-panel access (including resetting arbitrary passwords) for up to a
// month after being demoted, since their still-valid old token never
// reflected the change.
router.use(async (req, res, next) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'No token' });
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
  // Wrapped — a transient DB error here (pool exhaustion, brief network
  // blip) previously threw as an unhandled rejection inside this
  // router.use() middleware; Node terminates the whole process on an
  // unhandled rejection, which would have taken the entire backend down
  // for every user over one flaky query on one admin-panel request.
  let userRow;
  try {
    userRow = await one('SELECT role, custom_role FROM users WHERE id=$1', [decoded.id]);
  } catch (e) {
    console.error('[admin-auth] role lookup failed:', e.message);
    return res.status(503).json({ error: 'Temporarily unable to verify access — please retry' });
  }
  const currentRole = userRow?.custom_role || userRow?.role;
  if (!userRow || !['admin', 'hr'].includes(currentRole))
    return res.status(403).json({ error: 'Admin or HR role required' });
  req.currentUser = decoded;
  req.isAdmin = currentRole === 'admin';
  next();
});

// ── Stats ──────────────────────────────────────────────────
router.get('/stats', async (_req, res) => {
  const ucRow = await one('SELECT COUNT(*) as c FROM users');
  const ecRow = await one('SELECT COUNT(*) as c FROM entities');
  const typeCounts = await all(
    "SELECT type, COUNT(*) as count FROM entities GROUP BY type ORDER BY count DESC"
  );
  res.json({
    users: parseInt(ucRow.c, 10),
    entities: parseInt(ecRow.c, 10),
    by_type: typeCounts.map(r => ({ ...r, count: parseInt(r.count, 10) })),
  });
});

// ── List entity types ──────────────────────────────────────
router.get('/entity-types', async (_req, res) => {
  const rows = await all(
    "SELECT type, COUNT(*) as count FROM entities GROUP BY type ORDER BY type ASC"
  );
  res.json(rows.map(r => ({ ...r, count: parseInt(r.count, 10) })));
});

// ── List entities of a type (paginated) ───────────────────
// Permanent records (signed policy acknowledgements) cannot be changed or deleted through the admin entity tools.
const PERMANENT_TYPES = new Set(['LdPolicyAck', 'HrEmailAudit']);
router.use('/entities/:type', (req, res, next) => (PERMANENT_TYPES.has(req.params.type) && req.method !== 'GET' ? res.status(403).json({ error: 'This is a permanent record and cannot be changed or deleted' }) : next()));
// gate pass movements are an audit record: once an employee has gone out, the raw record editor cannot change or delete it
router.use('/entities/GatePass/:id', async (req, res, next) => {
  if (req.method === 'GET') return next();
  const row = await one("SELECT data FROM entities WHERE type='GatePass' AND id=$1", [req.params.id]);
  if (row && JSON.parse(row.data).departure_time) return res.status(403).json({ error: 'A gate pass with a recorded departure is an audit record and cannot be edited or deleted here' });
  return next();
});

router.get('/entities/:type', async (req, res) => {
  const { type } = req.params;
  const page   = parseInt(req.query.page  || 1,  10);
  const limit  = parseInt(req.query.limit || 50, 10);
  const search = req.query.search || '';
  const offset = (page - 1) * limit;

  let rows, totalRow;
  if (search) {
    const like = `%${search}%`;
    rows     = await all("SELECT * FROM entities WHERE type=$1 AND data LIKE $2 LIMIT $3 OFFSET $4", [type, like, limit, offset]);
    totalRow = await one("SELECT COUNT(*) as c FROM entities WHERE type=$1 AND data LIKE $2", [type, like]);
  } else {
    rows     = await all("SELECT * FROM entities WHERE type=$1 ORDER BY created_at DESC LIMIT $2 OFFSET $3", [type, limit, offset]);
    totalRow = await one("SELECT COUNT(*) as c FROM entities WHERE type=$1", [type]);
  }

  const total = parseInt(totalRow.c, 10);
  const data  = rows.map(r => {
    const d = JSON.parse(r.data);
    d._created_at = r.created_at;
    d._updated_at = r.updated_at;
    return d;
  });
  res.json({ data, total, page, limit, pages: Math.ceil(total / limit) });
});

// ── Get single entity ──────────────────────────────────────
router.get('/entities/:type/:id', async (req, res) => {
  const row = await one('SELECT * FROM entities WHERE type=$1 AND id=$2', [req.params.type, req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const d = JSON.parse(row.data);
  d._created_at = row.created_at;
  d._updated_at = row.updated_at;
  res.json(d);
});

// ── Create entity ──────────────────────────────────────────
router.post('/entities/:type', async (req, res) => {
  const { type } = req.params;
  const id   = req.body.id || uuidv4();
  const data = { ...req.body, id };
  await run(
    "INSERT INTO entities(id,type,user_id,status,is_active,data) VALUES($1,$2,$3,$4,1,$5)",
    [id, type, data.user_id ?? null, data.status ?? null, JSON.stringify(data)]
  );
  res.status(201).json(data);
});

// ── Update entity (full replace of data) ──────────────────
router.put('/entities/:type/:id', async (req, res) => {
  const { type, id } = req.params;
  const row = await one('SELECT * FROM entities WHERE type=$1 AND id=$2', [type, id]);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const data = { ...req.body, id };
  await run(
    "UPDATE entities SET data=$1,user_id=$2,status=$3,updated_at=NOW()::TEXT WHERE id=$4",
    [JSON.stringify(data), data.user_id ?? row.user_id, data.status ?? row.status, id]
  );
  res.json(data);
});

// ── Delete ALL entities of a type (must be before /:type/:id) ─
router.delete('/entities/:type/all', async (req, res) => {
  const r = await run('DELETE FROM entities WHERE type=$1', [req.params.type]);
  res.json({ success: true, deleted: r.rowCount });
});

// ── Delete entity ──────────────────────────────────────────
router.delete('/entities/:type/:id', async (req, res) => {
  const result = await run('DELETE FROM entities WHERE type=$1 AND id=$2', [req.params.type, req.params.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Not found' });
  res.json({ success: true });
});

// ── Bulk delete entities ───────────────────────────────────
router.post('/entities/:type/bulk-delete', async (req, res) => {
  const { ids = [] } = req.body;
  let deleted = 0;
  for (const id of ids) {
    const r = await run('DELETE FROM entities WHERE type=$1 AND id=$2', [req.params.type, id]);
    deleted += r.rowCount;
  }
  res.json({ success: true, deleted });
});

// ── List users ─────────────────────────────────────────────
router.get('/users', async (_req, res) => {
  const users = await all(
    "SELECT id,email,full_name,first_name,last_name,role,custom_role,display_name,created_at FROM users ORDER BY created_at DESC"
  );
  res.json(users);
});

// ── Get single user ────────────────────────────────────────
router.get('/users/:id', async (req, res) => {
  const u = await one(
    "SELECT id,email,full_name,first_name,last_name,role,custom_role,display_name,created_at FROM users WHERE id=$1",
    [req.params.id]
  );
  if (!u) return res.status(404).json({ error: 'Not found' });
  res.json(u);
});

// ── Create user ────────────────────────────────────────────
router.post('/users', async (req, res) => {
  try {
    const result = await createUserDirect(req.body || {}, { callerIsAdmin: req.isAdmin, createdBy: req.currentUser.id });
    if (result.error) return res.status(result.status).json({ error: result.error });
    clearUsersCache();
    if (result.employee_created) cacheInvalidate('Employee');
    res.status(201).json({ ...result.user, employee_created: result.employee_created });
  } catch (e) {
    console.error('[admin] create user failed:', e.message);
    res.status(500).json({ error: 'Could not create the account' });
  }
});

// ── Update user ────────────────────────────────────────────
router.patch('/users/:id', async (req, res) => {
  if ((req.body.role || req.body.custom_role) && !req.isAdmin)
    return res.status(403).json({ error: 'Only admins can change user roles' });

  const { full_name, first_name, last_name, role, custom_role, email } = req.body;
  const fields = []; const vals = []; let pi = 0;
  if (full_name)  { fields.push(`full_name=$${++pi}`);  vals.push(full_name); }
  if (first_name) { fields.push(`first_name=$${++pi}`); vals.push(first_name); }
  if (last_name)  { fields.push(`last_name=$${++pi}`);  vals.push(last_name); }
  if (role) {
    fields.push(`role=$${++pi}`);        vals.push(role);
    fields.push(`custom_role=$${++pi}`); vals.push(custom_role || role);
  } else if (custom_role) {
    fields.push(`custom_role=$${++pi}`); vals.push(custom_role);
  }
  if (email) {
    const normEmail = email.toLowerCase().trim();
    const current = await one("SELECT email FROM users WHERE id=$1", [req.params.id]);
    // Only block/validate when the email is actually changing — the
    // frontend form always includes the current email in its payload even
    // when the field wasn't touched, so this must not reject a no-op edit
    // (e.g. HR saving a full_name change) just because email is present.
    if (current && normEmail !== current.email) {
      // Login email is the account's credential — restrict changing it to
      // admin only, even though HR can reach every other field on this route
      // (the router-level guard only requires admin OR hr).
      if (!req.isAdmin) return res.status(403).json({ error: 'Only admins can change a user\'s login email' });
      const dup = await one("SELECT id FROM users WHERE email=$1 AND id!=$2", [normEmail, req.params.id]);
      if (dup) return res.status(400).json({ error: 'That email is already in use by another account' });
      fields.push(`email=$${++pi}`); vals.push(normEmail);
    }
  }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update' });
  fields.push(`updated_at=NOW()::TEXT`);
  vals.push(req.params.id);
  await run(`UPDATE users SET ${fields.join(',')} WHERE id=$${++pi}`, vals);
  clearUsersCache();
  const u = await one("SELECT id,email,full_name,role,custom_role,display_name FROM users WHERE id=$1", [req.params.id]);
  res.json(u);
});

// ── Reset user password ────────────────────────────────────
router.patch('/users/:id/password', async (req, res) => {
  const { password } = req.body;
  if (!password || password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  try {
    if (!req.isAdmin && await isAdminUser(req.params.id, one)) return res.status(403).json({ error: ADMIN_ONLY_MESSAGE });
    const r = await run("UPDATE users SET password=$1 WHERE id=$2", [bcrypt.hashSync(password, 10), req.params.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'User not found' });
  } catch (e) {
    console.error('[admin] password reset failed:', e.message);
    return res.status(500).json({ error: 'Could not reset the password' });
  }
  res.json({ success: true });
});

// ── Bulk delete users ──────────────────────────────────────
router.post('/users/bulk-delete', async (req, res) => {
  if (!req.isAdmin) return res.status(403).json({ error: 'Only admins can delete users' });
  const { ids } = req.body;
  if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ids array required' });
  const safeIds = ids.filter(id => id !== req.currentUser.id);
  if (!safeIds.length) return res.status(400).json({ error: 'Cannot delete your own account' });
  let deleted = 0, entitiesDeleted = 0;
  for (const userId of safeIds) {
    const r1 = await run('DELETE FROM entities WHERE user_id=$1', [userId]);
    const r2 = await run("DELETE FROM entities WHERE user_id IS DISTINCT FROM $1 AND data::jsonb->>'user_id'=$1", [userId]);
    const r3 = await run('DELETE FROM users WHERE id=$1', [userId]);
    if (r3.rowCount > 0) { deleted++; entitiesDeleted += (r1.rowCount || 0) + (r2.rowCount || 0); }
  }
  clearUsersCache();
  res.json({ success: true, deleted, entities_deleted: entitiesDeleted, skipped: ids.length - deleted });
});

// ── Delete user (cascade: removes all linked entities) ────
router.delete('/users/:id', async (req, res) => {
  if (!req.isAdmin)
    return res.status(403).json({ error: 'Only admins can delete users' });
  if (req.currentUser.id === req.params.id)
    return res.status(400).json({ error: 'Cannot delete your own account' });
  const userId = req.params.id;
  // Remove all entities linked to this user — both via the user_id column and inside the JSON data.
  // Some entities (Leave, Reimbursement, Document, etc.) are created by other users (HR/admin)
  // so their user_id column may differ; they reference the employee through data::jsonb->>'user_id'.
  const byColumn = await run('DELETE FROM entities WHERE user_id=$1', [userId]);
  const byJson   = await run("DELETE FROM entities WHERE user_id IS DISTINCT FROM $1 AND data::jsonb->>'user_id'=$1", [userId]);
  const totalDeleted = (byColumn.rowCount || 0) + (byJson.rowCount || 0);
  // Remove the user account
  const result = await run('DELETE FROM users WHERE id=$1', [userId]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'User not found' });
  clearUsersCache();
  res.json({ success: true, entities_deleted: totalDeleted, by_column: byColumn.rowCount, by_json: byJson.rowCount });
});

// ── Email settings: from address only (API key is server-side) ────────────
router.get('/smtp-settings', async (_req, res) => {
  res.json(await getEmailConfig());
});

router.post('/smtp-settings', async (req, res) => {
  const { from } = req.body;
  if (from !== undefined) {
    await run(
      `INSERT INTO settings(key,value,updated_at) VALUES('SMTP_FROM',$1,NOW()::TEXT)
       ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()::TEXT`,
      [String(from)]
    );
  }
  res.json({ success: true });
});

// ── HR email addresses: the real mailbox behind each HR account; every system mail copies them (utils/hrMail.js) ──
const adminOnly = (req, res, next) => (req.isAdmin ? next() : res.status(403).json({ error: 'Only administrators can manage HR email addresses' }));
const readHrConfig = async () => { const r = await one('SELECT value FROM settings WHERE key=$1', [CONFIG_KEY]); return r?.value ? JSON.parse(r.value) : {}; };
async function saveHrConfig(req, cfg, entry) {
  await run('INSERT INTO settings(key,value,updated_at) VALUES($1,$2,NOW()::TEXT) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()::TEXT', [CONFIG_KEY, JSON.stringify(cfg)]);
  const actor = await one('SELECT full_name, display_name, email FROM users WHERE id=$1', [req.currentUser.id]);
  const id = uuidv4();
  await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'HrEmailAudit',$2,'active',$3)", [id, req.currentUser.id,
    JSON.stringify({ id, at: new Date().toISOString(), actor_id: req.currentUser.id, actor_name: actor?.display_name || actor?.full_name || actor?.email || 'Admin', ...entry })]);
  clearHrMailCache();
}
const handle = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('[hr-emails]', e.message); res.status(500).json({ error: 'Could not complete that - please try again' }); } };

router.get('/hr-emails', adminOnly, handle(async (_req, res) => {
  const cfg = await readHrConfig();
  const hr = await all(HR_USERS_SQL);
  const accounts = hr.map((u) => ({ user_id: u.id, name: u.display_name || u.full_name || u.email, login_email: u.email, email: cfg.mappings?.[u.id]?.email || '', updated_at: cfg.mappings?.[u.id]?.updated_at || null, active: true }));
  for (const [uid, m] of Object.entries(cfg.mappings || {})) {   // mappings of people who are no longer active HR: shown so they can be removed
    if (hr.some((u) => u.id === uid)) continue;
    const u = await one('SELECT email, former_email, full_name, display_name FROM users WHERE id=$1', [uid]);
    accounts.push({ user_id: uid, name: u?.display_name || u?.full_name || 'Removed account', login_email: u?.former_email || u?.email || '', email: m.email, updated_at: m.updated_at, active: false });
  }
  const audit = (await all("SELECT data FROM entities WHERE type='HrEmailAudit' ORDER BY created_at DESC LIMIT 100")).map((r) => JSON.parse(r.data));
  res.json({ accounts, cc_enabled: cfg.cc_enabled !== false, copy_mode: cfg.copy_mode === 'each' ? 'each' : 'digest', excluded_types: cfg.excluded_types || [], optional_types: OPTIONAL_TYPES, audit });
}));

router.put('/hr-emails/:userId', adminOnly, handle(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address, for example name@maxvoltenergy.com' });
  const u = (await all(HR_USERS_SQL)).find((x) => x.id === req.params.userId);
  if (!u) return res.status(404).json({ error: 'That is not an active HR account' });
  const cfg = await readHrConfig();
  const clash = Object.entries(cfg.mappings || {}).find(([uid, m]) => uid !== u.id && m.email === email);
  if (clash) return res.status(400).json({ error: 'That address is already mapped to another HR account' });
  const owner = await one('SELECT id FROM users WHERE lower(email)=$1 AND id<>$2', [email, u.id]);
  if (owner) return res.status(400).json({ error: 'That address is the login of a different account - use the personal mailbox of this HR account' });
  const previous = cfg.mappings?.[u.id]?.email || '';
  if (previous === email) return res.json({ success: true, unchanged: true });
  cfg.mappings = { ...(cfg.mappings || {}), [u.id]: { email, updated_at: new Date().toISOString(), updated_by: req.currentUser.id } };
  await saveHrConfig(req, cfg, { action: previous ? 'updated' : 'added', hr_user_id: u.id, hr_name: u.display_name || u.full_name || u.email, previous_email: previous, new_email: email });
  res.json({ success: true });
}));

router.delete('/hr-emails/:userId', adminOnly, handle(async (req, res) => {
  const cfg = await readHrConfig();
  const m = cfg.mappings?.[req.params.userId];
  if (!m) return res.status(404).json({ error: 'No email address is mapped for that account' });
  const u = await one('SELECT email, former_email, full_name, display_name FROM users WHERE id=$1', [req.params.userId]);
  delete cfg.mappings[req.params.userId];
  await saveHrConfig(req, cfg, { action: 'removed', hr_user_id: req.params.userId, hr_name: u?.display_name || u?.full_name || u?.email || 'Removed account', previous_email: m.email, new_email: '' });
  res.json({ success: true });
}));

router.put('/hr-email-options', adminOnly, handle(async (req, res) => {
  const cfg = await readHrConfig();
  const next = { cc_enabled: req.body?.cc_enabled !== false, copy_mode: ['each', 'digest'].includes(req.body?.copy_mode) ? req.body.copy_mode : (cfg.copy_mode === 'each' ? 'each' : 'digest'), excluded_types: (Array.isArray(req.body?.excluded_types) ? req.body.excluded_types : []).filter((k) => OPTIONAL_TYPES.some((t) => t.key === k)) };
  const describe = (c) => `copy ${c.cc_enabled !== false ? 'on' : 'off'} (${c.copy_mode === 'each' ? 'every mail' : 'daily summary'}); not copied: ${(c.excluded_types || []).join(', ') || 'none'}`;
  if (describe(cfg) === describe(next)) return res.json({ success: true, unchanged: true });
  const before = describe(cfg);
  await saveHrConfig(req, { ...cfg, ...next }, { action: 'options', previous_email: before, new_email: describe(next) });
  res.json({ success: true });
}));

registerWorkEmailRoutes(router, { adminOnly, handle, readConfig: readHrConfig, saveConfig: saveHrConfig });

// ── Celebration alert recipients (birthday / work-anniversary emails) ─────
const CELEBRATION_KEY = 'celebration_email_config';
router.get('/celebration-settings', async (_req, res) => {
  const row = await one("SELECT value FROM settings WHERE key=$1", [CELEBRATION_KEY]);
  let cfg = {};
  try { cfg = row?.value ? JSON.parse(row.value) : {}; } catch {}
  res.json({ emails: cfg.emails || [], advance_days: cfg.advance_days ?? 3, birthdays: cfg.birthdays !== false, anniversaries: cfg.anniversaries !== false });
});
router.post('/celebration-settings', async (req, res) => {
  const emails = [...new Set((req.body.emails || []).map(e => String(e).trim().toLowerCase()).filter(Boolean))];
  const bad = emails.filter(e => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (bad.length) return res.status(400).json({ error: `Invalid email address: ${bad.join(', ')}` });
  const advance = Math.min(30, Math.max(1, parseInt(req.body.advance_days, 10) || 3));
  const value = JSON.stringify({ emails, advance_days: advance, birthdays: req.body.birthdays !== false, anniversaries: req.body.anniversaries !== false });
  await run(
    `INSERT INTO settings(key,value,updated_at) VALUES($1,$2,NOW()::TEXT)
     ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()::TEXT`,
    [CELEBRATION_KEY, value]
  );
  res.json({ success: true });
});

// ── Email: verify Brevo connection ────────────────────────
router.get('/email-status', async (_req, res) => {
  res.json(await verifyEmail());
});

// ── Email: send test email ─────────────────────────────────
router.post('/test-email', async (req, res) => {
  const to = req.body?.to || req.currentUser.email;
  if (!to) return res.status(400).json({ error: 'No recipient email address found' });
  try {
    const verify = await verifyEmail();
    if (!verify.ok) return res.status(500).json({ error: verify.error });
    const tmpl   = emailTemplates.testEmail({ to });
    const result = await sendEmail({ to, ...tmpl, meta: { source: 'test', confirm: true } });
    res.json({ success: true, sentTo: to, messageId: result.messageId, provider: result.provider, via: verify.provider, warning: verify.warning });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
