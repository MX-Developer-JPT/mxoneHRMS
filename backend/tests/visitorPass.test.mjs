// What the visitor pass prints: validity, the QR code only on usable passes, and every recorded detail.
import assert from 'node:assert/strict';
import { passModel } from '../../maxvolt-hr/src/lib/visitorPassModel.js';

const now = Date.parse('2026-11-30T06:00:00Z');
const base = { id: 'abcd1234-0000', qr_code: 'qr-1', visitor_name: 'Ravi Kumar', mobile_number: '+91 98765 43210', company: 'Acme', visitor_category: 'vendor', purpose: 'Review', host_name: 'Asha', location_name: 'Duhai', expected_arrival: '2026-12-01T10:30', expected_departure: '2026-12-01T12:00', status: 'approved' };
const m = passModel(base, { now, location: { address: 'E-82 Bulandshahr Road, Ghaziabad', city: 'Ghaziabad', state: 'Uttar Pradesh' }, host: { designation: 'Manager', department: 'Sales' } });
assert.deepEqual([m.state, m.qr, m.passId, m.category, m.initials], ['approved', 'qr-1', 'ABCD1234', 'Vendor', 'RK']);
assert.equal(m.timing, '10:30 to 12:00');
assert.equal(m.contact[0], 'Mobile  XXXXXXXX3210');
assert.equal(m.host.details, 'Manager · Sales');
assert.equal(m.location.address, 'E-82 Bulandshahr Road, Ghaziabad, Uttar Pradesh', 'the city already in the address is not repeated');
assert.equal(m.companions, null);
assert.equal(passModel({ ...base, expected_departure: null }, { now }).timing, '10:30 onwards');

for (const status of ['pending_approval', 'rejected', 'cancelled', 'checked_out']) {
  const x = passModel({ ...base, status }, { now });
  assert.equal(x.qr, '', status);
  assert.ok(x.noQr && x.status.title);
}
assert.equal(passModel({ ...base, status: 'checked_in' }, { now }).qr, 'qr-1');
const old = passModel({ ...base, expected_arrival: '2026-11-28T10:00', expected_departure: null }, { now });
assert.deepEqual([old.state, old.qr], ['expired', '']);
assert.equal(passModel({ ...base, expected_arrival: '2026-11-28T10:00', expected_departure: '2026-12-02T10:00' }, { now }).state, 'approved', 'a visit over several days stays valid');

const full = passModel({ ...base, visitor_count: 3, companion_names: ['A', 'B'], vehicle_number: 'up14ab1234', meeting_location: 'Room 2', id_proof_reference: 'Aadhaar ending 4321', approved_by_name: 'Asha', special_instructions: 'Bring samples' }, { now });
assert.equal(full.companions.names, 'A, B');
assert.deepEqual(full.extras.map(([l]) => l), ['Meeting place', 'Vehicle number', 'ID proof recorded', 'Approved by']);
assert.equal(full.extras[1][1], 'UP14AB1234');
assert.equal(full.instructions, 'Bring samples');
console.log('visitorPass: all checks passed');
