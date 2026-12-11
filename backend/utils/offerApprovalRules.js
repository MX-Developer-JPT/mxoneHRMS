// Offer letter approval (pure): what an approval covers, and whether an offer may be sent. Approval is optional, but once
// it has been asked for, the offer waits for it, and an approval covers only the terms the approver was shown.
import { createHash } from 'crypto';
import { offerType } from './offerRules.js';

export const LINK_DAYS = 30;
export const MAX_APPROVAL_CC = 10;
export const DECISIONS = { approve: 'approved', reject: 'rejected' };
// requests that count; 'replaced' (asked again), 'cancelled' (withdrawn by HR) and 'failed' (email not sent) do not
export const LIVE = ['pending', 'approved', 'rejected'];

const text = (v) => String(v ?? '').replace(/\r\n/g, '\n').trim();
const TEXT = ['full_name', 'department', 'designation', 'location', 'reporting_manager_id', 'joining_date', 'working_schedule', 'benefits', 'variable_pay', 'other_terms', 'special_clauses', 'notes', 'signatory_id', 'current_address'];

/** The terms of an offer as one hash. The issue date and the recipient address are not terms. */
export function offerFingerprint(input = {}, salary = {}) {
  const terms = {
    ...Object.fromEntries(TEXT.map((k) => [k, text(input[k])])),
    email: text(input.email).toLowerCase(), employment_type: offerType(input.employment_type),
    probation_months: Number(input.probation_months ?? 6), notice_period_days: Number(input.notice_period_days ?? 30), offer_valid_days: Number(input.offer_valid_days ?? 7),
    annual_ctc: Number(input.annual_ctc) || 0, salary: salary.rows || {}, monthly: [salary.gross_monthly, salary.net_monthly, salary.monthly_ctc].map((v) => Number(v) || 0),
    attachments: (input.attachments || []).map((a) => a.url).sort(),
    // only when set, so that offers approved before these fields existed keep their fingerprint
    ...(input.salutation ? { salutation: input.salutation } : {}), ...(input.is_remote ? { is_remote: true } : {}),
    ...(input.letter_kind !== 'internship' && text(input.offer_note) ? { offer_note: text(input.offer_note) } : {}),
    ...(input.letter_kind === 'internship' ? { internship: [text(input.internship_end_date), Number(input.stipend_monthly) || 0, text(input.internship_benefit)] } : {}),
  };
  return createHash('sha256').update(JSON.stringify(terms)).digest('hex');
}

// an internship offer letter is approved as its wording: the same words give the same fingerprint however the HTML is laid out
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
export const letterWords = (html) => String(html || '').replace(/<[^>]*>/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&([a-z]+);/gi, (m, k) => ENTITIES[k.toLowerCase()] ?? m).replace(/\s+/g, '');
export const letterFingerprint = (html) => createHash('sha256').update(letterWords(html)).digest('hex');

/** The request that decides: the newest one that still counts. */
export const currentApproval = (list = []) => [...list].filter((a) => LIVE.includes(a.status)).sort((a, b) => String(b.requested_at).localeCompare(String(a.requested_at)))[0] || null;

/** Why the offer may not be sent ('' when it may). */
export function sendBlock(list, fingerprint) {
  const a = currentApproval(list);
  if (!a) return '';
  if (a.status === 'pending') return `This offer is waiting for approval from ${a.approver_name}. It can be sent once it is approved.`;
  if (a.status === 'rejected') return `${a.approver_name} rejected this offer${a.remarks ? `: “${a.remarks}”` : ''}. Make the changes and request approval again.`;
  if (a.fingerprint !== fingerprint) return `The offer was changed after ${a.approver_name} approved it. Request approval again for the new terms.`;
  return '';
}

/**
 * The employees copied on an approval request: from the picked ids, each once, leaving out the approver (who has the
 * request itself), the candidate and anyone without a mailbox. `people` are those who may be picked.
 */
export function approvalCc(ids, people = [], { approver = {}, candidate_emails = [] } = {}) {
  const not = new Set([approver.email, ...candidate_emails].map((e) => String(e || '').trim().toLowerCase()).filter(Boolean));
  const out = [];
  for (const id of [...new Set(Array.isArray(ids) ? ids : [])]) {
    const p = people.find((x) => x.id === id);
    const email = String(p?.email || '').toLowerCase();
    if (!p || p.id === approver.id || !email || not.has(email)) continue;
    not.add(email); out.push({ id: p.id, name: p.name, email });
  }
  return out;
}

export const linkExpired = (a, now = Date.now()) => now - Date.parse(a.requested_at) > LINK_DAYS * 86400000;

/** Who may be asked: another person with a working mailbox that is not the requester's or the candidate's. */
export function approverProblem(approver, { requester_id = '', requester_email = '', candidate_emails = [] } = {}) {
  if (!approver) return 'Choose an active employee as the approver.';
  if (approver.id === requester_id) return 'You cannot approve your own request. Choose another employee.';
  if (!approver.email) return `${approver.name} has no email address, so the approval cannot be requested from them.`;
  const email = approver.email.toLowerCase();
  if (requester_email && email === requester_email.toLowerCase()) return 'The approver’s email address is your own. Choose another employee.';
  if (candidate_emails.some((e) => String(e || '').trim().toLowerCase() === email)) return 'The candidate cannot approve their own offer.';
  return '';
}
