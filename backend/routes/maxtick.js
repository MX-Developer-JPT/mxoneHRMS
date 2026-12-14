// MAXTICK link (gate pass approval only). MAXTICK is the company's WhatsApp CRM; Maxvolt One uses it for ONE thing: a gate
// pass from an employee who reports directly to someone in the Management department is sent to that manager on WhatsApp,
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

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };
const cfg = () => ({
  url: String(process.env.MAXTICK_URL || '').trim().replace(/\/+$/, ''), key: String(process.env.MAXTICK_API_KEY || '').trim(),
  secret: String(process.env.MAXTICK_WEBHOOK_SECRET || '').trim(), template: String(process.env.MAXTICK_GATEPASS_TEMPLATE || 'mv_gate_pass_approval').trim(),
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
    if (!M.isManagementDepartment(manager.department)) return null;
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
  const open = (await all("SELECT id, data FROM entities WHERE type='MaxtickGatePass' AND status='sent' ORDER BY created_at DESC"))
    .map((r) => ({ ...parse(r.data), id: r.id })).filter((l) => M.samePhone(l.to, from));
  if (!open.length) return { ignored: 'no request waits for this number' };
  const log = M.matchRequest(reply, open);
  if (!log) {
    await sayBack(from, `You have ${open.length} gate pass requests waiting. Please tap Approve or Reject on the request you mean, or reply "Approve ${open[0].pass_no}" / "Reject ${open[0].pass_no}".`);
    return { ignored: 'ambiguous' };
  }
  const manager = await directoryOf(log.manager_user_id);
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
  const u = await one('SELECT role, custom_role FROM users WHERE id=$1', [cu.id]);
  if (![u?.role, u?.custom_role].some((r) => ['hr', 'admin'].includes(r))) return res.status(403).json({ success: false, error: 'HR or admin only' });
  const c = cfg();
  if (name === 'mt_status') {
    let connection = { ok: false, error: 'Not set up: add MAXTICK_URL and MAXTICK_API_KEY in Railway.' };
    if (isConfigured()) { try { const me = await callMaxtick('/me', null, 'GET'); connection = { ok: true, account: me?.account?.name || '', scopes: me?.key?.scopes || [] }; } catch (e) { connection = { ok: false, error: e.message }; } }
    const recent = (await all("SELECT id, data FROM entities WHERE type='MaxtickGatePass' ORDER BY created_at DESC LIMIT 30")).map((r) => { const l = parse(r.data); return { pass_no: l.pass_no, employee: l.employee_name, manager: l.manager_name, to: l.to, state: l.state, mode: l.mode || '', decision: l.decision || '', error: l.error || '', sent_at: l.sent_at || '', decided_at: l.decided_at || '' }; });
    return res.json({ success: true, configured: isConfigured(), webhook_secret_set: !!c.secret, template: c.template, webhook_url: `${c.appUrl}/api/maxtick/webhook`, connection, recent });
  }
  if (name === 'mt_resend') {
    const log = await requestApprovalViaMaxtick(String(p.pass_id || ''), { force: true });
    return res.json(log ? { success: log.state === 'sent', state: log.state, error: log.error || '' } : { success: false, error: 'This pass does not go through MAXTICK (the manager is not in the Management department, or it is no longer pending).' });
  }
  return res.status(400).json({ success: false, error: 'Unknown function' });
}
