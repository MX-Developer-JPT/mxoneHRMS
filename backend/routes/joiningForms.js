// Forms that follow an offer letter (see utils/joiningForms.js):
//   • Employee Enrollment Form — e-mailed to the candidate, who fills it before joining (no login: a private link);
//   • Pre-Joining Arrangements — e-mailed to the candidate's reporting manager. When it is submitted the whole form goes to the IT
//     department (mail + app). Front Desk is mailed too, with their part only (visiting cards, official phone / number, hotel);
//     they get an app notification when there is something for them to do.
// Public pages use /api/joining-forms/:token; HR / IT / Front Desk use the jf_* functions (dispatched from functions.js).
import { Router } from 'express';
import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { randomBytes, createHash } from 'crypto';
import { one, all, run } from '../db.js';
import { sendEmail } from '../utils/email.js';
import { validEmail } from '../utils/hrMail.js';
import * as J from '../utils/joiningForms.js';

const CONFIG_KEY = 'JOINING_FORMS_CONFIG';
const nowIso = () => new Date().toISOString();
const sha = (t) => createHash('sha256').update(String(t)).digest('hex');
const jparse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const appUrl = () => (process.env.APP_URL || 'https://maxone.maxvoltenergy.com').replace(/\/+$/, '');
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fail = (res, error, code = 400) => res.status(code).json({ success: false, error });
const day = (s) => { const d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const FRONT_DESK = 'front_desk_admin';
const HR = ['hr', 'admin'];

const parse = (r) => { const d = jparse(r.data); return d ? { ...d, id: d.id || r.id } : null; };
async function load(id) { const r = await one("SELECT id, data FROM entities WHERE type='JoiningForm' AND id=$1", [id]); return r ? parse(r) : null; }
async function save(f) { await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE id=$3", [f.status, JSON.stringify(f), f.id]); }
const linkOf = (token) => `${appUrl()}/joining-form/${token}`;

async function notify(userIds, { title, message, link = '/JoiningArrangements', type = 'info' }) {
  for (const uid of [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean))]) {
    try {
      await run('INSERT INTO notifications(id,user_id,title,message,type,link) VALUES($1,$2,$3,$4,$5,$6)', [uuidv4(), uid, title, message, type, link]);
      const { sendPushToUser } = await import('../utils/push.js');
      sendPushToUser(uid, { title, message, type, link });
    } catch (e) { console.warn('[joiningForms] notify failed:', e.message); }
  }
}
const usersWithRole = async (roles) => all(`SELECT id, email, full_name FROM users WHERE disabled_at IS NULL AND (role = ANY($1) OR custom_role = ANY($1))`, [roles]);
const recruiterRoles = ['recruiter'];

async function loadConfig() { try { const r = await one('SELECT value FROM settings WHERE key=$1', [CONFIG_KEY]); return { it_emails: [], front_desk_emails: [], ...(r?.value ? JSON.parse(r.value) : {}) }; } catch { return { it_emails: [], front_desk_emails: [] }; } }
async function saveConfig(c) { await run('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [CONFIG_KEY, JSON.stringify(c)]); }

/** People in the IT department (employee department), with their login e-mail. */
export async function itPeople() {
  const emps = (await all("SELECT data FROM entities WHERE type='Employee'")).map((r) => jparse(r.data)).filter((d) => d?.user_id && d.status !== 'left' && J.isItDept(d.department));
  if (!emps.length) return [];
  const users = await all('SELECT id, email, full_name FROM users WHERE disabled_at IS NULL AND id = ANY($1)', [emps.map((e) => e.user_id)]);
  return users;
}

// ── mails ────────────────────────────────────────────────────────────────────────────
const TESTBAR = '<div style="background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;padding:8px 12px;margin-bottom:14px;font-size:12px;color:#92400e"><b>TEST</b> — sent from the Admin Panel to try the joining-forms workflow. This is not a real joiner.</div>';
const shell = (title, body, test = false) => `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#1a1a1a;font-size:14px">
  <div style="background:#7a5a14;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;font-size:18px;font-weight:700">${esc(title)}</div>
  <div style="border:1px solid #e5e7eb;border-top:0;border-radius:0 0 10px 10px;padding:22px">${test ? TESTBAR : ''}${body}
  <p style="font-size:12px;color:#6b7280;margin-top:22px">Maxvolt Energy Industries Limited · Human Resources</p></div></div>`;
const button = (href, label) => `<p style="margin:22px 0"><a href="${esc(href)}" style="display:inline-block;background:#b8860b;color:#fff;padding:13px 34px;border-radius:8px;text-decoration:none;font-weight:700;font-size:15px">${esc(label)}</a></p>`;
const table = (rows) => `<table style="width:100%;border-collapse:collapse;font-size:13px;margin:14px 0">${rows.map(([k, v]) => `<tr><td style="padding:7px 11px;border:1px solid #e5e7eb;font-weight:600;width:42%;background:#fafafa">${esc(k)}</td><td style="padding:7px 11px;border:1px solid #e5e7eb">${esc(v)}</td></tr>`).join('')}</table>`;

// originals / copies the candidate hands to HR in person
const JOINING_DAY_DOCS = [
  'Photocopies of your highest degree certificates',
  'Photocopies of your 10th and 12th-grade certificates',
  'Experience and relieving letters from previous employers',
  'Five recent passport-size photographs (taken within the last three months)',
  'The latest three months’ salary slips from your previous employer, along with a bank statement showing salary credits (last three)',
  'Offer and appointment letters from your last three employers',
  'Proof of address and ID (both local and permanent)',
  'Passbook or cancelled cheque',
];

function enrollmentMail(f) {
  return { subject: `Please complete your Employee Enrollment Form – Maxvolt Energy`, html: shell('Employee Enrollment Form', `
    <p>Dear ${esc(f.candidate_name)},</p>
    <p>Welcome to Maxvolt Energy! Before you join${f.joining_date ? ` on <b>${esc(day(f.joining_date))}</b>` : ''}, please fill in your enrollment details. It takes about 10 minutes. Keep your <b>PAN</b>, <b>Aadhaar</b> and bank passbook or cheque handy — you can upload photos straight from your phone.</p>
    ${button(linkOf(f.token), 'Fill the Enrollment Form')}
    <p><b>Please submit these documents physically on your date of joining${f.joining_date ? ` (${esc(day(f.joining_date))})` : ''}:</b></p>
    <ul style="padding-left:20px;line-height:1.7">${JOINING_DAY_DOCS.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>
    <p style="font-size:12px;color:#6b7280">The link is meant only for you and works for ${J.LINK_DAYS} days. You can save and come back to it. If something is unclear, write to hr@maxvoltenergy.com.</p>`) };
}
function prejoiningMail(f) {
  return { subject: `Pre-joining arrangements for ${f.candidate_name} – please fill`, html: shell('Pre-Joining Arrangements', `
    <p>Dear ${esc(f.recipient_name || 'Sir/Madam')},</p>
    <p><b>${esc(f.candidate_name)}</b> will join your team${f.designation ? ` as <b>${esc(f.designation)}</b>` : ''}${f.department ? ` (${esc(f.department)})` : ''}${f.joining_date ? ` on <b>${esc(day(f.joining_date))}</b>` : ''}. Please tell us what to arrange before the first day — a system, e-mail ID, phone, visiting cards, hotel and so on. It takes about two minutes, and every question can be answered with a tap.</p>
    ${button(linkOf(f.token), 'Fill Pre-Joining Arrangements')}
    <p style="font-size:12px;color:#6b7280">The link is meant only for you and works for ${J.LINK_DAYS} days. IT and the Front Desk act on your answers as soon as you submit.</p>`) };
}

// Employees picked to be copied get an information-only mail: the fill-in link is private to the recipient, so it is not included.
async function sendCcCopy(f) {
  const to = (f.cc_emails || []).filter(validEmail);
  if (!to.length) return;
  const what = J.KIND_LABEL[f.kind];
  const who = f.kind === 'enrollment' ? `the candidate (${f.candidate_name})` : `the reporting manager (${f.recipient_name || f.recipient_email})`;
  try {
    await sendEmail({ to, subject: `${f.test ? '[TEST] ' : ''}Copy: ${what} sent for ${f.candidate_name}`, html: shell(`${what} — copy`, `<p>For your information: the <b>${esc(what)}</b> has been e-mailed to ${esc(who)}${f.joining_date ? `, who joins on <b>${esc(day(f.joining_date))}</b>` : ''}.</p>${table([['Candidate', f.candidate_name], ['Designation', f.designation || '—'], ['Department', f.department || '—'], ['Sent to', f.recipient_email]])}<p style="font-size:12px;color:#6b7280">The link to fill the form is private to the recipient, so it is not included in this copy.</p>`, f.test), meta: { source: 'joining-form-cc' } });
  } catch (e) { console.warn('[joiningForms] CC copy failed:', e.message); }
}
// Copies: employees picked from the list plus any other e-mail addresses typed in (an outsider, a consultant, a group mailbox).
export async function emailsOfUsers(ids = [], extra = []) {
  const list = [...new Set((ids || []).map(String).filter(Boolean))].slice(0, 15);
  const rows = list.length ? await all('SELECT id, email FROM users WHERE disabled_at IS NULL AND id = ANY($1)', [list]) : [];
  const others = [...new Set((Array.isArray(extra) ? extra : String(extra || '').split(/[\s,;]+/)).map((e) => String(e || '').trim().toLowerCase()).filter(validEmail))].slice(0, 15);
  return { ids: rows.map((r) => r.id), extra: others, emails: [...new Set([...rows.map((r) => String(r.email || '').trim().toLowerCase()).filter(validEmail), ...others])] };
}
/** The copy list for one form: `cc` = { enrollment: { user_ids, emails }, prejoining: {...} } (each form its own audience); the older single list applies to both. null = leave as it is. */
export async function ccFor(cc, legacyIds, kind) {
  if (cc && cc[kind]) return emailsOfUsers(cc[kind].user_ids, cc[kind].emails);
  if (Array.isArray(legacyIds)) return emailsOfUsers(legacyIds);
  return null;
}

async function sendFormMail(f) {
  if (!validEmail(f.recipient_email)) throw new Error('The recipient has no valid e-mail address');
  const m = f.kind === 'enrollment' ? enrollmentMail(f) : prejoiningMail(f);
  if (f.test) { m.subject = `[TEST] ${m.subject}`; m.html = m.html.replace('<div style="border:1px solid #e5e7eb;border-top:0;border-radius:0 0 10px 10px;padding:22px">', `<div style="border:1px solid #e5e7eb;border-top:0;border-radius:0 0 10px 10px;padding:22px">${TESTBAR}`); }
  await sendEmail({ to: f.recipient_email, subject: m.subject, html: m.html, meta: { source: `joining-form-${f.kind}`, confirm: true } });
  await sendCcCopy(f);
}

// ── creating the forms after an offer is sent ───────────────────────────────────────
async function managerOf(candidate) {
  const id = candidate.reporting_manager_id;
  if (!id || id === 'none' || String(id).startsWith('__')) return null;
  const u = await one('SELECT id, email, full_name FROM users WHERE id=$1 AND disabled_at IS NULL', [id]);
  if (!u) return null;
  const e = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [id]);
  const ed = e ? jparse(e.data) : null;
  return { id: u.id, email: ed?.work_email || u.email, name: ed?.display_name || u.full_name || u.email };
}

async function createForm(kind, cand, who, test = false, cc = { ids: [], emails: [] }) {
  const token = randomBytes(24).toString('hex'), id = uuidv4();
  const f = {
    id, kind, test: !!test, candidate_id: cand.id || null, candidate_name: cand.full_name || cand.name || 'Candidate',
    designation: cand.designation || cand.position_applied || '', department: cand.department || '', joining_date: cand.joining_date || '',
    prefill: { full_name: cand.full_name || cand.name || '', phone: cand.phone || '', joining_date: cand.joining_date || '' },
    recipient_email: who.email, recipient_name: who.name || '', recipient_user_id: who.user_id || null,
    cc_user_ids: cc.ids, cc_extra: cc.extra || [], cc_emails: cc.emails, token_hash: sha(token), token, status: 'sent', created_at: nowIso(), expires_at: new Date(Date.now() + J.LINK_DAYS * 86400000).toISOString(), mails: [],
  };
  await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'JoiningForm',NULL,'sent',$2)", [id, JSON.stringify(f)]);
  return f;
}

async function setCandidateFlags(candidateId, patch) {
  try {
    const r = await one("SELECT data FROM entities WHERE id=$1 AND type='Candidate'", [candidateId]);
    if (!r) return;
    const d = JSON.parse(r.data);
    await run("UPDATE entities SET data=$1 WHERE id=$2", [JSON.stringify({ ...d, ...patch }), candidateId]);
    try { (await import('./entities.js')).cacheInvalidate?.('Candidate'); } catch { /* cache is optional */ }
  } catch (e) { console.warn('[joiningForms] candidate flag failed:', e.message); }
}

/** Called once an offer letter has been sent. Never throws: the offer must not fail because a form mail did. */
export async function issueForms(candidate, actor = {}, opts = {}) {
  const out = { enrollment: null, prejoining: null, problems: [] };
  try {
    const existing = (await all("SELECT id, data FROM entities WHERE type='JoiningForm'")).map(parse).filter((x) => x && x.candidate_id === candidate.id);
    const made = {};
    const kinds = opts.kinds || J.KINDS;
    const make = async (kind, who, noWho) => {
      if (!kinds.includes(kind)) return;
      if (existing.some((x) => x.kind === kind)) { out[kind] = 'already sent'; return; }
      if (!who) { out.problems.push(noWho); return; }
      let f;
      try {
        f = await createForm(kind, candidate, who, false, (await ccFor(opts.cc, opts.cc_user_ids, kind)) || { ids: [], emails: [], extra: [] });
        await sendFormMail(f);
        f.mails.push({ at: nowIso(), to: f.recipient_email, ok: true }); await save(f);
        out[kind] = 'sent'; made[kind] = f;
      } catch (e) {
        console.warn(`[joiningForms] ${kind} mail failed:`, e.message);
        out.problems.push(`${J.KIND_LABEL[kind]} could not be e-mailed: ${e.message}`);
        if (f) { f.mails.push({ at: nowIso(), to: f.recipient_email, ok: false, error: e.message }); await save(f); }
      }
    };
    const email = String(opts.candidate_email || candidate.offer_recipient_email || candidate.email || '').trim();
    await make('enrollment', validEmail(email) ? { email, name: candidate.full_name } : null, 'The candidate has no valid e-mail address for the enrollment form.');
    const mgr = await managerOf(candidate);
    const mgrEmail = String(opts.manager_email || mgr?.email || '').trim();
    await make('prejoining', validEmail(mgrEmail) ? { email: mgrEmail, name: mgr?.name || 'Reporting manager', user_id: mgr?.id } : null, 'There is no reporting manager with an e-mail address, so the pre-joining arrangements form was not sent. Send it from Joining Forms once a manager is chosen.');
    const flags = {};
    if (out.enrollment === 'sent') flags.enrollment_form_status = 'sent';
    if (out.prejoining === 'sent') flags.prejoining_form_status = 'sent';
    if (Object.keys(flags).length) await setCandidateFlags(candidate.id, flags);
    if (made.prejoining?.recipient_user_id) {
      await notify(made.prejoining.recipient_user_id, { title: 'Pre-joining arrangements needed', message: `Please fill the pre-joining arrangements for ${candidate.full_name || 'the new joiner'}.`, link: `/joining-form/${made.prejoining.token}` });
    }
    if (out.problems.length) await notify((await usersWithRole(HR)).map((u) => u.id), { title: 'Joining form not sent', message: out.problems.join(' '), type: 'warning', link: '/JoiningArrangements' });
  } catch (e) { console.warn('[joiningForms] issueForms failed:', e.message); out.problems.push(e.message); }
  return out;
}

// ── submit handling ──────────────────────────────────────────────────────────────────
async function afterEnrollment(f) {
  if (f.test) return notify(f.created_by, { title: '[TEST] Enrollment form submitted', message: `${f.candidate_name} — the test enrollment form was filled.`, type: 'success' });
  await setCandidateFlags(f.candidate_id, { enrollment_form_status: 'submitted', enrollment_form_at: f.submitted_at });
  await notify([...(await usersWithRole(HR)), ...(await usersWithRole(recruiterRoles))].map((u) => u.id), { title: 'Enrollment form submitted', message: `${f.candidate_name} filled the Employee Enrollment Form.`, link: '/JoiningArrangements', type: 'success' });
}

async function afterPrejoining(f) {
  const T = f.test ? '[TEST] ' : '';
  if (!f.test) await setCandidateFlags(f.candidate_id, { prejoining_form_status: 'submitted', prejoining_form_at: f.submitted_at });
  const a = f.answers || {};
  const rows = [['Candidate', f.candidate_name], ['Designation', f.designation || '—'], ['Department', f.department || '—'], ['Date of joining', day(f.joining_date) || '—'], ['Reporting manager', f.recipient_name || '—'], ...J.readable('prejoining', a).filter(([k]) => k !== 'Candidate name')];
  const itUsers = await itPeople(), cfg = await loadConfig();
  const to = [...new Set([...itUsers.map((u) => String(u.email || '').trim().toLowerCase()), ...(cfg.it_emails || [])].filter(validEmail))];
  let itMail = 'no IT recipient found';
  if (to.length) {
    try {
      await sendEmail({ to, subject: `${T}Joining arrangements: ${f.candidate_name}${f.joining_date ? ` (joins ${day(f.joining_date)})` : ''}`, html: shell('Pre-joining arrangements', `<p><b>${esc(f.recipient_name || 'The reporting manager')}</b> has filled the arrangements needed for a new joiner. Please arrange the IT items before the joining date.</p>${table(rows)}${button(`${appUrl()}/JoiningArrangements`, 'Open in Maxvolt One')}`, f.test), meta: { source: 'joining-arrangements-it' } });
      itMail = 'sent';
    } catch (e) { itMail = `failed: ${e.message}`; console.warn('[joiningForms] IT mail failed:', e.message); }
  }
  f.it_mail = itMail; await save(f);

  // Front Desk: the same notice by e-mail, limited to the joiner's details and the Front Desk answers (as on their screen).
  const deskUsers = await usersWithRole([FRONT_DESK]);
  const deskTo = [...new Set([...deskUsers.map((u) => String(u.email || '').trim().toLowerCase()), ...(cfg.front_desk_emails || [])].filter(validEmail))];
  let deskMail = 'no Front Desk recipient found';
  if (deskTo.length) {
    const needed = J.needsFrontDesk(a);
    const deskAnswers = Object.fromEntries(J.FRONT_DESK_KEYS.filter((k) => a[k] != null).map((k) => [k, a[k]]));
    const deskRows = [...rows.slice(0, 5), ...J.readable('prejoining', deskAnswers)];
    try {
      await sendEmail({ to: deskTo, subject: `${T}Front Desk – joining arrangements: ${f.candidate_name}${f.joining_date ? ` (joins ${day(f.joining_date)})` : ''}`, html: shell('Pre-joining arrangements', `<p><b>${esc(f.recipient_name || 'The reporting manager')}</b> has filled the arrangements needed for a new joiner. ${needed ? 'Please arrange the Front Desk items before the joining date.' : 'Nothing is needed from the Front Desk; this is for your information.'}</p>${table(deskRows)}${needed ? button(`${appUrl()}/JoiningArrangements`, 'Open in Maxvolt One') : ''}`, f.test), meta: { source: 'joining-arrangements-front-desk' } });
      deskMail = 'sent';
    } catch (e) { deskMail = `failed: ${e.message}`; console.warn('[joiningForms] Front Desk mail failed:', e.message); }
  }
  f.front_desk_mail = deskMail; await save(f);
  const body = J.needsIt(a) ? 'System / e-mail ID needed.' : 'No system or e-mail ID needed.';
  await notify(itUsers.map((u) => u.id), { title: `${T}Joining arrangements: ${f.candidate_name}`, message: `${body} Joins ${day(f.joining_date) || 'soon'}.`, type: 'info' });
  if (J.needsFrontDesk(a)) {
    const asks = [a.visiting_cards === 'Yes' && 'visiting cards', a.official_phone === 'Yes' && 'official phone', a.official_number === 'Yes' && 'official number', a.hotel_booking === 'Yes' && 'hotel booking'].filter(Boolean);
    await notify(deskUsers.map((u) => u.id), { title: `${T}Front desk: ${f.candidate_name} joining`, message: `Needed: ${asks.join(', ')}. Joins ${day(f.joining_date) || 'soon'}.`, type: 'info' });
  }
  if (f.test) return notify(f.created_by, { title: '[TEST] Pre-joining arrangements submitted', message: `IT mail: ${f.it_mail}. Front Desk mail: ${f.front_desk_mail}.`, type: 'success' });
  await notify([...(await usersWithRole(HR)), ...(await usersWithRole(recruiterRoles))].map((u) => u.id), { title: 'Pre-joining arrangements submitted', message: `${f.recipient_name || 'The manager'} filled the arrangements for ${f.candidate_name}.`, type: 'success' });
}

// ── public page ──────────────────────────────────────────────────────────────────────
export const publicRouter = Router();
publicRouter.use(express.json({ limit: '200kb' }));

async function byToken(token) {
  const t = String(token || '');
  if (!/^[a-f0-9]{48}$/.test(t)) return null;
  const r = await one("SELECT id, data FROM entities WHERE type='JoiningForm' AND data::jsonb->>'token_hash'=$1", [sha(t)]);
  return r ? parse(r) : null;
}

publicRouter.get('/:token', async (req, res) => {
  const f = await byToken(req.params.token);
  if (!f) return res.status(404).json({ error: 'This link is not valid. Please ask HR to send it again.' });
  if (new Date(f.expires_at) < new Date()) return res.status(410).json({ error: 'This link has expired. Please ask HR to send a new one.' });
  res.json({
    kind: f.kind, label: J.KIND_LABEL[f.kind], definition: J.definition(f.kind), status: f.status, submitted_at: f.submitted_at || null,
    candidate_name: f.candidate_name, designation: f.designation, department: f.department, joining_date: f.joining_date, recipient_name: f.recipient_name,
    prefill: f.prefill || {}, answers: f.status === 'submitted' ? {} : (f.draft || {}),
  });
});

publicRouter.post('/:token/draft', async (req, res) => {
  const f = await byToken(req.params.token);
  if (!f || f.status === 'submitted' || new Date(f.expires_at) < new Date()) return res.status(400).json({ error: 'Not available' });
  f.draft = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  await save(f);
  res.json({ success: true });
});

publicRouter.post('/:token/submit', async (req, res) => {
  const f = await byToken(req.params.token);
  if (!f) return res.status(404).json({ error: 'This link is not valid.' });
  if (new Date(f.expires_at) < new Date()) return res.status(410).json({ error: 'This link has expired. Please ask HR to send a new one.' });
  if (f.status === 'submitted') return res.status(409).json({ error: 'This form has already been submitted. Thank you.' });
  const { answers, errors } = J.checkAnswers(f.kind, req.body?.answers || {});
  if (Object.keys(errors).length) return res.status(422).json({ error: 'Please correct the highlighted answers.', errors });
  f.answers = answers; f.status = 'submitted'; f.submitted_at = nowIso(); delete f.draft;
  await save(f);
  res.json({ success: true });
  try { await (f.kind === 'enrollment' ? afterEnrollment(f) : afterPrejoining(f)); } catch (e) { console.warn('[joiningForms] after-submit failed:', e.message); }
});

// ── in-app (jf_*) ────────────────────────────────────────────────────────────────────
async function viewerOf(cu) {
  const u = await one('SELECT role, custom_role FROM users WHERE id=$1', [cu.id]);
  const roles = u ? [u.role, u.custom_role].filter(Boolean) : [];
  const e = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [cu.id]);
  const dept = e ? jparse(e.data)?.department : '';
  return { id: cu.id, admin: roles.includes('admin'), roles, hr: roles.some((r) => HR.includes(r)), recruiter: roles.includes('recruiter'), frontDesk: roles.includes(FRONT_DESK), it: J.isItDept(dept) };
}

const summary = (f) => ({ id: f.id, kind: f.kind, label: J.KIND_LABEL[f.kind], candidate_id: f.candidate_id, candidate_name: f.candidate_name, designation: f.designation, department: f.department, joining_date: f.joining_date, recipient_name: f.recipient_name, recipient_email: f.recipient_email, test: !!f.test, status: f.status, created_at: f.created_at, submitted_at: f.submitted_at || null, mails: (f.mails || []).slice(-3), it_mail: f.it_mail || null, front_desk_mail: f.front_desk_mail || null, cc_user_ids: f.cc_user_ids || [], cc_extra: f.cc_extra || [], cc_emails: f.cc_emails || [] });

/** What this viewer may see of one form. */
function shape(f, v) {
  const base = summary(f);
  if (f.kind === 'enrollment') return v.hr ? { ...base, answers: f.answers || {}, definition: J.definition('enrollment') } : v.recruiter ? base : null;
  const a = f.answers || {};
  if (v.hr || v.recruiter || v.it) return { ...base, answers: a, definition: J.definition('prejoining'), audience: v.it && !v.hr ? 'it' : 'all' };
  if (v.frontDesk && f.status === 'submitted' && J.needsFrontDesk(a)) {
    const keep = {}; for (const k of ['candidate_name', ...J.FRONT_DESK_KEYS]) if (a[k] != null) keep[k] = a[k];
    return { ...base, answers: keep, definition: J.definition('prejoining'), audience: 'front_desk' };
  }
  return null;
}

/** New link (the old one stops working), e-mailed again; a submitted form is reopened with its answers kept as a draft. */
async function reissue(f, { to, reopen, by, cc }) {
  f.recipient_email = to;
  if (cc) { f.cc_user_ids = cc.ids; f.cc_extra = cc.extra || []; f.cc_emails = cc.emails; }
  const token = randomBytes(24).toString('hex');
  f.token = token; f.token_hash = sha(token); f.expires_at = new Date(Date.now() + J.LINK_DAYS * 86400000).toISOString();
  if (reopen) { f.status = 'sent'; f.draft = f.answers; f.answers = {}; f.reopened_at = nowIso(); delete f.submitted_at; }
  try { await sendFormMail(f); f.mails.push({ at: nowIso(), to, ok: true, by }); }
  catch (e) { f.mails.push({ at: nowIso(), to, ok: false, error: e.message }); await save(f); throw e; }
  await save(f);
}
async function who(id) { const u = await one('SELECT full_name, email FROM users WHERE id=$1', [id]); return u?.full_name || u?.email || ''; }

export async function handleJoiningForms(name, p, cu, res) {
  if (!cu) return fail(res, 'Unauthorized', 401);
  const v = await viewerOf(cu);
  if (!v.hr && !v.recruiter && !v.frontDesk && !v.it) return fail(res, 'You do not have access to joining forms.', 403);
  const everyone = async () => (await all("SELECT id, data FROM entities WHERE type='JoiningForm'")).map(parse).filter(Boolean);
  try {
    if (name === 'jf_list') {
      const rows = (await everyone()).map((f) => shape(f, v)).filter(Boolean);
      rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return res.json({ success: true, forms: rows.map(({ answers, definition, ...s }) => s), can_manage: v.hr || v.recruiter, can_send: v.hr || v.recruiter, audience: v.hr ? 'hr' : v.recruiter ? 'recruiter' : v.it ? 'it' : 'front_desk' });
    }
    if (name === 'jf_get') {
      const f = await load(String(p.id || ''));
      const s = f && shape(f, v);
      return s ? res.json({ success: true, form: s }) : fail(res, 'Not found', 404);
    }
    if (name.startsWith('jf_test_')) {
      if (!v.admin) return fail(res, 'Only an administrator can use the test environment.', 403);
      if (name === 'jf_test_list') return res.json({ success: true, forms: (await everyone()).filter((f) => f.test).map(summary).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) });
      if (name === 'jf_test_clear') {
        const r = await run("DELETE FROM entities WHERE type='JoiningForm' AND data::jsonb->>'test'='true'");
        return res.json({ success: true, removed: r?.rowCount ?? 0 });
      }
      if (name === 'jf_test_send') {
        const kinds = ['enrollment', 'prejoining'].filter((k) => (p.kinds || ['enrollment', 'prejoining']).includes(k));
        if (!kinds.length) return fail(res, 'Choose at least one form.');
        const name_ = String(p.candidate_name || '').trim().slice(0, 100) || 'Test Candidate';
        const cand = { full_name: name_, phone: String(p.phone || '').slice(0, 20), designation: String(p.designation || 'Test Executive').slice(0, 100), department: String(p.department || 'Test Department').slice(0, 100), joining_date: /^\d{4}-\d{2}-\d{2}$/.test(p.joining_date || '') ? p.joining_date : '' };
        const out = {};
        for (const k of kinds) {
          let who;
          if (k === 'enrollment') who = { email: String(p.candidate_email || '').trim(), name: name_ };
          else { const m = await one('SELECT id, email, full_name FROM users WHERE id=$1 AND disabled_at IS NULL', [String(p.manager_user_id || '')]); who = m ? { email: String(p.manager_email || '').trim() || m.email, name: m.full_name, user_id: m.id } : { email: String(p.manager_email || '').trim(), name: 'Reporting manager' }; }
          if (!validEmail(who.email)) { out[k] = `Enter a valid ${k === 'enrollment' ? 'candidate' : 'manager'} e-mail address.`; continue; }
          const f = await createForm(k, cand, who, true);
          f.created_by = cu.id;
          try { await sendFormMail(f); f.mails.push({ at: nowIso(), to: f.recipient_email, ok: true }); out[k] = `sent to ${f.recipient_email}`; }
          catch (e) { f.mails.push({ at: nowIso(), to: f.recipient_email, ok: false, error: e.message }); out[k] = `not sent: ${e.message}`; }
          await save(f);
          if (k === 'prejoining' && who.user_id) await notify(who.user_id, { title: '[TEST] Pre-joining arrangements needed', message: `Test form for ${name_}.`, link: `/joining-form/${f.token}` });
        }
        return res.json({ success: true, results: out });
      }
      return fail(res, `Unknown function ${name}`, 404);
    }
    if (name.startsWith('jf_config_') && !v.admin) return fail(res, 'Only an administrator can see or change these e-mail settings.', 403);
    if (name === 'jf_config_get') return res.json({ success: true, config: await loadConfig(), it_people: (await itPeople()).map((u) => ({ name: u.full_name, email: u.email })), front_desk_people: (await usersWithRole([FRONT_DESK])).map((u) => ({ name: u.full_name, email: u.email })) });
    if (name === 'jf_config_save') {
      const next = await loadConfig();
      for (const key of ['it_emails', 'front_desk_emails']) {
        if (p[key] === undefined) continue;      // a list that was not sent stays as it is
        const emails = [...new Set(String(Array.isArray(p[key]) ? p[key].join(',') : p[key] || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
        const bad = emails.find((e) => !validEmail(e));
        if (bad) return fail(res, `"${bad}" is not a valid e-mail address.`);
        if (emails.length > 10) return fail(res, 'At most 10 addresses in each list.');
        next[key] = emails;
      }
      await saveConfig(next);
      return res.json({ success: true, config: await loadConfig() });
    }
    if (!(v.hr || v.recruiter)) return fail(res, 'Only HR, admin or recruiters can do this.', 403);
    if (name === 'jf_resend') {
      const f = await load(String(p.id || ''));
      if (!f) return fail(res, 'Not found', 404);
      const to = String(p.recipient_email || f.recipient_email).trim();
      if (!validEmail(to)) return fail(res, 'Enter a valid e-mail address.');
      if (f.status === 'submitted' && !p.reopen) return fail(res, 'This form is already submitted. Resend it only if you want it filled again.');
      try { await reissue(f, { to, reopen: f.status === 'submitted', by: cu.id, cc: await ccFor(p.cc, p.cc_user_ids, f.kind) }); } catch (e) { return fail(res, `The e-mail could not be sent: ${e.message}`, 502); }
      return res.json({ success: true, form: summary(f) });
    }
    if (name === 'jf_people') {
      if (!(v.hr || v.recruiter)) return fail(res, 'Only HR or admin can send these forms.', 403);
      const emps = (await all("SELECT data FROM entities WHERE type='Employee'")).map((r) => jparse(r.data)).filter((d) => d?.user_id && d.status !== 'left' && d.status !== 'inactive');
      const users = new Map((await all('SELECT id, email FROM users WHERE disabled_at IS NULL')).map((u) => [u.id, u]));
      return res.json({ success: true, people: emps.filter((d) => users.has(d.user_id)).map((d) => ({ user_id: d.user_id, name: d.display_name || '', department: d.department || '', designation: d.designation || '', email: users.get(d.user_id).email })).sort((a, b) => a.name.localeCompare(b.name)) });
    }
    if (name === 'jf_candidates') {
      if (!(v.hr || v.recruiter)) return fail(res, 'Only HR, admin or recruiters can send these forms.', 403);
      const forms = (await everyone()).filter((f) => !f.test);
      const out = [];
      for (const r of await all("SELECT id, data FROM entities WHERE type='Candidate'")) {
        const c = jparse(r.data); if (c?.offer_status !== 'accepted' || ['joined', 'rejected', 'declined'].includes(c.status)) continue;
        const mine = forms.filter((f) => f.candidate_id === r.id), mgr = await managerOf({ ...c, id: r.id });
        out.push({ id: r.id, name: c.full_name || c.name, designation: c.designation || c.position_applied || '', department: c.department || '', joining_date: c.joining_date || '', email: c.offer_recipient_email || c.email || '', manager_name: mgr?.name || c.reporting_to || '', manager_email: mgr?.email || '', enrollment: mine.find((f) => f.kind === 'enrollment')?.status || null, prejoining: mine.find((f) => f.kind === 'prejoining')?.status || null });
      }
      out.sort((a, b) => String(a.joining_date || '9999').localeCompare(String(b.joining_date || '9999')));
      return res.json({ success: true, candidates: out });
    }
    if (name === 'jf_send') {      // HR / admin / recruiter sends (or sends again) either form, only for a candidate who has accepted the offer
      if (!(v.hr || v.recruiter)) return fail(res, 'Only HR, admin or recruiters can send these forms.', 403);
      const c = await one("SELECT id, data FROM entities WHERE type='Candidate' AND id=$1", [String(p.candidate_id || '')]);
      if (!c) return fail(res, 'Candidate not found', 404);
      const cand = { ...JSON.parse(c.data), id: c.id };
      if (cand.offer_status !== 'accepted') return fail(res, 'Joining forms can be sent only after the candidate has accepted the offer letter.');
      const kinds = J.KINDS.filter((k) => (p.kinds || J.KINDS).includes(k));
      if (!kinds.length) return fail(res, 'Choose at least one form.');
      const have = (await everyone()).filter((f) => f.candidate_id === c.id && !f.test);
      const results = {};
      const fresh = kinds.filter((k) => !have.some((f) => f.kind === k));
      if (fresh.length) {
        const o = await issueForms(cand, { id: cu.id }, { kinds: fresh, candidate_email: p.candidate_email, manager_email: p.manager_email, cc_user_ids: p.cc_user_ids, cc: p.cc });
        for (const k of fresh) results[k] = o[k] === 'sent' ? 'sent' : (o.problems.find((x) => x.includes(J.KIND_LABEL[k]) || (k === 'enrollment' ? /candidate/i : /manager/i).test(x)) || 'not sent');
      }
      for (const k of kinds.filter((k) => !fresh.includes(k))) {
        const f = have.find((x) => x.kind === k);
        if (f.status === 'submitted' && !p.reopen) { results[k] = 'already filled — tick "send again" to have it filled once more'; continue; }
        const to = String((k === 'enrollment' ? p.candidate_email : p.manager_email) || f.recipient_email).trim();
        if (!validEmail(to)) { results[k] = 'invalid e-mail address'; continue; }
        try { await reissue(f, { to, reopen: f.status === 'submitted', by: cu.id, cc: await ccFor(p.cc, p.cc_user_ids, k) }); results[k] = `sent again to ${to}`; } catch (e) { results[k] = `not sent: ${e.message}`; }
      }
      return res.json({ success: true, results });
    }
    if (name === 'jf_pdf') {
      if (!v.hr) return fail(res, 'Only HR or admin can download the form.', 403);
      const f = await load(String(p.id || ''));
      if (!f) return fail(res, 'Not found', 404);
      if (f.status !== 'submitted') return fail(res, 'The form has not been filled yet.');
      const { joiningFormDoc } = await import('../utils/joiningFormsExport.js'); const { renderPdf } = await import('../utils/pdfRender.js');
      const buf = await renderPdf(joiningFormDoc(f, { generatedBy: await who(cu.id) }));
      const safe = String(f.candidate_name).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'Candidate';
      return res.json({ success: true, base64: Buffer.from(buf).toString('base64'), filename: `${f.kind === 'enrollment' ? 'Enrollment_Form' : 'PreJoining_Arrangements'}_${safe}.pdf` });
    }
    if (name === 'jf_export') {
      if (!v.hr) return fail(res, 'Only HR or admin can export the forms.', 403);
      const { buildJoiningWorkbook } = await import('../utils/joiningFormsExport.js'); const { default: ExcelJS } = await import('exceljs');
      const forms = (await everyone()).filter((f) => p.include_test || !f.test);
      const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      const wb = buildJoiningWorkbook(ExcelJS, { forms, generatedBy: await who(cu.id), generatedAt: nowIso(), today, scope: p.include_test ? 'All candidates, including test forms' : 'All candidates' });
      return res.json({ success: true, count: new Set(forms.map((f) => f.candidate_id || f.id)).size, base64: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'), filename: `Maxvolt_Joining_Forms_${today}.xlsx` });
    }
    if (name === 'jf_issue') {      // for an offer sent before this feature, or when a manager was missing
      const c = await one("SELECT id, data FROM entities WHERE type='Candidate' AND id=$1", [String(p.candidate_id || '')]);
      if (!c) return fail(res, 'Candidate not found', 404);
      const cand = { ...JSON.parse(c.data), id: c.id };
      if (cand.offer_status !== 'accepted') return fail(res, 'Joining forms can be sent only after the candidate has accepted the offer letter.');
      return res.json({ success: true, ...(await issueForms(cand, { id: cu.id })) });
    }
    return fail(res, `Unknown function ${name}`, 404);
  } catch (e) { console.error(`[joiningForms/${name}]`, e); if (!res.headersSent) return fail(res, e.message || 'Something went wrong', 500); }
}
