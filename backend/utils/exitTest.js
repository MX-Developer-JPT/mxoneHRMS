// Exit process test environment. Two made-up logins (@exit.test) live beside the real records so the whole exit cycle can
// be tried on the running app. Anything done by or about them runs "in test": every e-mail goes only to the two addresses
// below (no real HR, management, manager or clearance owner is mailed) and no real person gets an in-app notification.
import { AsyncLocalStorage } from 'node:async_hooks';

// loaded on demand: the mail sender imports this file and itself needs no database
const db = () => import('../db.js');

export const TEST_DOMAIN = 'exit.test';
export const TEST_MANAGEMENT_MAIL = 'sachin@maxvoltenergy.com';   // instead of all management
export const TEST_HR_MAIL = 'atul.dwivedi@maxvoltenergy.com';     // instead of all HR, and of everyone else

const scope = new AsyncLocalStorage();
export const withTestScope = (fn) => scope.run({ on: false }, fn);
export const setExitTest = (on) => { const s = scope.getStore(); if (s) s.on = !!on; };
export const inExitTest = () => !!scope.getStore()?.on;

export async function testUserIds() {
  const { all } = await db();
  return new Set((await all('SELECT id FROM users WHERE email LIKE $1', [`%@${TEST_DOMAIN}%`])).map((r) => r.id));
}

/** Is this call made by a test login, or about one (directly, or through its exit case)? */
export async function isExitTestRequest(params = {}, cu) {
  const ids = await testUserIds();
  if (!ids.size) return false;
  if ([cu?.id, params.user_id, params.employee_user_id, params.employee_id].some((id) => id && ids.has(id))) return true;
  if (!params.exit_id) return false;
  const { one } = await db();
  const row = await one("SELECT user_id FROM entities WHERE type='Exit' AND id=$1", [params.exit_id]);
  return !!row && ids.has(row.user_id);
}

const bare = (a) => String(a || '').replace(/^.*<([^>]+)>\s*$/, '$1').trim().toLowerCase();

/** The same mail, addressed to the test inboxes: management -> one, everybody else -> the other. Cc is folded in. */
export function routeTestMail({ to = [], cc = [], subject, html, text }, managementEmails = []) {
  const management = new Set(['management@maxvoltenergy.com', ...managementEmails.map(bare)]);
  const meant = [...new Set([...[].concat(to), ...[].concat(cc)].map(bare).filter(Boolean))];
  const inboxes = [...new Set(meant.map((a) => (management.has(a) ? TEST_MANAGEMENT_MAIL : TEST_HR_MAIL)))];
  const note = `TEST MAIL. In real use this would go to: ${meant.join(', ')}`;
  return {
    to: inboxes, cc: [], subject: `[TEST] ${subject}`,
    html: html ? `<p style="background:#fef3c7;color:#92400e;padding:8px 12px;font:13px Arial,sans-serif">${note.replace(/</g, '&lt;')}</p>${html}` : html,
    text: text ? `${note}\n\n${text}` : text,
  };
}

export async function managementEmails() {
  const { all } = await db();
  return (await all("SELECT email FROM users WHERE COALESCE(NULLIF(custom_role,''), role)='management'")).map((r) => r.email);
}
