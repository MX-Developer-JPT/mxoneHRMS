// Admin Panel -> Work Emails: one @maxvoltenergy.com address per employee CODE, the HR / recruiter accounts that receive HR mail,
// and whether staff without a work address are held back. Mounted on the admin router (admin only). The mail rules are in utils/hrMail.js.
import { one, all } from '../db.js';
import { OPTIONAL_TYPES, validEmail, isWorkEmail, normCode, roleOf, workEmailOf, WORK_DOMAIN, recentSkippedMail, clearHrMailCache } from '../utils/hrMail.js';

const nowIso = () => new Date().toISOString();
const effRole = (u) => roleOf(u);
const TEAM_ROLES = ['hr', 'recruiter'];

export function registerWorkEmailRoutes(router, { adminOnly, handle, readConfig, saveConfig }) {
  async function snapshot() {
    const cfg = await readConfig();
    const users = await all("SELECT id, email, full_name, display_name, role, custom_role FROM users WHERE disabled_at IS NULL");
    const emps = (await all("SELECT user_id, data FROM entities WHERE type='Employee'")).map((r) => { try { return { ...JSON.parse(r.data), user_id: r.user_id }; } catch { return null; } }).filter(Boolean);
    const codeByUser = {}; for (const e of emps) if (e.user_id && e.employee_code) codeByUser[e.user_id] = normCode(e.employee_code);
    return { cfg, users, emps, codeByUser };
  }
  const nameOf = (u) => u.display_name || u.full_name || u.email;

  router.get('/work-emails', adminOnly, handle(async (_req, res) => {
    const { cfg, users, emps, codeByUser } = await snapshot();
    const userBy = new Map(users.map((u) => [u.id, u]));
    const employees = emps.filter((e) => e.employee_code && !['left', 'resigned', 'terminated', 'retired', 'absconded'].includes(String(e.status || '').toLowerCase()))
      .map((e) => {
        const code = normCode(e.employee_code); const u = userBy.get(e.user_id);
        const w = cfg.work_emails?.[code]?.email || '';
        return { code, name: e.display_name || (u && nameOf(u)) || code, department: e.department || '', designation: e.designation || '', login_email: u?.email || '', has_account: !!u, role: u ? effRole(u) : '', work_email: w, updated_at: cfg.work_emails?.[code]?.updated_at || null };
      }).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    const team = new Set(Array.isArray(cfg.hr_team) ? cfg.hr_team : []);
    const candidates = users.filter((u) => TEAM_ROLES.includes(effRole(u))).map((u) => {
      const w = workEmailOf(u, codeByUser, cfg);
      return { user_id: u.id, name: nameOf(u), role: effRole(u), login_email: u.email, code: w.code, code_from_record: !!codeByUser[u.id], work_email: w.email, via: w.via, selected: team.has(u.id) };
    }).sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
    const admins = users.filter((u) => effRole(u) === 'admin').map((u) => ({ name: nameOf(u), login_email: u.email }));
    const withAccount = employees.filter((e) => e.has_account);
    const missing = withAccount.filter((e) => !e.work_email && !isWorkEmail(e.login_email));
    const audit = (await all("SELECT data FROM entities WHERE type='HrEmailAudit' ORDER BY created_at DESC LIMIT 60")).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
    res.json({
      domain: WORK_DOMAIN, employees, hr_candidates: candidates, hr_team_set: Array.isArray(cfg.hr_team) && cfg.hr_team.length > 0, admins,
      block_personal: cfg.block_personal === true, cc_enabled: cfg.cc_enabled !== false, copy_mode: cfg.copy_mode === 'each' ? 'each' : 'digest', excluded_types: cfg.excluded_types || [], optional_types: OPTIONAL_TYPES,
      stats: { employees: employees.length, with_account: withAccount.length, mapped: withAccount.filter((e) => e.work_email).length, missing: missing.length },
      missing: missing.slice(0, 200).map((e) => ({ code: e.code, name: e.name, login_email: e.login_email })), skipped: recentSkippedMail(), audit,
    });
  }));

  const checkAddress = (email, code, cfg, codes) => {
    if (!validEmail(email)) return 'Enter a valid email address';
    if (!isWorkEmail(email)) return `Work emails must end with @${WORK_DOMAIN}`;
    const clash = Object.entries(cfg.work_emails || {}).find(([c, m]) => c !== code && String(m.email).toLowerCase() === email);
    if (clash) return `${email} is already the work email of ${clash[0]}`;
    return null;
  };

  router.put('/work-emails/code/:code', adminOnly, handle(async (req, res) => {
    const code = normCode(req.params.code); const email = String(req.body?.email || '').trim().toLowerCase();
    const { cfg, emps } = await snapshot();
    if (!emps.some((e) => normCode(e.employee_code) === code)) return res.status(404).json({ error: `No employee has the code ${code}` });
    const bad = checkAddress(email, code, cfg); if (bad) return res.status(400).json({ error: bad });
    const prev = cfg.work_emails?.[code]?.email || '';
    if (prev === email) return res.json({ success: true, unchanged: true });
    cfg.work_emails = { ...(cfg.work_emails || {}), [code]: { email, updated_at: nowIso(), updated_by: req.currentUser.id } };
    await saveConfig(req, cfg, { action: prev ? 'updated' : 'added', hr_name: code, previous_email: prev, new_email: email });
    res.json({ success: true });
  }));
  router.delete('/work-emails/code/:code', adminOnly, handle(async (req, res) => {
    const code = normCode(req.params.code); const { cfg } = await snapshot();
    const prev = cfg.work_emails?.[code]?.email; if (!prev) return res.status(404).json({ error: 'No work email is set for that code' });
    delete cfg.work_emails[code];
    await saveConfig(req, cfg, { action: 'removed', hr_name: code, previous_email: prev, new_email: '' });
    res.json({ success: true });
  }));

  // Excel: export every employee with the current work email; import a filled sheet (preview first, then commit).
  router.get('/work-emails/export', adminOnly, handle(async (_req, res) => {
    const { cfg, users, emps } = await snapshot(); const userBy = new Map(users.map((u) => [u.id, u]));
    const { default: ExcelJS } = await import('exceljs'); const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Work emails');
    ws.columns = [{ header: 'Employee Code', width: 16 }, { header: 'Name', width: 28 }, { header: 'Department', width: 22 }, { header: 'Login email', width: 34 }, { header: 'Work Email', width: 38 }];
    ws.getRow(1).font = { bold: true };
    for (const e of emps.filter((x) => x.employee_code && !['left', 'resigned', 'terminated', 'retired', 'absconded'].includes(String(x.status || '').toLowerCase())).sort((a, b) => String(a.employee_code).localeCompare(String(b.employee_code), undefined, { numeric: true }))) {
      const code = normCode(e.employee_code); ws.addRow([code, e.display_name || '', e.department || '', userBy.get(e.user_id)?.email || '', cfg.work_emails?.[code]?.email || '']);
    }
    res.json({ success: true, filename: `Maxvolt_Work_Emails_${new Date().toISOString().slice(0, 10)}.xlsx`, base64: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64') });
  }));
  router.post('/work-emails/import', adminOnly, handle(async (req, res) => {
    const b64 = String(req.body?.base64 || ''); if (!b64) return res.status(400).json({ error: 'Choose an Excel file' });
    const { default: ExcelJS } = await import('exceljs'); const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(Buffer.from(b64, 'base64')); } catch { return res.status(400).json({ error: 'That file could not be read as an Excel workbook (.xlsx)' }); }
    const ws = wb.worksheets[0]; if (!ws) return res.status(400).json({ error: 'The workbook is empty' });
    const head = {}; ws.getRow(1).eachCell((c, i) => { head[String(c.value?.text ?? c.value ?? '').toLowerCase().replace(/[^a-z]/g, '')] = i; });
    const ci = head.employeecode ?? head.code ?? head.empcode, ei = head.workemail ?? head.email ?? head.officialemail;
    if (!ci || !ei) return res.status(400).json({ error: 'The sheet needs the columns "Employee Code" and "Work Email"' });
    const { cfg, emps } = await snapshot(); const known = new Set(emps.map((e) => normCode(e.employee_code)));
    const text = (c) => String(c?.text ?? c?.result ?? c ?? '').trim();
    const rows = []; const seenAddr = new Map(); const out = { added: 0, changed: 0, unchanged: 0, problems: [] };
    const taken = new Map(Object.entries(cfg.work_emails || {}).map(([c, m]) => [String(m.email).toLowerCase(), c]));
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const code = normCode(text(row.getCell(ci).value)); const email = text(row.getCell(ei).value).toLowerCase();
      if (!code && !email) return; if (!email) return;
      if (!known.has(code)) return out.problems.push({ row: n, code, email, error: 'No employee has this code' });
      if (!validEmail(email) || !isWorkEmail(email)) return out.problems.push({ row: n, code, email, error: `Not a valid @${WORK_DOMAIN} address` });
      if (seenAddr.has(email) && seenAddr.get(email) !== code) return out.problems.push({ row: n, code, email, error: `Also used for ${seenAddr.get(email)} in this sheet` });
      if (taken.has(email) && taken.get(email) !== code) return out.problems.push({ row: n, code, email, error: `Already the work email of ${taken.get(email)}` });
      seenAddr.set(email, code);
      const prev = cfg.work_emails?.[code]?.email || '';
      if (prev === email) out.unchanged++; else { prev ? out.changed++ : out.added++; rows.push({ code, email, prev }); }
    });
    if (req.body?.commit && rows.length) {
      cfg.work_emails = { ...(cfg.work_emails || {}) };
      for (const r of rows) cfg.work_emails[r.code] = { email: r.email, updated_at: nowIso(), updated_by: req.currentUser.id };
      await saveConfig(req, cfg, { action: 'imported', hr_name: `${rows.length} work emails from Excel`, previous_email: '', new_email: `${out.added} added, ${out.changed} changed` });
    }
    res.json({ success: true, committed: !!(req.body?.commit && rows.length), ...out, sample: rows.slice(0, 8) });
  }));

  router.put('/work-emails/hr-team', adminOnly, handle(async (req, res) => {
    const ids = [...new Set((Array.isArray(req.body?.user_ids) ? req.body.user_ids : []).map(String))];
    const { cfg, users, emps } = await snapshot(); const userBy = new Map(users.map((u) => [u.id, u]));
    for (const id of ids) { const u = userBy.get(id); if (!u || !TEAM_ROLES.includes(effRole(u))) return res.status(400).json({ error: 'Only active HR or recruiter accounts can be on the HR team' }); }
    const codes = req.body?.account_codes && typeof req.body.account_codes === 'object' ? req.body.account_codes : {};
    const known = new Set(emps.map((e) => normCode(e.employee_code))); const nextCodes = { ...(cfg.hr_account_codes || {}) };
    for (const [uid, raw] of Object.entries(codes)) {
      const c = normCode(raw); if (!userBy.has(uid)) continue;
      if (!c) { delete nextCodes[uid]; continue; }
      if (!known.has(c)) return res.status(400).json({ error: `No employee has the code ${c}` });
      nextCodes[uid] = c;
    }
    const before = (cfg.hr_team || []).map((id) => nameOf(userBy.get(id) || { email: id })).join(', ') || 'not chosen';
    cfg.hr_team = ids; cfg.hr_account_codes = nextCodes;
    await saveConfig(req, cfg, { action: 'team', hr_name: 'HR team', previous_email: before, new_email: ids.map((id) => nameOf(userBy.get(id))).join(', ') || 'none' });
    res.json({ success: true });
  }));

  router.put('/work-emails/options', adminOnly, handle(async (req, res) => {
    const { cfg } = await snapshot(); const next = req.body?.block_personal === true;
    if ((cfg.block_personal === true) === next) return res.json({ success: true, unchanged: true });
    cfg.block_personal = next;
    await saveConfig(req, cfg, { action: 'options', hr_name: 'Personal addresses', previous_email: next ? 'used' : 'held back', new_email: next ? 'held back' : 'used' });
    res.json({ success: true });
  }));
  void clearHrMailCache; void one;
}
