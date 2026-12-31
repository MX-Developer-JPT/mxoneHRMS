// Admin only: removes every record of a candidate's offer letter, so that it can be made and sent again from scratch.
// By design nothing is kept: no audit entry and no copy of what was removed. The candidate record itself stays.
import { one, all, run } from '../db.js';

const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };

// what an offer writes on the candidate record, besides everything named offer_* or consent_*
const OFFER_FIELDS = ['salary', 'stipend_monthly', 'internship_end_date', 'internship_benefit', 'probation_months', 'joining_date', 'joining_date_changes', 'joining_form_reminders', 'reporting_to', 'reporting_manager_id'];
const AFTER_OFFER = ['offered', 'offer_accepted', 'offer_declined'];
const offerEntry = (t) => AFTER_OFFER.includes(t?.to) || /\boffer\b|joining date/i.test(String(t?.text || ''));

/** The candidate record as it was before any offer. Whoever has already joined stays joined, linked to their profile. */
export function withoutOffer(c) {
  const keep = c.offer_source === 'direct' ? { offer_source: 'direct' } : {};
  const before = (c.timeline || []).find((t) => t.to === 'offered')?.from;
  const next = Object.fromEntries(Object.entries(c).filter(([k]) => !/^(offer|consent)_/.test(k) && !OFFER_FIELDS.includes(k)));
  return {
    ...next, ...keep,
    status: AFTER_OFFER.includes(c.status) ? (before && !AFTER_OFFER.includes(before) ? before : 'selected') : c.status,
    ...(c.timeline ? { timeline: c.timeline.filter((t) => !offerEntry(t)) } : {}),
  };
}

const removeFiles = async (keys) => {
  if (!keys.length) return;
  const { isBucketConfigured, deleteFromBucket } = await import('../utils/bucket.js');
  if (isBucketConfigured()) for (const key of keys) await deleteFromBucket(key);
};
// tables that may not exist on a fresh database
const tidy = (sql, params) => run(sql, params).catch((e) => console.warn('[offer-delete] clean-up skipped:', e.message));

export async function deleteOffer(candidateId) {
  const row = await one("SELECT id, data FROM entities WHERE type='Candidate' AND id=$1", [candidateId]);
  const candidate = row ? parse(row.data) : null;
  const versions = (await all("SELECT data FROM entities WHERE type='OfferLetterDispatch' AND data::jsonb->>'candidate_id'=$1", [candidateId])).map((r) => parse(r.data));
  const keys = versions.map((v) => v.pdf_key).filter(Boolean);
  if (candidate?.consent_signed_at) keys.push((await import('../utils/bucket.js')).buildKey(`candidate-documents/${candidateId}`, '.pdf'));
  await removeFiles(keys);

  await run("DELETE FROM entities WHERE type IN ('OfferLetterDispatch','OfferAudit','OfferApproval','OfferLetter') AND data::jsonb->>'candidate_id'=$1", [candidateId]);
  if (candidate) {
    const next = withoutOffer(candidate);
    await run("UPDATE entities SET status=$1, data=$2, updated_at=NOW()::TEXT WHERE type='Candidate' AND id=$3", [next.status || null, JSON.stringify(next), candidateId]);
  }
  const name = String(candidate?.full_name || versions[0]?.candidate_name || '').trim();
  if (name.length >= 3) {
    const like = `%${name.replace(/[\\%_]/g, '\\$&')}%`;
    await tidy("DELETE FROM notifications WHERE link IN ('/OfferLetters','/LetterGenerator') AND message ILIKE $1 AND (title || ' ' || message) ~* '(offer|joining date)'", [like]);
    await tidy("DELETE FROM hr_mail_digest WHERE subject ILIKE $1 AND subject ILIKE '%offer%'", [like]);
  }
  return { versions: versions.length };
}
