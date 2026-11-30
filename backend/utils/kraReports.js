// The KRA reports, as Excel or PDF. Each row only carries what the person downloading it is allowed to read; confidential
// manager notes never appear in a report.
import { all } from '../db.js';
import { renderPdf } from './pdfRender.js';
import { sheetWithTitle, table } from './xlsxSheet.js';
import { itemsOf } from './kraStore.js';
import * as R from './kraRules.js';

const d = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('-') : '');
const n = (v) => (v === null || v === undefined || v === '' ? '' : Number(v));
const words = (v) => String(v || '').replace(/_/g, ' ');
const who = ['Code', 'Employee', 'Department', 'Designation', 'Location', 'Reporting manager'];
const whoOf = (r) => [r.code, r.name, r.department, r.designation, r.location, r.manager_name];

export const REPORTS = {
  employee_kra: 'Employee-wise KRA Report', department_kra: 'Department-wise KRA Report', manager_completion: 'Reporting Manager-wise KRA Completion', monthly_progress: 'Monthly Progress Report',
  quarterly_review: 'Quarterly Performance Review', half_yearly: 'Half-Yearly Assessment', annual: 'Annual Performance Assessment', self_assessment: 'Employee Self-Assessment',
  manager_assessment: 'Manager Assessment', rating_distribution: 'Performance Rating Distribution', revision_history: 'KRA Revision History', pip: 'Performance Improvement Plan Report',
};

export function filterRows(rows, f = {}) {
  const eq = (key, v) => !f[key] || String(v || '') === String(f[key]);
  const q = String(f.q || '').trim().toLowerCase();
  return rows.filter((r) => eq('department', r.department) && eq('location', r.location) && eq('designation', r.designation) && eq('manager_id', r.manager_id) && eq('stage', r.stage)
    && eq('employee_status', r.employee_status) && eq('category', r.category) && eq('user_id', r.user_id) && (!q || `${r.name} ${r.code}`.toLowerCase().includes(q)));
}

const groupBy = (rows, key) => rows.reduce((m, r) => ((m[r[key] || '—'] ||= []).push(r), m), {});
const avg = (list) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 100) / 100 : '');
const summaryLine = (list) => {
  const has = list.filter((r) => r.kra_count && r.status !== 'draft');
  const scores = list.map((r) => r.final_score).filter((x) => x !== null && x !== undefined);
  return [list.length, has.length, list.length - has.length, list.filter((r) => r.stage === 'pending_ack').length, list.filter((r) => ['active', 'self_open', 'manager_pending', 'moderation', 'completed'].includes(r.stage)).length,
    list.filter((r) => r.stage === 'completed').length, list.length ? Math.round((has.length / list.length) * 100) : 0, avg(scores)];
};
const SUMMARY_HEADS = ['Employees', 'KRAs submitted', 'Pending creation', 'Pending acknowledgement', 'Active or later', 'Completed', 'Allocation %', 'Average final score'];

async function collect(report, cycle, rows, relationOf) {
  const ids = rows.map((r) => r.assignment_id).filter(Boolean);
  const byId = Object.fromEntries(rows.filter((r) => r.assignment_id).map((r) => [r.assignment_id, r]));
  const q = async (sql) => (ids.length ? all(sql, [ids]) : []);
  const periods = Object.fromEntries((cycle.config.periods || []).map((p) => [p.key, p.label]));
  const mgrVisible = (r) => { const rel = relationOf(r); return rel.evaluator || rel.hr || r.stage === 'completed' || (!rel.own && (rel.hod || rel.management || rel.manager) && r.manager_status === 'submitted'); };

  if (report === 'department_kra') return { heads: ['Department', ...SUMMARY_HEADS], rows: Object.entries(groupBy(rows, 'department')).sort().map(([k, l]) => [k, ...summaryLine(l)]) };
  if (report === 'manager_completion') return { heads: ['Reporting manager', ...SUMMARY_HEADS, 'Overdue monthly updates', 'Quarterly reviews done', 'Quarterly reviews due'], rows: Object.entries(groupBy(rows, 'manager_name')).sort().map(([k, l]) => [k, ...summaryLine(l), l.reduce((a, r) => a + r.overdue_updates, 0), l.reduce((a, r) => a + r.quarterly_done, 0), l.reduce((a, r) => a + r.quarterly_due, 0)]) };
  if (report === 'rating_distribution') {
    const cats = [...cycle.config.categories].sort((a, b) => b.min - a.min).map((c) => c.label);
    const done = rows.filter((r) => r.final_score !== null);
    return { heads: ['Department', 'Assessed', ...cats, 'Average score'], rows: [...Object.entries(groupBy(done, 'department')).sort(), ['All departments', done]].map(([k, l]) => [k, l.length, ...cats.map((c) => l.filter((r) => r.category === c).length), avg(l.map((r) => r.final_score))]) };
  }
  if (report === 'employee_kra') {
    const out = [];
    const progress = await q('SELECT * FROM kra_progress WHERE assignment_id = ANY($1) ORDER BY submitted_at');
    for (const r of rows) {
      const items = r.assignment_id ? await itemsOf(r.assignment_id, (await all('SELECT version FROM kra_assignments WHERE id=$1', [r.assignment_id]))[0].version) : [];
      if (!items.length) { out.push([...whoOf(r), r.stage_label, '', 'No KRAs yet', '', '', '', '', '', '', '', '']); continue; }
      for (const i of items) {
        const p = progress.filter((x) => x.assignment_id === r.assignment_id && x.item_key === i.item_key).pop();
        out.push([...whoOf(r), r.stage_label, i.position, i.title, i.kpi, i.target, i.unit, n(i.weightage), d(i.end_date), p?.achievement || '', n(p?.progress_pct), r.final_score ?? '']);
      }
    }
    return { heads: [...who, 'Status', 'No.', 'KRA', 'KPI', 'Target', 'Unit', 'Weightage %', 'Due', 'Latest achievement', 'Progress %', 'Final score'], rows: out };
  }
  if (report === 'monthly_progress') {
    const list = await q('SELECT p.*, i.title, i.target, i.weightage FROM kra_progress p JOIN kra_items i ON i.assignment_id=p.assignment_id AND i.version=p.version AND i.item_key=p.item_key WHERE p.assignment_id = ANY($1) ORDER BY p.period_key');
    return { heads: [...who, 'Month', 'KRA', 'Target', 'Weightage %', 'Achievement', 'Progress %', 'Work done', 'Pending', 'Challenges', 'Submitted', 'Manager feedback'], rows: list.map((p) => [...whoOf(byId[p.assignment_id]), periods[p.period_key] || p.period_key, p.title, p.target, n(p.weightage), p.achievement, n(p.progress_pct), p.work_done, p.pending_work, p.challenges, d(p.submitted_at), p.manager_feedback || '']) };
  }
  if (report === 'quarterly_review' || report === 'half_yearly') {
    const type = report === 'half_yearly' ? 'half_yearly' : 'quarterly';
    const list = (await q("SELECT * FROM kra_reviews WHERE assignment_id = ANY($1) AND status='submitted' ORDER BY period_key")).filter((x) => x.type === type);
    return { heads: [...who, 'Period', 'KRA', 'Target', 'Weightage %', 'Achievement', 'Achievement %', 'Rating', 'Comment', 'Gaps', 'Corrective actions', 'Summary', 'Interim score'], rows: list.flatMap((rv) => rv.items.map((i) => [...whoOf(byId[rv.assignment_id]), periods[rv.period_key] || rv.period_key, i.title, i.target, n(i.weightage), i.achievement, n(i.achievement_pct), n(i.rating), i.comment, rv.gaps, rv.corrective_actions, rv.summary, n(rv.interim_score)])) };
  }
  if (report === 'self_assessment') {
    const list = await q('SELECT * FROM kra_self_assessments WHERE assignment_id = ANY($1) AND submitted_at IS NOT NULL');
    return { heads: [...who, 'KRA', 'Target', 'Actual', '% of target', 'Self rating', 'Accomplishments', 'Challenges', 'Shortfall reason', 'Additional contribution', 'Major achievements', 'Improvement areas', 'Skills acquired', 'Extra responsibilities', 'Training needs', 'Goals next year'], rows: list.flatMap((s) => s.items.map((i) => [...whoOf(byId[s.assignment_id]), i.title, i.target, i.actual || n(i.actual_value), n(i.achievement_pct), n(i.rating), i.accomplishments, i.challenges, i.shortfall_reason, i.additional, s.overall.achievements, s.overall.improvements, s.overall.skills, s.overall.responsibilities, s.overall.training, s.overall.goals])) };
  }
  if (report === 'manager_assessment' || report === 'annual') {
    const list = (await q('SELECT * FROM kra_manager_assessments WHERE assignment_id = ANY($1) AND submitted_at IS NOT NULL')).filter((m) => mgrVisible(byId[m.assignment_id]));
    if (report === 'manager_assessment') return { heads: [...who, 'KRA', 'Target', 'Weightage %', 'Verified achievement', 'Achievement %', 'Rating', 'Remarks', 'Strengths', 'Improvements', 'Development actions', 'Justification', 'Overall remarks'], rows: list.flatMap((m) => m.items.map((i) => [...whoOf(byId[m.assignment_id]), i.title, i.target, n(i.weightage), i.verified || n(i.verified_value), n(i.achievement_pct), n(i.rating), i.remarks, i.strengths, i.improvements, i.development, i.justification, m.overall.summary])) };
    const selfs = Object.fromEntries((await q('SELECT * FROM kra_self_assessments WHERE assignment_id = ANY($1)')).map((s) => [s.assignment_id, s]));
    const scores = Object.fromEntries((await q('SELECT * FROM kra_scores WHERE assignment_id = ANY($1)')).map((s) => [s.assignment_id, s]));
    return { heads: [...who, 'Status', 'KRA', 'Target', 'Weightage %', 'Employee achievement %', 'Self rating', 'Verified achievement %', 'Rating', 'Contribution', 'Manager remarks', 'KRA score', 'Competency score', 'Final score', 'Category'], rows: list.flatMap((m) => m.items.map((i) => {
      const r = byId[m.assignment_id], s = selfs[m.assignment_id]?.items.find((x) => x.item_key === i.item_key), sc = scores[m.assignment_id], c = sc?.breakdown.find((x) => x.item_key === i.item_key);
      return [...whoOf(r), r.stage_label, i.title, i.target, n(i.weightage), n(s?.achievement_pct), n(s?.rating), n(i.achievement_pct), n(i.rating), n(c?.contribution), i.remarks, n(sc?.kra_score), n(sc?.competency_score), sc?.finalized_at ? n(sc.final_score) : 'Not final', sc?.finalized_at ? sc.category : ''];
    })) };
  }
  if (report === 'revision_history') {
    const list = await q('SELECT * FROM kra_revisions WHERE assignment_id = ANY($1) ORDER BY initiated_at');
    const names = Object.fromEntries((await all('SELECT id, full_name FROM users')).map((u) => [u.id, u.full_name]));
    const brief = (items) => items.map((i) => `${i.title} — target ${i.target} ${i.unit || ''} (${i.weightage}%)`).join('\n');
    return { heads: [...who, 'Revision date', 'Version', 'Status', 'Reason', 'Previous', 'Revised', 'Effective from', 'Initiated by', 'Decided by', 'Remarks'], rows: list.map((x) => [...whoOf(byId[x.assignment_id]), d(x.initiated_at), `${x.from_version} → ${x.to_version || '—'}`, words(x.status), x.reason, brief(x.previous), brief(x.proposed), d(x.effective_from), names[x.initiated_by] || '', names[x.decided_by] || '', x.remarks || '']) };
  }
  if (report === 'pip') {
    const list = (await all("SELECT data FROM entities WHERE type='PerformanceImprovementPlan' AND data::jsonb->>'source'='kra'")).map((x) => JSON.parse(x.data))
      .filter((p) => byId[p.kra_assignment_id]).filter((p) => { const rel = relationOf(byId[p.kra_assignment_id]); return rel.hr || rel.evaluator || (rel.own && !['draft', 'pending_hr_review'].includes(p.status)); });
    return { heads: [...who, 'Status', 'KRAs', 'Performance gaps', 'Reason', 'Expected improvement', 'Targets', 'From', 'To', 'Review frequency', 'Manager remarks', 'HR remarks', 'Outcome'], rows: list.map((p) => [...whoOf(byId[p.kra_assignment_id]), words(p.status), p.pip_goals.map((g) => g.goal_description).join('; '), p.performance_gaps, p.reason, p.expected_improvement, p.improvement_targets, d(p.start_date), d(p.end_date), p.review_frequency, p.manager_remarks, p.hr_remarks, p.final_outcome]) };
  }
  return null;
}

export async function buildReport({ report, format, cycle, rows, filters, v, relationOf }) {
  if (!REPORTS[report]) return { error: 'Choose a report.' };
  // organisation summaries are for HR, department heads, managers and management — not a lone employee
  if (['department_kra', 'manager_completion', 'rating_distribution'].includes(report) && !v.isHr && !v.headed.size && !v.team.size && !v.isManagement) return { error: 'This report is available to managers, department heads and HR.' };
  const data = await collect(report, cycle, filterRows(rows, filters), relationOf);
  const title = REPORTS[report];
  const sub = `Maxvolt Energy Industries Limited | ${cycle.name} (${cycle.assessment_year}) | Generated ${d(R.istToday())} by ${v.name} | Confidential`;
  const file = `${title.replace(/[^A-Za-z0-9]+/g, '_')}_${cycle.assessment_year.replace(/[^A-Za-z0-9]+/g, '-')}`;
  if (format === 'pdf') {
    if (data.rows.length > 1500) return { error: 'This is too large for a PDF — narrow the filters or download Excel.' };
    // wide reports print one block per row; short ones print as a table
    const wide = data.heads.length > 11;
    const body = !data.rows.length ? [{ text: 'No records match these filters.', italics: true }] : wide
      ? data.rows.map((r) => ({ table: { widths: [130, '*'], body: data.heads.map((h, i) => [{ text: h, bold: true, color: '#1A3C5E' }, String(r[i] ?? '')]) }, layout: 'lightHorizontalLines', margin: [0, 0, 0, 12], unbreakable: data.heads.length < 24 }))
      : [{ table: { headerRows: 1, widths: data.heads.map(() => '*'), body: [data.heads.map((h) => ({ text: h, bold: true, fillColor: '#EEF2F7' })), ...data.rows.map((r) => r.map((c) => String(c ?? '')))] }, layout: 'lightHorizontalLines' }];
    const pdf = await renderPdf({ pageSize: 'A4', pageOrientation: 'landscape', pageMargins: [24, 28, 24, 30], defaultStyle: { font: 'Roboto', fontSize: 8 }, content: [{ text: title, fontSize: 14, bold: true }, { text: sub, fontSize: 8, color: '#555555', margin: [0, 2, 0, 10] }, ...body], footer: (page, pages) => ({ text: `${page} / ${pages}`, alignment: 'center', fontSize: 7 }) });
    return { title, count: data.rows.length, filename: `${file}.pdf`, base64: pdf.toString('base64'), mime: 'application/pdf' };
  }
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook(); wb.creator = 'Maxvolt One';
  const ws = sheetWithTitle(wb, title, title.toUpperCase(), sub, data.heads.length);
  // values starting like a formula are kept as text
  const safe = data.rows.map((r) => r.map((c) => (typeof c === 'string' && /^[=+\-@]/.test(c) ? `'${c}` : c ?? '')));
  table(ws, data.heads, safe, data.heads.map((h) => (/remarks|comment|work|reason|previous|revised|accomplish|achievements|summary|description/i.test(h) ? 40 : /employee|kra$|kpi|department|manager/i.test(h) ? 24 : 15)));
  const buf = await wb.xlsx.writeBuffer();
  return { title, count: data.rows.length, filename: `${file}.xlsx`, base64: Buffer.from(buf).toString('base64'), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
}
