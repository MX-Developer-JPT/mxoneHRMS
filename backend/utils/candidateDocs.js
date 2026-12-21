// The documents a candidate sends before the offer (pure). Every item takes several files — a PDF per month, the two
// sides of the Aadhaar card — stored as documents.<key>.files. Older records hold one Aadhaar file as file_url.
// `optional` items are sent only if the candidate has them; one that was sent must still be verified.
const ID = [
  { key: 'aadhaar_card', label: 'Aadhaar Card', hint: 'Front and back: two photos, or one PDF with both sides' },
  { key: 'pan_card', label: 'PAN Card', hint: 'A clear photo of the PAN card' },
];
// Education is collected for every candidate, whatever the kind of offer.
const EDUCATION = [
  { key: 'class_10', label: 'Class 10th Marksheet / Certificate', hint: 'A clear scan or photo of the marksheet' },
  { key: 'class_12', label: 'Class 12th Marksheet / Certificate', hint: 'A clear scan or photo of the marksheet' },
  { key: 'degree_diploma', label: 'Degree / Diploma (highest qualification)', hint: 'The degree or diploma certificate, or the latest semester marksheets if you have not graduated yet' },
  { key: 'other_education', label: 'Other Education Certificates', hint: 'Optional: ITI, post-graduation or any other qualification', optional: true },
];
const EMPLOYMENT = [
  { key: 'salary_slips', label: "Last 3 Months' Salary Slips", hint: 'For example 3 PDFs, one for each month' },
  { key: 'bank_statements', label: "Last 6 Months' Bank Statements", hint: 'One file for all months, or a separate file for each month' },
  { key: 'previous_offer_letter', label: 'Previous Offer Letter', hint: 'Optional: only if you have one', optional: true },
  { key: 'previous_appraisal_letter', label: 'Previous Appraisal Letter', hint: 'Optional: only if you have one', optional: true },
];
const INTERN_EXTRA = [
  { key: 'college_proof', label: 'College ID Card / Bonafide Letter', hint: 'Optional: your college ID card or a bonafide letter from the college', optional: true },
];
/**
 * What each kind of candidate sends. 'regular' (offer letter): identity, education and employment papers.
 * 'intern' (internship offer): identity and education only: no salary slips, bank statements or previous-employer letters.
 * 'legacy' is the list requests were sent with before education was collected; it stays only for records that already have it.
 */
export const DOC_KINDS = {
  regular: [...ID, ...EDUCATION, ...EMPLOYMENT],
  intern: [...ID, ...EDUCATION, ...INTERN_EXTRA],
  legacy: [...ID, ...EMPLOYMENT],
};
/** 'intern' for an internship offer letter, else 'regular'. */
export const docKindFor = (letterKind) => (letterKind === 'internship' || letterKind === 'intern' ? 'intern' : 'regular');
const kindOf = (kind) => (DOC_KINDS[kind] ? kind : 'legacy');
export const docTypesFor = (kind) => DOC_KINDS[kindOf(kind)];
/** Every item any kind can hold (to find a label or validate a key). */
export const CANDIDATE_DOC_TYPES = [...new Map(Object.values(DOC_KINDS).flat().map((t) => [t.key, t])).values()];
export const MAX_FILES = 20;

export const blankCandidateDocs = (kind) => Object.fromEntries(docTypesFor(kind).map((t) => [t.key, { status: 'pending', files: [] }]));

// only uploaded files or web addresses: the link is opened by HR
const safeUrl = (u) => typeof u === 'string' && /^(https?:\/\/|\/api\/upload\/file\/)/i.test(u);
/** The files of one item, in either stored shape. */
export function filesOf(d) {
  const list = Array.isArray(d?.files) && d.files.length ? d.files : d?.file_url ? [{ file_url: d.file_url, filename: d.filename }] : [];
  return list.filter((f) => safeUrl(f?.file_url)).map((f) => ({ file_url: f.file_url, filename: String(f.filename || '').slice(0, 160) }));
}

// 'verified' only once every required item is verified, and every optional item that was sent
export function deriveDocCollectionStatus(documents, kind) {
  const statuses = docTypesFor(kind)
    .filter((t) => !t.optional || (documents?.[t.key]?.status || 'pending') !== 'pending')
    .map((t) => documents?.[t.key]?.status || 'pending');
  if (statuses.every((s) => s === 'verified')) return 'verified';
  if (statuses.some((s) => s === 'rejected')) return 'rejected';
  if (statuses.every((s) => s === 'pending')) return 'pending';
  return 'partially_submitted';
}

/**
 * Adds what the candidate just sent to what is on file. New files are added to the ones sent before; after a rejection
 * they replace them. A verified item is not changed. Returns { documents, added: [{ key, label, files }], error }.
 */
export function mergeSubmission(current, incoming, now, kind) {
  const documents = { ...blankCandidateDocs(kind), ...(current || {}) };
  const added = [];
  for (const t of docTypesFor(kind)) {
    const before = documents[t.key] || {};
    const sent = filesOf(incoming?.[t.key]);
    if (!sent.length || before.status === 'verified') continue;
    const kept = before.status === 'rejected' ? [] : filesOf(before);
    const fresh = sent.filter((f, i) => !kept.some((k) => k.file_url === f.file_url) && sent.findIndex((x) => x.file_url === f.file_url) === i);
    if (!fresh.length) continue;
    const files = [...kept, ...fresh];
    if (files.length > MAX_FILES) return { error: `At most ${MAX_FILES} files can be sent under "${t.label}".` };
    const { file_url, filename, ...rest } = before;
    documents[t.key] = { ...rest, files, status: 'submitted', submitted_at: now, rejection_reason: null };
    added.push({ key: t.key, label: t.label, files: fresh });
  }
  return { documents, added };
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STATE = { pending: 'Not received', submitted: 'Waiting for review', verified: 'Verified', rejected: 'Rejected' };

/** The mail HR receives for one submission. `c` is the candidate record after it. */
export function submissionMail(c, added, appBase) {
  const cell = (v, extra = '') => `<td style="padding:7px 10px;border:1px solid #e5e7eb;vertical-align:top;${extra}">${v}</td>`;
  const rows = docTypesFor(c.doc_kind).map((t) => {
    const d = c.documents?.[t.key] || {}, now = added.find((a) => a.key === t.key)?.files || [], total = filesOf(d).length;
    return `<tr>${cell(`<b>${esc(t.label)}</b>${t.optional ? ' (optional)' : ''}`)}${cell(now.length ? `${now.length} new: ${now.map((f) => esc(f.filename || 'file')).join(', ')}` : 'Nothing new')}${cell(`${total} file(s) · ${STATE[d.status] || STATE.pending}`)}</tr>`;
  }).join('');
  const other = c.has_other_offer ? `Yes — ${esc(c.other_offer_details?.company_name)}, CTC ₹${esc(c.other_offer_details?.offered_ctc)}${c.other_offer_details?.joining_date ? `, joining ${esc(c.other_offer_details.joining_date)}` : ''}` : 'No';
  const count = added.reduce((n, a) => n + a.files.length, 0);
  return {
    count,
    subject: `Documents submitted: ${c.full_name || 'Candidate'}${count ? ` (${count} file${count === 1 ? '' : 's'})` : ''}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#1a1a1a;font-size:14px">
  <p><b>${esc(c.full_name || 'A candidate')}</b>${c.designation || c.position_applied ? ` (${esc(c.designation || c.position_applied)})` : ''} has submitted pre-offer documents for review.</p>
  <table style="border-collapse:collapse;width:100%;font-size:13px"><tr>${cell('<b>Document</b>', 'background:#f3f4f6')}${cell('<b>This submission</b>', 'background:#f3f4f6')}${cell('<b>On file</b>', 'background:#f3f4f6')}</tr>${rows}</table>
  <p>Expected date of joining: <b>${esc(c.expected_doj || 'Not given')}</b><br>Holding another offer: <b>${other}</b></p>
  <p><a href="${appBase}/OfferLetters" style="display:inline-block;background:#7a5a14;color:#fff;padding:11px 24px;border-radius:8px;text-decoration:none;font-weight:600">Review documents</a></p>
</div>`,
  };
}
