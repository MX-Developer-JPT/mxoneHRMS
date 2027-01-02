// Interview scheduling, rescheduling, cancellation and structured feedback — every `rh_interview_*` function.
// Only candidates the Hiring Manager / HOD recommended (by email) enter the scheduling pipeline.
import { v4 as uuidv4 } from 'uuid';
import { randomBytes } from 'crypto';
import { one, all, run } from '../db.js';
import { sendEmail } from '../utils/email.js';
import * as LC from '../utils/hiringLifecycle.js';
import { candidateAccess } from '../utils/candidateAccess.js';
import { moveCandidate, loadCand, saveCand, logEvent, loadReq, reqTitle, reqKey, candName, esc, appUrl, nowIso, jparse, hasAny, fail, RECRUIT, READ, people, notifyUsers, loadConfig } from './hiring.js';
import { cacheInvalidate } from './entities.js';

const ELIGIBLE = ['interview_recommended', 'next_round_recommended'];
const LEGACY_ELIGIBLE = ['applied', 'screening', 'shortlisted'];           // a candidate with no requisition (older records)
// Who can be given an interview now: recommended by the Hiring Manager / HOD, or a candidate outside that review —
// one with no requisition, or one added through "Direct interview" (which may still be linked to an MRF).
const canSchedule = (c) => ELIGIBLE.includes(c.status) || ((!reqKey(c) || c.interview_source === 'direct') && LEGACY_ELIGIBLE.includes(c.status || 'applied'));
const OPEN_MRF = ['published', 'pending_hr_publication', 'on_hold', 'approved'];   // requisitions a direct interview may be linked to
const wants = (cfg, event, who) => (cfg.notify?.[event]?.[who] ?? LC.DEFAULT_NOTIFY[event]?.[who]) !== false;
const MODE = { online: 'video', video: 'video', offline: 'in_person', in_person: 'in_person', phone: 'phone' };
const modeLabel = (m) => ({ video: 'Online', in_person: 'Offline (in person)', phone: 'Phone' }[m] || m || '');

const istMs = (s) => { const t = Date.parse(`${String(s).slice(0, 16)}:00+05:30`); return Number.isFinite(t) ? t : NaN; };
const endMs = (i) => istMs(i.scheduled_date) + (Number(i.duration_minutes) || 30) * 60000;
const fmtDate = (s) => new Date(istMs(s)).toLocaleDateString('en-IN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Kolkata' });
const fmtTime = (s) => new Date(istMs(s)).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

/** The typed details of a direct-interview candidate, checked. */
async function directPerson(input) {
  const clean = (v, n = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const person = { full_name: clean(input.full_name), email: clean(input.email).toLowerCase(), phone: clean(input.phone, 20), position: clean(input.position), department: clean(input.department), requisition_id: clean(input.requisition_id, 80) };
  let req = null;
  if (person.requisition_id) {
    req = await loadReq(person.requisition_id);
    if (!req || !OPEN_MRF.includes(req.status)) return { error: 'The chosen requisition is not open' };
    person.position = reqTitle(req) || person.position; person.department = req.department || person.department;
  }
  if (person.full_name.length < 2) return { error: 'Enter the candidate\u2019s full name' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email)) return { error: 'Enter a valid email address for the candidate' };
  if (!/^\+?[\d\s-]{10,15}$/.test(person.phone)) return { error: 'Enter a valid contact number' };
  if (!person.position) return { error: 'Enter the position the candidate is interviewed for' };
  return { person, req };
}

// One person, one candidate record (per requisition): the same e-mail or mobile number is the same person. Looking and adding
// run one at a time, so two quick clicks cannot add the record twice.
let adding = Promise.resolve();
function directCandidate({ person, req }, cx) {
  const task = async () => {
    const phone10 = person.phone.replace(/\D/g, '').slice(-10);
    const found = (await all("SELECT id, data FROM entities WHERE type='Candidate' ORDER BY created_at DESC")).map((r) => ({ ...jparse(r.data), id: r.id }))
      .find((c) => (!req || reqKey(c) === req.id) && (String(c.email || '').trim().toLowerCase() === person.email || String(c.phone || '').replace(/\D/g, '').slice(-10) === phone10));
    if (found) return { candidate: found, existing: true };
    const id = uuidv4(), at = nowIso();
    const candidate = {
      id, full_name: person.full_name, email: person.email, phone: person.phone, position_applied: person.position, department: person.department,
      ...(req ? { requisition_id: req.id } : {}), status: 'applied', source: 'direct_interview', interview_source: 'direct', applied_date: new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10),
      created_by: cx.cu.id, created_at: at, timeline: [{ type: 'status', to: 'applied', text: `Added for a direct interview${req?.requisition_id ? ` under ${req.requisition_id}` : ''}`, by: cx.cu.id, by_name: cx.name, at }],
    };
    await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Candidate',NULL,'applied',$2)", [id, JSON.stringify(candidate)]);
    cacheInvalidate('Candidate');
    return { candidate, existing: false };
  };
  const result = adding.then(task, task); adding = result.catch(() => {});
  return result;
}

async function loadInterview(id) { const r = await one("SELECT id, data, created_at FROM entities WHERE type='Interview' AND id=$1", [id]); return r ? { ...jparse(r.data), id: r.id } : null; }
async function saveInterview(i) { const { _created, ...d } = i; await run("UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3 AND type='Interview'", [JSON.stringify(d), d.status || 'scheduled', d.id]); cacheInvalidate('Interview'); }
async function allInterviews() { return (await all("SELECT id, data, created_at FROM entities WHERE type='Interview'")).map((r) => ({ ...jparse(r.data), id: r.id, _created: r.created_at })).filter((i) => i.candidate_id); }

function ics({ id, title, start, minutes, location, description }) {
  const f = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const t = istMs(start);
  const clean = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (m) => `\\${m}`);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maxvolt One//Interview//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT', `UID:${id}@maxone`, `DTSTAMP:${f(Date.now())}`, `DTSTART:${f(t)}`, `DTEND:${f(t + minutes * 60000)}`, `SUMMARY:${clean(title)}`, `LOCATION:${clean(location)}`, `DESCRIPTION:${clean(description)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}

async function enrich(list) {
  const P = await people();
  const cands = new Map((await all("SELECT id, data FROM entities WHERE type='Candidate'")).map((r) => [r.id, { ...jparse(r.data), id: r.id }]));
  const reqs = new Map((await all("SELECT id, data FROM entities WHERE type='JobRequisition'")).map((r) => [r.id, { ...jparse(r.data), id: r.id }]));
  const nowT = Date.now();
  return list.map((i) => {
    const c = cands.get(i.candidate_id) || {}; const rq = reqs.get(i.requisition_id || reqKey(c)) || {};
    const have = new Set((i.feedbacks || []).map((f) => f.interviewer_id));
    const missing = (i.interviewer_ids || []).filter((u) => !have.has(u));
    const isPast = i.status === 'scheduled' && endMs(i) < nowT;
    return { ...i, mrf_no: rq.requisition_id || '', candidate_name: candName(c), candidate_status: c.status || 'applied', candidate_email: c.email || '', candidate_phone: c.phone || '', position: rq.designation || rq.position_title || c.position_applied || '', department: rq.department || c.department || '', requisition_id: i.requisition_id || reqKey(c),
      interviewer_names: (i.interviewer_ids || []).map(P.name), feedback_pending: isPast || (i.status === 'scheduled' && (i.feedbacks || []).length > 0 && missing.length > 0), pending_interviewers: isPast || i.status === 'scheduled' ? missing.map(P.name) : [], is_past: isPast };
  });
}

async function emailCandidate(c, i, req, kind, cfg, why = '') {
  if (!c.email || !wants(cfg, kind === 'scheduled' ? 'interview_scheduled' : 'interview_changed', 'candidate')) return false;
  const rows = [['Position', reqTitle(req) || c.position_applied || ''], ['Round', i.round_name], ['Date', fmtDate(i.scheduled_date)], ['Time', `${fmtTime(i.scheduled_date)} (${i.duration_minutes} minutes)`], ['Mode', modeLabel(i.interview_mode)], [i.interview_mode === 'video' ? 'Meeting link' : 'Venue', i.meeting_link || i.location || 'To be shared'], ...(i.instructions ? [['Instructions', i.instructions]] : [])];
  const head = { scheduled: 'Interview Invitation', rescheduled: 'Interview Rescheduled', cancelled: 'Interview Cancelled' }[kind];
  const lead = { scheduled: 'We are pleased to invite you for an interview at Maxvolt Energy Industries Limited.', rescheduled: `Your interview has been rescheduled${why ? ` (${esc(why)})` : ''}. The new schedule is below.`, cancelled: `Your interview has been cancelled${why ? ` (${esc(why)})` : ''}. We will contact you with a new schedule if required.` }[kind];
  const table = kind === 'cancelled' ? '' : `<table style="border-collapse:collapse;width:100%;margin:10px 0">${rows.map(([k, v]) => `<tr><td style="padding:6px 10px;background:#f1f5f9;border:1px solid #e2e8f0;width:30%;font-size:13px">${k}</td><td style="padding:6px 10px;border:1px solid #e2e8f0;font-size:13px">${esc(v)}</td></tr>`).join('')}</table>`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto"><div style="background:#1e40af;color:#fff;padding:14px 18px;border-radius:8px 8px 0 0;font-size:17px;font-weight:bold">${head}</div><div style="border:1px solid #e2e8f0;border-top:0;padding:16px 18px;font-size:14px"><p>Dear ${esc(candName(c))},</p><p>${lead}</p>${table}<p>Please confirm by replying to this email.</p></div></div>`;
  try {
    await sendEmail({ to: c.email, subject: `${head} — ${reqTitle(req) || c.position_applied || 'Maxvolt Energy'}`, html, attachments: kind === 'cancelled' ? [] : [{ filename: 'interview.ics', content: Buffer.from(ics({ id: i.id, title: `Interview — ${reqTitle(req) || c.position_applied}`, start: i.scheduled_date, minutes: i.duration_minutes, location: i.meeting_link || i.location, description: i.instructions })) }], meta: { source: 'interview' } });
    return true;
  } catch (e) { console.warn('[interview] candidate email failed:', e.message); return false; }
}
async function notifyPanel(P, i, c, req, kind, cfg, by) {
  const verb = { scheduled: 'scheduled', rescheduled: 'rescheduled', cancelled: 'cancelled' }[kind];
  if (wants(cfg, kind === 'scheduled' ? 'interview_scheduled' : 'interview_changed', 'interviewer')) {
    await notifyUsers(i.interviewer_ids, { title: `Interview ${verb}`, message: `${candName(c)} — ${i.round_name} for ${reqTitle(req)} on ${fmtDate(i.scheduled_date)} at ${fmtTime(i.scheduled_date)} (${modeLabel(i.interview_mode)}).${kind === 'scheduled' ? ' Please submit your feedback after the interview.' : ''}`, link: '/InterviewManagement', type: kind === 'cancelled' ? 'warning' : 'info', email: true });
  }
  if (wants(cfg, kind === 'scheduled' ? 'interview_scheduled' : 'interview_changed', 'recruiter') && i.created_by && i.created_by !== by) await notifyUsers([i.created_by], { title: `Interview ${verb}`, message: `${candName(c)} — ${i.round_name} ${verb}.`, link: '/InterviewManagement' });
}

const REC_LABEL = { select: 'Select', reject: 'Reject', hold: 'On Hold', next_round: 'Next Round' };
/** Records one interviewer's feedback (typed in the app or given from the emailed buttons), closes the interview when the panel is complete and moves the candidate on. */
async function commitFeedback(i, fb, actor, P) {
    const feedbacks = [...(i.feedbacks || []).filter((f) => f.interviewer_id !== fb.interviewer_id), fb];
    const panel = i.interviewer_ids || [];
    const allIn = panel.length === 0 || panel.every((u) => feedbacks.some((f) => f.interviewer_id === u));
    const next = { ...i, feedbacks, status: allIn ? 'completed' : 'scheduled', completed_at: allIn ? nowIso() : i.completed_at, history: [...(i.history || []), { at: nowIso(), action: 'feedback', by: actor.name, text: `${P.name(fb.interviewer_id)}: ${REC_LABEL[fb.recommendation]}${fb.overall ? ` (${fb.overall}/5)` : ''}${fb.next_round_type ? ` — ${fb.next_round_type}` : ''}` }] };
    await saveInterview(next);
    const c = await loadCand(i.candidate_id);
    let outcome = null;
    if (c) {
      let cc = await logEvent(c, { type: 'interview', text: `${i.round_name}: feedback from ${P.name(fb.interviewer_id)} — ${REC_LABEL[fb.recommendation]}${fb.overall ? ` (${fb.overall}/5)` : ''}${fb.next_round_type ? ` — ${fb.next_round_type}` : ''}${fb.remarks ? ` — “${fb.remarks.slice(0, 160)}”` : ''}`, by: actor.id, by_name: actor.name, ref: { interview_id: i.id } });
      // legacy readers (the older scorecard list)
      const sc = { interviewer: P.name(fb.interviewer_id), rating: fb.overall, recommendation: fb.recommendation === 'next_round' ? 'hold' : fb.recommendation, notes: fb.remarks, round: i.round_name, recorded_at: fb.submitted_at };
      cc = { ...cc, interview_scorecards: [...(cc.interview_scorecards || []), sc], interview_scorecard: sc, interviewed_at: fb.submitted_at };
      await saveCand(cc);
      if (allIn && ['interview_scheduled', 'interviewed'].includes(cc.status)) {
        if (cc.status === 'interview_scheduled') cc = await moveCandidate(cc, 'interviewed', { by: actor.id, byName: actor.name, text: `${i.round_name} completed`, ref: { interview_id: i.id } });
        const verdicts = new Set(feedbacks.map((f) => f.recommendation));
        if (verdicts.size === 1) {
          const v = [...verdicts][0]; const to = { select: 'selected', reject: 'rejected', hold: 'on_hold', next_round: 'next_round_recommended' }[v];
          cc = await moveCandidate(cc, to, { by: actor.id, byName: actor.name, text: `${i.round_name}: ${REC_LABEL[v]}${feedbacks.length > 1 ? ' (panel unanimous)' : ''}`, ref: { interview_id: i.id } });
          outcome = to;
          const cfg = await loadConfig();
          const req = await loadReq(reqKey(cc));
          if (to === 'selected' && wants(cfg, 'candidate_selected', 'recruiter')) await notifyUsers([i.created_by, req?.hiring_manager_id].filter(Boolean), { title: 'Candidate selected', message: `${candName(cc)} was selected for ${reqTitle(req) || cc.position_applied}.`, type: 'success' });
          if (to === 'rejected' && wants(cfg, 'candidate_rejected', 'recruiter')) await notifyUsers([i.created_by], { title: 'Candidate rejected after interview', message: `${candName(cc)} — ${i.round_name}.` });
        } else { cc = await logEvent(cc, { type: 'note', text: 'Panel gave different recommendations — HR to take the decision', by_name: 'System' }); outcome = 'panel_split'; }
      }
    }
  return { allIn, outcome };
}

const H = {
  async rh_interview_options({ cx, res }) {
    const access = await candidateAccess(cx.cu.id);
    if (!access.all && !access.reqIds.size) return fail(res, 'Not allowed', 403);
    const cfg = await loadConfig();
    const cands = (await all("SELECT id, data FROM entities WHERE type='Candidate'")).map((r) => ({ ...jparse(r.data), id: r.id }));
    const awaiting = cands.filter((c) => access.can('Candidate', c) && canSchedule(c));
    const ivs = await allInterviews();
    const reqs = (await all("SELECT id, data FROM entities WHERE type='JobRequisition'")).map((r) => ({ ...jparse(r.data), id: r.id }));
    const reqNo = Object.fromEntries(reqs.map((r) => [r.id, r.requisition_id || '']));
    // "Direct interview" (HR / recruiters): open requisitions it may be linked to, departments, and anyone already on record
    let direct = {};
    if (hasAny(cx, RECRUIT)) {
      direct = {
        mrfs: reqs.filter((r) => OPEN_MRF.includes(r.status)).map((r) => ({ id: r.id, mrf_no: r.requisition_id || '', position: reqTitle(r), department: r.department || '' })).sort((a, b) => b.mrf_no.localeCompare(a.mrf_no) || a.position.localeCompare(b.position)),
        departments: [...new Set((await all("SELECT data FROM entities WHERE type='Department'")).map((r) => String(jparse(r.data)?.name || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
        candidates: cands.filter((c) => access.can('Candidate', c) && !['joined', 'offer_accepted', 'offered'].includes(c.status)).map((c) => ({ id: c.id, name: candName(c), email: c.email || '', position: c.position_applied || '', mrf_no: reqNo[reqKey(c)] || '', status_label: LC.statusLabel(c.status) })).sort((a, b) => a.name.localeCompare(b.name)),
      };
    }
    const rows = awaiting.map((c) => ({ id: c.id, mrf_no: reqNo[reqKey(c)] || '', name: candName(c), status: c.status || 'applied', status_label: LC.statusLabel(c.status), position: c.position_applied || '', requisition_id: reqKey(c), department: c.department || '', email: c.email || '', rounds_done: ivs.filter((i) => i.candidate_id === c.id && i.status === 'completed').length }));
    return res.json({ success: true, rounds: cfg.rounds.filter((r) => r.active !== false), awaiting: rows, criteria: LC.FEEDBACK_CRITERIA, ...direct });
  },

  async rh_interview_list({ p, cx, res }) {
    const access = await candidateAccess(cx.cu.id);
    let list = await enrich(await allInterviews());
    if (!access.all) {
      // a Hiring Manager sees the interviews of their requisitions; an interviewer sees what they need to give feedback — no contact
      // details and nobody else's feedback
      list = list.filter((i) => access.can('Interview', i) || (i.interviewer_ids || []).includes(cx.cu.id))
        .map((i) => (access.can('Interview', i) ? i : { ...i, candidate_email: '', candidate_phone: '', feedbacks: (i.feedbacks || []).filter((x) => x.interviewer_id === cx.cu.id) }));
    }
    const stats = (arr, cands) => ({
      awaiting: cands, scheduled: arr.filter((i) => i.status === 'scheduled').length, completed: arr.filter((i) => i.status === 'completed').length,
      rescheduled: arr.filter((i) => (i.reschedule_count || 0) > 0).length, cancelled: arr.filter((i) => i.status === 'cancelled').length,
      selected: new Set(arr.filter((i) => i.candidate_status === 'selected' || ['offer_in_progress', 'offered', 'offer_accepted', 'joined'].includes(i.candidate_status)).map((i) => i.candidate_id)).size,
      rejected: new Set(arr.filter((i) => i.candidate_status === 'rejected').map((i) => i.candidate_id)).size, feedback_pending: arr.filter((i) => i.feedback_pending).length,
    });
    const f = (i) => (!p.requisition_id || i.requisition_id === p.requisition_id) && (!p.department || p.department === 'all' || i.department === p.department) && (!p.interviewer_id || (i.interviewer_ids || []).includes(p.interviewer_id))
      && (!p.candidate_id || i.candidate_id === p.candidate_id) && (!p.round_key || i.round_key === p.round_key) && (!p.from || String(i.scheduled_date).slice(0, 10) >= p.from) && (!p.to || String(i.scheduled_date).slice(0, 10) <= p.to);
    const filtered = list.filter(f);
    const cands = (await all("SELECT data FROM entities WHERE type='Candidate'")).map((r) => jparse(r.data)).filter(Boolean);
    const awaitingN = cands.filter((c) => access.can('Candidate', c) && canSchedule(c) && (!p.requisition_id || reqKey(c) === p.requisition_id) && (!p.department || p.department === 'all' || c.department === p.department)).length;
    const shown = p.status && p.status !== 'all' ? filtered.filter((i) => (p.status === 'pending_feedback' ? i.feedback_pending : p.status === 'rescheduled' ? (i.reschedule_count || 0) > 0 : i.status === p.status)) : filtered;
    return res.json({ success: true, stats: stats(filtered, awaitingN), interviews: shown.sort((a, b) => String(b.scheduled_date).localeCompare(String(a.scheduled_date))) });
  },

  async rh_interview_schedule({ p, cx, res }) {
    if (!hasAny(cx, RECRUIT)) return fail(res, 'Only HR / recruiters can schedule interviews', 403);
    let ids = [...new Set([].concat(p.candidate_ids || p.candidate_id || []).filter(Boolean))];
    const person = p.person || null;   // a direct interview for someone typed in: added only once the rest of the form is valid
    if (!ids.length && !person) return fail(res, 'Choose at least one candidate');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date || '') || !/^\d{2}:\d{2}$/.test(p.time || '')) return fail(res, 'Choose the interview date and time');
    const duration = Math.min(480, Math.max(10, Number(p.duration_minutes) || 30));
    const mode = MODE[p.mode || p.interview_mode] || 'video';
    const interviewers = [...new Set((p.interviewer_ids || []).filter(Boolean))];
    if (!interviewers.length) return fail(res, 'Assign at least one interviewer');
    const cfg = await loadConfig();
    const round = cfg.rounds.find((r) => r.key === p.round_key || r.label === p.round_name);
    if (!round) return fail(res, 'Choose the interview round');
    const base = istMs(`${p.date}T${p.time}`);
    if (!(base > Date.now() - 5 * 60000)) return fail(res, 'The interview time is in the past');
    if (mode === 'video' && !p.meeting_link && !p.location) return fail(res, 'Enter the meeting link for an online interview');
    if (mode === 'in_person' && !p.location) return fail(res, 'Enter the interview venue');
    const role = hasAny(cx, ['admin']) ? 'admin' : hasAny(cx, ['hr']) ? 'hr' : 'recruiter';
    const P = await people();
    const existing = await allInterviews();
    const results = []; const created = [];
    let added = null;
    if (!ids.length) {
      const checked = await directPerson(person);
      if (checked.error) return fail(res, checked.error);
      const busy = existing.some((x) => x.status === 'scheduled' && (x.interviewer_ids || []).some((u) => interviewers.includes(u)) && istMs(x.scheduled_date) < base + duration * 60000 && endMs(x) > base);
      if (busy && !p.ignore_conflicts) return res.json({ success: false, conflict: true, error: 'An interviewer is already booked at that time' });
      added = await directCandidate(checked, cx);
      ids = [added.candidate.id];
    }
    for (let k = 0; k < ids.length; k++) {
      const c = await loadCand(ids[k]);
      if (!c) { results.push({ candidate_id: ids[k], ok: false, error: 'Candidate not found' }); continue; }
      const st = c.status || 'applied';
      const eligible = canSchedule(c);
      let override = false;
      if (!eligible) {
        if (['hr', 'admin'].includes(role) && String(p.override_reason || '').trim().length >= 5) override = true;
        else { results.push({ candidate_id: c.id, name: candName(c), ok: false, error: st === 'interview_scheduled' ? 'An interview is already scheduled — reschedule it instead' : `${LC.statusLabel(st)} — the Hiring Manager / HOD has not recommended this candidate for interview yet`, needs_override: ['hr', 'admin'].includes(role) }); continue; }
      }
      const startMs = p.stagger ? base + k * duration * 60000 : base;
      const dt = new Date(startMs + 5.5 * 3600000).toISOString().slice(0, 16);
      // an interviewer cannot be in two interviews at once
      const clash = existing.filter((x) => x.status === 'scheduled' && x.candidate_id !== c.id && (x.interviewer_ids || []).some((u) => interviewers.includes(u)) && istMs(x.scheduled_date) < startMs + duration * 60000 && endMs(x) > startMs);
      if (clash.length && !p.ignore_conflicts) { results.push({ candidate_id: c.id, name: candName(c), ok: false, conflict: true, error: `Interviewer already booked: ${[...new Set(clash.flatMap((x) => (x.interviewer_ids || []).filter((u) => interviewers.includes(u))).map((u) => P.name(u)))].join(', ')} at ${fmtTime(x0(clash))}` }); continue; }
      const roundNo = existing.filter((x) => x.candidate_id === c.id && x.status !== 'cancelled').length + 1;
      const req = await loadReq(reqKey(c));
      const id = uuidv4();
      const iv = { id, candidate_id: c.id, requisition_id: reqKey(c), department: req?.department || c.department || '', position: reqTitle(req) || c.position_applied || '', round_number: roundNo, round_key: round.key, round_name: round.label, round_type: round.key,
        scheduled_date: dt, duration_minutes: duration, interview_mode: mode, meeting_link: p.meeting_link || '', location: p.location || '', interviewer_ids: interviewers, instructions: String(p.instructions || '').slice(0, 1000), remarks: String(p.remarks || '').slice(0, 1000),
        status: 'scheduled', reschedule_count: 0, history: [{ at: nowIso(), action: 'scheduled', by: cx.name }], feedbacks: [], created_by: cx.cu.id, created_by_name: cx.name, created_at_iso: nowIso() };
      await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'Interview',$2,'scheduled',$3)", [id, c.id, JSON.stringify(iv)]);
      existing.push(iv);
      let cc;
      try {
        cc = await moveCandidate(c, 'interview_scheduled', { by: cx.cu.id, byName: cx.name, role, overrideReason: override ? p.override_reason : '', system: !override, text: `${round.label} scheduled for ${fmtDate(dt)} at ${fmtTime(dt)} (${modeLabel(mode)}) with ${interviewers.map(P.name).join(', ')}`, ref: { interview_id: id }, extra: { interview_date: dt, interviewer_id: interviewers[0] } });
      } catch (e) { await run("DELETE FROM entities WHERE id=$1 AND type='Interview'", [id]); results.push({ candidate_id: c.id, name: candName(c), ok: false, error: e.message }); continue; }
      let mailed = false;
      if (p.notify !== false) { mailed = await emailCandidate(cc, iv, req || {}, 'scheduled', cfg); await notifyPanel(P, iv, cc, req || {}, 'scheduled', cfg, cx.cu.id); }
      created.push(iv); results.push({ candidate_id: c.id, name: candName(c), ok: true, interview_id: id, emailed: mailed });
    }
    cacheInvalidate('Interview');
    return res.json({ success: results.some((r) => r.ok), scheduled: created.length, results, ...(added ? { candidate_id: added.candidate.id, existing_candidate: added.existing } : {}) });
  },

  async rh_interview_reschedule({ p, cx, res }) {
    if (!hasAny(cx, RECRUIT)) return fail(res, 'Only HR / recruiters can reschedule interviews', 403);
    const i = await loadInterview(p.interview_id); if (!i) return fail(res, 'Interview not found', 404);
    if (i.status !== 'scheduled') return fail(res, 'Only a scheduled interview can be rescheduled');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date || '') || !/^\d{2}:\d{2}$/.test(p.time || '')) return fail(res, 'Choose the new date and time');
    if (!(istMs(`${p.date}T${p.time}`) > Date.now() - 5 * 60000)) return fail(res, 'The new time is in the past');
    const P = await people(); const cfg = await loadConfig();
    const interviewers = Array.isArray(p.interviewer_ids) && p.interviewer_ids.length ? [...new Set(p.interviewer_ids)] : i.interviewer_ids;
    const dt = `${p.date}T${p.time}`; const dur = Number(p.duration_minutes) || i.duration_minutes;
    const startMs = istMs(dt);
    const clash = (await allInterviews()).filter((x) => x.id !== i.id && x.status === 'scheduled' && (x.interviewer_ids || []).some((u) => interviewers.includes(u)) && istMs(x.scheduled_date) < startMs + dur * 60000 && endMs(x) > startMs);
    if (clash.length && !p.ignore_conflicts) return res.json({ success: false, conflict: true, error: 'An interviewer is already booked at that time' });
    const before = `${i.scheduled_date}`;
    const next = { ...i, scheduled_date: dt, duration_minutes: dur, interviewer_ids: interviewers, meeting_link: p.meeting_link ?? i.meeting_link, location: p.location ?? i.location, interview_mode: MODE[p.mode] || i.interview_mode, reschedule_count: (i.reschedule_count || 0) + 1, fb_mail: {}, fb_tokens: {}, escalated_at: null,
      history: [...(i.history || []), { at: nowIso(), action: 'rescheduled', by: cx.name, from: before, to: dt, reason: String(p.reason || '').slice(0, 300) }], feedbacks: [] };
    await saveInterview(next);
    const c = await loadCand(i.candidate_id); const req = await loadReq(reqKey(c || {}));
    if (c) await logEvent(c, { type: 'interview', text: `${i.round_name} rescheduled from ${fmtDate(before)} ${fmtTime(before)} to ${fmtDate(dt)} ${fmtTime(dt)}${p.reason ? ` — ${p.reason}` : ''}`, by: cx.cu.id, by_name: cx.name, ref: { interview_id: i.id } });
    if (c && p.notify !== false) { await emailCandidate(c, next, req || {}, 'rescheduled', cfg, p.reason); await notifyPanel(P, next, c, req || {}, 'rescheduled', cfg, cx.cu.id); }
    return res.json({ success: true });
  },

  async rh_interview_cancel({ p, cx, res }) {
    if (!hasAny(cx, RECRUIT)) return fail(res, 'Only HR / recruiters can cancel interviews', 403);
    const i = await loadInterview(p.interview_id); if (!i) return fail(res, 'Interview not found', 404);
    if (i.status !== 'scheduled') return fail(res, 'Only a scheduled interview can be cancelled');
    if (String(p.reason || '').trim().length < 3) return fail(res, 'Enter the reason for cancelling');
    const P = await people(); const cfg = await loadConfig();
    const next = { ...i, status: 'cancelled', cancelled_at: nowIso(), cancel_reason: String(p.reason).slice(0, 300), history: [...(i.history || []), { at: nowIso(), action: 'cancelled', by: cx.name, reason: String(p.reason).slice(0, 300) }] };
    await saveInterview(next);
    const c = await loadCand(i.candidate_id); const req = await loadReq(reqKey(c || {}));
    if (c) {
      const another = (await allInterviews()).some((x) => x.candidate_id === c.id && x.id !== i.id && x.status === 'scheduled');
      const hadRound = (await allInterviews()).some((x) => x.candidate_id === c.id && x.id !== i.id && x.status === 'completed');
      if (!another && c.status === 'interview_scheduled') await moveCandidate(c, hadRound ? 'next_round_recommended' : 'interview_recommended', { by: cx.cu.id, byName: cx.name, text: `${i.round_name} cancelled — ${p.reason}`, ref: { interview_id: i.id } });
      else await logEvent(c, { type: 'interview', text: `${i.round_name} cancelled — ${p.reason}`, by: cx.cu.id, by_name: cx.name, ref: { interview_id: i.id } });
      if (p.notify !== false) { await emailCandidate(c, next, req || {}, 'cancelled', cfg, p.reason); await notifyPanel(P, next, c, req || {}, 'cancelled', cfg, cx.cu.id); }
    }
    return res.json({ success: true });
  },

  async rh_interview_feedback({ p, cx, res }) {
    const i = await loadInterview(p.interview_id); if (!i) return fail(res, 'Interview not found', 404);
    const isPanel = (i.interviewer_ids || []).includes(cx.cu.id);
    if (!isPanel && !hasAny(cx, RECRUIT)) return fail(res, 'Only the assigned interviewers (or HR) can submit feedback', 403);
    if (i.status === 'cancelled') return fail(res, 'This interview was cancelled');
    const recs = { select: 'Select', reject: 'Reject', hold: 'On Hold', next_round: 'Next Round' };
    if (!recs[p.recommendation]) return fail(res, 'Choose the final recommendation');
    const overall = Number(p.overall);
    if (!(overall >= 1 && overall <= 5)) return fail(res, 'Give an overall rating from 1 to 5');
    const scores = {}; for (const [k] of LC.FEEDBACK_CRITERIA) { const v = Number((p.scores || {})[k]); if (!(v >= 1 && v <= 5)) return fail(res, `Rate every criterion from 1 to 5 (missing: ${LC.FEEDBACK_CRITERIA.find((x) => x[0] === k)[1]})`); scores[k] = v; }
    const P = await people();
    const who = isPanel ? cx.cu.id : (p.on_behalf_of && (i.interviewer_ids || []).includes(p.on_behalf_of) ? p.on_behalf_of : cx.cu.id);
    const fb = { interviewer_id: who, interviewer_name: P.name(who), scores, overall, remarks: String(p.remarks || '').slice(0, 2000), recommendation: p.recommendation, submitted_at: nowIso(), submitted_by: cx.cu.id, on_behalf: who !== cx.cu.id || (!isPanel && true) };
    const { allIn, outcome } = await commitFeedback(i, fb, { id: cx.cu.id, name: cx.name }, P);
    return res.json({ success: true, completed: allIn, outcome });
  },

  async rh_interview_remind_feedback({ cx, res }) {
    if (!hasAny(cx, RECRUIT)) return fail(res, 'Not allowed', 403);
    const list = (await enrich(await allInterviews())).filter((i) => i.is_past || (i.feedback_pending && i.status === 'scheduled'));
    let n = 0;
    for (const i of list) {
      const have = new Set((i.feedbacks || []).map((f) => f.interviewer_id));
      const todo = (i.interviewer_ids || []).filter((u) => !have.has(u));
      if (!todo.length) continue;
      await notifyUsers(todo, { title: 'Interview feedback pending', message: `Please submit your feedback for ${i.candidate_name} — ${i.round_name} (${fmtDate(i.scheduled_date)}).`, link: '/InterviewManagement', type: 'warning', email: true }); n += todo.length;
    }
    return res.json({ success: true, reminded: n });
  },
};

// ── Feedback from the email: the interviewer answers with one button, reminders, and escalation to the Head of Department ──
export const FEEDBACK_ESCALATION_DAYS = 3;          // days after the interview ended with no feedback → the Head of Department is told
const FEEDBACK_MAIL_FROM = '2026-12-15';             // only interviews that end on or after this date are chased, so old interviews are not mailed
export const FB_OPTIONS = {
  select: { label: 'Approve for selection', short: 'Approved for selection', color: '#16a34a' },
  next_round: { label: 'Approve for next interview round', short: 'Approved for next round', color: '#2563eb' },
  reject: { label: 'Reject', short: 'Rejected', color: '#dc2626' },
};
export const NEXT_ROUND_TYPES = { another_interviewer: 'Next round with another interviewer', offline: 'Next round as an offline (in-person) interview' };

export async function findFeedbackToken(token) {
  if (!/^[a-f0-9]{48}$/.test(token || '')) return null;
  const rows = await all("SELECT id, data FROM entities WHERE type='Interview' AND data LIKE $1", [`%${token}%`]);
  for (const r of rows) { const i = { ...jparse(r.data), id: r.id }; const uid = Object.keys(i.fb_tokens || {}).find((u) => i.fb_tokens[u] === token); if (uid) return { interview: i, uid }; }
  return null;
}
/** Records the answer given from the emailed link. Returns { ok, error, outcome }. */
export async function recordEmailFeedback({ token, decision, remarks, nextRoundType }) {
  const f = await findFeedbackToken(token);
  if (!f || !FB_OPTIONS[decision]) return { ok: false, error: 'This link is not valid.' };
  const i = await loadInterview(f.interview.id);
  if (!i || i.status === 'cancelled') return { ok: false, error: 'This interview was cancelled.' };
  if ((i.feedbacks || []).some((x) => x.interviewer_id === f.uid)) return { ok: false, error: 'Your feedback for this interview is already recorded.', already: true };
  const P = await people();
  const fb = { interviewer_id: f.uid, interviewer_name: P.name(f.uid), scores: {}, overall: null, remarks: String(remarks || '').slice(0, 2000), recommendation: decision, next_round_type: decision === 'next_round' ? (NEXT_ROUND_TYPES[nextRoundType] || NEXT_ROUND_TYPES.another_interviewer) : '', submitted_at: nowIso(), submitted_by: f.uid, via: 'email' };
  const { allIn, outcome } = await commitFeedback(i, fb, { id: f.uid, name: P.name(f.uid) }, P);
  return { ok: true, outcome, completed: allIn, interview: i, name: P.name(f.uid) };
}

async function sendFeedbackMail(i, c, req, uid, P, kind) {
  const u = await one('SELECT email FROM users WHERE id=$1', [uid]);
  if (!u?.email || u.email.includes('.disabled-')) return false;
  i.fb_tokens = { ...(i.fb_tokens || {}) };
  if (!i.fb_tokens[uid]) i.fb_tokens[uid] = randomBytes(24).toString('hex');
  const link = (d) => `${appUrl()}/api/hiring/feedback/${i.fb_tokens[uid]}/${d}`;
  const btn = (d) => `<a href="${link(d)}" style="display:block;background:${FB_OPTIONS[d].color};color:#fff;text-decoration:none;text-align:center;padding:12px 14px;border-radius:8px;font-weight:bold;font-size:15px;margin:8px 0">${FB_OPTIONS[d].label}</a>`;
  const position = reqTitle(req) || c.position_applied || '';
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><div style="background:#F58220;color:#fff;padding:14px 18px;border-radius:8px 8px 0 0;font-size:17px;font-weight:bold">${kind === 'reminder' ? 'Reminder: ' : ''}Interview feedback</div>
    <div style="border:1px solid #e2e8f0;border-top:0;padding:16px 18px;font-size:14px;color:#0f172a"><p>Dear ${esc(P.name(uid))},</p>
    <p>Please tell us your decision on <b>${esc(candName(c))}</b>, interviewed for <b>${esc(position)}</b>${req?.requisition_id ? ` (${esc(req.requisition_id)})` : ''}.<br>Round: ${esc(i.round_name)} · ${esc(fmtDate(i.scheduled_date))}, ${esc(fmtTime(i.scheduled_date))}</p>
    <p style="margin-bottom:4px"><b>Choose one:</b></p>${btn('select')}${btn('next_round')}${btn('reject')}
    <p style="font-size:12px;color:#64748b">“Next interview round” lets you ask for a round with another interviewer or an offline interview. You can add a remark on the next page. If feedback is not given within ${FEEDBACK_ESCALATION_DAYS} days of the interview, the Head of Department is informed.</p></div></div>`;
  try { await sendEmail({ to: u.email, subject: `${kind === 'reminder' ? 'Reminder: ' : ''}Interview feedback needed — ${candName(c)} (${position}) [${i.round_name}]`, html, meta: { source: 'interview_feedback' } }); return true; }
  catch (e) { console.warn('[interview] feedback mail failed:', e.message); return false; }
}

export async function runFeedbackAutomation({ from = FEEDBACK_MAIL_FROM } = {}) {
  const cfg = await loadConfig(); const P = await people();
  const nowT = Date.now(); const hours = cfg.feedback_reminder_hours || 24;
  let mails = 0, escalations = 0;
  const depts = (await all("SELECT data FROM entities WHERE type='Department'")).map((r) => jparse(r.data)).filter(Boolean);
  for (const i0 of await allInterviews()) {
    if (i0.status !== 'scheduled' || !i0.scheduled_date) continue;
    const end = endMs(i0); if (!(end < nowT) || String(i0.scheduled_date).slice(0, 10) < from) continue;
    const i = await loadInterview(i0.id); if (!i) continue;
    const have = new Set((i.feedbacks || []).map((f) => f.interviewer_id));
    const missing = (i.interviewer_ids || []).filter((u) => !have.has(u));
    if (!missing.length) continue;
    const c = await loadCand(i.candidate_id); if (!c) continue;
    const req = await loadReq(reqKey(c));
    let changed = false;
    i.fb_mail = { ...(i.fb_mail || {}) };
    for (const uid of missing) {
      const e = i.fb_mail[uid];
      if (!e) { if (await sendFeedbackMail(i, c, req || {}, uid, P, 'first')) { i.fb_mail[uid] = { sent_at: nowIso(), reminders: [] }; changed = true; mails++; } }
      else if ((e.reminders || []).length < 2 && (nowT - Date.parse((e.reminders || []).slice(-1)[0] || e.sent_at)) / 3600000 >= hours) {
        if (await sendFeedbackMail(i, c, req || {}, uid, P, 'reminder')) { e.reminders = [...(e.reminders || []), nowIso()]; changed = true; mails++; await notifyUsers([uid], { title: 'Interview feedback pending', message: `Please give your feedback on ${candName(c)} — ${i.round_name}. The email has one-tap buttons.`, link: '/InterviewManagement', type: 'warning' }); }
      }
    }
    if (!i.escalated_at && (nowT - end) / 86400000 >= FEEDBACK_ESCALATION_DAYS) {
      const dept = i.department || req?.department || c.department || '';
      const hod = depts.find((d) => d.name === dept)?.head_user_id || '';
      const hr = (await all("SELECT id FROM users WHERE COALESCE(NULLIF(custom_role,''), role) IN ('hr','admin') OR role IN ('hr','admin')")).map((r) => r.id);
      const msg = `Interview feedback on ${candName(c)} (${reqTitle(req) || c.position_applied || ''}, ${i.round_name}, ${fmtDate(i.scheduled_date)}) is still pending from ${missing.map(P.name).join(', ')} — ${FEEDBACK_ESCALATION_DAYS} days after the interview. Please ask them to respond.`;
      await notifyUsers([...new Set([hod, i.created_by, ...hr].filter(Boolean))], { title: 'Interview feedback overdue — escalation', message: msg, link: '/InterviewManagement', type: 'error', email: true });
      i.escalated_at = nowIso(); i.escalated_to = hod || ''; changed = true; escalations++;
      i.history = [...(i.history || []), { at: nowIso(), action: 'feedback_escalated', by: 'System', text: hod ? `Feedback pending ${FEEDBACK_ESCALATION_DAYS} days — escalated to ${P.name(hod)} (Head of Department)` : `Feedback pending ${FEEDBACK_ESCALATION_DAYS} days — no Head of Department set for ${dept || 'the department'}, HR informed` }];
    }
    if (changed) await saveInterview(i);
  }
  return { mails, escalations };
}
function x0(a) { return a[0]?.scheduled_date || ''; }
export default H;
export { allInterviews, enrich, endMs, istMs };
