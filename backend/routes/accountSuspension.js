// ab_*: the Account Reactivation page. HR and admin only.
import { one, all, run } from '../db.js';
import { refreshDisabled } from '../utils/accountAccess.js';
import { loadConfig, saveConfig, findAbsentees } from '../cron/absenceSuspension.js';

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
const fail = (res, error, code = 200) => res.status(code).json({ success: false, error });

export async function handleAccountSuspension(name, p, cu, res) {
  if (!cu) return res.status(401).json({ error: 'Unauthorized' });
  const me = (await one('SELECT role, custom_role, full_name FROM users WHERE id=$1', [cu.id])) || {};
  if (![me.role, me.custom_role].some((r) => r === 'hr' || r === 'admin')) return fail(res, 'Only HR or admin can do this', 403);

  if (name === 'ab_list') {
    const rows = (await all("SELECT data FROM entities WHERE type='AccountSuspension' ORDER BY created_at DESC LIMIT 300")).map((r) => parse(r.data));
    const people = (await all("SELECT u.id AS user_id, u.full_name, u.email, e.data FROM users u JOIN entities e ON e.type='Employee' AND e.user_id=u.id WHERE u.disabled_at IS NULL"))
      .map((r) => { const d = parse(r.data); return { user_id: r.user_id, name: d.display_name || r.full_name || r.email, code: d.employee_code || '', department: d.department || '' }; }).sort((a, b) => a.name.localeCompare(b.name));
    return res.json({ success: true, suspended: rows.filter((r) => r.status === 'suspended'), history: rows.filter((r) => r.status !== 'suspended'), config: await loadConfig(), people });
  }
  if (name === 'ab_check') {      // what today's run would do, without doing it
    const { atRisk, hold } = await findAbsentees();
    return res.json({ success: true, atRisk, hold });
  }
  if (name === 'ab_reactivate') {
    const row = await one("SELECT id, user_id, data FROM entities WHERE type='AccountSuspension' AND id=$1 AND status='suspended'", [String(p.id || '')]);
    if (!row) return fail(res, 'This account is not waiting for reactivation');
    if (row.user_id === cu.id) return fail(res, 'You cannot reactivate your own account');
    await run('UPDATE users SET suspended_at=NULL, suspended_reason=NULL, updated_at=NOW()::TEXT WHERE id=$1', [row.user_id]);
    const data = { ...parse(row.data), status: 'reactivated', reactivated_at: new Date().toISOString(), reactivated_day: new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10), reactivated_by: cu.id, reactivated_by_name: me.full_name || '', remark: String(p.remark || '').slice(0, 500) };
    await run("UPDATE entities SET status='reactivated', data=$1, updated_at=NOW()::TEXT WHERE id=$2", [JSON.stringify(data), row.id]);
    await refreshDisabled();
    return res.json({ success: true });
  }
  if (name === 'ab_config_save') {
    const cfg = await loadConfig();
    if (p.enabled !== undefined) {
      // switching it back on starts counting afresh: days while it was off are not held against anyone
      if (p.enabled && !cfg.enabled) cfg.start_date = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      cfg.enabled = !!p.enabled;
    }
    if (Array.isArray(p.exempt_user_ids)) cfg.exempt_user_ids = [...new Set(p.exempt_user_ids.map(String))].slice(0, 500);
    await saveConfig(cfg);
    return res.json({ success: true, config: cfg });
  }
  return res.status(400).json({ error: `Unknown function ${name}` });
}
