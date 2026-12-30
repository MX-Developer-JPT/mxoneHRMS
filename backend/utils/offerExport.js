// The offer letter register as a formatted Excel workbook. No database access: the caller passes plain records, so the
// contents of every sheet can be tested.
//   Summary · Offer Register (one row per letter version) · Approvals · Activity Trail (every action, when, by whom)
import { addSheet, dateCell, stampCell } from './assetExport.js';
import { NAVY, BLUE, LIGHT, font, fill, border } from './xlsxSheet.js';

const str = (v) => String(v ?? '').trim();
const title = (v) => { const s = str(v).replace(/_/g, ' '); return s ? s[0].toUpperCase() + s.slice(1) : ''; };
const num = (v) => (str(v) !== '' && Number.isFinite(Number(v)) && Number(v) !== 0 ? Number(v) : null);
const SOURCE = { direct: 'Direct', mrf: 'MRF', recruitment: 'Recruitment' };
const DISPATCH = { sent: 'Sent', failed: 'Failed', generated: 'Generated, not sent', for_approval: 'Sent for approval' };
const APPROVAL = { pending: 'Waiting for answer', approved: 'Approved', rejected: 'Rejected', cancelled: 'Withdrawn', expired: 'Expired' };
const AUDIT = {
  direct_created: 'Direct offer record created', edited: 'Offer details edited', approval_cancelled: 'Approval request withdrawn', declined: 'Offer marked declined', link_resent: 'Acceptance link resent',
  onboarding_started: 'Onboarding started', onboarding_cancelled: 'Onboarding cancelled', joined: 'Joined (employee profile created)', employee_linked: 'Linked to an existing employee',
};
const STATUS_FILL = { sent: 'FFDCFCE7', failed: 'FFFEE2E2', generated: 'FFE5E7EB', for_approval: 'FFFEF3C7' };

export function offerEvents({ rows = [], approvals = [], audit = [], candidates = [] }) {
  const cand = new Map(candidates.map((c) => [c.id, c]));
  const nameOf = (id, fallback = '') => cand.get(id)?.full_name || fallback;
  const out = [];
  const add = (at, candidate_id, candidate_name, action, by, detail = '') => { if (at) out.push({ at: stampCell(at), raw: str(at), candidate: candidate_name || nameOf(candidate_id), action, by: by || '', detail }); };
  for (const r of rows) {
    const what = r.status === 'sent' ? `Letter sent${r.recipient_email ? ` to ${r.recipient_email}` : ''}` : r.status === 'failed' ? 'Sending the letter failed' : r.status === 'for_approval' ? `Letter sent for approval${r.recipient_email ? ` to ${r.recipient_email}` : ''}` : 'Letter generated (not sent)';
    add(r.created_at, r.candidate_id, r.candidate_name, `${what} – version ${r.version || 1}`, r.by_name, [r.offer_ref, r.error, r.override_reason ? `Override: ${r.override_reason}` : ''].filter(Boolean).join(' · '));
  }
  for (const a of approvals) {
    const nm = a.summary?.candidate_name || nameOf(a.candidate_id);
    add(a.requested_at, a.candidate_id, nm, `Approval requested from ${a.approver_name || ''}`, a.requested_by_name, a.note || '');
    if (['approved', 'rejected'].includes(a.status)) add(a.decided_at, a.candidate_id, nm, `Approval ${a.status}`, a.approver_name, a.remarks || '');
  }
  for (const e of audit) {
    if (/^approval_(approved|rejected)$/.test(e.action)) continue;      // already shown from the approval itself
    const detail = [e.reason, e.remarks, Array.isArray(e.fields) && e.fields.length ? `Changed: ${e.fields.join(', ')}` : '', e.employee_code ? `Employee ${e.employee_code}` : ''].filter(Boolean).join(' · ');
    add(e.at, e.candidate_id, nameOf(e.candidate_id, e.name), AUDIT[e.action] || title(e.action), e.by_name || (e.by ? '' : 'System'), detail);
  }
  for (const c of candidates) if (c.offer_accepted_at) add(c.offer_accepted_at, c.id, c.full_name, 'Offer accepted by the candidate', c.offer_accepted_name || c.full_name, 'Background verification consent signed');
  return out.sort((a, b) => a.raw.localeCompare(b.raw));
}

export function buildOfferWorkbook(ExcelJS, input) {
  const { rows = [], approvals = [], audit = [], candidates = [], generatedBy = '', scope = 'All offer letters', generatedAt = new Date().toISOString() } = input;
  const cand = new Map(candidates.map((c) => [c.id, c]));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Maxvolt One HRMS'; wb.created = new Date();
  const approvalFor = (r) => approvals.filter((a) => a.candidate_id === r.candidate_id && str(a.requested_at) <= str(r.created_at)).sort((a, b) => str(b.requested_at).localeCompare(str(a.requested_at)))[0]
    || approvals.find((a) => a.dispatch_id === r.id);
  const sorted = [...rows].sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)));

  const reg = sorted.map((r, i) => {
    const t = r.terms || {}, s = t.salary || {}, c = cand.get(r.candidate_id) || {}, a = approvalFor(r) || {};
    const intern = t.letter_kind === 'internship';
    return {
      sr: i + 1, status_key: r.status, issue: dateCell(r.issue_date), ref: r.offer_ref || '', version: r.version || 1, kind: intern ? 'Internship offer' : 'Offer letter', source: SOURCE[r.source] || title(r.source),
      req: r.requisition_no || '', name: r.candidate_name || c.full_name || '', email: c.email || r.candidate_email || '', phone: c.phone || '',
      designation: r.designation || '', department: r.department || '', location: t.location || '', employment: title(t.employment_type), reporting: t.reporting_to || '',
      joining: dateCell(t.joining_date || r.joining_date), end: dateCell(t.internship_end_date), probation: intern ? null : num(t.probation_months), notice: intern ? null : num(t.notice_period_days),
      ctc: intern ? null : num(r.annual_ctc), gross: intern ? null : num(r.monthly_gross || s.gross_monthly), net: intern ? null : num(s.net_monthly), stipend: intern ? num(t.stipend_monthly) : null,
      note: t.offer_note || '', dispatch: DISPATCH[r.status] || title(r.status), to: r.recipient_email || '', cc: (r.cc || []).join(', '), files: (r.attachments || []).join(', '), error: r.error || '', override: r.override_reason || '',
      by: r.by_name || '', at: stampCell(r.created_at),
      ap_status: a.status ? APPROVAL[a.status] || title(a.status) : '', ap_by: a.approver_name || '', ap_asked_by: a.requested_by_name || '', ap_asked: stampCell(a.requested_at), ap_decided: stampCell(a.decided_at), ap_remarks: a.remarks || '',
      accepted_at: stampCell(c.offer_accepted_at), accepted_name: c.offer_accepted_name || '', cand_status: title(c.status), emp_code: c.employee_user_id ? c.employee_code || '' : '', file: r.filename || '',
    };
  });
  const C = (header, key, width, extra = {}) => ({ header, key, width, ...extra });
  const stamp = (h, k) => C(h, k, 18, { type: 'stamp' });
  const when = stampCell(generatedAt);
  const note = `Generated ${when.toISOString().slice(0, 16).replace('T', ' ')} IST by ${generatedBy || 'HR'} · ${scope} · times are India time`;

  // ── Summary
  const ws = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  ws.getColumn(1).width = 34; ws.getColumn(2).width = 18; ws.getColumn(3).width = 18;
  ws.getCell(1, 1).value = 'Offer Letter Register – Maxvolt Energy Industries Limited';
  Object.assign(ws.getCell(1, 1), { font: font(true, 'FFFFFFFF', 15) });
  for (let c = 1; c <= 3; c++) ws.getCell(1, c).fill = fill(NAVY);
  ws.getRow(1).height = 28;
  ws.getCell(2, 1).value = note; ws.getCell(2, 1).font = font(false, 'FF374151', 9);
  let r = 4;
  const block = (head, items) => {
    ws.getCell(r, 1).value = head; ws.getCell(r, 2).value = 'Letters'; ws.getCell(r, 3).value = 'Unique candidates';
    for (let c = 1; c <= 3; c++) Object.assign(ws.getCell(r, c), { font: font(true, 'FFFFFFFF'), fill: fill(BLUE), border: border(), alignment: { horizontal: c > 1 ? 'center' : 'left' } });
    r++;
    for (const [label, list] of items) {
      ws.getCell(r, 1).value = label; ws.getCell(r, 2).value = list.length; ws.getCell(r, 3).value = new Set(list.map((x) => x.candidate_id)).size;
      for (let c = 1; c <= 3; c++) Object.assign(ws.getCell(r, c), { font: font(false), border: border(), alignment: { horizontal: c > 1 ? 'center' : 'left' } });
      r++;
    }
    r++;
  };
  block('Overall', [['All letters', rows]]);
  block('By dispatch status', Object.entries(DISPATCH).map(([k, l]) => [l, rows.filter((x) => x.status === k)]));
  block('By source', Object.entries(SOURCE).map(([k, l]) => [l, rows.filter((x) => x.source === k)]));
  block('By kind', [['Offer letters', rows.filter((x) => x.terms?.letter_kind !== 'internship')], ['Internship offers', rows.filter((x) => x.terms?.letter_kind === 'internship')]]);
  const sent = rows.filter((x) => x.status === 'sent' && x.terms?.letter_kind !== 'internship');
  block('Approvals', Object.entries(APPROVAL).map(([k, l]) => [l, approvals.filter((a) => a.status === k)]));
  const ctcs = sent.map((x) => Number(x.annual_ctc) || 0).filter(Boolean);
  ws.getCell(r, 1).value = 'Annual CTC of sent offer letters'; Object.assign(ws.getCell(r, 1), { font: font(true, NAVY, 11) }); r++;
  for (const [l, v] of [['Total', ctcs.reduce((a, b) => a + b, 0)], ['Average', ctcs.length ? Math.round(ctcs.reduce((a, b) => a + b, 0) / ctcs.length) : 0], ['Highest', Math.max(0, ...ctcs)]]) {
    ws.getCell(r, 1).value = l; ws.getCell(r, 2).value = v; ws.getCell(r, 2).numFmt = '₹#,##0';
    for (let c = 1; c <= 2; c++) Object.assign(ws.getCell(r, c), { font: font(false), border: border() }); r++;
  }
  r++;
  ws.getCell(r, 1).value = 'Sheets: Offer Register – one row per letter version · Approvals – each approval request and answer · Activity Trail – every action with date, time and person.';
  ws.getCell(r, 1).font = font(false, 'FF6B7280', 9);

  // ── Register
  addSheet(wb, 'Offer Register', 'Offer Letter Register', note, [
    C('#', 'sr', 6), C('Issue date', 'issue', 13, { type: 'date' }), C('Offer ref', 'ref', 24), C('Version', 'version', 9), C('Kind', 'kind', 16), C('Source', 'source', 13), C('Requisition', 'req', 16),
    C('Candidate', 'name', 26), C('Candidate email', 'email', 30), C('Phone', 'phone', 14), C('Designation', 'designation', 28), C('Department', 'department', 22), C('Location', 'location', 24),
    C('Employment type', 'employment', 16), C('Reporting to', 'reporting', 22), C('Joining / start date', 'joining', 14, { type: 'date' }), C('Internship end', 'end', 14, { type: 'date' }),
    C('Probation (months)', 'probation', 11), C('Notice (days)', 'notice', 10), C('Annual CTC', 'ctc', 15, { type: 'money' }), C('Monthly gross', 'gross', 14, { type: 'money' }), C('Monthly net', 'net', 14, { type: 'money' }), C('Monthly stipend', 'stipend', 14, { type: 'money' }),
    C('Note on the letter', 'note', 40, { wrap: true }), C('Dispatch status', 'dispatch', 18, { status: true }), C('Sent to', 'to', 30), C('CC', 'cc', 34, { wrap: true }), C('Attachments', 'files', 28, { wrap: true }), C('Error', 'error', 30, { wrap: true }), C('Override reason', 'override', 30, { wrap: true }),
    C('Created by', 'by', 22), stamp('Created / sent at', 'at'),
    C('Approval', 'ap_status', 18), C('Approver', 'ap_by', 22), C('Approval asked by', 'ap_asked_by', 22), stamp('Approval asked at', 'ap_asked'), stamp('Approval answered at', 'ap_decided'), C('Approval remarks', 'ap_remarks', 32, { wrap: true }),
    stamp('Accepted by candidate at', 'accepted_at'), C('Accepted as (name)', 'accepted_name', 22), C('Candidate status', 'cand_status', 18), C('Employee code', 'emp_code', 14), C('File', 'file', 30),
  ], reg, { freeze: 8 });
  const regWs = wb.getWorksheet('Offer Register');
  const col = 25; // Dispatch status
  reg.forEach((x, i) => { if (STATUS_FILL[x.status_key]) regWs.getCell(5 + i, col).fill = fill(STATUS_FILL[x.status_key]); });

  // ── Approvals
  const apRows = [...approvals].sort((a, b) => str(b.requested_at).localeCompare(str(a.requested_at))).map((a, i) => ({
    sr: i + 1, name: a.summary?.candidate_name || cand.get(a.candidate_id)?.full_name || '', kind: a.kind === 'internship' || a.summary?.letter_kind === 'internship' ? 'Internship offer' : 'Offer letter',
    designation: a.summary?.designation || '', department: a.summary?.department || '', ctc: num(a.summary?.annual_ctc), stipend: num(a.summary?.stipend), joining: dateCell(a.summary?.joining_date),
    by: a.requested_by_name || '', asked: stampCell(a.requested_at), note: a.note || '', approver: a.approver_name || '', status: APPROVAL[a.status] || title(a.status), decided: stampCell(a.decided_at), remarks: a.remarks || '',
    hours: a.decided_at && a.requested_at ? Math.round((Date.parse(a.decided_at) - Date.parse(a.requested_at)) / 36000) / 100 : null,
  }));
  addSheet(wb, 'Approvals', 'Offer Letter Approvals', note, [
    C('#', 'sr', 6), C('Candidate', 'name', 26), C('Kind', 'kind', 16), C('Designation', 'designation', 28), C('Department', 'department', 22), C('Annual CTC', 'ctc', 15, { type: 'money' }), C('Monthly stipend', 'stipend', 14, { type: 'money' }),
    C('Joining / start', 'joining', 14, { type: 'date' }), C('Requested by', 'by', 22), stamp('Requested at', 'asked'), C('Request note', 'note', 30, { wrap: true }), C('Approver', 'approver', 22), C('Decision', 'status', 18),
    stamp('Answered at', 'decided'), C('Time taken (hours)', 'hours', 12), C('Approver remarks', 'remarks', 36, { wrap: true }),
  ], apRows, { freeze: 2 });

  // ── Activity trail
  const ev = offerEvents({ rows, approvals, audit, candidates }).sort((a, b) => b.raw.localeCompare(a.raw)).map((e, i) => ({ ...e, sr: i + 1 }));
  addSheet(wb, 'Activity Trail', 'Activity Trail – every action, when and by whom', note, [
    C('#', 'sr', 7), stamp('Date and time (IST)', 'at'), C('Candidate', 'candidate', 26), C('Action', 'action', 48, { wrap: true }), C('Done by', 'by', 26), C('Details', 'detail', 60, { wrap: true }),
  ], ev, { freeze: 2 });
  return wb;
}
