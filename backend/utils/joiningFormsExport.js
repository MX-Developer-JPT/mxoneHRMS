// Excel workbook and PDF of the joining forms. No database access: the caller passes plain form records so every sheet can be tested.
import { addSheet, dateCell, stampCell } from './assetExport.js';
import { sheetWithTitle, table, section, NAVY, font, fill } from './xlsxSheet.js';
import * as J from './joiningForms.js';

const str = (v) => String(v ?? '').trim();
const appBase = () => (process.env.APP_URL || 'https://maxone.maxvoltenergy.com').replace(/\/+$/, '');
const absolute = (u) => (String(u).startsWith('/') ? `${appBase()}${u}` : String(u));
const STATE = { sent: 'Sent — waiting to be filled', submitted: 'Filled and submitted' };
const NOT_SENT = 'Not sent';
const daysTo = (ymd, today) => { const a = Date.parse(`${str(ymd).slice(0, 10)}T00:00:00Z`), b = Date.parse(`${today}T00:00:00Z`); return Number.isFinite(a) ? Math.round((a - b) / 86400000) : null; };

/** One record per candidate: { key, candidate_name, …, enrollment: form|null, prejoining: form|null }. */
export function groupByCandidate(forms = []) {
  const map = new Map();
  for (const f of forms) {
    const key = f.candidate_id || `test:${f.candidate_name}:${f.id}`;
    const g = map.get(key) || { key, candidate_name: f.candidate_name, designation: f.designation, department: f.department, joining_date: f.joining_date, manager: '', test: !!f.test, enrollment: null, prejoining: null };
    g[f.kind] = f;
    if (f.kind === 'prejoining') g.manager = f.recipient_name || f.recipient_email || '';
    if (f.joining_date) g.joining_date = f.joining_date;
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => String(a.joining_date || '9999').localeCompare(String(b.joining_date || '9999')) || a.candidate_name.localeCompare(b.candidate_name));
}

const cellOf = (f, v) => {
  if (v == null || v === '') return null;
  if (f.type === 'file') return v.name || 'File';
  if (f.type === 'files') return v.map((x) => x.name).join(', ');
  if (f.type === 'date') return dateCell(v);
  return String(v);
};

export function buildJoiningWorkbook(ExcelJS, { forms = [], generatedBy = '', generatedAt = new Date().toISOString(), today = new Date().toISOString().slice(0, 10), scope = 'All candidates' }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Maxvolt One'; wb.created = new Date(generatedAt);
  const groups = groupByCandidate(forms);
  const stamp = (f) => (f?.mails?.length ? stampCell(f.mails[f.mails.length - 1].at) : stampCell(f?.created_at));
  const count = (kind, st) => groups.filter((g) => (st === 'none' ? !g[kind] : g[kind]?.status === st)).length;

  // ── Summary ──
  const ws = sheetWithTitle(wb, 'Summary', 'Joining Forms — Employee Enrollment & Pre-Joining Arrangements', `${scope} · generated ${stampCell(generatedAt)?.toISOString?.().replace('T', ' ').slice(0, 16) || ''} IST by ${generatedBy || 'Maxvolt One'} · CONFIDENTIAL — contains personal and bank details`, 4);
  section(ws, 'Forms at a glance');
  table(ws, ['Form', 'Not sent', 'Sent — waiting', 'Submitted'], [
    ['Employee Enrollment Form (candidate)', count('enrollment', 'none'), count('enrollment', 'sent'), count('enrollment', 'submitted')],
    ['Pre-Joining Arrangements (reporting manager)', count('prejoining', 'none'), count('prejoining', 'sent'), count('prejoining', 'submitted')],
  ], [46, 16, 18, 16]);
  const pj = groups.map((g) => g.prejoining).filter((f) => f?.status === 'submitted');
  section(ws, 'What the submitted arrangements ask for');
  table(ws, ['Arrangement', 'Joiners needing it', '', ''], [
    ['System (laptop / desktop)', pj.filter((f) => f.answers?.system_required === 'Yes').length, '', ''],
    ['Official e-mail ID', pj.filter((f) => f.answers?.email_required === 'Yes').length, '', ''],
    ['Official phone', pj.filter((f) => f.answers?.official_phone === 'Yes').length, '', ''],
    ['Official contact number', pj.filter((f) => f.answers?.official_number === 'Yes').length, '', ''],
    ['Visiting cards', pj.filter((f) => f.answers?.visiting_cards === 'Yes').length, '', ''],
    ['Hotel booking', pj.filter((f) => f.answers?.hotel_booking === 'Yes').length, '', ''],
  ], [46, 16, 18, 16]);
  section(ws, 'About this workbook');
  for (const line of ['Form Status — one row per candidate: what was sent, to whom, when, and whether it is filled.', 'Enrollment Details — every answer of the Employee Enrollment Form, one row per candidate; uploaded documents are linked.', 'Pre-Joining Arrangements — every answer of the arrangements form, with the IT and Front Desk actions it triggers.']) { const r = ws.addRow([line]); ws.mergeCells(r.number, 1, r.number, 4); r.getCell(1).font = font(false); }

  // ── Form Status ──
  addSheet(wb, 'Form Status', 'Form Status — every candidate', 'Days to joining is counted from the day this workbook was generated (negative = already past).', [
    { header: 'Candidate', key: 'name', width: 26 }, { header: 'Designation', key: 'designation', width: 24 }, { header: 'Department', key: 'department', width: 20 },
    { header: 'Joining date', key: 'joining', width: 14, type: 'date' }, { header: 'Days to joining', key: 'days', width: 11 }, { header: 'Reporting manager', key: 'manager', width: 24 },
    { header: 'Enrollment form', key: 'e_state', width: 26 }, { header: 'Sent to', key: 'e_to', width: 28 }, { header: 'Last sent', key: 'e_sent', width: 18, type: 'stamp' }, { header: 'Submitted on', key: 'e_done', width: 18, type: 'stamp' },
    { header: 'Pre-joining form', key: 'p_state', width: 26 }, { header: 'Sent to', key: 'p_to', width: 28 }, { header: 'Last sent', key: 'p_sent', width: 18, type: 'stamp' }, { header: 'Submitted on', key: 'p_done', width: 18, type: 'stamp' },
    { header: 'IT mail', key: 'it_mail', width: 18 }, { header: 'Needs from Front Desk', key: 'fd', width: 26 }, { header: 'Test?', key: 'test', width: 8 },
  ], groups.map((g) => ({
    name: g.candidate_name, designation: g.designation, department: g.department, joining: dateCell(g.joining_date), days: daysTo(g.joining_date, today), manager: g.manager,
    e_state: g.enrollment ? STATE[g.enrollment.status] : NOT_SENT, e_to: g.enrollment?.recipient_email, e_sent: stamp(g.enrollment), e_done: stampCell(g.enrollment?.submitted_at),
    p_state: g.prejoining ? STATE[g.prejoining.status] : NOT_SENT, p_to: g.prejoining?.recipient_email, p_sent: stamp(g.prejoining), p_done: stampCell(g.prejoining?.submitted_at),
    it_mail: g.prejoining?.it_mail || '', fd: g.prejoining?.status === 'submitted' ? J.readable('prejoining', g.prejoining.answers, ['visiting_cards', 'official_phone', 'official_number', 'hotel_booking']).filter(([, v]) => v === 'Yes').map(([k]) => k.replace(' required', '')).join(', ') : '', test: g.test ? 'TEST' : '',
  })), { freeze: 1 });

  // ── Enrollment Details / Pre-Joining Arrangements ──
  const detail = (kind, name, heading, note) => {
    const fields = J.allFields(kind);
    const cols = [{ header: 'Candidate', key: 'name', width: 26 }, { header: 'Joining date', key: 'joining', width: 14, type: 'date' }, { header: 'Status', key: 'state', width: 22 }, { header: 'Submitted on', key: 'done', width: 18, type: 'stamp' },
      ...fields.map((f) => ({ header: f.label, key: f.key, width: f.type === 'longtext' ? 34 : f.type.startsWith('file') ? 30 : 20, wrap: f.type === 'longtext', type: f.type === 'date' ? 'date' : undefined }))];
    if (kind === 'prejoining') cols.push({ header: 'IT action', key: 'it_act', width: 30, wrap: true }, { header: 'Front Desk action', key: 'fd_act', width: 30, wrap: true });
    const rows = groups.filter((g) => g[kind]).map((g) => {
      const f = g[kind], a = f.answers || {};
      const r = { name: g.candidate_name, joining: dateCell(g.joining_date), state: STATE[f.status], done: stampCell(f.submitted_at), _f: f };
      for (const fd of fields) r[fd.key] = cellOf(fd, a[fd.key]);
      if (kind === 'prejoining' && f.status === 'submitted') {
        r.it_act = [a.system_required === 'Yes' ? `${a.system_type || 'System'}${a.system_spec ? ` (${a.system_spec})` : ''}` : '', a.email_required === 'Yes' ? `E-mail ID: ${a.email_wanted || ''}` : ''].filter(Boolean).join('; ') || 'Nothing needed';
        r.fd_act = [a.visiting_cards === 'Yes' && 'Visiting cards', a.official_phone === 'Yes' && 'Official phone', a.official_number === 'Yes' && 'Official number', a.hotel_booking === 'Yes' && `Hotel${a.hotel_city ? ` in ${a.hotel_city}` : ''}${a.hotel_from ? ` from ${a.hotel_from}` : ''}${a.hotel_nights ? ` for ${a.hotel_nights} night(s)` : ''}`].filter(Boolean).join('; ') || 'Nothing needed';
      }
      return r;
    });
    const sheet = addSheet(wb, name, heading, note, cols, rows, { freeze: 1 });
    // uploaded documents become clickable links
    rows.forEach((r, i) => fields.forEach((fd, c) => {
      const v = r._f.answers?.[fd.key];
      if (fd.type === 'file' && v?.url) { const cell = sheet.getCell(5 + i, 5 + c); cell.value = { text: v.name || 'Open file', hyperlink: absolute(v.url) }; cell.font = { ...font(false), color: { argb: 'FF0563C1' }, underline: true }; }
    }));
    return sheet;
  };
  detail('enrollment', 'Enrollment Details', 'Employee Enrollment Form — every answer', 'CONFIDENTIAL: PAN, Aadhaar and bank details. Click an uploaded document to open it (you must be signed in to Maxvolt One).');
  detail('prejoining', 'Pre-Joining Arrangements', 'Pre-Joining Arrangements — every answer', 'Filled by the reporting manager. IT acts on the system and e-mail ID; the Front Desk on visiting cards, phone, number and hotel.');
  return wb;
}

/** pdfmake document for one filled form. */
export function joiningFormDoc(form, { generatedBy = '', generatedAt = new Date().toISOString() } = {}) {
  const day = (s) => { const d = new Date(`${str(s).slice(0, 10)}T00:00:00Z`); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
  const a = form.answers || {};
  const body = [];
  for (const s of J.definition(form.kind)) {
    const rows = s.fields.filter((f) => a[f.key] != null && a[f.key] !== '' && !(Array.isArray(a[f.key]) && !a[f.key].length));
    if (!rows.length) continue;
    body.push({ text: s.section, style: 'sec', margin: [0, 12, 0, 4] });
    body.push({ table: { widths: ['38%', '62%'], body: rows.map((f) => [{ text: f.label, color: '#4b5563' }, { text: f.type === 'file' ? `${a[f.key].name || 'File'} (uploaded)` : f.type === 'files' ? a[f.key].map((x) => `${x.name} (uploaded)`).join('\n') : f.type === 'date' ? day(a[f.key]) : String(a[f.key]), bold: true }]) }, layout: { hLineColor: () => '#e5e7eb', vLineColor: () => '#ffffff', hLineWidth: () => 0.6, vLineWidth: () => 0, paddingTop: () => 4, paddingBottom: () => 4 } });
  }
  return {
    pageSize: 'A4', pageMargins: [40, 40, 40, 50], defaultStyle: { fontSize: 9.5 },
    styles: { sec: { bold: true, fontSize: 11, color: '#7a5a14' } },
    footer: (page, pages) => ({ columns: [{ text: `Confidential · generated ${day(generatedAt)}${generatedBy ? ` by ${generatedBy}` : ''}`, fontSize: 7.5, color: '#6b7280' }, { text: `Page ${page} of ${pages}`, alignment: 'right', fontSize: 7.5, color: '#6b7280' }], margin: [40, 0, 40, 0] }),
    content: [
      { text: 'MAXVOLT ENERGY INDUSTRIES LIMITED', fontSize: 9, bold: true, color: '#7a5a14' },
      { text: J.KIND_LABEL[form.kind], fontSize: 18, bold: true, margin: [0, 2, 0, 8] },
      { table: { widths: ['30%', '70%'], body: [
        [{ text: 'Candidate', color: '#4b5563' }, { text: form.candidate_name, bold: true }],
        [{ text: 'Designation / department', color: '#4b5563' }, [form.designation, form.department].filter(Boolean).join(' · ') || '—'],
        [{ text: 'Date of joining', color: '#4b5563' }, day(form.joining_date) || '—'],
        [{ text: form.kind === 'enrollment' ? 'Filled by' : 'Filled by (reporting manager)', color: '#4b5563' }, form.recipient_name || form.recipient_email || '—'],
        [{ text: 'Submitted on', color: '#4b5563' }, day(form.submitted_at) || '—'],
      ] }, layout: { fillColor: () => '#faf7f0', hLineColor: () => '#e5e7eb', vLineColor: () => '#e5e7eb' } },
      ...(form.test ? [{ text: 'TEST FORM — not a real joiner', color: '#b45309', bold: true, margin: [0, 8, 0, 0] }] : []),
      ...body,
    ],
  };
}
