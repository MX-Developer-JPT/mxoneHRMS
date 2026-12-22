// MAXTICK link (gate pass approval only). MAXTICK is the company's WhatsApp CRM; Maxvolt One uses it for ONE thing: a gate pass from a direct report of an approver the admin chose (Admin Panel -> WhatsApp Gate Pass, usually Management) is sent to that approver on WhatsApp,
// and the manager answers with the Approve / Reject button. Everything else about a gate pass stays in this app.
//
//   out: POST {MAXTICK_URL}/api/v1/messages      (API key, scope messages:send)
//   in : POST /api/maxtick/webhook               (MAXTICK's signed `message.received` event)
//
// Settings (Railway variables): MAXTICK_URL, MAXTICK_API_KEY, MAXTICK_WEBHOOK_SECRET, optional MAXTICK_GATEPASS_TEMPLATE.
// The record of each request is a private MaxtickGatePass entity; the pass itself only gets its normal history line.
import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { one, all, run, withTransaction } from '../db.js';
import { cacheInvalidate } from './entities.js';
import { notifyIds, gateAdminIdsFor } from './gatepass.js';
import { historyEntry, withHistory, passNo as passNoOf, istNow } from '../utils/gatePassRules.js';
import * as M from '../utils/maxtickGatePass.js';
import * as V from '../utils/maxtickVisitor.js';
import { withEvent } from '../utils/visitorRecord.js';

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
const cfg = () => ({
  url: String(process.env.MAXTICK_URL || '').trim().replace(/\/+$/, ''), key: String(process.env.MAXTICK_API_KEY || '').trim(),
  secret: String(process.env.MAXTICK_WEBHOOK_SECRET || '').trim(), template: String(process.env.MAXTICK_GATEPASS_TEMPLATE || 'mv_gate_pass_approval').trim(), visitorTemplate: String(process.env.MAXTICK_VISITOR_TEMPLATE || 'mv_visitor_approval').trim(), visitorPhotoTemplate: String(process.env.MAXTICK_VISITOR_PHOTO_TEMPLATE || 'mv_visitor_photo_approval').trim(),
  appUrl: String(process.env.APP_URL || 'https://maxone.maxvoltenergy.com').replace(/\/+$/, ''),
});
export const isConfigured = () => { const c = cfg(); return !!(c.url && c.key); };

async function callMaxtick(path, body, method = 'POST') {
  const c = cfg();
  const r = await fetch(`${c.url}/api/v1${path}`, {
    method, headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j?.error?.message || `MAXTICK answered ${r.status}`); e.status = r.status; e.code = j?.error?.code || ''; throw e; }
  return j.data || j;
}

async function directoryOf(userId) {
  const r = await one("SELECT data FROM entities WHERE type='Employee' AND user_id=$1", [userId]);
  const u = await one('SELECT full_name, email FROM users WHERE id=$1', [userId]);
  const e = r ? parse(r.data) : {};
  return { id: userId, name: e.display_name || u?.full_name || '', code: e.employee_code || '', department: e.department || '', designation: e.designation || '', phone: e.phone || '', manager: e.reporting_manager_id || '' };
}

// The admin's choice of whose gate pass requests go to WhatsApp: the approvers (managers) picked in Admin Panel, each with
// an optional WhatsApp number that replaces the one on their employee record. visitor_numbers is a separate list for visitor
// approval: only the employees on it get those requests on another number, everyone else on their employee record's number.
// One private MaxtickConfig row.
export async function getConfig() {
  const r = await one("SELECT id, data FROM entities WHERE type='MaxtickConfig' ORDER BY created_at LIMIT 1");
  const d = r ? parse(r.data) : {};
  const list = (v) => (Array.isArray(v) ? v.filter((a) => a?.user_id).map((a) => ({ user_id: String(a.user_id), phone: String(a.phone || '') })) : []);
  // never saved yet: the numbers already set for gate pass approvers were used for their visitors too, so they start the list
  const visitor_numbers = Array.isArray(d.visitor_numbers) ? list(d.visitor_numbers) : list(d.approvers).filter((a) => a.phone);
  return { visitor_numbers, id: r?.id || '', enabled: d.enabled === true, visitors: d.visitors !== false, visitor_template: d.visitor_template || '', approvers: list(d.approvers), updated_by_name: d.updated_by_name || '', updated_at: d.updated_at || '' };
}
async function saveConfig(c, by) {
  const data = { enabled: !!c.enabled, visitors: c.visitors !== false, approvers: c.approvers, visitor_numbers: c.visitor_numbers, updated_by_name: by, updated_at: new Date().toISOString() };
  const cur = await getConfig();
  if (cur.id) await run('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify({ ...data, id: cur.id }), cur.id]);
  else { const id = uuidv4(); await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'MaxtickConfig',NULL,'active',$2)", [id, JSON.stringify({ ...data, id })]); }
  return getConfig();
}

const logOf = async (passId) => {
  const r = await one("SELECT id, data FROM entities WHERE type='MaxtickGatePass' AND data::jsonb->>'pass_id'=$1 ORDER BY created_at DESC LIMIT 1", [passId]);
  return r ? { ...parse(r.data), id: r.id } : null;
};
const saveLog = (l) => run('UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3', [JSON.stringify(l), l.state, l.id]);
const newLog = async (l) => { const id = uuidv4(); await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'MaxtickGatePass',NULL,$2,$3)", [id, l.state, JSON.stringify({ ...l, id })]); return { ...l, id }; };

/**
 * Sends the request for a pending gate pass to the manager's WhatsApp, when the employee reports directly to someone in the
 * Management department. Never throws: a failure is kept on the record and the app's own approval flow is unaffected.
 * Returns the record, or null when the pass is not one this link handles.
 */
export async function requestApprovalViaMaxtick(passId, { force = false } = {}) {
  try {
    if (!isConfigured()) return null;
    const row = await one("SELECT id, data, created_at FROM entities WHERE type='GatePass' AND id=$1", [passId]);
    if (!row) return null;
    const pass = { ...parse(row.data), id: row.id };
    if (pass.status !== 'pending_approval') return null;
    const employee = await directoryOf(pass.employee_user_id);
    if (!employee.manager) return null;
    const manager = await directoryOf(employee.manager);
    const conf = await getConfig();
    const chosen = conf.enabled && conf.approvers.find((a) => a.user_id === manager.id);
    if (!chosen) return null;                              // only the approvers the admin picked
    if (chosen.phone) manager.phone = chosen.phone;
    const existing = await logOf(pass.id);
    if (existing && !force && ['sent', 'answered'].includes(existing.state)) return existing;

    const base = { pass_id: pass.id, pass_no: passNoOf(pass), employee_user_id: employee.id, employee_name: employee.name, manager_user_id: manager.id, manager_name: manager.name, to: M.e164(manager.phone), requested_at: new Date().toISOString() };
    const log = existing ? { ...existing, ...base, error: '' } : { ...base };
    const fail = async (error) => { const l = { ...log, state: 'failed', error: String(error).slice(0, 300) }; return l.id ? (await saveLog(l), l) : newLog(l); };
    if (!base.to) return fail(`${manager.name || 'The manager'} has no valid mobile number in Maxvolt One`);

    const c = cfg();
    const view = { pass, employee, passNo: base.pass_no };
    const msg = M.requestMessage({ ...view, link: `${c.appUrl}/Approvals` });
    let result, mode = 'buttons';
    try {
      result = await callMaxtick('/messages', { to: base.to, name: manager.name || undefined, type: 'interactive', interactive_payload: { kind: 'buttons', body: msg.body, footer: 'Maxvolt One', buttons: msg.buttons } });
    } catch (e) {
      if ([401, 403].includes(e.status) || !c.template) return fail(e.message);
      // outside WhatsApp's 24-hour window a free message is refused: the approved template opens the conversation
      try { result = await callMaxtick('/messages', { to: base.to, name: manager.name || undefined, type: 'template', template: { name: c.template, language: 'en', params: M.templateParams(view) } }); mode = 'template'; }
      catch (e2) { return fail(e2.message); }
    }
    const l = { ...log, state: 'sent', mode, error: '', message_id: result?.message_id || '', whatsapp_message_id: result?.whatsapp_message_id || '', sent_at: new Date().toISOString() };
    const saved = l.id ? (await saveLog(l), l) : await newLog(l);
    await appendHistory(pass.id, historyEntry({ action: 'whatsapp_sent', from: 'pending_approval', to: 'pending_approval', actor: { name: 'Maxvolt One' }, remarks: `Approval request sent to ${manager.name || 'the manager'} on WhatsApp` }));
    return saved;
  } catch (e) { console.error('[maxtick] request failed:', e.message); return null; }
}

async function appendHistory(passId, entry) {
  await withTransaction(async (client) => {
    const { rows } = await client.query("SELECT data FROM entities WHERE type='GatePass' AND id=$1 FOR UPDATE", [passId]);
    if (!rows[0]) return;
    const next = withHistory(parse(rows[0].data), entry);
    await client.query('UPDATE entities SET data=$1, updated_at=NOW()::TEXT WHERE id=$2', [JSON.stringify(next), passId]);
  });
  cacheInvalidate('GatePass');
}

/**
 * Records the manager's decision with the same effects as approving or rejecting in the app: status, who and when, a history
 * line, the employee told, and (on approval) the gate admins of the departure office told. Only a pass still waiting can be
 * answered, once.
 */
export async function decideByWhatsapp(passId, decision, manager, remarks = '') {
  const out = await withTransaction(async (client) => {
    const { rows } = await client.query("SELECT data FROM entities WHERE type='GatePass' AND id=$1 FOR UPDATE", [passId]);
    if (!rows[0]) return { error: 'not_found' };
    const pass = parse(rows[0].data);
    if (pass.status !== 'pending_approval') return { error: 'closed', status: pass.status };
    const at = istNow();
    const next = withHistory({
      ...pass, status: decision, manager_approval_status: decision, manager_user_id: manager.id, manager_approval_date: at, ...(remarks ? { manager_comment: remarks } : {}),
    }, historyEntry({ action: decision, from: 'pending_approval', to: decision, actor: { id: manager.id, name: manager.name, code: manager.code, role: 'management' }, remarks: `${remarks ? `${remarks} · ` : ''}Answered on WhatsApp` }));
    await client.query('UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3', [JSON.stringify(next), decision, passId]);
    return { pass: { ...next, id: passId } };
  });
  if (out.error) return out;
  cacheInvalidate('GatePass');
  const pass = out.pass, ok = decision === 'approved';
  await notifyIds([pass.employee_user_id], { title: `Gate pass ${ok ? 'Approved' : 'Rejected'}`, message: `Your gate pass has been ${decision}${remarks ? ` — ${remarks}` : '.'}`, type: ok ? 'success' : 'warning' }).catch(() => {});
  if (ok && pass.current_location) {
    const emp = await directoryOf(pass.employee_user_id);
    const travel = pass.outing_type === 'travelling_to_another_office';
    await notifyIds(await gateAdminIdsFor(pass.current_location), travel
      ? { title: 'Inter-Office Travel — Gate Pass Approved', message: `${emp.name || 'An employee'}'s gate pass to travel from ${pass.current_location} to ${pass.destination_location || 'another office'} was approved by their manager — awaiting departure.`, link: '/GateAdminDashboard' }
      : { title: 'Gate Pass Approved — Awaiting Departure', message: `${emp.name || 'An employee'}'s gate pass (${String(pass.outing_type || 'outing').replace(/_/g, ' ')}) at ${pass.current_location} was approved by their manager — awaiting departure.`, link: '/GateAdminDashboard' }).catch(() => {});
  }
  return out;
}


/* ── visitors ─────────────────────────────────────────────────────────── */
const visitLog = async (visitId) => {
  const r = await one("SELECT id, data FROM entities WHERE type='MaxtickVisitor' AND data::jsonb->>'pass_id'=$1 ORDER BY created_at DESC LIMIT 1", [visitId]);
  return r ? { ...parse(r.data), id: r.id } : null;
};
const saveVisitLog = (l) => run('UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3', [JSON.stringify(l), l.state, l.id]);
const newVisitLog = async (l) => { const id = uuidv4(); await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'MaxtickVisitor',NULL,$2,$3)", [id, l.state, JSON.stringify({ ...l, id })]); return { ...l, id }; };

/**
 * A visitor is waiting for the host's approval: the host gets it on WhatsApp too, with Approve / Reject buttons. Every employee
 * with a valid mobile number is covered (unless the admin switched visitors off). Never throws; the in-app flow is unaffected.
 */
export async function requestVisitorApprovalViaMaxtick(visitId, { force = false } = {}) {
  try {
    if (!isConfigured()) return null;
    const row = await one("SELECT id, data FROM entities WHERE type='Visitor' AND id=$1", [visitId]);
    if (!row) return null;
    const visit = { ...parse(row.data), id: row.id };
    if (visit.status !== 'pending_approval' || !visit.host_user_id) return null;
    const conf = await getConfig();
    if (!conf.visitors) return null;
    const existing = await visitLog(visit.id);
    if (existing && !force && ['sent', 'answered'].includes(existing.state)) return existing;
    const host = await directoryOf(visit.host_user_id);
    const other = conf.visitor_numbers.find((a) => a.user_id === host.id);
    if (other?.phone) host.phone = other.phone;
    const base = { pass_id: visit.id, pass_no: V.visitRef(visit.id), kind: 'visitor', employee_name: visit.visitor_name || '', manager_user_id: host.id, manager_name: host.name, to: M.e164(host.phone), requested_at: new Date().toISOString() };
    const log = existing ? { ...existing, ...base, error: '' } : { ...base };
    const fail = async (error) => { const l = { ...log, state: 'failed', error: String(error).slice(0, 300) }; return l.id ? (await saveVisitLog(l), l) : newVisitLog(l); };
    if (!base.to) return fail(`${host.name || 'The host'} has no valid mobile number in Maxvolt One`);
    const c = cfg();
    const msg = V.requestMessage({ visit, link: `${c.appUrl}/MyVisitors` });
    const photo = V.photoUrl(visit, c.appUrl);
    const to = { to: base.to, name: host.name || undefined };
    let result, mode = 'buttons';
    try {
      // the photo first (a free message, inside the 24-hour window), then the details with the buttons
      if (photo) { try { await callMaxtick('/messages', { ...to, type: 'image', media_url: photo, text: `Visitor photo – ${V.visitRef(visit.id)}` }); } catch (e) { if ([401, 403].includes(e.status)) throw e; mode = 'buttons (photo not sent)'; } }
      result = await callMaxtick('/messages', { ...to, type: 'interactive', interactive_payload: { kind: 'buttons', body: msg.body, footer: 'Maxvolt One', buttons: msg.buttons } });
    } catch (e) {
      if ([401, 403].includes(e.status)) return fail(e.message);
      // outside the window a free message is refused: an approved template opens the conversation. With a photo, the
      // template that carries the photo in its header is tried first, then the plain one.
      const params = V.templateParams({ visit, appUrl: c.appUrl });
      const tries = [photo && c.visitorPhotoTemplate ? { name: c.visitorPhotoTemplate, params: { body: params, headerMediaUrl: photo }, mode: 'template with photo' } : null, c.visitorTemplate ? { name: c.visitorTemplate, params, mode: 'template' } : null].filter(Boolean);
      let lastErr = e;
      for (const t of tries) {
        try { result = await callMaxtick('/messages', { ...to, type: 'template', template: { name: t.name, language: 'en', params: t.params } }); mode = t.mode; lastErr = null; break; } catch (e2) { lastErr = e2; }
      }
      if (lastErr) return fail(lastErr.message);
    }
    const l = { ...log, state: 'sent', mode, error: '', message_id: result?.message_id || '', whatsapp_message_id: result?.whatsapp_message_id || '', sent_at: new Date().toISOString() };
    return l.id ? (await saveVisitLog(l), l) : await newVisitLog(l);
  } catch (e) { console.error('[maxtick] visitor request failed:', e.message); return null; }
}

/** The host's WhatsApp answer, with the same effects as actionVisitorApproval in the app. */
export async function decideVisitorByWhatsapp(visitId, decision, host) {
  const out = await withTransaction(async (client) => {
    const { rows } = await client.query("SELECT data FROM entities WHERE type='Visitor' AND id=$1 FOR UPDATE", [visitId]);
    if (!rows[0]) return { error: 'not_found' };
    const v = parse(rows[0].data);
    if (v.status !== 'pending_approval') return { error: 'closed', status: v.status };
    const at = new Date().toISOString();
    const next = decision === 'approved'
      ? withEvent({ ...v, status: 'approved', qr_code: uuidv4(), approved_by: host.id, approved_by_name: host.name, approved_at: at }, 'approved', { by: host.id, by_name: host.name, via: 'whatsapp' }, at)
      : withEvent({ ...v, status: 'rejected', rejected_by: host.id, rejected_by_name: host.name, rejected_at: at, rejection_reason: '' }, 'rejected', { by: host.id, by_name: host.name, via: 'whatsapp' }, at);
    await client.query('UPDATE entities SET data=$1, status=$2, updated_at=NOW()::TEXT WHERE id=$3', [JSON.stringify(next), decision, visitId]);
    return { visit: next };
  });
  if (out.error) return out;
  cacheInvalidate('Visitor');
  const v = out.visit, ok = decision === 'approved';
  if (v.created_by) await notifyIds([v.created_by], ok
    ? { title: 'Visitor Approved', message: `${v.visitor_name} has been approved and can now check in at the ${v.location_name} gate.`, type: 'success', link: '/MyVisitors' }
    : { title: 'Visitor Rejected', message: `${v.visitor_name}'s visit was rejected.`, type: 'error', link: '/MyVisitors' });
  try {
    const { gateAdminIdsFor: gids } = await import('./gatepass.js');
    for (const gid of await gids(v.location_name)) if (gid !== v.created_by) await notifyIds([gid], { title: ok ? 'Visitor Approved' : 'Visitor Rejected', message: `${v.visitor_name} was ${decision} by ${host.name || 'the host'} on WhatsApp (${v.location_name}).`, type: ok ? 'success' : 'info', link: '/VisitorManagement' });
  } catch { /* the in-app flow is complete without this */ }
  return out;
}

async function sayBack(to, text) {
  try { if (isConfigured() && to) await callMaxtick('/messages', { to, type: 'text', text }); } catch (e) { console.warn('[maxtick] reply failed:', e.message); }
}

/** One `message.received` delivery. Returns what was done (for the response and the tests). */
export async function handleInbound(data) {
  const reply = M.readReply({ id: data.interactive_reply_id || '', text: data.text || '' });
  if (!reply) return { ignored: 'not an answer' };
  const from = M.e164(data.from_phone);
  if (!from) return { ignored: 'no sender number' };
  // this sender's requests that still wait for an answer
  const open = (await all("SELECT id, data, type FROM entities WHERE type IN ('MaxtickGatePass','MaxtickVisitor') AND status='sent' ORDER BY created_at DESC"))
    .map((r) => ({ ...parse(r.data), id: r.id, kind: r.type === 'MaxtickVisitor' ? 'visitor' : 'gatepass' })).filter((l) => M.samePhone(l.to, from) && (!reply.kind || l.kind === reply.kind));
  if (!open.length) return { ignored: 'no request waits for this number' };
  const log = M.matchRequest(reply, open, data.reply_to_whatsapp_message_id || '');
  if (!log) {
    await sayBack(from, `You have ${open.length} requests waiting. Please tap Approve or Reject on the request you mean, or reply "Approve ${open[0].pass_no}" / "Reject ${open[0].pass_no}".`);
    return { ignored: 'ambiguous' };
  }
  const manager = await directoryOf(log.manager_user_id);
  if (log.kind === 'visitor') {
    const vr = await decideVisitorByWhatsapp(log.pass_id, reply.decision, { id: manager.id, name: manager.name });
    if (vr.error) {
      await saveVisitLog({ ...log, state: 'answered', decision: `already ${vr.status || 'handled'}`, decided_at: new Date().toISOString() });
      await sayBack(from, vr.error === 'closed' ? `Visitor request ${log.pass_no} was already ${String(vr.status).replace(/_/g, ' ')}, so nothing changed.` : `Visitor request ${log.pass_no} could not be found.`);
      return { ignored: vr.error };
    }
    await saveVisitLog({ ...log, state: 'answered', decision: reply.decision, decided_at: new Date().toISOString(), answered_from: from });
    await sayBack(from, `Visitor ${log.employee_name || ''} (${log.pass_no}) is ${reply.decision}. Thank you.`.replace('  ', ' '));
    return { decided: reply.decision, visitor_id: log.pass_id };
  }
  const r = await decideByWhatsapp(log.pass_id, reply.decision, { id: manager.id, name: manager.name, code: manager.code });
  if (r.error) {
    await saveLog({ ...log, state: 'answered', decision: `already ${r.status || 'handled'}`, decided_at: new Date().toISOString() });
    await sayBack(from, r.error === 'closed' ? `Gate pass ${log.pass_no} was already ${String(r.status).replace(/_/g, ' ')}, so nothing changed.` : `Gate pass ${log.pass_no} could not be found.`);
    return { ignored: r.error };
  }
  await saveLog({ ...log, state: 'answered', decision: reply.decision, decided_at: new Date().toISOString(), answered_from: from });
  await sayBack(from, `Gate pass ${log.pass_no} for ${log.employee_name || 'the employee'} is ${reply.decision}. Thank you.`);
  return { decided: reply.decision, pass_id: log.pass_id };
}

/* ── public webhook ───────────────────────────────────────────────────── */
export const publicRouter = express.Router();
publicRouter.post('/webhook', async (req, res) => {
  const c = cfg();
  const raw = req.rawBody ? req.rawBody.toString('utf8') : '';
  if (!c.secret || !raw || !M.verifySignature(req.get('x-maxtick-signature'), raw, c.secret)) return res.status(401).json({ error: 'Invalid signature' });
  const event = req.body || {};
  res.json({ received: true });                                  // answer MAXTICK at once; it retries on anything but 2xx
  if (event.event !== 'message.received') return;
  try {
    // MAXTICK delivers at least once: an event id already handled is skipped
    const seen = await one("SELECT id FROM entities WHERE type='MaxtickEvent' AND data::jsonb->>'event_id'=$1", [String(event.id || '')]);
    if (seen || !event.id) { if (seen) return; }
    if (event.id) await run("INSERT INTO entities(id,type,user_id,status,data) VALUES($1,'MaxtickEvent',NULL,'done',$2)", [uuidv4(), JSON.stringify({ event_id: String(event.id), at: new Date().toISOString() })]);
    await handleInbound(event.data || {});
  } catch (e) { console.error('[maxtick] webhook handling failed:', e.message); }
});

/* ── functions for HR / admin (mt_*) ──────────────────────────────────── */
export async function handleMaxtick(name, p, cu, res) {
  if (!cu) return res.status(401).json({ error: 'Unauthorized' });
  const u = await one('SELECT role, custom_role, full_name FROM users WHERE id=$1', [cu.id]);
  const roles = [u?.role, u?.custom_role];
  const isAdmin = roles.includes('admin');
  if (!isAdmin && !(roles.includes('hr') && name === 'mt_status')) return res.status(403).json({ success: false, error: 'Admin only' });
  const c = cfg();
  if (name === 'mt_config_get') {
    const config = await getConfig(), emps = (await all("SELECT user_id, data FROM entities WHERE type='Employee' AND user_id IS NOT NULL")).map((r) => ({ user_id: r.user_id, ...parse(r.data) })).filter((e) => !['inactive', 'left', 'terminated', 'exited'].includes(String(e.status || '').toLowerCase()));
    const reports = {}; for (const e of emps) if (e.reporting_manager_id) reports[e.reporting_manager_id] = (reports[e.reporting_manager_id] || 0) + 1;
    return res.json({ success: true, config, configured: isConfigured(), employees: emps.map((e) => ({ user_id: e.user_id, name: e.display_name || '', code: e.employee_code || '', department: e.department || '', designation: e.designation || '', phone: e.phone || '', direct_reports: reports[e.user_id] || 0, management: M.isManagementDepartment(e.department) })).filter((e) => e.name).sort((a, b) => a.name.localeCompare(b.name)) });
  }
  if (name === 'mt_config_save') {
    const list = Array.isArray(p.approvers) ? p.approvers : [];
    const seen = new Set(), approvers = [];
    for (const a of list) {
      const id = String(a?.user_id || ''); if (!id || seen.has(id)) continue; seen.add(id);
      const phone = String(a.phone || '').trim();
      if (phone && !M.e164(phone)) return res.status(400).json({ success: false, error: `"${phone}" is not a valid mobile number` });
      approvers.push({ user_id: id, phone });
    }
    let visitor_numbers = (await getConfig()).visitor_numbers;
    if (Array.isArray(p.visitor_numbers)) {
      const hosts = new Set(); visitor_numbers = [];
      for (const a of p.visitor_numbers) {
        const id = String(a?.user_id || ''); if (!id || hosts.has(id)) continue; hosts.add(id);
        const phone = String(a.phone || '').trim();
        if (!M.e164(phone)) return res.status(400).json({ success: false, error: phone ? `"${phone}" is not a valid mobile number` : 'Enter the visitor request number for every employee on the list, or remove them' });
        visitor_numbers.push({ user_id: id, phone });
      }
    }
    return res.json({ success: true, config: await saveConfig({ enabled: p.enabled, visitors: p.visitors, approvers, visitor_numbers }, u?.full_name || '') });
  }
  if (name === 'mt_status') {
    let connection = { ok: false, error: 'Not set up: add MAXTICK_URL and MAXTICK_API_KEY in Railway.' };
    if (isConfigured()) { try { const me = await callMaxtick('/me', null, 'GET'); connection = { ok: true, account: me?.account?.name || '', scopes: me?.key?.scopes || [] }; } catch (e) { connection = { ok: false, error: e.message }; } }
    const recent = (await all("SELECT id, data FROM entities WHERE type IN ('MaxtickGatePass','MaxtickVisitor') ORDER BY created_at DESC LIMIT 30")).map((r) => { const l = parse(r.data); return { kind: l.kind === 'visitor' ? 'Visitor' : 'Gate pass', pass_no: l.pass_no, employee: l.employee_name, manager: l.manager_name, to: l.to, state: l.state, mode: l.mode || '', decision: l.decision || '', error: l.error || '', sent_at: l.sent_at || '', decided_at: l.decided_at || '' }; });
    return res.json({ success: true, configured: isConfigured(), webhook_secret_set: !!c.secret, template: c.template, visitor_template: c.visitorTemplate, webhook_url: `${c.appUrl}/api/maxtick/webhook`, connection, recent });
  }
  if (name === 'mt_resend') {
    const log = p.kind === 'visitor' ? await requestVisitorApprovalViaMaxtick(String(p.pass_id || ''), { force: true }) : await requestApprovalViaMaxtick(String(p.pass_id || ''), { force: true });
    return res.json(log ? { success: log.state === 'sent', state: log.state, error: log.error || '' } : { success: false, error: 'This pass does not go through MAXTICK (the manager is not in the Management department, or it is no longer pending).' });
  }
  return res.status(400).json({ success: false, error: 'Unknown function' });
}
