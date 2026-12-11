// Asset rules, spreadsheet import / filters and the Excel export. Run: node backend/tests/assetModule.test.mjs
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { normaliseAsset, assetWriteProblem, assetPatchForMaintenance, assetDeleteProblem, isAssetStaff, isOwnAcknowledgement } from '../utils/assetRules.js';
import { buildAssetWorkbook } from '../utils/assetExport.js';
import { matchesSearch, matchesFilters, detectHeaderRow, importDate } from '../../maxvolt-hr/src/lib/assetRegister.js';

let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name); };
const held = { id: 'a1', asset_id: 'LAP-001', status: 'signed', assigned_to_user_id: 'u1', assignment_date: '2026-01-10', return_date: '2026-06-30', condition: 'good', signature_url: 'sig.png', signed_at: '2026-01-11T05:00:00Z', signed_by_name: 'Asha', is_temporary: true, temporary_reason: 'loaner' };

await t('a return clears the holder, dates and the previous holder’s signature, and keeps the condition handed back', () => {
  const a = normaliseAsset(held, { ...held, assigned_to_user_id: '', status: 'available', returned_condition: 'damaged' }, '2026-12-11');
  assert.equal(a.status, 'available'); assert.equal(a.condition, 'damaged'); assert.equal(a.returned_date, '2026-12-11');
  for (const k of ['assignment_date', 'return_date', 'signature_url', 'signed_at', 'signed_by_name', 'temporary_reason']) assert.equal(a[k], '', k);
  assert.equal(a.is_temporary, false);
});
await t('a transfer never carries the old signature or due date to the new holder', () => {
  const a = normaliseAsset(held, { ...held, assigned_to_user_id: 'u2', status: 'signed' }, '2026-12-11');
  assert.equal(a.status, 'assigned'); assert.equal(a.signature_url, ''); assert.equal(a.signed_at, ''); assert.equal(a.assignment_date, '2026-12-11'); assert.equal(a.return_date, '');
});
await t('status always agrees with the holder', () => {
  assert.equal(normaliseAsset(held, { ...held, status: 'available' }).status, 'signed', 'still held, so it cannot read as available');
  assert.equal(normaliseAsset(null, { status: 'assigned' }).status, 'available');
  assert.equal(normaliseAsset(null, { assigned_to_user_id: 'u1' }).status, 'assigned');
  const lost = normaliseAsset(held, { ...held, status: 'lost' });
  assert.equal(lost.assigned_to_user_id, ''); assert.equal(lost.status, 'lost');
  assert.equal(normaliseAsset(held, { ...held, status: 'under_repair' }).assigned_to_user_id, 'u1');
  assert.ok(!normaliseAsset(null, { assigned_to_user_id: 'u1' }).assignment_date, 'imports do not invent a date');
  const legacy = { id: 'x', status: 'assigned', assigned_to_user_id: 'u1' };
  assert.ok(!normaliseAsset(legacy, { ...legacy, notes: 'n' }).assignment_date);
});
await t('bad writes are refused with a reason', () => {
  const others = [{ id: 'z', asset_id: 'LAP-001' }];
  assert.match(assetWriteProblem(null, { asset_id: 'lap-001' }, { id: 'n', asset_id: 'lap-001' }, others), /already used/);
  assert.match(assetWriteProblem(null, { purchase_cost: -5 }, { id: 'n' }), /Purchase cost/);
  const repair = { id: 'a', status: 'under_repair' };
  assert.match(assetWriteProblem(repair, { assigned_to_user_id: 'u1' }, { ...repair, assigned_to_user_id: 'u1' }), /under repair/);
  const gone = { id: 'a', status: 'discarded' };
  assert.match(assetWriteProblem(gone, { assigned_to_user_id: 'u1' }, { ...gone, assigned_to_user_id: 'u1' }), /discarded/);
  assert.match(assetWriteProblem(held, { return_date: '2025-01-01' }, { ...held, return_date: '2025-01-01' }), /before the assignment/);
  assert.equal(assetWriteProblem(held, { notes: 'x' }, { ...held, notes: 'x' }, others.map((o) => ({ ...o, asset_id: 'OTHER' }))), null);
  assert.match(assetDeleteProblem(held), /Record its return/); assert.equal(assetDeleteProblem({ assigned_to_user_id: '__common__' }), null);
});
await t('repairs move the asset out of and back into service', () => {
  assert.deepEqual(assetPatchForMaintenance({ status: 'signed', assigned_to_user_id: 'u1' }, 'in_progress'), { status: 'under_repair' });
  assert.deepEqual(assetPatchForMaintenance({ status: 'under_repair', assigned_to_user_id: 'u1' }, 'completed'), { status: 'assigned' });
  assert.deepEqual(assetPatchForMaintenance({ status: 'under_repair' }, 'cancelled'), { status: 'available' });
  assert.equal(assetPatchForMaintenance({ status: 'under_repair' }, 'completed', true), null, 'another repair is still open');
  assert.equal(assetPatchForMaintenance({ status: 'discarded' }, 'in_progress'), null);
});
await t('only asset staff change records; an employee can only sign for their own asset', () => {
  assert.ok(isAssetStaff({ roles: ['hr'] }) && isAssetStaff({ department: 'IT' }) && isAssetStaff({ department: 'Admin' }) && isAssetStaff({ roles: ['front_desk_admin'] }) && isAssetStaff({ itClearanceOwner: true }));
  assert.ok(!isAssetStaff({ roles: ['user', 'manager'], department: 'Sales' }) && !isAssetStaff({ department: 'Quality' }));
  const a = { ...held, status: 'assigned' };
  assert.ok(isOwnAcknowledgement(a, { status: 'signed', signed_at: 'now', notes: 'n' }, 'u1'));
  assert.ok(!isOwnAcknowledgement(a, { status: 'signed' }, 'u2'));
  assert.ok(!isOwnAcknowledgement(a, { status: 'signed', purchase_cost: 1 }, 'u1'));
  assert.ok(!isOwnAcknowledgement(a, { status: 'available', assigned_to_user_id: '' }, 'u1'));
});
await t('search covers specs, vendor and holder; "assigned" includes signed assets', () => {
  const a = { asset_name: 'Phone', specs: { imei_1: '354845699377594' }, vendor_name: 'Croma', status: 'signed', asset_type_id: 't1', condition: 'good', return_date: '2026-01-01' };
  for (const q of ['3548456', 'croma', 'asha']) assert.ok(matchesSearch(a, q, 'Asha Verma MVE01'), q);
  assert.ok(!matchesSearch(a, 'zzz'));
  assert.ok(matchesFilters(a, { status: 'assigned' })); assert.ok(matchesFilters(a, { status: 'overdue' }, '', '2026-12-11'));
  assert.ok(!matchesFilters(a, { status: 'available' })); assert.ok(!matchesFilters(a, { department: 'IT' }, 'Sales'));
});
await t('importing the downloaded template reads the right columns', () => {
  const head = ['asset_name', 'asset_type_name', 'serial_number', 'model_number', 'condition', 'purchase_date', 'purchase_cost', 'warranty_expiry', 'vendor_name', 'invoice_number', 'notes'];
  const m = detectHeaderRow([head]).colMap;
  assert.equal(m.assetNameLegacy, 0); assert.equal(m.category, 1); assert.equal(m.serial, 2); assert.equal(m.spec, 3); assert.equal(m.vendor, 8); assert.equal(m.invoice, 9);
  assert.equal(m.personName, undefined, 'an asset name is not a person');
  const own = detectHeaderRow([['Name', 'Department', 'System', 'Serial No.']]).colMap;
  assert.deepEqual([own.personName, own.category, own.serial], [0, 2, 3]);
  assert.deepEqual(['15/01/2026', '2026-01-15', '15-Jan-2026', 46037, new Date(2026, 0, 14, 23, 59, 50), 'soon'].map(importDate), ['2026-01-15', '2026-01-15', '2026-01-15', '2026-01-15', '2026-01-15', '']);
});

// ── export ──
const types = [{ id: 'tp', name: 'Mobile Phone', icon: 'smartphone', custom_fields: [{ label: 'Insurance No' }] }, { id: 'tl', name: 'Laptop', icon: 'laptop' }];
const data = {
  types, today: '2026-12-11', generatedBy: 'Priya HR',
  employees: [{ user_id: 'u1', display_name: 'Asha Verma', employee_code: 'MVE001', department: 'Sales', designation: 'Executive', work_location: 'Ghaziabad', status: 'active' }, { user_id: 'u2', display_name: 'Ravi Kumar', employee_code: 'MVE002', department: 'IT' }],
  assets: [
    { id: 'a1', asset_id: 'MOB-001', asset_name: 'Moto Edge', asset_type_id: 'tp', status: 'signed', assigned_to_user_id: 'u1', assignment_date: '2026-03-01', condition: 'new', serial_number: '0012345', purchase_date: '2026-02-20', purchase_cost: 24999, warranty_expiry: '2027-01-15', vendor_name: 'Croma', invoice_number: 'INV-9', ownership: 'Owned', specs: { brand: 'Motorola', model_name: 'Edge 60', imei_1: '354845699377594', ram: '12 GB', x_insurance_no: 'POL-7' }, created_date: '2026-02-21 06:30:00+00' },
    { id: 'a2', asset_id: 'LAP-001', asset_name: 'Latitude', asset_type_id: 'tl', status: 'available', condition: 'good', serial_number: 'SN1', purchase_cost: '65000', warranty_expiry: '2026-01-01', specs: { brand: 'Dell', processor: 'i5' }, returned_date: '2026-05-01', returned_condition: 'good' },
  ],
  activity: [
    { asset_id: 'a2', field_changed: 'created', created_date: '2026-01-01 04:00:00+00', changed_by_name: 'Priya HR' },
    { asset_id: 'a2', field_changed: 'assignment', assigned_to_user_id: 'u2', new_value: 'Ravi Kumar', effective_date: '2026-02-01', created_date: '2026-02-01 04:00:00+00', changed_by_name: 'Priya HR' },
    { asset_id: 'a2', field_changed: 'return', old_value: 'Ravi Kumar', previous_user_id: 'u2', effective_date: '2026-05-01', condition: 'good', remarks: 'Charger missing', previous_status: 'assigned', new_status: 'available', created_date: '2026-05-01 04:00:00+00', changed_by_name: 'Priya HR' },
    { asset_id: 'gone', asset_name: 'Old Chair', asset_identifier: 'CHR-9', field_changed: 'deleted', created_date: '2026-06-01 04:00:00+00' },
  ],
  maintenance: [{ asset_id: 'a2', maintenance_type: 'repair', status: 'completed', service_date: '2026-06-01', completion_date: '2026-06-05', cost: 1500, vendor_name: 'FixIt', warranty_covered: false, description: 'Keyboard' }],
  letters: [{ id: 'l1', ref_no: 'MVE/HR/AL/2026-27/0001', status: 'issued', version: 1, employee_name: 'Asha Verma', employee_code: 'MVE001', asset_ids: ['a1'], asset_codes: ['MOB-001'], asset_names: ['Moto Edge'], issue_date: '2026-03-01', generated_at: '2026-03-01T05:00:00Z', acknowledged_at: '2026-03-02T05:00:00Z', signature: { signed_by_name: 'Asha Verma', at: '2026-03-02T05:00:00Z' }, print_count: 1, history: [{ at: '2026-03-01T05:00:00Z', action: 'generated', by_name: 'Priya HR' }] }],
};
const reload = async (input) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await buildAssetWorkbook(ExcelJS, input).xlsx.writeBuffer()); return wb; };
// rows of a data sheet as objects keyed by header
const read = (ws) => { const heads = ws.getRow(4).values.slice(1); const out = []; for (let r = 5; r <= ws.rowCount; r++) { const o = {}; heads.forEach((h, i) => { o[h] = ws.getCell(r, i + 1).value; }); out.push(o); } return out; };
const wb = await reload(data);

await t('the workbook has a summary, register, category sheets, histories and letters', () => {
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Asset Register', 'Mobile Phone', 'Laptop', 'Assignment History', 'Maintenance & Repairs', 'Activity History', 'Handover Letters', 'Letter History']);
  for (const ws of wb.worksheets.slice(1)) { assert.equal(ws.views[0].state, 'frozen', ws.name); assert.equal(ws.views[0].ySplit, 4); assert.ok(ws.autoFilter, ws.name); assert.ok(ws.getColumn(1).width >= 10); assert.equal(ws.getCell('A4').fill.fgColor.argb, 'FF2D5986'); }
});
await t('the register holds every detail with real dates and numbers, identifiers as text', () => {
  const [lap, mob] = read(wb.getWorksheet('Asset Register'));
  assert.equal(mob['Asset ID'], 'MOB-001'); assert.equal(mob['Held by'], 'Asha Verma'); assert.equal(mob['Employee code'], 'MVE001'); assert.equal(mob.Department, 'Sales'); assert.equal(mob.Location, 'Ghaziabad');
  assert.equal(mob.Status, 'Assigned (signed)'); assert.equal(mob.Condition, 'New'); assert.equal(mob['IMEI 1'], '354845699377594'); assert.equal(mob['Serial number'], '0012345', 'leading zeros survive');
  assert.equal(mob['Purchase cost'], 24999); assert.equal(lap['Purchase cost'], 65000);
  assert.ok(mob['Purchase date'] instanceof Date); assert.equal(mob['Purchase date'].toISOString().slice(0, 10), '2026-02-20');
  assert.equal(mob.Vendor, 'Croma'); assert.equal(mob['Invoice no.'], 'INV-9'); assert.equal(mob['Warranty status'], 'Expires in 35 days'); assert.equal(lap['Warranty status'], 'Expired');
  assert.match(mob['All specifications'], /RAM: 12 GB/); assert.match(mob['All specifications'], /Insurance No: POL-7/);
  assert.equal(mob['Handover letter'], 'MVE/HR/AL/2026-27/0001'); assert.equal(mob['Letter status'], 'Acknowledged');
  assert.equal(mob['Added on'].toISOString().slice(0, 16), '2026-02-21T12:00', 'shown in India time');
  assert.equal(lap['Repair records'], 1); assert.equal(lap['Repair cost'], 1500); assert.equal(lap['Condition at return'], 'Good');
});
await t('category sheets carry that category’s fields, including custom ones', () => {
  const [m] = read(wb.getWorksheet('Mobile Phone'));
  assert.equal(m['IMEI Number 1'], '354845699377594'); assert.equal(m.RAM, '12 GB'); assert.equal(m['Insurance No'], 'POL-7');
  assert.equal(read(wb.getWorksheet('Laptop'))[0].Processor, 'i5');
});
await t('assignment, repair, status and letter history are all there', () => {
  const periods = read(wb.getWorksheet('Assignment History'));
  const ravi = periods.find((p) => p['Held by'] === 'Ravi Kumar');
  assert.equal(ravi['Days held'], 89); assert.equal(ravi['Return remarks'], 'Charger missing'); assert.equal(ravi['Currently held'], null);
  assert.equal(periods.find((p) => p['Held by'] === 'Asha Verma')['Currently held'], 'Yes');
  assert.equal(read(wb.getWorksheet('Maintenance & Repairs'))[0].Vendor, 'FixIt');
  const log = read(wb.getWorksheet('Activity History'));
  assert.equal(log.length, 4); assert.ok(log.some((l) => l['Asset name'] === 'Old Chair (deleted)')); assert.ok(log.some((l) => l['Status after'] === 'Available'));
  const [letter] = read(wb.getWorksheet('Handover Letters'));
  assert.equal(letter['Signed by'], 'Asha Verma'); assert.ok(letter['Acknowledged on'] instanceof Date);
  assert.equal(read(wb.getWorksheet('Letter History'))[0].Action, 'Generated');
});
await t('a filtered export leaves out other assets’ history, and an empty register still opens', async () => {
  const part = await reload({ ...data, assets: [data.assets[0]], scope: 'Selected assets' });
  assert.equal(read(part.getWorksheet('Maintenance & Repairs'))[0]['Asset ID'], 'No records');
  assert.equal(part.getWorksheet('Laptop'), undefined);
  const empty = await reload({ today: '2026-12-11' });
  assert.equal(empty.getWorksheet('Asset Register').getCell('A5').value, 'No records');
});

await t('a holder stored under any of the employee’s ids is named; an unknown id is never printed', async () => {
  const ids = ['e4f1a2b3-0000-4000-8000-000000000001', 'e4f1a2b3-0000-4000-8000-000000000002', 'e4f1a2b3-0000-4000-8000-000000000003', 'e4f1a2b3-0000-4000-8000-000000000004'];
  const book = await reload({ today: '2026-12-11',
    employees: [{ id: ids[0], user_id: 'login-1', display_name: 'By Record Id', employee_code: 'E1' }, { id: 'rec-2', user_id: 'login-2', row_user_id: ids[1], display_name: 'By Row Id', employee_code: 'E2' }],
    activity: [{ asset_id: 'a3', field_changed: 'created', assigned_to_user_id: ids[2], assigned_to_name: 'Left Person', created_date: '2026-08-04 10:00:00' }],
    assets: ids.map((h, i) => ({ id: `a${i + 1}`, asset_id: `A-${i + 1}`, asset_name: `Item ${i + 1}`, status: 'assigned', assigned_to_user_id: h })),
  });
  assert.deepEqual(read(book.getWorksheet('Asset Register')).map((r) => r['Held by']), ['By Record Id', 'By Row Id', 'Left Person', 'Not in employee records']);
  for (const ws of book.worksheets) ws.eachRow((r) => r.eachCell((c) => assert.ok(!String(c.value).includes('e4f1a2b3'), `${ws.name}: ${c.value}`)));
});

if (process.env.OUT_DIR) { const fs = await import('fs'); fs.writeFileSync(`${process.env.OUT_DIR}/assets-sample.xlsx`, Buffer.from(await buildAssetWorkbook(ExcelJS, data).xlsx.writeBuffer())); }
console.log(`\n${n} tests passed`);
