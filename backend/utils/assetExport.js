// The asset register as a formatted Excel workbook. No database access: the caller passes plain records, so the contents
// of every sheet can be tested.
//   Summary · Asset Register · one sheet per category (all its specification fields) · Assignment History ·
//   Maintenance & Repairs · Activity History · Handover Letters · Letter History
import { resolveSchema, valueOf, categoryOf, CATEGORIES } from './assetSpecs.js';
import { NAVY, BLUE, LIGHT, font, fill, border } from './xlsxSheet.js';
import { HOLDER_COMMON, ASSIGNED_STATUSES, istToday } from './assetRules.js';

const MONEY = '₹#,##0.00', DATE = 'dd-mmm-yyyy', STAMP = 'dd-mmm-yyyy hh:mm';
const STATUS_LABEL = { available: 'Available', assigned: 'Assigned', signed: 'Assigned (signed)', under_repair: 'Under repair', discarded: 'Discarded', lost: 'Lost / missing' };
const STATUS_FILL = { available: 'FFDCFCE7', assigned: 'FFDBEAFE', signed: 'FFCCFBF1', under_repair: 'FFFEF9C3', discarded: 'FFE5E7EB', lost: 'FFFEE2E2' };

const str = (v) => String(v ?? '').trim();
const title = (v) => { const s = str(v).replace(/_/g, ' '); return s ? s[0].toUpperCase() + s.slice(1) : ''; };
const statusLabel = (s) => STATUS_LABEL[s] || title(s) || 'Available';
export const NOT_FOUND = 'Not in employee records';
const money = (v) => (str(v) === '' || !Number.isFinite(Number(v)) || Number(v) === 0 ? null : Number(v));

// A date-only value ("2026-11-17") as a real Excel date; anything unreadable is kept as the text that was entered.
export function dateCell(v) {
  const s = str(v);
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return s;
}
// A stored moment (UTC) shown as India time.
export function stampCell(v) {
  const s = str(v);
  if (!s) return null;
  let iso = s.replace(' ', 'T');
  if (!/(Z|[+-]\d{2}(:?\d{2})?)$/.test(iso)) iso += 'Z';
  const d = new Date(iso.replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isNaN(d.getTime()) ? s : new Date(d.getTime() + 5.5 * 3600 * 1000);
}
const days = (from, to) => (from instanceof Date && to instanceof Date ? Math.max(0, Math.round((to - from) / 86400000)) : null);

/** One sheet: title band, note line, styled header row (frozen, with filters), then the rows. */
export function addSheet(wb, name, heading, note, columns, rows, { freeze = 2 } = {}) {
  const base = str(name).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
  let sheetName = base, n = 2;
  while (wb.worksheets.some((w) => w.name.toLowerCase() === sheetName.toLowerCase())) sheetName = `${base.slice(0, 28)} ${n++}`;
  const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', xSplit: freeze, ySplit: 4 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
  const last = columns.length;
  ws.getCell(1, 1).value = heading;
  ws.getCell(2, 1).value = note;
  Object.assign(ws.getCell(1, 1), { font: font(true, 'FFFFFFFF', 14), alignment: { vertical: 'middle' } });
  ws.getCell(2, 1).font = font(false, 'FF374151', 9);
  for (let c = 1; c <= last; c++) { ws.getCell(1, c).fill = fill(NAVY); ws.getCell(2, c).fill = fill(LIGHT); }
  ws.getRow(1).height = 26; ws.getRow(3).height = 6;
  columns.forEach((col, i) => {
    const h = ws.getCell(4, i + 1);
    h.value = col.header;
    Object.assign(h, { font: font(true, 'FFFFFFFF'), fill: fill(BLUE), border: border(), alignment: { horizontal: 'center', vertical: 'middle', wrapText: true } });
    ws.getColumn(i + 1).width = col.width || 16;
  });
  ws.getRow(4).height = 30;
  rows.forEach((r, i) => {
    const row = ws.getRow(5 + i);
    columns.forEach((col, c) => {
      const cell = row.getCell(c + 1);
      let v = r[col.key];
      if (v === undefined || v === '') v = null;
      cell.value = v;
      cell.font = font(false);
      cell.border = border();
      cell.alignment = { vertical: 'top', wrapText: !!col.wrap, horizontal: typeof v === 'number' ? 'right' : 'left' };
      if (v instanceof Date) cell.numFmt = col.type === 'stamp' ? STAMP : DATE;
      else if (typeof v === 'number') cell.numFmt = col.type === 'money' ? MONEY : '0';
      else cell.numFmt = '@';                       // identifiers (IMEI, serial, phone numbers) stay text
      if (i % 2) cell.fill = fill('FFF8FAFC');
      if (col.key === 'status_label' && r.status_key && STATUS_FILL[r.status_key]) cell.fill = fill(STATUS_FILL[r.status_key]);
    });
  });
  if (!rows.length) ws.getCell(5, 1).value = 'No records';
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + Math.max(rows.length, 1), column: last } };
  ws.pageSetup.printTitlesRow = '4:4';
  return ws;
}

const C = (header, key, width, extra = {}) => ({ header, key, width, ...extra });

export function buildAssetWorkbook(ExcelJS, input) {
  const { assets = [], types = [], employees = [], users = [], activity = [], maintenance = [], letters = [], generatedBy = '', scope = 'All assets', today = istToday() } = input;
  const typeById = new Map(types.map((t) => [t.id, t]));
  // an asset's holder is normally the employee's login id; imported rows can carry another id of the same person, so every
  // id the employee record has is accepted, the login id first
  const empById = new Map();
  for (const key of ['user_id', 'id', 'row_user_id']) for (const e of employees) if (e[key] && !empById.has(e[key])) empById.set(e[key], e);
  // names written down while the holder was still known
  const knownName = new Map();
  for (const x of [...letters.map((l) => [l.user_id, l.employee_name]), ...activity.map((l) => [l.assigned_to_user_id, l.assigned_to_name])]) if (x[0] && str(x[1]) && x[1] !== x[0]) knownName.set(x[0], x[1]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const person = (id) => {
    if (!id) return {};
    if (id === HOLDER_COMMON) return { name: 'Common asset', code: 'SHARED' };
    const e = empById.get(id); const u = userById.get(id);
    return { name: e?.display_name || u?.full_name || u?.email || knownName.get(id) || NOT_FOUND, code: e?.employee_code || '', department: e?.department || '', designation: e?.designation || '',
      location: e?.work_location || e?.location || '', empStatus: e?.status || '' };
  };
  const codeOf = (a) => a.asset_id || '';
  const sorted = [...assets].sort((a, b) => str(codeOf(a)).localeCompare(str(codeOf(b)), 'en', { numeric: true }));
  const spec = (a, ...keys) => keys.map((k) => str(a.specs?.[k])).find(Boolean) || '';
  const typeName = (a) => typeById.get(a.asset_type_id)?.name || a.asset_type_name || 'Unmapped';
  const catKey = (a) => (typeById.has(a.asset_type_id) ? categoryOf(typeById.get(a.asset_type_id)) : 'other');
  const logsByAsset = new Map(); const repairsByAsset = new Map(); const letterByAsset = new Map();
  for (const l of activity) { if (!logsByAsset.has(l.asset_id)) logsByAsset.set(l.asset_id, []); logsByAsset.get(l.asset_id).push(l); }
  for (const m of maintenance) { if (!repairsByAsset.has(m.asset_id)) repairsByAsset.set(m.asset_id, []); repairsByAsset.get(m.asset_id).push(m); }
  for (const l of [...letters].sort((a, b) => str(a.generated_at).localeCompare(str(b.generated_at)))) {
    if (l.status !== 'superseded') for (const id of l.asset_ids || []) letterByAsset.set(id, l);
  }
  const letterStatus = (l) => (!l ? '' : l.status === 'superseded' ? 'Superseded' : l.acknowledged_at || l.signed ? 'Acknowledged' : 'Issued – awaiting signature');

  const warranty = (a) => {
    const d = str(a.warranty_expiry).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
    const left = Math.round((Date.parse(d) - Date.parse(today)) / 86400000);
    return left < 0 ? 'Expired' : left <= 60 ? `Expires in ${left} day${left === 1 ? '' : 's'}` : 'In warranty';
  };
  const isHeld = (a) => ASSIGNED_STATUSES.includes(a.status) || (!!a.assigned_to_user_id && a.status === 'under_repair');
  const overdue = (a) => isHeld(a) && !!str(a.return_date) && str(a.return_date).slice(0, 10) < today;

  const row = (a) => {
    const h = person(a.assigned_to_user_id); const repairs = repairsByAsset.get(a.id) || []; const letter = letterByAsset.get(a.id);
    const fields = resolveSchema(typeById.get(a.asset_type_id)).fields;
    return {
      code: codeOf(a), name: a.asset_name || '', type: typeName(a), category: CATEGORIES[catKey(a)].label, status_key: a.status || 'available', status_label: statusLabel(a.status),
      condition: title(a.condition), brand: spec(a, 'brand', 'make', 'operator'), model_name: spec(a, 'model_name', 'vehicle_model', 'item_description'), model_number: a.model_number || '',
      serial: a.serial_number || '', imei1: spec(a, 'imei_1'), imei2: spec(a, 'imei_2'), mac: spec(a, 'mac_address'), mobile: spec(a, 'sim_number', 'mobile_number'), regno: spec(a, 'registration_number'),
      specs: [a.specification ? str(a.specification) : '', ...fields.filter((f) => !f.core && str(valueOf(a, f))).map((f) => `${f.label}: ${valueOf(a, f)}`)].filter(Boolean).join('; '),
      accessories: a.accessories || '', ownership: a.ownership || '', vendor: a.vendor_name || '', invoice: a.invoice_number || '', purchase_date: dateCell(a.purchase_date), cost: money(a.purchase_cost),
      warranty_expiry: dateCell(a.warranty_expiry), warranty_status: warranty(a),
      holder: h.name || '', emp_code: h.code || '', department: h.department || '', designation: h.designation || '', location: a.assigned_to_user_id === HOLDER_COMMON ? a.common_location || '' : h.location || '',
      emp_status: title(h.empStatus), assigned_on: dateCell(a.assignment_date), return_due: dateCell(a.return_date), overdue: overdue(a) ? 'Yes' : '', temporary: a.is_temporary ? 'Yes' : '', temp_reason: a.temporary_reason || '',
      signed_by: a.signed_by_name || '', signed_on: stampCell(a.signed_at), returned_on: dateCell(a.returned_date), returned_condition: title(a.returned_condition), return_remarks: a.return_notes || '',
      repairs: repairs.length, repair_cost: money(repairs.reduce((s, m) => s + (Number(m.cost) || 0), 0)),
      letter_ref: letter?.ref_no || '', letter_status: letterStatus(letter), notes: a.notes || '', added_on: stampCell(a.created_date), updated_on: stampCell(a.updated_date),
    };
  };
  const rows = sorted.map(row);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Maxvolt One HRMS';
  wb.created = new Date();
  const note = `${scope} · ${assets.length} asset${assets.length === 1 ? '' : 's'} · Generated ${today.split('-').reverse().join('-')}${generatedBy ? ` by ${generatedBy}` : ''}`;

  // ── Summary ──
  const sum = wb.addWorksheet('Summary', { pageSetup: { fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
  [34, 14, 14, 14, 14, 14, 18].forEach((w, i) => { sum.getColumn(i + 1).width = w; });
  sum.getCell('A1').value = 'Maxvolt Energy — Asset Report';
  sum.getCell('A2').value = note;
  Object.assign(sum.getCell('A1'), { font: font(true, 'FFFFFFFF', 16) });
  sum.getCell('A2').font = font(false, 'FF374151', 10);
  for (let c = 1; c <= 7; c++) { sum.getCell(1, c).fill = fill(NAVY); sum.getCell(2, c).fill = fill(LIGHT); }
  sum.getRow(1).height = 30;
  const block = (heading, heads, body, moneyCol) => {
    sum.addRow([]);
    sum.addRow([heading]).getCell(1).font = font(true, NAVY, 12);
    sum.addRow(heads).eachCell((c) => Object.assign(c, { font: font(true, 'FFFFFFFF'), fill: fill(BLUE), border: border(), alignment: { horizontal: 'center', wrapText: true } }));
    for (const values of body) sum.addRow(values).eachCell({ includeEmpty: true }, (c, i) => { Object.assign(c, { font: font(false), border: border() }); if (i === moneyCol) c.numFmt = MONEY; else if (typeof c.value === 'number') c.numFmt = '0'; });
  };
  const sumCost = (list) => list.reduce((s, a) => s + (Number(a.purchase_cost) || 0), 0);
  const count = (list, pred) => list.filter(pred).length;
  block('Overall', ['Measure', 'Value'], [
    ['Total assets', assets.length],
    ...Object.keys(STATUS_LABEL).map((s) => [STATUS_LABEL[s], count(assets, (a) => (a.status || 'available') === s)]),
    ['Overdue returns', count(assets, overdue)],
    ['Warranty expired', count(assets, (a) => warranty(a) === 'Expired')],
    ['Warranty expiring within 60 days', count(assets, (a) => warranty(a).startsWith('Expires'))],
  ]);
  sum.addRow(['Total purchase cost', sumCost(assets)]).eachCell((c, i) => { Object.assign(c, { font: font(true), border: border() }); if (i === 2) c.numFmt = MONEY; });
  const group = (keyOf) => { const m = new Map(); for (const a of assets) { const k = keyOf(a); if (!m.has(k)) m.set(k, []); m.get(k).push(a); } return [...m].sort((x, y) => x[0].localeCompare(y[0])); };
  block('By asset type', ['Asset type', 'Total', 'Available', 'Assigned', 'Under repair', 'Discarded / lost', 'Purchase cost'],
    group(typeName).map(([k, l]) => [k, l.length, count(l, (a) => a.status === 'available'), count(l, (a) => ASSIGNED_STATUSES.includes(a.status)), count(l, (a) => a.status === 'under_repair'), count(l, (a) => ['discarded', 'lost'].includes(a.status)), sumCost(l)]), 7);
  const held = assets.filter((a) => a.assigned_to_user_id && a.assigned_to_user_id !== HOLDER_COMMON);
  const byDept = new Map(); for (const a of held) { const k = person(a.assigned_to_user_id).department || 'Not set'; if (!byDept.has(k)) byDept.set(k, []); byDept.get(k).push(a); }
  block('Held by department', ['Department', 'Assets held', 'Employees', 'Purchase cost'],
    [...byDept].sort((x, y) => x[0].localeCompare(y[0])).map(([k, l]) => [k, l.length, new Set(l.map((a) => a.assigned_to_user_id)).size, sumCost(l)]), 4);

  // ── Register ──
  const identity = [C('Asset ID', 'code', 14), C('Asset name', 'name', 30)];
  addSheet(wb, 'Asset Register', 'Asset Register', note, [
    ...identity, C('Type', 'type', 18), C('Category', 'category', 18), C('Status', 'status_label', 18), C('Condition', 'condition', 12),
    C('Brand / Make', 'brand', 16), C('Model', 'model_name', 20), C('Model number', 'model_number', 18), C('Serial number', 'serial', 20), C('IMEI 1', 'imei1', 19), C('IMEI 2', 'imei2', 19),
    C('MAC address', 'mac', 19), C('Mobile / SIM number', 'mobile', 18), C('Registration no.', 'regno', 16), C('All specifications', 'specs', 60, { wrap: true }), C('Accessories', 'accessories', 24, { wrap: true }),
    C('Ownership', 'ownership', 12), C('Vendor', 'vendor', 20), C('Invoice no.', 'invoice', 16), C('Purchase date', 'purchase_date', 14), C('Purchase cost', 'cost', 15, { type: 'money' }),
    C('Warranty expiry', 'warranty_expiry', 14), C('Warranty status', 'warranty_status', 18),
    C('Held by', 'holder', 24), C('Employee code', 'emp_code', 14), C('Department', 'department', 18), C('Designation', 'designation', 22), C('Location', 'location', 22), C('Employee status', 'emp_status', 14),
    C('Assigned on', 'assigned_on', 14), C('Return due', 'return_due', 14), C('Overdue', 'overdue', 10), C('Temporary', 'temporary', 11), C('Temporary reason', 'temp_reason', 24, { wrap: true }),
    C('Signed by', 'signed_by', 20), C('Signed on', 'signed_on', 18, { type: 'stamp' }), C('Last returned on', 'returned_on', 15), C('Condition at return', 'returned_condition', 14), C('Return remarks', 'return_remarks', 28, { wrap: true }),
    C('Repair records', 'repairs', 10), C('Repair cost', 'repair_cost', 14, { type: 'money' }), C('Handover letter', 'letter_ref', 28), C('Letter status', 'letter_status', 26),
    C('Notes', 'notes', 40, { wrap: true }), C('Added on', 'added_on', 18, { type: 'stamp' }), C('Last updated', 'updated_on', 18, { type: 'stamp' }),
  ], rows);

  // ── One sheet per category, with every specification field of its asset types ──
  for (const [key, cat] of Object.entries(CATEGORIES)) {
    const list = sorted.filter((a) => catKey(a) === key);
    if (!list.length) continue;
    const fields = new Map();
    for (const a of list) for (const f of resolveSchema(typeById.get(a.asset_type_id)).fields) if (!fields.has(f.key)) fields.set(f.key, f);
    const body = list.map((a) => {
      const r = row(a);
      for (const f of fields.values()) {
        const v = valueOf(a, f);
        r[`f_${f.key}`] = f.type === 'date' ? dateCell(v) : f.type === 'number' && v !== '' && Number.isFinite(Number(v)) ? Number(v) : f.key === 'condition' ? title(v) : v;
      }
      return r;
    });
    addSheet(wb, cat.label, `${cat.label} — specifications and identifiers`, `${list.length} asset${list.length === 1 ? '' : 's'}`, [
      ...identity, C('Type', 'type', 18), C('Status', 'status_label', 18), C('Held by', 'holder', 24), C('Employee code', 'emp_code', 14),
      ...[...fields.values()].map((f) => C(f.label, `f_${f.key}`, Math.min(32, Math.max(14, f.label.length + 2)), { wrap: f.type === 'textarea' })),
    ], body);
  }

  // ── Assignment history: one row per period an asset was with someone ──
  const periods = [];
  for (const a of sorted) {
    const logs = [...(logsByAsset.get(a.id) || [])].sort((x, y) => str(x.created_date).localeCompare(str(y.created_date)));
    let open = null;
    const start = (holderId, holderName, from, by) => { open = { a, holderId, holderName, from, assigned_by: by }; periods.push(open); };
    for (const l of logs) {
      const when = dateCell(l.effective_date) || dateCell(str(l.created_date).slice(0, 10));
      if (l.field_changed === 'created' && l.assigned_to_user_id) start(l.assigned_to_user_id, l.new_value || l.assigned_to_name, when, l.changed_by_name);
      if (l.field_changed !== 'assignment' && l.field_changed !== 'return') continue;
      if (!open && str(l.old_value)) start(l.previous_user_id || '', l.old_value, dateCell(l.previous_assignment_date), '');
      if (open) Object.assign(open, { to: when, closed_by: l.changed_by_name, condition: l.condition || '', remarks: l.remarks || '' });
      open = null;
      if (l.field_changed === 'assignment') start(l.assigned_to_user_id, l.new_value || l.assigned_to_name, when, l.changed_by_name);
    }
    if (a.assigned_to_user_id) {
      if (!open || (open.holderId && open.holderId !== a.assigned_to_user_id)) start(a.assigned_to_user_id, person(a.assigned_to_user_id).name, dateCell(a.assignment_date), '');
      open.current = true; open.holderId = a.assigned_to_user_id;
      if (dateCell(a.assignment_date)) open.from = dateCell(a.assignment_date);
    }
  }
  addSheet(wb, 'Assignment History', 'Assignment and Return History', 'One row for each time an asset was with a person or place', [
    ...identity, C('Held by', 'holder', 24), C('Employee code', 'emp_code', 14), C('Department', 'department', 18), C('From', 'from', 14), C('To', 'to', 14), C('Days held', 'days', 10),
    C('Currently held', 'current', 12), C('Condition at return', 'condition', 14), C('Return remarks', 'remarks', 32, { wrap: true }), C('Assigned by', 'assigned_by', 20), C('Returned / moved by', 'closed_by', 20),
  ], periods.map((p) => {
    const h = person(p.holderId);
    return { code: codeOf(p.a), name: p.a.asset_name, holder: (p.holderId === HOLDER_COMMON && p.current ? p.a.common_location : '') || h.name || p.holderName || '', emp_code: h.code || '', department: h.department || '',
      from: p.from, to: p.to || null, days: days(p.from, p.to || (p.current ? dateCell(today) : null)), current: p.current ? 'Yes' : '', condition: title(p.condition), remarks: p.remarks || '', assigned_by: p.assigned_by || '', closed_by: p.closed_by || '' };
  }));

  const label = (id, log) => { const a = assetById.get(id); return { code: a ? codeOf(a) : log?.asset_identifier || '', name: a ? a.asset_name : `${log?.asset_name || 'Unknown asset'} (deleted)` }; };
  // When the export is a filtered selection, other assets' history is left out; a full export also keeps deleted assets' history.
  const inScope = (id) => assetById.has(id) || scope === 'All assets';

  addSheet(wb, 'Maintenance & Repairs', 'Maintenance and Repair Records', note, [
    ...identity, C('Type of work', 'kind', 16), C('Status', 'state', 14), C('Service date', 'service_date', 14), C('Completed on', 'completion_date', 14), C('Days', 'days', 8), C('Cost', 'cost', 14, { type: 'money' }),
    C('Vendor', 'vendor', 22), C('Under warranty', 'warranty', 12), C('Description', 'description', 40, { wrap: true }), C('Parts replaced', 'parts', 24, { wrap: true }), C('Technician notes', 'notes', 30, { wrap: true }), C('Logged on', 'logged', 18, { type: 'stamp' }),
  ], maintenance.filter((m) => inScope(m.asset_id)).sort((a, b) => str(b.service_date).localeCompare(str(a.service_date))).map((m) => ({
    ...label(m.asset_id, m), kind: title(m.maintenance_type), state: title(m.status), service_date: dateCell(m.service_date), completion_date: dateCell(m.completion_date),
    days: days(dateCell(m.service_date), dateCell(m.completion_date)), cost: money(m.cost), vendor: m.vendor_name || '', warranty: m.warranty_covered ? 'Yes' : 'No',
    description: m.description || '', parts: m.parts_replaced || '', notes: m.technician_notes || '', logged: stampCell(m.created_date),
  })));

  addSheet(wb, 'Activity History', 'Status, Condition and Change History', note, [
    C('Date and time', 'at', 18, { type: 'stamp' }), C('Asset ID', 'code', 14), C('Asset name', 'name', 30), C('Event', 'event', 18), C('Status before', 'before', 16), C('Status after', 'after', 16),
    C('Changed from', 'from', 22), C('Changed to', 'to', 22), C('Details', 'details', 60, { wrap: true }), C('Done by', 'by', 22),
  ], activity.filter((l) => inScope(l.asset_id)).sort((a, b) => str(b.created_date).localeCompare(str(a.created_date))).map((l) => ({
    at: stampCell(l.created_date), ...label(l.asset_id, l), event: title(l.field_changed), before: title(l.previous_status), after: title(l.new_status),
    from: l.old_value || '', to: l.new_value || '', details: l.notes || '', by: l.changed_by_name || '',
  })), { freeze: 3 });

  const scopedLetters = letters.filter((l) => scope === 'All assets' || (l.asset_ids || []).some((id) => assetById.has(id)))
    .sort((a, b) => str(b.generated_at).localeCompare(str(a.generated_at)));
  addSheet(wb, 'Handover Letters', 'Handover Letters and Acknowledgements', note, [
    C('Reference', 'ref', 30), C('Employee', 'employee', 24), C('Employee code', 'emp_code', 14), C('Department', 'department', 18), C('Asset IDs', 'codes', 24, { wrap: true }), C('Assets', 'names', 36, { wrap: true }),
    C('Version', 'version', 9), C('Status', 'state', 26), C('Issue date', 'issue_date', 14), C('Generated on', 'generated', 18, { type: 'stamp' }), C('Generated by', 'by', 20),
    C('Acknowledged on', 'ack', 18, { type: 'stamp' }), C('Signed by', 'signed_by', 22), C('Times printed', 'prints', 10), C('Times downloaded', 'downloads', 12),
  ], scopedLetters.map((l) => ({
    ref: l.ref_no, employee: l.employee_name, emp_code: l.employee_code, department: l.department || '', codes: (l.asset_codes || []).join(', '), names: (l.asset_names || []).join(', '),
    version: l.version || 1, state: letterStatus(l), issue_date: dateCell(l.issue_date), generated: stampCell(l.generated_at), by: l.generated_by_name || '',
    ack: stampCell(l.acknowledged_at || l.signature?.at), signed_by: l.signature?.signed_by_name || l.signed_by_name || '', prints: l.print_count || 0, downloads: l.download_count || 0,
  })), { freeze: 1 });

  addSheet(wb, 'Letter History', 'Handover Letter History', note, [
    C('Date and time', 'at', 18, { type: 'stamp' }), C('Reference', 'ref', 30), C('Employee', 'employee', 24), C('Action', 'action', 16), C('Letterhead', 'variant', 20), C('Done by', 'by', 22), C('Details', 'note', 40, { wrap: true }),
  ], scopedLetters.flatMap((l) => (l.history || []).map((h) => ({ at: stampCell(h.at), ref: l.ref_no, employee: l.employee_name, action: title(h.action), variant: title(h.variant), by: h.by_name || '', note: h.note || '' }))), { freeze: 2 });

  return wb;
}
