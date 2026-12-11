// Offer letter approval: HR, admin or a recruiter picks an employee, who gets the letter by email with Approve and Reject
// buttons. The link carries its own key, so the approver needs no login. The rules are in utils/offerApprovalRules.js.
// OfferApproval records are private entities: the key never reaches the app, so nobody can approve their own request.
import express, { Router } from 'express';
import { randomBytes } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { one, all, run } from '../db.js';
import { sendEmail } from '../utils/email.js';
import { sendPushToUser } from '../utils/push.js';
import { validEmail } from '../utils/hrMail.js';
import { isLeaver } from '../utils/leavers.js';
import * as A from '../utils/offerApprovalRules.js';
import { properCase } from '../utils/properCase.js';

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
const nowIso = () => new Date().toISOString();
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inr = (v) => `₹${Number(v || 0).toLocaleString('en-IN')}`;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—');
const appBase = () => process.env.APP_URL || 'https://maxone.maxvoltenergy.com';

/** Every active employee who can be asked, with the address the request would go to. */
export async function approvers(requesterId = '') {
  const users = new Map((await all('SELECT * FROM users')).map((u) => [u.id, u]));
  const out = [];
  for (const r of await all("SELECT user_id, data FROM entities WHERE type='Employee'")) {
    const e = parse(r.data), id = r.user_id || e.user_id, u = users.get(id);
    if (!u || u.disabled_at || id === requesterId || isLeaver(e) || e.status !== 'active' || (u.custom_role || u.role) === 'onboarding_pending') continue;
    const email = [u.email, e.work_email, e.official_email, e.email, e.personal_email].map((x) => String(x || '').trim()).find(validEmail) || '';
    out.push({ id, name: e.display_name || u.full_name || u.email, code: e.employee_code || '', designation: e.designation || '', email: email.toLowerCase() });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function approvalsFor(candidateId) {
  return (await all("SELECT id, status, data FROM entities WHERE type='OfferApproval' AND data::jsonb->>'candidate_id'=$1", [candidateId]))
    .map((r) => ({ ...parse(r.data), id: r.id, status: r.status }));
}
/** What the app may see of a request: everything except the key of the email link. */
export const publicView = ({ token, fingerprint, pdf_base64, ...a }) => a;

export async function approvalState(candidateId) {
  const list = (await approvalsFor(candidateId)).sort((a, b) => String(b.requested_at).localeCompare(String(a.requested_at)));
  const current = A.currentApproval(list);
  return { current: current ? publicView(current) : null, history: list.map(publicView) };
}
/** The deciding request of every candidate that has one. */
export async function approvalSummaries() {
  const by = {};
  for (const r of await all("SELECT id, status, data FROM entities WHERE type='OfferApproval'")) { const a = { ...parse(r.data), id: r.id, status: r.status }; (by[a.candidate_id] ||= []).push(a); }
  return Object.fromEntries(Object.entries(by).map(([id, list]) => [id, A.currentApproval(list)]).filter(([, a]) => a)
    .map(([id, a]) => [id, { status: a.status, approver_name: a.approver_name, requested_at: a.requested_at, decided_at: a.decided_at || '', remarks: a.remarks || '' }]));
}

export const sendProblem = async (candidateId, input, salary) => A.sendBlock(await approvalsFor(candidateId), A.offerFingerprint(input, salary));

async function save(a, expected) {
  const where = expected ? ' AND status=$4' : '';
  const r = await run(`UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE type='OfferApproval' AND id=$3${where}`, [a.status, JSON.stringify(a), a.id, ...(expected ? [expected] : [])]);
  return r.rowCount > 0;
}

const row = (k, v) => `<tr><td style="padding:8px 12px;border:1px solid #e5e7eb;font-weight:600;width:42%">${k}</td><td style="padding:8px 12px;border:1px solid #e5e7eb">${v}</td></tr>`;
// the same approval covers candidate offers and internship offer letters
// (an internship letter from the Letter Generator, or an internship offer made in Offer Letters)
const intern = (a) => a.kind === 'internship' || a.summary?.letter_kind === 'internship';
const noun = (a) => (intern(a) ? 'internship offer letter' : 'offer letter');
const Noun = (a) => (intern(a) ? 'Internship offer' : 'Offer');
const internshipTable = (a) => `<table style="width:100%;border-collapse:collapse;font-size:13px;margin:14px 0">
  ${row('Intern', esc(a.summary.candidate_name))}${row('Position', esc(a.summary.designation))}${row('Department', esc(a.summary.department))}
  ${row('Training period', `${esc(day(a.summary.start_date))} to ${esc(day(a.summary.end_date))}`)}${row('Stipend', a.summary.stipend ? `${inr(a.summary.stipend)} per month` : '—')}
  ${a.summary.offer_note ? row('Note on the letter', esc(a.summary.offer_note)) : ''}</table>`;
const summaryTable = (a) => (intern(a) ? internshipTable(a) : offerTable(a));
const offerTable = (a) => `<table style="width:100%;border-collapse:collapse;font-size:13px;margin:14px 0">
  ${row('Candidate', esc(a.summary.candidate_name))}${row('Position', esc(a.summary.designation))}${row('Department', esc(a.summary.department))}${row('Location', esc(a.summary.location))}
  ${row('Employment type', esc(a.summary.employment_type))}${row('Reporting manager', esc(a.summary.reporting_to || '—'))}${row('Date of joining', esc(day(a.summary.joining_date)))}
  ${row('Annual CTC', `<b>${inr(a.summary.annual_ctc)}</b>`)}${row('Monthly gross / net', `${inr(a.summary.gross_monthly)} / ${inr(a.summary.net_monthly)}`)}
  ${a.summary.offer_note ? row('Note on the letter', esc(a.summary.offer_note)) : ''}</table>`;
const button = (href, label, color) => `<a href="${href}" style="display:inline-block;background:${color};color:#ffffff;padding:13px 34px;border-radius:8px;text-decoration:none;font-weight:700;font-size:15px;margin:0 10px 8px 0">${label}</a>`;

function requestMail(a) {
  const link = (d) => `${appBase()}/api/offer-approval/${a.token}/${d}`;
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#1a1a1a;font-size:14px">
  <div style="background:#7a5a14;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;font-size:18px;font-weight:700">${Noun(a)} letter approval needed</div>
  <div style="border:1px solid #e5e7eb;border-top:0;border-radius:0 0 10px 10px;padding:22px">
    <p>Dear ${esc(a.approver_name)},</p>
    <p><b>${esc(a.requested_by_name)}</b> asks you to approve this ${noun(a)} before it is sent. The letter is attached.</p>
    ${summaryTable(a)}
    ${a.note ? `<p style="background:#f9fafb;border-left:4px solid #b8860b;padding:10px 12px"><b>Note from ${esc(a.requested_by_name)}:</b> ${esc(a.note)}</p>` : ''}
    <p style="margin:20px 0 8px">${button(link('approve'), 'Approve', '#15803d')}${button(link('reject'), 'Reject', '#b91c1c')}</p>
    <p style="font-size:12px;color:#6b7280">Each button opens a page where you confirm your decision. No login is needed. The link works for ${A.LINK_DAYS} days and is meant only for you, so please do not forward this email.</p>
  </div></div>`;
}

// The employees in CC get the same details and letter, but never the Approve / Reject links: those are the approver's alone.
function copyMail(a) {
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#1a1a1a;font-size:14px">
  <div style="background:#7a5a14;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;font-size:18px;font-weight:700">${Noun(a)} letter sent for approval</div>
  <div style="border:1px solid #e5e7eb;border-top:0;border-radius:0 0 10px 10px;padding:22px">
    <p><b>${esc(a.requested_by_name)}</b> has asked <b>${esc(a.approver_name)}</b> to approve this ${noun(a)}. You are copied for information; nothing is needed from you. The letter is attached.</p>
    ${summaryTable(a)}
    ${a.note ? `<p style="background:#f9fafb;border-left:4px solid #b8860b;padding:10px 12px"><b>Note from ${esc(a.requested_by_name)}:</b> ${esc(a.note)}</p>` : ''}
    <p style="font-size:12px;color:#6b7280">In copy: ${a.cc.map((x) => esc(x.name)).join(', ')}</p>
  </div></div>`;
}

/**
 * Asks one employee to approve an offer. `build()` has already produced the letter; `store()` keeps it in the offer history
 * and returns the id of that version. An earlier unanswered request is replaced once this one has been emailed.
 */
export async function requestApproval({ candidate, input, salary, params, actor, approverId, ccIds, note, pdf, filename, store }) {
  const list = await approvers(actor.id);
  const approver = list.find((x) => x.id === approverId) || (approverId === actor.id ? { id: actor.id, name: actor.name } : null);
  const requester = await one('SELECT email FROM users WHERE id=$1', [actor.id]);
  const candidate_emails = [candidate.email, input.email, input.recipient_email];
  const problem = A.approverProblem(approver, { requester_id: actor.id, requester_email: requester?.email || '', candidate_emails });
  if (problem) return { error: problem };
  if (Array.isArray(ccIds) && new Set(ccIds).size > A.MAX_APPROVAL_CC) return { error: `Add at most ${A.MAX_APPROVAL_CC} employees in CC.` };
  const cc = A.approvalCc(ccIds, list, { approver, candidate_emails });

  const id = uuidv4(), at = nowIso();
  const a = {
    id, candidate_id: candidate.id, status: 'pending', token: randomBytes(24).toString('hex'),
    approver_user_id: approver.id, approver_name: approver.name, approver_email: approver.email,
    requested_by: actor.id, requested_by_name: actor.name, requested_at: at, note: String(note || '').trim().slice(0, 500),
    fingerprint: A.offerFingerprint(input, salary),
    cc,
    summary: {
      candidate_name: params.name, designation: params.designation, department: params.department, location: params.location, employment_type: input.employment_type,
      reporting_to: properCase(input.reporting_to || ''), joining_date: input.joining_date, annual_ctc: Number(input.annual_ctc) || 0, gross_monthly: salary.gross_monthly, net_monthly: salary.net_monthly,
      probation_months: Number(input.probation_months ?? 6), notice_period_days: Number(input.notice_period_days ?? 30), offer_note: params.note,
      ...(params.kind === 'internship' ? { letter_kind: 'internship', start_date: input.joining_date, end_date: input.internship_end_date, stipend: Number(input.stipend_monthly) || 0 } : {}),
    },
  };
  a.dispatch_id = (await store(approver.email)) || '';
  await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'OfferApproval',NULL,'pending',$2)", [id, JSON.stringify(a)]);
  try {
    await sendEmail({ to: approver.email, subject: `Approval needed: ${noun(a)} for ${a.summary.candidate_name} (${a.summary.designation})`, html: requestMail(a), attachments: [{ filename, content: pdf }], meta: { source: 'offer-approval', confirm: true } });
  } catch (e) {
    console.warn('[offer-approval] request email failed:', e.message);
    await save({ ...a, status: 'failed', error: e.message });
    // the version kept in the offer history says so too
    const v = a.dispatch_id ? await one("SELECT data FROM entities WHERE type='OfferLetterDispatch' AND id=$1", [a.dispatch_id]) : null;
    if (v) await run("UPDATE entities SET status='failed', data=$1 WHERE id=$2", [JSON.stringify({ ...parse(v.data), status: 'failed', error: e.message }), a.dispatch_id]);
    return { error: `The approval email could not be sent (${e.message}). Nothing was changed.` };
  }
  for (const old of (await approvalsFor(candidate.id)).filter((x) => x.id !== id && x.status === 'pending' && x.requested_at <= at)) await save({ ...old, status: 'replaced', replaced_at: nowIso() }, 'pending');
  let cc_error = '';
  if (cc.length) {
    try {
      await sendEmail({ to: cc.map((x) => x.email), subject: `Copy: ${noun(a)} approval for ${a.summary.candidate_name} (${a.summary.designation})`, html: copyMail(a), attachments: [{ filename, content: pdf }], meta: { source: 'offer-approval-cc' } });
    } catch (e) { cc_error = e.message; console.warn('[offer-approval] copy email failed:', e.message); }
  }
  try { sendPushToUser(approver.id, { title: `${Noun(a)} letter approval needed`, message: `${actor.name} sent you an ${noun(a)} to approve. Check your email.`, type: 'info' }); } catch { /* best effort */ }
  return { approval: publicView(a), cc_error };
}

/**
 * Asks one employee to approve an internship offer letter. The record keeps the letter as it was asked for (and its PDF),
 * so that exactly that letter is what gets sent. Same rules and emails as a candidate offer.
 */
export async function requestInternshipApproval({ intern, content, terms, actor, approverId, ccIds, note, pdf }) {
  const subject = `internship:${intern.user_id}`;
  const list = await approvers(actor.id);
  const approver = list.find((x) => x.id === approverId) || (approverId === actor.id ? { id: actor.id, name: actor.name } : null);
  const requester = await one('SELECT email FROM users WHERE id=$1', [actor.id]);
  const candidate_emails = intern.emails;
  const problem = A.approverProblem(approver, { requester_id: actor.id, requester_email: requester?.email || '', candidate_emails });
  if (problem) return { error: problem };
  if (Array.isArray(ccIds) && new Set(ccIds).size > A.MAX_APPROVAL_CC) return { error: `Add at most ${A.MAX_APPROVAL_CC} employees in CC.` };
  const cc = A.approvalCc(ccIds, list.filter((x) => x.id !== intern.user_id), { approver, candidate_emails });
  if (approver.id === intern.user_id) return { error: 'The intern cannot approve their own offer.' };

  const id = uuidv4(), at = nowIso();
  const a = {
    id, kind: 'internship', candidate_id: subject, status: 'pending', token: randomBytes(24).toString('hex'), cc,
    approver_user_id: approver.id, approver_name: approver.name, approver_email: approver.email,
    requested_by: actor.id, requested_by_name: actor.name, requested_at: at, note: String(note || '').trim().slice(0, 500),
    fingerprint: A.letterFingerprint(content), letter_content: content, pdf_base64: pdf.toString('base64'), summary: terms,
  };
  await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'OfferApproval',NULL,'pending',$2)", [id, JSON.stringify(a)]);
  const filename = 'Internship_Offer_Letter.pdf';
  const what = `${a.summary.candidate_name} (${a.summary.department})`;
  try {
    await sendEmail({ to: approver.email, subject: `Approval needed: internship offer letter for ${what}`, html: requestMail(a), attachments: [{ filename, content: pdf }], meta: { source: 'offer-approval', confirm: true } });
  } catch (e) {
    await save({ ...a, status: 'failed', error: e.message });
    return { error: `The approval email could not be sent (${e.message}). Nothing was changed.` };
  }
  for (const old of (await approvalsFor(subject)).filter((x) => x.id !== id && x.status === 'pending' && x.requested_at <= at)) await save({ ...old, status: 'replaced', replaced_at: nowIso() }, 'pending');
  let cc_error = '';
  if (cc.length) {
    try { await sendEmail({ to: cc.map((x) => x.email), subject: `Copy: internship offer approval for ${what}`, html: copyMail(a), attachments: [{ filename, content: pdf }], meta: { source: 'offer-approval-cc' } }); }
    catch (e) { cc_error = e.message; }
  }
  try { sendPushToUser(approver.id, { title: 'Internship offer approval needed', message: `${actor.name} sent you an internship offer letter to approve. Check your email.`, type: 'info' }); } catch { /* best effort */ }
  return { approval: publicView(a), cc_error };
}

/** Why an internship offer letter may not be saved or sent ('' when it may). */
export const internshipProblem = async (userId, content) => A.sendBlock(await approvalsFor(`internship:${userId}`), A.letterFingerprint(content));

/** HR / admin withdraw an unanswered request; its link stops working. */
export async function cancelApproval(candidateId, actor, reason) {
  const a = (await approvalsFor(candidateId)).find((x) => x.status === 'pending');
  if (!a) return null;
  const next = { ...a, status: 'cancelled', cancelled_at: nowIso(), cancelled_by: actor.id, cancelled_by_name: actor.name, cancel_reason: reason };
  return (await save(next, 'pending')) ? next : null;
}

async function tellRequester(a) {
  const done = a.status === 'approved';
  const title = `${Noun(a)} ${done ? 'approved' : 'rejected'}: ${a.summary.candidate_name}`;
  const path = a.kind === 'internship' ? '/LetterGenerator' : '/OfferLetters';
  const message = `${a.approver_name} ${a.status} the ${noun(a)} for ${a.summary.candidate_name} (${a.summary.designation}).${a.remarks ? ` Remarks: ${a.remarks}` : ''}${done ? ' It can now be sent.' : ''}`;
  try { await run('INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6)', [uuidv4(), a.requested_by, title, message, done ? 'success' : 'warning', path]); } catch (e) { console.warn('[offer-approval] notify failed:', e.message); }
  try { sendPushToUser(a.requested_by, { title, message, type: done ? 'success' : 'warning', link: path }); } catch { /* best effort */ }
  try {
    const u = await one('SELECT email FROM users WHERE id=$1', [a.requested_by]);
    if (validEmail(u?.email)) await sendEmail({ to: u.email, cc: (a.cc || []).map((x) => x.email), subject: title, html: `<div style="font-family:Arial,sans-serif;font-size:14px"><p>Dear ${esc(a.requested_by_name)},</p><p>${esc(message)}</p><p><a href="${appBase()}${path}">Open ${a.kind === 'internship' ? 'Letter Generator' : 'Offer Letters'}</a></p></div>`, meta: { source: 'offer-approval-result' } });
  } catch (e) { console.warn('[offer-approval] result email failed:', e.message); }
}

/* ── public pages opened from the email ───────────────────────────────── */
const page = (title, body, color = '#7a5a14') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head><body style="margin:0;background:#f7f5ef;font-family:Arial,sans-serif"><div style="max-width:620px;margin:30px auto;padding:0 14px"><div style="background:${color};color:#fff;padding:14px 18px;border-radius:10px 10px 0 0;font-size:17px;font-weight:bold">${esc(title)}</div><div style="background:#fff;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 10px 10px;padding:18px;font-size:14px;color:#0f172a;line-height:1.5">${body}</div><p style="text-align:center;color:#94a3b8;font-size:12px">Maxvolt Energy Industries Limited</p></div></body></html>`;

async function findByToken(token) {
  if (!/^[a-f0-9]{48}$/.test(token || '')) return null;
  const r = await one("SELECT id, status, data FROM entities WHERE type='OfferApproval' AND data::jsonb->>'token'=$1", [token]);
  return r ? { ...parse(r.data), id: r.id, status: r.status } : null;
}
const notValid = (res) => res.status(404).send(page('Link not valid', '<p>This link is not valid. Please use the buttons in the most recent approval email.</p>', '#475569'));
// why this request can no longer be answered, as a page; '' while it can
function closed(a) {
  if (a.status === 'approved' || a.status === 'rejected') return page('Already answered', `<p>This offer was <b>${a.status}</b> on ${esc(day(a.decided_at))}. Nothing more is needed.</p>${summaryTable(a)}`, '#475569');
  if (a.status !== 'pending') return page('Request closed', '<p>This approval request was replaced or withdrawn. If a newer email was sent to you, please use that one.</p>', '#475569');
  if (A.linkExpired(a)) return page('Link expired', '<p>This approval link is too old. Please ask for a new approval request.</p>', '#475569');
  return '';
}
async function open(req, res) {
  res.set('Cache-Control', 'no-store'); res.set('X-Robots-Tag', 'noindex'); res.set('Referrer-Policy', 'no-referrer');
  const a = await findByToken(req.params.token);
  if (!a) { notValid(res); return null; }
  return a;
}

export const publicRouter = Router();
publicRouter.use(express.urlencoded({ extended: false, limit: '20kb' }));

publicRouter.get('/:token/letter', async (req, res) => {
  const a = await open(req, res); if (!a) return;
  if (!['pending', 'approved', 'rejected'].includes(a.status) || A.linkExpired(a)) return notValid(res);
  const r = a.kind === 'internship' ? null : await one("SELECT data FROM entities WHERE type='OfferLetterDispatch' AND id=$1", [a.dispatch_id]);
  const d = r ? parse(r.data) : a;
  let content = d.pdf_base64 ? Buffer.from(d.pdf_base64, 'base64') : null;
  if (!content && d.pdf_key) {
    const { getFromBucket } = await import('../utils/bucket.js');
    content = Buffer.from(await (await getFromBucket(d.pdf_key)).Body.transformToByteArray());
  }
  if (!content) return res.status(404).send(page('Letter not available', '<p>Please open the letter attached to the email.</p>', '#475569'));
  res.set('Content-Type', 'application/pdf'); res.set('Content-Disposition', 'inline; filename="Offer_Letter.pdf"');
  res.send(content);
});

// Opening a link changes nothing (mail scanners open links on their own): the decision is the button on this page.
publicRouter.get('/:token/:decision', async (req, res) => {
  const a = await open(req, res); if (!a) return;
  const { decision } = req.params;
  if (!A.DECISIONS[decision]) return notValid(res);
  const done = closed(a);
  if (done) return res.send(done);
  const ok = decision === 'approve', color = ok ? '#15803d' : '#b91c1c';
  res.send(page(ok ? 'Approve this offer' : 'Reject this offer', `<p>Hello ${esc(a.approver_name)}, ${esc(a.requested_by_name)} asked for your approval.</p>${summaryTable(a)}
    <p><a href="/api/offer-approval/${a.token}/letter" target="_blank" rel="noopener">View the offer letter (PDF)</a></p>
    <form method="POST"><label style="font-size:13px;color:#475569">${ok ? 'Remarks (optional)' : 'Reason for rejecting *'}</label><br><textarea name="remarks" rows="3" maxlength="1000" ${ok ? '' : 'required'} style="width:100%;box-sizing:border-box;margin:6px 0 12px;padding:8px;border:1px solid #cbd5e1;border-radius:6px"></textarea>
    <button type="submit" style="background:${color};color:#fff;border:0;padding:13px 30px;border-radius:8px;font-size:15px;font-weight:bold;cursor:pointer">${ok ? 'Confirm approval' : 'Confirm rejection'}</button></form>
    <p style="font-size:13px"><a href="/api/offer-approval/${a.token}/${ok ? 'reject' : 'approve'}">${ok ? 'Reject instead' : 'Approve instead'}</a></p>`, color));
});

publicRouter.post('/:token/:decision', async (req, res) => {
  const a = await open(req, res); if (!a) return;
  const status = A.DECISIONS[req.params.decision];
  if (!status) return notValid(res);
  const done = closed(a);
  if (done) return res.send(done);
  const remarks = String(req.body?.remarks || '').trim().slice(0, 1000);
  if (status === 'rejected' && !remarks) return res.status(400).send(page('Reason needed', '<p>Please go back and say why you are rejecting this offer.</p>', '#475569'));
  const next = { ...a, status, remarks, decided_at: nowIso() };
  // only a request that is still waiting can be answered, once
  if (!(await save(next, 'pending'))) return res.send(closed(await findByToken(a.token) || a) || page('Please try again', '<p>Your decision was not recorded.</p>', '#475569'));
  const { offerAudit } = await import('./offers.js');
  if (a.kind !== 'internship') await offerAudit(a.candidate_id, `approval_${status}`, { id: a.approver_user_id, name: a.approver_name }, remarks ? { remarks } : {});
  res.send(page(status === 'approved' ? 'Offer approved' : 'Offer rejected', `<p>Thank you, ${esc(a.approver_name)}. You <b>${status}</b> the ${noun(a)} for <b>${esc(a.summary.candidate_name)}</b>. ${esc(a.requested_by_name)} has been told. You can close this page.</p>`, status === 'approved' ? '#15803d' : '#b91c1c'));
  tellRequester(next);
});
