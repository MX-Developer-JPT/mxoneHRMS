// When a candidate's joining date is near, tell HR (notification + e-mail) which of the Employee Enrollment Form and the
// Pre-Joining Arrangements form still has to be sent, or has been sent but not filled. Each candidate is reminded once at
// 7 days and once at 2 days before joining; nothing is sent when both forms are already filled.
import { v4 as uuidv4 } from 'uuid';
import { all, run } from '../db.js';
import { sendEmail } from '../utils/email.js';
import { validEmail } from '../utils/hrMail.js';
import { KIND_LABEL } from '../utils/joiningForms.js';

export const LEVELS = [{ key: 'd2', within: 2 }, { key: 'd7', within: 7 }];   // checked nearest first
const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const appUrl = () => (process.env.APP_URL || 'https://maxone.maxvoltenergy.com').replace(/\/+$/, '');
const day = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Pure: which candidates need a reminder today. `forms` are JoiningForm records, `candidates` Candidate records (with id). */
export function dueReminders(candidates, forms, today) {
  const out = [];
  for (const c of candidates) {
    if (!c.offer_status || c.offer_status === 'declined' || ['joined', 'rejected', 'declined'].includes(c.status)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(c.joining_date || ''))) continue;
    const left = daysBetween(today, c.joining_date);
    if (left < 0) continue;
    const level = LEVELS.find((l) => left <= l.within && !(c.joining_form_reminders || {})[l.key]);
    if (!level) continue;
    // a reminder for a wider window is pointless once a nearer one has gone out
    if (LEVELS.some((l) => l.within < level.within && (c.joining_form_reminders || {})[l.key])) continue;
    const mine = forms.filter((f) => f.candidate_id === c.id && !f.test);
    const state = Object.fromEntries(['enrollment', 'prejoining'].map((k) => [k, mine.find((f) => f.kind === k)?.status || 'not_sent']));
    if (state.enrollment === 'submitted' && state.prejoining === 'submitted') continue;
    out.push({ candidate: c, level, left, state });
  }
  return out;
}

const WORD = { not_sent: 'NOT SENT — please send', sent: 'Sent, not filled yet', submitted: 'Filled' };
const COLOR = { not_sent: '#b91c1c', sent: '#b45309', submitted: '#15803d' };

export async function sendJoiningFormReminders() {
  const today = istToday();
  const candidates = (await all("SELECT id, data FROM entities WHERE type='Candidate'")).map((r) => { try { return { ...JSON.parse(r.data), id: r.id }; } catch { return null; } }).filter(Boolean);
  const forms = (await all("SELECT data FROM entities WHERE type='JoiningForm'")).map((r) => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
  const due = dueReminders(candidates, forms, today);
  if (!due.length) return 0;
  const hr = await all("SELECT id, email FROM users WHERE disabled_at IS NULL AND (role IN ('hr','admin') OR custom_role IN ('hr','admin'))");
  const rows = due.map((d) => `<tr><td style="padding:8px 10px;border:1px solid #e5e7eb"><b>${esc(d.candidate.full_name || d.candidate.name)}</b><br><span style="color:#6b7280;font-size:12px">${esc([d.candidate.designation, d.candidate.department].filter(Boolean).join(' · '))}</span></td>
    <td style="padding:8px 10px;border:1px solid #e5e7eb">${esc(day(d.candidate.joining_date))}<br><span style="color:#6b7280;font-size:12px">${d.left === 0 ? 'today' : d.left === 1 ? 'tomorrow' : `in ${d.left} days`}</span></td>
    ${['enrollment', 'prejoining'].map((k) => `<td style="padding:8px 10px;border:1px solid #e5e7eb;color:${COLOR[d.state[k]]};font-weight:600">${esc(WORD[d.state[k]])}</td>`).join('')}</tr>`).join('');
  const html = `<div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#1a1a1a;font-size:14px">
    <div style="background:#7a5a14;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;font-size:18px;font-weight:700">Joining soon — forms need attention</div>
    <div style="border:1px solid #e5e7eb;border-top:0;border-radius:0 0 10px 10px;padding:22px">
      <p>${due.length === 1 ? 'A candidate is' : `${due.length} candidates are`} about to join. Please send, or chase, the Employee Enrollment Form and the Pre-Joining Arrangements form so IT and the Front Desk can be ready.</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="background:#f9fafb"><th style="padding:8px 10px;border:1px solid #e5e7eb;text-align:left">Candidate</th><th style="padding:8px 10px;border:1px solid #e5e7eb;text-align:left">Joining</th><th style="padding:8px 10px;border:1px solid #e5e7eb;text-align:left">${KIND_LABEL.enrollment}</th><th style="padding:8px 10px;border:1px solid #e5e7eb;text-align:left">${KIND_LABEL.prejoining}</th></tr>${rows}</table>
      <p style="margin:22px 0"><a href="${appUrl()}/JoiningArrangements" style="display:inline-block;background:#b8860b;color:#fff;padding:12px 30px;border-radius:8px;text-decoration:none;font-weight:700">Open Joining Forms</a></p>
    </div></div>`;
  const to = [...new Set(hr.map((u) => String(u.email || '').trim().toLowerCase()).filter(validEmail))];
  let mailed = false;
  if (to.length) { try { await sendEmail({ to, subject: `Joining soon: ${due.length} candidate${due.length > 1 ? 's' : ''} — joining forms need attention`, html, meta: { source: 'joining-form-reminder' } }); mailed = true; } catch (e) { console.warn('[joining-reminders] mail failed:', e.message); } }
  const names = due.map((d) => `${d.candidate.full_name || d.candidate.name} (${d.left === 0 ? 'today' : `${d.left}d`})`).join(', ');
  for (const u of hr) await run("INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,'warning','/JoiningArrangements')", [uuidv4(), u.id, 'Joining soon — send the joining forms', `${names}. Enrollment / pre-joining forms are not complete.`]).catch(() => {});
  // remember who was reminded (only when the mail really went), so the same stage is never repeated
  if (mailed || !to.length) for (const d of due) {
    const c = { ...d.candidate, joining_form_reminders: { ...(d.candidate.joining_form_reminders || {}), [d.level.key]: new Date().toISOString() } };
    const { id, ...data } = c;
    await run("UPDATE entities SET data=$1 WHERE id=$2", [JSON.stringify({ ...data, id }), id]);
  }
  console.log(`[joining-reminders] reminded HR about ${due.length} candidate(s)`);
  return due.length;
}
