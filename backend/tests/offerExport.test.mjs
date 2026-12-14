// The offer register workbook. Run: node backend/tests/offerExport.test.mjs
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildOfferWorkbook, offerEvents } from '../utils/offerExport.js';
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name); };

const candidates = [{ id: 'c1', full_name: 'Test Person', email: 't@x.com', phone: '999', status: 'offer_accepted', offer_accepted_at: '2026-12-02T05:00:00.000Z', offer_accepted_name: 'Test Person' }, { id: 'c2', full_name: 'Intern One', status: 'offered' }];
const rows = [
  { id: 'd1', candidate_id: 'c1', version: 1, status: 'for_approval', candidate_name: 'Test Person', source: 'direct', designation: 'Engineer', department: 'NPD', annual_ctc: 950000, monthly_gross: 77857, recipient_email: 'boss@x.com', created_at: '2026-12-01T04:00:00.000Z', by_name: 'Hira HR', terms: { location: 'Ghaziabad', employment_type: 'full_time', joining_date: '2026-12-10', probation_months: 6, notice_period_days: 30, offer_note: 'Hello', salary: { net_monthly: 69620 } } },
  { id: 'd2', candidate_id: 'c1', version: 2, status: 'sent', candidate_name: 'Test Person', source: 'direct', designation: 'Engineer', department: 'NPD', annual_ctc: 950000, recipient_email: 't@x.com', cc: ['a@x.com', 'b@x.com'], created_at: '2026-12-01T09:00:00.000Z', by_name: 'Hira HR', attachments: ['a.pdf'], terms: { joining_date: '2026-12-10', salary: {} } },
  { id: 'd3', candidate_id: 'c2', version: 1, status: 'sent', candidate_name: 'Intern One', source: 'recruitment', designation: 'Intern', department: 'Service', created_at: '2026-12-03T09:00:00.000Z', by_name: 'Rec', terms: { letter_kind: 'internship', stipend_monthly: 15000, joining_date: '2026-12-07', internship_end_date: '2027-06-07' } },
];
const approvals = [{ id: 'a1', candidate_id: 'c1', status: 'approved', approver_name: 'Boss', requested_by_name: 'Hira HR', requested_at: '2026-12-01T04:00:00.000Z', decided_at: '2026-12-01T08:00:00.000Z', remarks: 'ok', summary: { candidate_name: 'Test Person', annual_ctc: 950000 }, token: 'secret' }];
const audit = [{ candidate_id: 'c1', action: 'edited', by_name: 'Hira HR', at: '2026-12-01T03:00:00.000Z', fields: ['annual_ctc'] }, { candidate_id: 'c1', action: 'approval_approved', by_name: 'Boss', at: '2026-12-01T08:00:00.000Z' }];

await t('activity trail lists every action once, in time order, with who did it', () => {
  const ev = offerEvents({ rows, approvals, audit, candidates });
  assert.equal(ev.filter((e) => /^Approval approved/.test(e.action)).length, 1);
  assert.ok(ev.some((e) => e.action === 'Offer accepted by the candidate' && e.by === 'Test Person'));
  assert.ok(ev.some((e) => /Approval requested from Boss/.test(e.action) && e.by === 'Hira HR'));
  assert.ok(ev.some((e) => /Letter sent to t@x.com – version 2/.test(e.action)));
  assert.deepEqual(ev.map((e) => e.raw), [...ev.map((e) => e.raw)].sort());
});
await t('workbook has the four sheets with the right rows', async () => {
  const wb = buildOfferWorkbook(ExcelJS, { rows, approvals, audit, candidates, generatedBy: 'Tester' });
  const back = new ExcelJS.Workbook(); await back.xlsx.load(await wb.xlsx.writeBuffer());
  assert.deepEqual(back.worksheets.map((w) => w.name), ['Summary', 'Offer Register', 'Approvals', 'Activity Trail']);
  const reg = back.getWorksheet('Offer Register');
  const head = reg.getRow(4).values.slice(1);
  const at = (r, h) => reg.getRow(r).getCell(head.indexOf(h) + 1).value;
  assert.equal(reg.rowCount, 4 + 3);
  assert.equal(at(5, 'Candidate'), 'Intern One'); assert.equal(at(5, 'Kind'), 'Internship offer'); assert.equal(at(5, 'Monthly stipend'), 15000);
  assert.equal(at(6, 'Approval'), 'Approved'); assert.equal(at(6, 'Approver'), 'Boss'); assert.equal(at(6, 'CC'), 'a@x.com, b@x.com');
  assert.equal(at(6, 'Accepted as (name)'), 'Test Person');
  assert.equal(at(7, 'Dispatch status'), 'Sent for approval'); assert.equal(at(7, 'Annual CTC'), 950000);
  const stamp = at(6, 'Created / sent at'); assert.equal(stamp.toISOString(), '2026-12-01T14:30:00.000Z');   // 09:00 UTC shown as 14:30 IST
  assert.equal(back.getWorksheet('Approvals').rowCount, 5);
  assert.ok(!JSON.stringify(back.getWorksheet('Approvals').getSheetValues()).includes('secret'));
});
await t('an empty register still builds', async () => {
  const wb = buildOfferWorkbook(ExcelJS, {});
  assert.ok((await wb.xlsx.writeBuffer()).length > 1000);
});
console.log(`\n${n} passed`);
