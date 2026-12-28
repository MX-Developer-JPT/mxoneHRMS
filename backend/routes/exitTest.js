// Admin screen for the exit test environment (utils/exitTest.js): create or reset the two test logins, and clear them
// together with everything they produced.
//   exit_test_status · exit_test_setup { password } · exit_test_clear
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { one, all, run } from '../db.js';
import { TEST_DOMAIN, TEST_HR_MAIL, TEST_MANAGEMENT_MAIL, testUserIds } from '../utils/exitTest.js';

const PEOPLE = {
  manager: { email: `manager@${TEST_DOMAIN}`, name: 'TEST Exit Manager', code: 'TEST-MGR', designation: 'Manager' },
  employee: { email: `employee@${TEST_DOMAIN}`, name: 'TEST Exit Employee', code: 'TEST-EMP', designation: 'Executive' },
  // stand in for the front desk and the IT department on test cases only; neither has any special role
  frontdesk: { email: `frontdesk@${TEST_DOMAIN}`, name: 'TEST Front Desk', code: 'TEST-FD', designation: 'Executive' },
  it: { email: `it@${TEST_DOMAIN}`, name: 'TEST IT', code: 'TEST-IT', designation: 'Executive' },
};

async function upsertEntity(type, userId, data) {
  const row = await one('SELECT id, data FROM entities WHERE type=$1 AND user_id=$2 LIMIT 1', [type, userId]);
  if (row) return run('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify({ ...JSON.parse(row.data), ...data }), row.id]);
  const id = uuidv4();
  return run('INSERT INTO entities(id,type,user_id,status,data) VALUES($1,$2,$3,$4,$5)', [id, type, userId, 'active', JSON.stringify({ id, user_id: userId, ...data })]);
}

async function status() {
  const users = await all('SELECT id, email, full_name FROM users WHERE email LIKE $1 ORDER BY email', [`%@${TEST_DOMAIN}%`]);
  const cases = (await all("SELECT user_id, data FROM entities WHERE type='Exit'")).filter((r) => users.some((u) => u.id === r.user_id))
    .map((r) => { const d = JSON.parse(r.data); return { reference_no: d.reference_no, status: d.status }; });
  return { success: true, ready: users.length === Object.keys(PEOPLE).length, logins: users.map((u) => ({ email: u.email, name: u.full_name })), cases, management_mail: TEST_MANAGEMENT_MAIL, hr_mail: TEST_HR_MAIL };
}

async function setup(password) {
  // after a case is closed its login is switched off and renamed: start again from nothing
  if (await one('SELECT 1 AS n FROM users WHERE email LIKE $1', [`%@${TEST_DOMAIN}.%`])) await clear();
  const hash = bcrypt.hashSync(password, 10);
  const ids = {};
  for (const [key, p] of Object.entries(PEOPLE)) {
    const u = await one('SELECT id FROM users WHERE email=$1', [p.email]);
    ids[key] = u?.id || uuidv4();
    if (u) await run('UPDATE users SET password=$1, must_change_password=FALSE WHERE id=$2', [hash, u.id]);
    else await run("INSERT INTO users(id,email,password,full_name,role,custom_role,must_change_password) VALUES($1,$2,$3,$4,'user','user',FALSE)", [ids[key], p.email, hash, p.name]);
  }
  for (const [key, p] of Object.entries(PEOPLE)) {
    await upsertEntity('Employee', ids[key], {
      display_name: p.name, employee_code: p.code, email: p.email, department: 'Exit Test', designation: p.designation,
      date_of_joining: '2019-01-01', status: 'active', exit_date: null, is_attendance_exempt: true, is_test: true,
      reporting_manager_id: key === 'employee' ? ids.manager : '',
    });
  }
  const laptop = await one("SELECT id FROM entities WHERE type='Asset' AND data::jsonb->>'asset_id'='TEST-LAPTOP'");
  const assetId = laptop?.id || uuidv4();
  const asset = JSON.stringify({ id: assetId, asset_name: 'TEST Laptop (not a real asset)', asset_id: 'TEST-LAPTOP', category: 'IT', status: 'assigned', condition: 'good', assigned_to_user_id: ids.employee, assignment_date: '2026-01-01', is_test: true });
  if (laptop) await run("UPDATE entities SET data=$1, status='assigned' WHERE id=$2", [asset, laptop.id]);
  else await run("INSERT INTO entities(id,type,status,data) VALUES($1,'Asset','assigned',$2)", [assetId, asset]);
  // made-up pay, so the full and final settlement has figures to work with
  await upsertEntity('SalaryStructure', ids.employee, { basic_salary: 30000, hra: 12000, conveyance: 3000, special_allowance: 5000, ctc: 600000, is_test: true });
}

async function clear() {
  const ids = [...(await testUserIds())];
  if (!ids.length) return 0;
  const gone = await run("DELETE FROM entities WHERE user_id = ANY($1::text[]) OR data::jsonb->>'user_id' = ANY($1::text[]) OR data::jsonb->>'employee_user_id' = ANY($1::text[])", [ids]);
  await run("DELETE FROM entities WHERE type='Asset' AND data::jsonb->>'asset_id'='TEST-LAPTOP' AND data::jsonb->>'is_test'='true'");
  await run("DELETE FROM entities WHERE type='AssetActivityLog' AND data::jsonb->>'asset_identifier'='TEST-LAPTOP'");
  await run('DELETE FROM notifications WHERE user_id = ANY($1::text[])', [ids]);
  await run('DELETE FROM users WHERE id = ANY($1::text[]) AND email LIKE $2', [ids, `%@${TEST_DOMAIN}%`]);
  return gone?.rowCount ?? gone?.changes ?? 0;
}

export async function handleExitTest(name, p, cu, res, { invalidate }) {
  const me = cu && await one('SELECT role, custom_role FROM users WHERE id=$1', [cu.id]);
  if (!me || ![me.role, me.custom_role].includes('admin')) return res.status(403).json({ error: 'Admin access required' });
  if (name === 'exit_test_setup') {
    if (String(p.password || '').length < 8) return res.json({ success: false, error: 'Choose a password of at least 8 characters' });
    await setup(String(p.password));
  } else if (name === 'exit_test_clear') await clear();
  else if (name !== 'exit_test_status') return res.status(404).json({ error: 'Unknown function' });
  if (name !== 'exit_test_status') invalidate();
  return res.json(await status());
}
