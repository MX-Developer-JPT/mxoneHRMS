// An account HR creates directly, without the onboarding process: the login and, when employee details are
// given, an active employee record in the same step.
import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcryptjs';
import { one, all, run } from '../db.js';
import { ensureManagerRole } from './managerRole.js';

export const ROLES = ['admin', 'hr', 'management', 'manager', 'recruiter', 'ld_trainer', 'employee', 'user', 'onboarding_pending', 'gate_admin', 'front_desk_admin'];
export const EMPLOYEE_STATUSES = ['probation', 'confirmation', 'trainee'];
const TEXT = { employee_code: 40, department: 80, designation: 100, designation_tier: 40, phone: 20, personal_email: 120, work_location: 100, reporting_manager_id: 80 };

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const addMonths = (d, m) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + m); return x.toISOString().slice(0, 10); };

/** Checks the request and returns the tidied values, or { error }. No database access. */
export function readNewUser(body, { callerIsAdmin }) {
  const email = clean(body.email, 160).toLowerCase();
  const password = String(body.password || '');
  const full_name = clean(body.full_name || [body.first_name, body.last_name].filter(Boolean).join(' '), 160);
  const role = clean(body.role || 'employee', 40);
  const custom_role = clean(body.custom_role || role, 40);
  if (!isEmail(email)) return { error: 'Enter a valid email address' };
  if (password.length < 6) return { error: 'Password must be at least 6 characters' };
  if (!ROLES.includes(role) || !ROLES.includes(custom_role)) return { error: 'Unknown role' };
  if (!callerIsAdmin && [role, custom_role].includes('admin')) return { error: 'Only admins can create an admin account', status: 403 };
  const user = { email, password, full_name, first_name: clean(body.first_name, 60), last_name: clean(body.last_name, 60), role, custom_role };
  if (!body.employee) return { user, employee: null };

  if (!full_name) return { error: 'Full name is required for an employee' };
  if (custom_role === 'onboarding_pending') return { error: 'An employee created directly cannot have the Onboarding Pending role' };
  const e = body.employee;
  const employee = Object.fromEntries(Object.entries(TEXT).map(([k, max]) => [k, clean(e[k], max)]));
  employee.personal_email = employee.personal_email.toLowerCase();
  if (employee.personal_email && !isEmail(employee.personal_email)) return { error: 'Enter a valid personal email address' };
  const status = clean(e.employee_status, 20) || 'probation';
  if (!EMPLOYEE_STATUSES.includes(status)) return { error: 'Unknown employment status' };
  const joined = clean(e.date_of_joining, 10);
  const confirmed = clean(e.confirmation_date, 10);
  if (joined && !isDate(joined)) return { error: 'Enter a valid date of joining' };
  if (status === 'confirmation') {
    if (!isDate(confirmed)) return { error: 'Enter the confirmation date for a confirmed employee' };
    if (joined && confirmed < joined) return { error: 'Confirmation date cannot be before the date of joining' };
    Object.assign(employee, { confirmation_date: confirmed, employee_confirmation_date: confirmed });
  } else if (status === 'probation' && joined) {
    employee.employee_confirmation_date = addMonths(joined, 6);
  }
  Object.assign(employee, { employee_status: status, date_of_joining: joined, reporting_manager_id: employee.reporting_manager_id || null });
  return { user, employee };
}

/** Creates the account (and employee record). Everything is checked before the first write. */
export async function createUserDirect(body, { callerIsAdmin, createdBy }) {
  const read = readNewUser(body, { callerIsAdmin });
  if (read.error) return { error: read.error, status: read.status || 400 };
  const { user, employee } = read;
  if (await one('SELECT id FROM users WHERE LOWER(email)=$1', [user.email])) return { error: 'That email is already in use by another account', status: 400 };
  if (employee?.employee_code) {
    const wanted = employee.employee_code.toUpperCase();
    const rows = await all("SELECT data FROM entities WHERE type='Employee' AND UPPER(TRIM(data::jsonb->>'employee_code'))=$1", [wanted]);
    if (rows.length) return { error: `Employee code "${employee.employee_code}" is already assigned to ${JSON.parse(rows[0].data).display_name || 'another employee'}. Choose a different code.`, status: 400 };
  }
  if (employee?.reporting_manager_id && !(await one('SELECT id FROM users WHERE id=$1', [employee.reporting_manager_id]))) return { error: 'The chosen reporting manager was not found', status: 400 };

  const id = uuidv4();
  await run(
    'INSERT INTO users(id,email,password,full_name,first_name,last_name,role,custom_role,display_name) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [id, user.email, bcrypt.hashSync(user.password, 10), user.full_name, user.first_name, user.last_name, user.role, user.custom_role, user.full_name]
  );
  if (employee) {
    const empId = uuidv4();
    const data = { id: empId, user_id: id, email: user.email, display_name: user.full_name, ...employee, status: 'active', created_directly: true, created_by: createdBy, created_at: new Date().toISOString() };
    try {
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Employee',$2,'active',$3)", [empId, id, JSON.stringify(data)]);
    } catch (e) {
      await run('DELETE FROM users WHERE id=$1', [id]); // never leave a half-created person behind
      throw e;
    }
    if (employee.reporting_manager_id) {
      await ensureManagerRole(employee.reporting_manager_id, { one, run }).catch((e) => console.error('[direct-user] manager role:', e.message));
    }
  }
  const created = await one('SELECT id,email,full_name,role,custom_role,display_name FROM users WHERE id=$1', [id]);
  return { user: created, employee_created: !!employee };
}
