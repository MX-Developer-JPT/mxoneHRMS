// Three working days absent with no leave or regularisation applied: on the 4th day the account is locked, HR and the
// employee are e-mailed, and only HR / admin can unlock it (Account Reactivation page).
import { v4 as uuidv4 } from 'uuid';
import { one, all, run } from '../db.js';
import { sendEmail } from '../utils/email.js';
import { hrRecipients, validEmail } from '../utils/hrMail.js';
import { isLeaver, isLoginOnly } from '../utils/leavers.js';
import { refreshDisabled } from '../utils/accountAccess.js';
import { trailingAbsent, accountedFor, stillOpen, spans, dayAfter, presentDays, DAYS_NEEDED } from '../utils/absenceRules.js';
import { getDefaultShift, getShiftForEmployee } from './attendanceAutomation.js';

export const CONFIG_KEY = 'ABSENCE_LOCK';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const longDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const appUrl = () => (process.env.APP_URL || 'https://maxone.maxvoltenergy.com').replace(/\/+$/, '');

export async function loadConfig() {
  const row = await one('SELECT value FROM settings WHERE key=$1', [CONFIG_KEY]);
  const saved = row?.value ? parse(row.value) : {};
  const cfg = { enabled: saved.enabled !== false, start_date: saved.start_date || '', exempt_user_ids: Array.isArray(saved.exempt_user_ids) ? saved.exempt_user_ids : [] };
  // days before the rule started never count: the first run records the start day
  if (!cfg.start_date) { cfg.start_date = istToday(); await saveConfig(cfg); }
  return cfg;
}
export async function saveConfig(cfg) {
  await run('INSERT INTO settings(key,value,updated_at) VALUES($1,$2,NOW()::TEXT) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()::TEXT', [CONFIG_KEY, JSON.stringify(cfg)]);
}

async function hrTeam() {
  const users = await all("SELECT id, email FROM users WHERE disabled_at IS NULL AND COALESCE(NULLIF(custom_role,''), role) IN ('hr','admin')");
  const mails = await hrRecipients('');
  return { ids: users.map((u) => u.id), mails: (mails.length ? mails : users.map((u) => u.email)).filter(validEmail) };
}
async function notify(ids, title, message, link = '/AccountReactivation') {
  for (const uid of ids) await run('INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6)', [uuidv4(), uid, title, message, 'warning', link]).catch((e) => console.warn('[absence-lock] notify failed:', e.message));
}
const shell = (title, body) => `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#111827;font-size:14px"><h2 style="font-size:18px">${esc(title)}</h2>${body}<p style="font-size:12px;color:#6b7280;margin-top:20px">Sent automatically by Maxvolt One.</p></div>`;

/** Who would be locked today (`found`), and everyone eligible who is absent at present (`atRisk`). Reads only. */
export async function findAbsentees(today = istToday()) {
  const cfg = await loadConfig();
  const since = new Date(Date.parse(today) - 46 * 86400000).toISOString().slice(0, 10);
  const users = new Map((await all('SELECT id, email, role, custom_role, suspended_at FROM users WHERE disabled_at IS NULL')).map((u) => [u.id, u]));
  const everyRecord = (await all("SELECT user_id, data FROM entities WHERE type='Employee'")).map((r) => { const d = parse(r.data); return { ...d, user_id: d.user_id || r.user_id }; });
  // one person with two records: the unused one looks absent, so neither is locked until they are merged
  const norm = (v) => String(v || '').trim().toLowerCase();
  const twin = (e) => everyRecord.some((o) => o.user_id !== e.user_id && !isLeaver(o) && (norm(e.employee_code) ? norm(o.employee_code) === norm(e.employee_code) : norm(e.display_name) && norm(o.display_name) === norm(e.display_name)));
  const emps = everyRecord
    .filter((e) => { const u = users.get(e.user_id); return u && !u.suspended_at && !['admin', 'hr'].includes(u.custom_role || u.role) && (e.status || 'active') === 'active' && !isLeaver(e) && !e.is_attendance_exempt && !cfg.exempt_user_ids.includes(e.user_id) && !isLoginOnly(e, u.custom_role || u.role, everyRecord); });

  const byUser = (rows) => { const m = new Map(); for (const r of rows) { const d = parse(r.data); const id = d.user_id || d.employee_user_id || r.user_id; if (!m.has(id)) m.set(id, []); m.get(id).push({ ...d, status: d.status || r.status }); } return m; };
  const attendance = byUser(await all("SELECT user_id, status, data FROM entities WHERE type='Attendance' AND data::jsonb->>'date' >= $1", [since]));
  const leaves = byUser(await all("SELECT user_id, status, data FROM entities WHERE type='Leave' AND data::jsonb->>'end_date' >= $1", [since]));
  const regs = byUser(await all("SELECT user_id, status, data FROM entities WHERE type='AttendanceRegularisation' AND COALESCE(data::jsonb->>'attendance_date', data::jsonb->>'date') >= $1", [since]));
  const passes = new Map(); for (const r of await all("SELECT user_id, status, data FROM entities WHERE type='GatePass' AND data::jsonb->>'outing_type' IN ('official_outing','travelling_to_another_office') AND GREATEST(COALESCE(LEFT(data::jsonb->>'departure_time',10),''), COALESCE(data::jsonb->>'request_date',''), COALESCE(LEFT(data::jsonb->>'arrival_time',10),'')) >= $1", [since])) { const d = parse(r.data); const id = d.employee_user_id || r.user_id; passes.set(id, [...(passes.get(id) || []), { ...d, status: d.status || r.status }]); }
  const fieldTrips = byUser(await all("SELECT user_id, status, data FROM entities WHERE type='FieldTrip' AND data::jsonb->>'date' >= $1", [since]));
  // machine punches, matched by person or by any code the machine knows them by
  const code = (v) => String(v || '').trim().toUpperCase();
  const punchesBy = new Map();
  const keep = (key, l) => { if (!key) return; if (!punchesBy.has(key)) punchesBy.set(key, []); punchesBy.get(key).push(l); };
  for (const r of await all("SELECT user_id, data FROM entities WHERE type='AttendanceLog' AND data::jsonb->>'LogDate' >= $1", [since])) { const l = parse(r.data); keep(r.user_id, l); keep(code(l.EmployeeCode), l); }
  const mapped = new Map();
  for (const r of await all("SELECT data FROM entities WHERE type='BiometricCodeMapping'")) { const m = parse(r.data); const id = m.user_id || m.employee_user_id; if (id && code(m.biometric_code)) mapped.set(id, [...(mapped.get(id) || []), code(m.biometric_code)]); }
  const lastBack = new Map();
  for (const r of await all("SELECT user_id, data FROM entities WHERE type='AccountSuspension' AND status='reactivated'")) { const at = parse(r.data).reactivated_day || ''; if (at > (lastBack.get(r.user_id) || '')) lastBack.set(r.user_id, at); }
  const holidays = new Set((await all("SELECT data FROM entities WHERE type='Holiday' AND data::jsonb->>'is_half_day' IS DISTINCT FROM 'true'")).map((r) => String(parse(r.data).date || '').slice(0, 10)));

  const fallback = await getDefaultShift();
  const found = [], atRisk = [];
  for (const e of emps) {
    const shift = await getShiftForEmployee(e, fallback);
    const workDays = Array.isArray(shift.days) && shift.days.length ? shift.days : fallback.days;
    const isWorkingDay = (d) => !holidays.has(d) && workDays.includes(WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()]);
    const att = new Map(); for (const a of attendance.get(e.user_id) || []) { const d = String(a.date).slice(0, 10); att.set(d, [...(att.get(d) || []), a]); }
    const applied = [...(leaves.get(e.user_id) || []), ...(regs.get(e.user_id) || [])].filter((x) => stillOpen(x.status));
    const punches = [e.user_id, code(e.employee_code), code(e.biometric_id), ...(mapped.get(e.user_id) || [])].flatMap((k) => (k ? punchesBy.get(k) || [] : []));
    const present = presentDays({ passes: passes.get(e.user_id) || [], trips: fieldTrips.get(e.user_id) || [], punches });
    const from = [cfg.start_date, String(e.date_of_joining || '').slice(0, 10), lastBack.has(e.user_id) ? dayAfter(lastBack.get(e.user_id)) : ''].filter(Boolean).sort().pop();
    // the run of absent days as it stands, and the part of it that counts towards the rule
    const since_ = [String(e.date_of_joining || '').slice(0, 10), lastBack.has(e.user_id) ? dayAfter(lastBack.get(e.user_id)) : '', since].filter(Boolean).sort().pop();
    const run_ = trailingAbsent({ today, from: since_, isWorkingDay, recordsOf: (d) => att.get(d) || [], covered: (d) => present.has(d) || applied.some((x) => spans(x, d)) });
    if (!run_.length) continue;
    const counted = run_.filter((d) => d >= from);
    const person = { user_id: e.user_id, name: e.display_name || users.get(e.user_id).email, code: e.employee_code || '', department: e.department || '' };
    const duplicate = twin(e);
    // the lock happens on a day the person is due at work
    const due = counted.length >= DAYS_NEEDED && isWorkingDay(today) && !duplicate;
    atRisk.push({ ...person, days: run_, counted: counted.length, duplicate, due });
    if (due) found.push({ ...person, manager_id: e.reporting_manager_id || '', email: users.get(e.user_id).email, personal_email: e.personal_email || '', days: counted.slice(-DAYS_NEEDED) });
  }
  atRisk.sort((a, b) => b.counted - a.counted || b.days.length - a.days.length || a.name.localeCompare(b.name));

  // if hardly anyone has attendance on one of those days, the machines did not report: that is not absence
  const total = emps.length;
  const silent = [...new Set(found.flatMap((f) => f.days))].filter((d) => total >= 10 && emps.filter((e) => accountedFor((attendance.get(e.user_id) || []).filter((a) => String(a.date).slice(0, 10) === d))).length < total * 0.2);
  const tooMany = found.length > Math.max(10, Math.ceil(total * 0.15));
  return { cfg, found, atRisk, total, hold: silent.length ? `Attendance is missing for most employees on ${silent.map(longDay).join(', ')} (biometric data may not have arrived).` : tooMany ? `${found.length} of ${total} employees appear absent, which is too many to be genuine.` : '' };
}

async function lockOne(f, today) {
  const at = new Date().toISOString();
  const claim = await run("UPDATE users SET suspended_at=$1, suspended_reason=$2, updated_at=NOW()::TEXT WHERE id=$3 AND suspended_at IS NULL AND disabled_at IS NULL", [at, `Absent ${DAYS_NEEDED} working days without leave: ${f.days.map(longDay).join(', ')}`, f.user_id]);
  if (!claim.rowCount) return false;
  const id = uuidv4();
  await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'AccountSuspension',$2,'suspended',$3)", [id, f.user_id, JSON.stringify({ id, ...f, suspended_at: at, suspended_day: today, status: 'suspended' })]);
  const to = [...new Set([f.email, f.personal_email].map((x) => String(x || '').trim().toLowerCase()).filter(validEmail))];
  try {
    if (to.length) await sendEmail({ to, subject: 'Your Maxvolt One account has been deactivated', meta: { source: 'account-suspended' }, html: shell('Your account has been deactivated', `<p>Dear ${esc(f.name)},</p><p>Your account has been deactivated due to ${DAYS_NEEDED} consecutive absent days (${esc(f.days.map(longDay).join(', '))}) and no information provided.</p><p><b>Please report to the HR department to reactivate your account.</b></p>`) });
  } catch (e) { console.warn('[absence-lock] employee mail failed:', f.email, e.message); }
  return true;
}

// Each reporting manager gets one mail about their own people only.
async function tellManagers(locked, table) {
  const teams = new Map();
  for (const f of locked) {
    const id = String(f.manager_id || '');
    if (id && id !== 'none' && !id.startsWith('__') && id !== f.user_id) teams.set(id, [...(teams.get(id) || []), f]);
  }
  for (const [id, team] of teams) {
    try {
      const u = await one('SELECT id, email, full_name FROM users WHERE id=$1 AND disabled_at IS NULL', [id]);
      if (!u) continue;
      const e = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [id]);
      const d = e ? parse(e.data) : {};
      const email = d.work_email || u.email;
      await notify([u.id], 'Team member absent: account deactivated', team.map((f) => f.name).join(', '), '/Notifications');
      // `direct`: meant for this person as manager, whatever their role
      if (validEmail(email)) await sendEmail({ to: email, subject: `Absent ${DAYS_NEEDED} days without leave: ${team.map((f) => f.name).join(', ')}`, meta: { source: 'absence-manager', direct: true }, html: shell('Team member absent without leave', `<p>Dear ${esc(d.display_name || u.full_name || 'Manager')},</p><p>The following member(s) of your team had ${DAYS_NEEDED} consecutive working days absent with no leave or regularisation applied. Their accounts were deactivated today; HR can reactivate them.</p>${table(team)}`) });
    } catch (err) { console.warn('[absence-lock] manager mail failed:', err.message); }
  }
}

/** The daily run. Returns { locked, held, skipped }. */
export async function runAbsenceSuspension(today = istToday()) {
  if (!(await loadConfig()).enabled) return { locked: 0, skipped: 'switched off' };
  const { found, hold } = await findAbsentees(today);
  if (!found.length) return { locked: 0 };
  const hr = await hrTeam();
  const table = (list) => `<table style="border-collapse:collapse;width:100%;font-size:13px"><tr>${['Employee', 'Code', 'Department', 'Absent on'].map((h) => `<th style="border:1px solid #e5e7eb;padding:6px;text-align:left">${h}</th>`).join('')}</tr>${list.map((f) => `<tr>${[f.name, f.code, f.department, f.days.map(longDay).join(', ')].map((v) => `<td style="border:1px solid #e5e7eb;padding:6px">${esc(v)}</td>`).join('')}</tr>`).join('')}</table>`;
  const mailHr = async (subject, title, body) => { try { if (hr.mails.length) await sendEmail({ to: hr.mails, subject, meta: { source: 'absence-alert' }, html: shell(title, body) }); } catch (e) { console.warn('[absence-lock] HR mail failed:', e.message); } };

  if (hold) {
    await notify(hr.ids, 'Absence check held back', `${hold} No account was locked.`);
    await mailHr('Absence check held back – no account locked', 'No account was locked today', `<p>${esc(hold)} Please check the attendance data.</p>${table(found)}`);
    return { locked: 0, held: hold };
  }
  const locked = [];
  for (const f of found) if (await lockOne(f, today)) locked.push(f);
  if (locked.length) {
    await refreshDisabled();
    await notify(hr.ids, `${locked.length} account(s) deactivated for absence`, locked.map((f) => f.name).join(', '));
    await mailHr(`Absent ${DAYS_NEEDED} days without leave: ${locked.length === 1 ? locked[0].name : `${locked.length} employees`} – account deactivated`, 'Accounts deactivated for absence',
      `<p>The following had ${DAYS_NEEDED} consecutive working days absent with no leave or regularisation applied. Their accounts were deactivated today.</p>${table(locked)}<p><a href="${appUrl()}/AccountReactivation">Open Account Reactivation</a></p>`);
    await tellManagers(locked, table);
  }
  return { locked: locked.length };
}
