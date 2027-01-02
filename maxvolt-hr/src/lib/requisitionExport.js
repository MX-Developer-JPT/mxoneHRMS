// Rows for the "Download All" Excel of job requisitions. Covers MRF (mrf_version 2) and older requisitions in one sheet.
// Works only on what the signed-in user was sent by the server, so nobody can export more than they can read.

const day = (v) => {
  if (!v) return '';
  const raw = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw.split('-').reverse().join('-');
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10).split('-').reverse().join('-'); // IST
};
const amount = (v) => (Number(v) > 0 ? Number(v) : '');
const list = (v) => (Array.isArray(v) ? v.join(', ') : String(v || ''));
const title = (v) => String(v || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const cell = (v) => (typeof v === 'string' && v.length > 32000 ? `${v.slice(0, 32000)}…` : v); // Excel's per-cell limit

const COLUMNS = [
  // [header, width, value(r, helpers)]
  ['Requisition ID', 38, (r) => r.mrf_no || r.id],
  ['Source', 8, (r) => (r.mrf_version === 2 ? 'MRF' : 'Older')],
  ['Position', 28, (r) => r.position_title || r.designation || ''],
  ['Department', 24, (r) => r.department || ''],
  ['Status', 28, (r, h) => h.statusLabel(r)],
  ['Priority', 10, (r) => title(r.priority)],
  ['Position tier', 18, (r, h) => (r.position_tier === 'other_custom' ? r.position_tier_custom || '' : h.label('position_tier', r.position_tier))],
  ['Requisition type', 20, (r, h) => h.label('requisition_type', r.requisition_type)],
  ['Budget status', 18, (r, h) => h.label('budget_status', r.budget_status)],
  ['Employment type', 16, (r, h) => h.label('employment_type', r.employment_type) || title(r.employment_type)],
  ['Positions', 10, (r) => Number(r.number_of_positions) || 1],
  ['Filled', 8, (r) => Number(r.positions_filled) || 0],
  ['Experience', 14, (r) => r.experience_required || (r.exp_min_years != null && r.exp_min_years !== '' ? `${r.exp_min_years}${r.exp_max_years != null && r.exp_max_years !== '' ? `–${r.exp_max_years}` : '+'} years` : '')],
  ['CTC min (annual)', 16, (r) => amount(r.ctc_min ?? r.salary_range_min)],
  ['CTC max (annual)', 16, (r) => amount(r.ctc_max ?? r.salary_range_max)],
  ['Location', 22, (r) => r.location || r.work_location || r.work_city || ''],
  ['Work arrangement', 16, (r) => title(r.work_arrangement)],
  ['Replacement of', 22, (r) => r.replaced_employee_name || ''],
  ['Raised by', 22, (r, h) => h.name(r.requested_by)],
  ['Raised on', 12, (r) => day(r.created_date || r.created_at)],
  ['Submitted on', 12, (r) => day(r.submitted_at)],
  ['Hiring Manager', 22, (r, h) => h.name(r.hiring_manager_id)],
  ['JD / manager approval', 20, (r) => (r.mrf_version === 2 ? (r.hm_approved_at ? 'Approved' : 'Pending') : title(r.manager_approval_status || 'pending'))],
  ['JD / manager approval on', 14, (r) => day(r.hm_approved_at || r.manager_approved_date)],
  ['HR approval', 14, (r) => (r.mrf_version === 2 ? (r.published_date ? 'Approved' : 'Pending') : title(r.hr_approval_status || 'pending'))],
  ['Published on', 12, (r) => day(r.published_date)],
  ['On job portal', 12, (r) => (r.is_published && r.status === 'published' ? 'Yes' : 'No')],
  ['Target hiring date', 14, (r) => day(r.target_hire_date)],
  ['Closed on', 12, (r) => day(r.closed_at)],
  ['Rejection / cancel reason', 32, (r) => r.rejection_reason || r.cancel_reason || ''],
  ['Required skills', 36, (r) => list(r.required_skills)],
  ['Role note', 50, (r) => r.position_overview || r.job_description || ''],
  ['Job description', 60, (r) => r.ai_job_description || r.approved_jd?.text || ''],
];

export function requisitionSheet(requisitions, { name, statusLabel, masters = {} }) {
  const label = (kind, value) => (value ? (masters[kind] || []).find((m) => m.value === value)?.label || title(value) : '');
  const helpers = { name: (id) => (id ? name(id) : ''), statusLabel, label };
  return {
    headers: COLUMNS.map((c) => c[0]),
    widths: COLUMNS.map((c) => c[1]),
    rows: requisitions.map((r) => COLUMNS.map((c) => cell(c[2](r, helpers)))),
  };
}
