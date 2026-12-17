// Gate pass approval over WhatsApp, through MAXTICK (the company's WhatsApp CRM). Pure rules — no database, no network —
// so what is sent, who may answer and how a reply is read can all be tested.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const OUTING_LABELS = { official_outing: 'Official outing', unofficial_outing: 'Personal outing', half_day: 'Half day', short_break: 'Short break', early_leave: 'Early leave', travelling_to_another_office: 'Travel to another office' };

/** The Management department (the top of the organisation chart), however it is typed. */
export const isManagementDepartment = (dept) => /^management$/i.test(String(dept || '').trim());

/** Digits only; a bare 10-digit Indian number gets the 91 country code. */
export function phoneDigits(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : '';
}
/** E.164 form MAXTICK wants ('+919876543210'), or '' when the number is unusable. */
export const e164 = (raw) => { const d = phoneDigits(raw); return d ? `+${d}` : ''; };
/** Two numbers are the same person's when their last ten digits agree (country code or a leading 0 may differ). */
export const samePhone = (a, b) => { const x = String(a ?? '').replace(/\D/g, '').slice(-10), y = String(b ?? '').replace(/\D/g, '').slice(-10); return x.length === 10 && x === y; };

const clock = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  const h = Number(m[4]);
  return `${Number(m[3])}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]}, ${(h % 12) || 12}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
};

export const buttonIds = (passId) => ({ approve: `gp:approve:${passId}`, reject: `gp:reject:${passId}` });

/** The WhatsApp message sent to the manager: the facts of the request and two buttons. */
export function requestMessage({ pass, employee = {}, passNo = '', link = '' }) {
  const who = `${employee.name || 'An employee'}${employee.code ? ` (${employee.code})` : ''}`;
  const travel = pass.outing_type === 'travelling_to_another_office' && pass.destination_location;
  const lines = [
    `*Gate pass request* ${passNo ? `– ${passNo}` : ''}`.trim(),
    `*${who}*${employee.designation || employee.department ? `, ${[employee.designation, employee.department].filter(Boolean).join(', ')}` : ''}`,
    `Type: ${OUTING_LABELS[pass.outing_type] || String(pass.outing_type || 'Outing').replace(/_/g, ' ')}`,
    pass.current_location ? `${travel ? 'From' : 'Office'}: ${pass.current_location}` : '',
    travel ? `To: ${pass.destination_location}` : '',
    pass.reason ? `Reason: ${String(pass.reason).slice(0, 300)}` : '',
    pass.expected_return_time ? `Expected back: ${clock(pass.expected_return_time)}` : '',
    pass.expected_arrival_time ? `Expected arrival: ${clock(pass.expected_arrival_time)}` : '',
    link ? `Or review it in Maxvolt One: ${link}` : '',
  ].filter(Boolean);
  const body = lines.join('\n').slice(0, 1000);
  const ids = buttonIds(pass.id);
  return { body, buttons: [{ id: ids.approve, title: 'Approve' }, { id: ids.reject, title: 'Reject' }] };
}

/** Template fallback (outside WhatsApp's 24-hour window): the same facts as {{1}}..{{4}}. */
export function templateParams({ pass, employee = {}, passNo = '' }) {
  const travel = pass.outing_type === 'travelling_to_another_office' && pass.destination_location;
  const what = `${OUTING_LABELS[pass.outing_type] || 'Outing'}${travel ? `: ${pass.current_location} to ${pass.destination_location}` : pass.current_location ? ` at ${pass.current_location}` : ''}`;
  const clean = (s) => String(s || '-').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 200) || '-';
  return [clean(`${employee.name || 'An employee'}${employee.code ? ` (${employee.code})` : ''}`), clean(what), clean(pass.reason), clean(passNo)];
}

/**
 * What a reply from the manager means. `id` is the tapped button (ours carry the pass id; a template's quick-reply carries
 * only its label), `text` is typed text. Returns { decision, passId, passNo } or null when it is not an answer.
 */
export function readReply({ id = '', text = '' } = {}) {
  const idm = /^(gp|vp):(approve|reject):([0-9a-f-]{8,})$/i.exec(String(id || '').trim());
  if (idm) return { decision: idm[2].toLowerCase() === 'approve' ? 'approved' : 'rejected', passId: idm[3], passNo: '', kind: idm[1].toLowerCase() === 'vp' ? 'visitor' : 'gatepass' };
  const t = String(text || id || '').trim().toLowerCase().replace(/[.!]+$/, '');
  const m = /^(approve|approved|yes|ok|reject|rejected|decline|no)(?:\s+((?:gp|vm)-[0-9a-z-]+))?$/.exec(t);
  if (!m) return null;
  return { decision: /^(approve|approved|yes|ok)$/.test(m[1]) ? 'approved' : 'rejected', passId: '', passNo: (m[2] || '').toUpperCase() };
}

/** MAXTICK signs every delivery: header `t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`. */
export function verifySignature(header, rawBody, secret, nowSeconds = Math.floor(Date.now() / 1000), tolerance = 300) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(String(header).split(',').map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()]; }));
  const t = Number(parts.t), v1 = String(parts.v1 || '').toLowerCase();
  if (!Number.isFinite(t) || !/^[0-9a-f]{64}$/.test(v1) || Math.abs(nowSeconds - t) > tolerance) return false;
  const want = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  return timingSafeEqual(want, Buffer.from(v1, 'hex'));
}
export const sign = (rawBody, secret, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')}`;

/** Which pending request does a reply answer? `open` = this manager's requests still waiting, newest first. */
export function matchRequest(reply, open, replyTo = '') {
  // a button on a template carries no pass id, but WhatsApp says which message it was tapped on
  const byMessage = replyTo ? open.find((x) => x.whatsapp_message_id && x.whatsapp_message_id === replyTo) : null;
  if (!reply.passId && !reply.passNo && byMessage) return byMessage;
  if (reply.passId) return open.find((x) => x.pass_id === reply.passId) || null;
  if (reply.passNo) return open.find((x) => String(x.pass_no || '').toUpperCase() === reply.passNo) || null;
  return open.length === 1 ? open[0] : null;     // a bare "Approve" is understood only when exactly one request waits
}
