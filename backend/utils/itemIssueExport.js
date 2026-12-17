// Item distribution register as a formatted Excel workbook (pure: no database).
import { addSheet, dateCell, stampCell } from './assetExport.js';
import { sheetWithTitle, table, section } from './xlsxSheet.js';

export function buildItemWorkbook(ExcelJS, { records = [], generatedBy = '', generatedAt = new Date().toISOString(), scope = 'All distributions' }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Maxvolt One'; wb.created = new Date(generatedAt);
  const live = records.filter((r) => r.status !== 'cancelled');
  const qty = (r) => Number(r.quantity) || 0;

  const ws = sheetWithTitle(wb, 'Summary', 'Item Distribution — Jackets, T-shirts, Raincoats and other items', `${scope} · generated ${String(generatedAt).slice(0, 16).replace('T', ' ')} UTC${generatedBy ? ` by ${generatedBy}` : ''}`, 4);
  section(ws, 'Items given, by item');
  const byItem = new Map();
  for (const r of live) { const k = r.item_name; const e = byItem.get(k) || { qty: 0, people: new Set() }; e.qty += qty(r); e.people.add(r.user_id || `ext:${r.employee_name}`); byItem.set(k, e); }
  table(ws, ['Item', 'Pieces given', 'Employees', ''], [...byItem].sort((a, b) => a[0].localeCompare(b[0])).map(([k, e]) => [k, e.qty, e.people.size, '']), [34, 16, 16, 10],
    { total: (rows) => ['Total', rows.reduce((s, r) => s + r[1], 0), new Set(live.map((r) => r.user_id || `ext:${r.employee_name}`)).size, ''] });
  section(ws, 'Items given, by item and size');
  const bySize = new Map();
  for (const r of live) { const k = `${r.item_name}\u0000${r.size || '-'}`; bySize.set(k, (bySize.get(k) || 0) + qty(r)); }
  table(ws, ['Item', 'Size', 'Pieces given', ''], [...bySize].sort().map(([k, n]) => { const [i, s] = k.split('\u0000'); return [i, s, n, '']; }), [34, 16, 16, 10]);
  section(ws, 'About this workbook');
  for (const line of ['Master Sheet — one row per person, one column per item, showing size and date (the format of the paper register).', 'Issue Register — one row per item given: who, what, size, quantity, date, who handed it over.', 'By Employee — everything each employee has received.', 'Cancelled entries are listed in the register (marked) and are not counted above.']) ws.addRow([line]);

  addSheet(wb, 'Issue Register', 'Issue Register — every item given', 'Newest first. Cancelled entries stay visible so the record is complete.', [
    { header: 'Date given', key: 'date', width: 13, type: 'date' }, { header: 'Employee', key: 'name', width: 26 }, { header: 'Employee code', key: 'code', width: 14 },
    { header: 'Designation', key: 'desig', width: 22 }, { header: 'Department', key: 'dept', width: 20 }, { header: 'Location', key: 'loc', width: 18 }, { header: 'Item', key: 'item', width: 20 }, { header: 'Size', key: 'size', width: 10 },
    { header: 'Qty', key: 'qty', width: 7 }, { header: 'Remarks', key: 'remarks', width: 30 }, { header: 'Given by', key: 'by', width: 22 }, { header: 'Recorded at', key: 'at', width: 18, type: 'stamp' },
    { header: 'Status', key: 'status', width: 22 },
  ], [...records].sort((a, b) => String(b.issued_date).localeCompare(String(a.issued_date)) || String(b.created_at).localeCompare(String(a.created_at))).map((r) => ({
    date: dateCell(r.issued_date), name: r.employee_name, code: r.employee_code || (r.external ? 'Off-roll' : ''), desig: r.designation || '', dept: r.department, loc: r.location, item: r.item_name, size: r.size || '-', qty: qty(r), remarks: r.remarks || '',
    by: r.issued_by_name, at: stampCell(r.created_at), status: r.status === 'cancelled' ? `Cancelled${r.cancel_reason ? `: ${r.cancel_reason}` : ''}` : 'Given',
  })));

  const people = new Map();
  for (const r of live) { const pk = r.user_id || `ext:${String(r.employee_name).toLowerCase()}`; const e = people.get(pk) || { r, items: new Map(), last: '' }; const k = `${r.item_name}${r.size ? ` (${r.size})` : ''}`; e.items.set(k, (e.items.get(k) || 0) + qty(r)); if (String(r.issued_date) > e.last) e.last = r.issued_date; people.set(pk, e); }
  addSheet(wb, 'By Employee', 'By Employee — what each employee has received', 'One row per employee; items shown as Item (size) × quantity.', [
    { header: 'Employee', key: 'name', width: 26 }, { header: 'Employee code', key: 'code', width: 14 }, { header: 'Department', key: 'dept', width: 20 }, { header: 'Location', key: 'loc', width: 18 },
    { header: 'Items received', key: 'items', width: 60 }, { header: 'Total pieces', key: 'total', width: 12 }, { header: 'Last given', key: 'last', width: 13, type: 'date' },
  ], [...people.values()].sort((a, b) => String(a.r.employee_name).localeCompare(String(b.r.employee_name))).map((e) => ({
    name: e.r.employee_name, code: e.r.employee_code, dept: e.r.department, loc: e.r.location, items: [...e.items].map(([k, n]) => `${k} × ${n}`).join(', '), total: [...e.items.values()].reduce((s, n) => s + n, 0), last: dateCell(e.last),
  })));

  // Master sheet — one row per person, one column per item: "size (date)", like the register the front desk kept on paper.
  const names = [...new Set(live.map((r) => r.item_name))].sort();
  const who = new Map();
  for (const r of live) { const k = r.user_id || `ext:${String(r.employee_name).toLowerCase()}`; const e = who.get(k) || { r, cells: new Map() }; const c = e.cells.get(r.item_name) || []; c.push(`${r.size || 'free size'}${qty(r) > 1 ? ` × ${qty(r)}` : ''} (${String(r.issued_date).split('-').reverse().join('-')})`); e.cells.set(r.item_name, c); who.set(k, e); }
  addSheet(wb, 'Master Sheet', 'Distribution Master Sheet — person by item', 'Each cell shows size and the date it was given; several entries are separated by commas. Off-roll people have no employee code.', [
    { header: 'Sr. No.', key: 'sr', width: 8 }, { header: 'Employee code', key: 'code', width: 14 }, { header: 'Name', key: 'name', width: 26 }, { header: 'Designation', key: 'desig', width: 22 }, { header: 'Department', key: 'dept', width: 20 },
    ...names.map((n) => ({ header: n, key: `i_${n}`, width: 22 })),
  ], [...who.values()].sort((a, b) => String(a.r.employee_name).localeCompare(String(b.r.employee_name))).map((e, i) => ({
    sr: i + 1, code: e.r.employee_code || (e.r.external ? 'Off-roll' : ''), name: e.r.employee_name, desig: e.r.designation || '', dept: e.r.department,
    ...Object.fromEntries(names.map((n) => [`i_${n}`, (e.cells.get(n) || []).join(', ')])),
  })), { freeze: 3 });
  return wb;
}
