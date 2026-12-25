// Merging two accounts of the same person into one (pure rules; routes/accountMerge.js applies them).
import { hasContent } from './attendanceTransferRules.js';
import { isLeaver } from './leavers.js';

const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const digits = (v) => String(v || '').replace(/\D/g, '');
const blank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

/** Records a person can have only one of (per day, month, year …). null = any number may exist side by side. */
export function oneOfKey(type, data, status) {
  if (type === 'Employee' || type === 'DigitalBusinessCard') return 'one';
  if (type === 'Attendance') return String(data.date || '').slice(0, 10) || null;
  if (type === 'LeaveBalance') return data.leave_policy_id ? `${data.leave_policy_id}|${data.year}` : null;
  if (type === 'Payroll') return data.month ? `${data.month}|${data.year}` : null;
  if (type === 'SalaryStructure') return (status || data.status) === 'active' ? 'active' : null;
  return null;
}

/**
 * moving / kept: [{ id, type, status, data }] of the account being removed and the account being kept.
 * When both have the same one-of record, the kept account's wins; a day of attendance is the exception: real data
 * beats an empty placeholder. Returns ids to set aside from each side and a list of the clashes to show.
 */
export function planClashes(moving, kept) {
  const by = new Map();
  for (const r of kept) { const k = oneOfKey(r.type, r.data, r.status); if (k) by.set(`${r.type}|${k}`, [...(by.get(`${r.type}|${k}`) || []), r]); }
  const dropMoving = new Set(), dropKept = new Set(), clashes = [];
  for (const r of moving) {
    const k = oneOfKey(r.type, r.data, r.status);
    const there = k && by.get(`${r.type}|${k}`);
    if (!there) continue;
    const useOld = r.type === 'Attendance' && hasContent(r.data) && !there.some((x) => hasContent(x.data));
    if (useOld) there.forEach((x) => dropKept.add(x.id)); else dropMoving.add(r.id);
    if (r.type !== 'Employee') clashes.push({ type: r.type, key: k, use: useOld ? 'old' : 'kept', old: r.data, kept: there[0].data });
  }
  return { dropMoving, dropKept, clashes };
}

// never carried over from the removed employee record: identity and employment state belong to the kept one
const KEEP_OWN = new Set(['id', 'user_id', 'status', 'employee_status', 'employment_status', 'exit_date', 'last_working_date', 'attendance_transferred_to', 'attendance_transferred_to_code']);
export function mergeEmployee(kept, old) {
  const out = { ...kept }, filled = [];
  for (const [k, v] of Object.entries(old)) {
    if (KEEP_OWN.has(k) || blank(v) || !blank(out[k])) continue;
    out[k] = v; filled.push(k);
  }
  return { data: out, filled };
}

/** Replaces the id wherever it is stored as a whole JSON string (a value or a key). */
export const replaceId = (text, from, to) => String(text).split(JSON.stringify(from)).join(JSON.stringify(to));

/** Likely duplicate accounts. accounts: [{ user_id, email, name, emp }]. */
export function suggestDuplicates(accounts) {
  const checks = [
    ['PAN', (a) => norm(a.emp?.pan_number)],
    ['Aadhaar', (a) => (digits(a.emp?.aadhar_number).length === 12 ? digits(a.emp.aadhar_number) : '')],
    ['Bank account', (a) => digits(a.emp?.bank_account?.account_number || a.emp?.bank_account_number)],
    ['Employee code', (a) => norm(a.emp?.employee_code)],
    ['Mobile', (a) => (digits(a.emp?.phone).length >= 10 ? digits(a.emp.phone).slice(-10) : '')],
    ['Personal email', (a) => norm(a.emp?.personal_email || a.email)],
    ['Name', (a) => norm(a.emp?.display_name || a.name)],
  ].map(([label, f]) => [label, accounts.map(f)]);
  const out = [];
  for (let i = 0; i < accounts.length; i++) for (let j = i + 1; j < accounts.length; j++) {
    const same = checks.filter(([, v]) => v[i] && v[i] === v[j]).map(([label]) => label);
    const strong = same.some((s) => ['PAN', 'Aadhaar', 'Bank account', 'Employee code'].includes(s)) || (same.includes('Name') && same.length > 1);
    if (!strong && !same.includes('Name')) continue;      // a shared mobile or e-mail alone can be a relative's
    const [a, b] = [accounts[i], accounts[j]];
    const score = (x) => (x.login === false ? -10 : 0) + (x.emp ? 4 : 0) + (x.emp && !isLeaver(x.emp) ? 2 : 0) + (x.records > (x === a ? b : a).records ? 1 : 0);
    const [keep, remove] = score(b) > score(a) ? [b, a] : [a, b];
    out.push({ keep_user_id: keep.user_id, remove_user_id: remove.user_id, matched_on: same, strong });
  }
  return out.sort((a, b) => Number(b.strong) - Number(a.strong) || b.matched_on.length - a.matched_on.length);
}
