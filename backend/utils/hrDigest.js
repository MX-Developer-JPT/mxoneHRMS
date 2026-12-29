// The HR daily summary: routine mails HR used to be copied on (or notified of) one by one are listed in a single mail.
import { randomUUID } from 'crypto';

let ready = null;
const table = async () => {
  const { run } = await import('../db.js');
  ready ||= run('CREATE TABLE IF NOT EXISTS hr_mail_digest (id TEXT PRIMARY KEY, at TEXT, subject TEXT, recipients TEXT, source TEXT)').catch((e) => { ready = null; throw e; });
  await ready;
};

export async function queueForDigest({ subject, to, source }) {
  if (process.env.EMAIL_SETTINGS_FROM_ENV) return;      // tests without a database
  await table();
  const { run } = await import('../db.js');
  await run('INSERT INTO hr_mail_digest(id,at,subject,recipients,source) VALUES($1,$2,$3,$4,$5)', [randomUUID(), new Date().toISOString(), String(subject).slice(0, 300), (to || []).join(', '), source || '']);
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Mails with the same subject become one row listing everyone. */
export function digestHtml(rows) {
  const groups = new Map();
  for (const r of rows) {
    const g = groups.get(r.subject) || { count: 0, people: new Set() };
    g.count++;
    for (const p of String(r.recipients || '').split(', ').filter(Boolean)) g.people.add(p);
    groups.set(r.subject, g);
  }
  const cell = (v) => `<td style="border:1px solid #e5e7eb;padding:6px;vertical-align:top">${v}</td>`;
  const who = (g) => { const list = [...g.people]; return list.length ? esc(list.slice(0, 8).join(', ')) + (list.length > 8 ? ` and ${list.length - 8} more` : '') : 'HR team'; };
  const body = [...groups].slice(0, 300).map(([s, g]) => `<tr>${cell(esc(s))}${cell(who(g))}${cell(g.count)}</tr>`).join('');
  return `<div style="font-family:Arial,sans-serif;max-width:760px;margin:0 auto;color:#111827;font-size:13px"><h2 style="font-size:18px">Today on Maxvolt One</h2><p>${rows.length} routine email(s), listed here instead of being copied to you one by one.</p><table style="border-collapse:collapse;width:100%"><tr>${['Email', 'Sent to', 'Count'].map((h) => `<th style="border:1px solid #e5e7eb;padding:6px;text-align:left">${h}</th>`).join('')}</tr>${body}</table>${groups.size > 300 ? `<p>${groups.size - 300} more subjects not shown.</p>` : ''}</div>`;
}

/** Sends what has collected. Rows are removed only after the mail has gone. */
export async function sendHrDigest() {
  await table();
  const { all, run } = await import('../db.js');
  const rows = await all('SELECT id, subject, recipients FROM hr_mail_digest ORDER BY at LIMIT 5000');
  if (!rows.length) return { mails: 0 };
  const { hrRecipients } = await import('./hrMail.js');
  const to = await hrRecipients(process.env.HR_EMAIL || 'hr@maxvoltenergy.com');
  const { sendEmail } = await import('./email.js');
  await sendEmail({ to, subject: `HR daily summary: ${rows.length} email(s)`, html: digestHtml(rows), meta: { source: 'hr-digest', direct: true } });
  await run('DELETE FROM hr_mail_digest WHERE id = ANY($1::text[])', [rows.map((r) => r.id)]);
  return { mails: rows.length };
}
