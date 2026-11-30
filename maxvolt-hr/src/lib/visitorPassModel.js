// What the visitor pass says (pure, so the rules can be tested). visitorPass.js only draws it.
const CATEGORY = { guest: 'Guest', vendor: 'Vendor', client: 'Client', interview: 'Interview Candidate', delivery: 'Delivery / Courier', other: 'Visitor' };

const STATUS = {
  approved: { title: 'APPROVED — SHOW THIS PASS AT THE GATE', note: 'Carry a photo ID', color: '#15803d' },
  checked_in: { title: 'CHECKED IN — INSIDE THE PREMISES', note: 'Scan this pass again when you leave', color: '#1d4ed8' },
  pending_approval: { title: 'AWAITING APPROVAL', note: 'Entry is allowed only after the host approves', color: '#b45309' },
  checked_out: { title: 'VISIT COMPLETED', note: 'This pass can no longer be used', color: '#4b5563' },
  rejected: { title: 'VISIT DECLINED', note: 'This pass is not valid for entry', color: '#b91c1c' },
  cancelled: { title: 'VISIT CANCELLED', note: 'This pass is not valid for entry', color: '#4b5563' },
  expired: { title: 'EXPIRED', note: 'Ask your host for a new invitation', color: '#b91c1c' },
};
const NO_QR = {
  pending_approval: 'The QR code appears once the visit is approved', checked_out: 'This visit is complete', rejected: 'Not valid for entry',
  cancelled: 'Not valid for entry', expired: 'Not valid for entry',
};
export const RULES = [
  'Show this pass and a government or company photo ID at the gate.',
  'Wear your visitor pass at all times and stay with your host or in the areas you are permitted to enter.',
  'Follow the safety instructions; photography is allowed only with permission.',
  'Check out at the gate or kiosk when you leave.',
];

const day = (v) => String(v || '').slice(0, 10);
const maskMobile = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length > 4 ? `${'X'.repeat(d.length - 4)}${d.slice(-4)}` : d; };
const todayIst = (now) => new Date(now + 5.5 * 3600000).toISOString().slice(0, 10);

/**
 * `date` and `time` format the visit's India-clock values; `stamp` formats server (UTC) times such as the approval.
 * An approved pass whose day is over is shown as expired — the gate would refuse it.
 */
export function passModel(visitor, { location = null, host = null, date = day, time = (v) => String(v || '').slice(11, 16), stamp = day, now = Date.now() } = {}) {
  const v = visitor || {};
  const lastDay = day(v.expected_departure) > day(v.expected_arrival) ? day(v.expected_departure) : day(v.expected_arrival);
  const state = v.status === 'approved' && lastDay && lastDay < todayIst(now) ? 'expired' : v.status;
  const status = STATUS[state] || { title: String(state || 'NOT VALID').replace(/_/g, ' ').toUpperCase(), note: '', color: '#4b5563' };
  const name = String(v.visitor_name || 'Visitor').trim();
  const count = Math.max(1, Math.floor(Number(v.visitor_count)) || 1);
  const names = (v.companion_names || []).filter(Boolean).join(', ');
  const until = v.expected_departure ? `${day(v.expected_departure) !== day(v.expected_arrival) ? `${date(v.expected_departure)}, ` : ''}${time(v.expected_departure)}` : '';

  const extras = [];
  const add = (label, value) => { if (value) extras.push([label, String(value)]); };
  add('Meeting place', v.meeting_location);
  add('Vehicle number', v.vehicle_number ? String(v.vehicle_number).toUpperCase() : '');
  add('ID proof recorded', v.id_proof_reference);
  add('Approved by', v.approved_by_name ? `${v.approved_by_name}${v.approved_at ? ` · ${stamp(v.approved_at)}` : ''}` : '');
  add('Checked in', v.check_in_time ? `${date(v.check_in_time)}, ${time(v.check_in_time)}` : '');
  add('Checked out', v.check_out_time ? `${date(v.check_out_time)}, ${time(v.check_out_time)}` : '');

  // the city or state is not repeated when the address already says it
  const address = [location?.address, location?.city, location?.state].map((x) => String(x || '').trim())
    .filter((x, i, all) => x && !all.slice(0, i).some((y) => y.toLowerCase().includes(x.toLowerCase()))).join(', ');

  return {
    state, status,
    category: CATEGORY[v.visitor_category] || 'Visitor',
    name, initials: name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase(),
    company: String(v.company || '').trim(),
    contact: [v.mobile_number ? `Mobile  ${maskMobile(v.mobile_number)}` : '', v.visitor_email || ''].filter(Boolean),
    companions: count > 1 ? { title: `${count} visitors on this pass — accompanied by`, names } : null,
    date: v.expected_arrival ? date(v.expected_arrival) : '—',
    timing: v.expected_arrival ? `${time(v.expected_arrival)}${until ? ` to ${until}` : ' onwards'}` : '—',
    host: { name: v.host_name || host?.display_name || '—', details: [host?.designation, host?.department].filter(Boolean).join(' · ') },
    purpose: v.purpose || '—',
    location: { name: v.location_name || '—', address },
    extras,
    instructions: String(v.special_instructions || '').trim(),
    // only a pass that can still be used at the gate carries a scannable code
    qr: ['approved', 'checked_in'].includes(state) ? v.qr_code || v.id : '',
    noQr: NO_QR[state] || 'Not valid for entry',
    passId: String(v.id || '').slice(0, 8).toUpperCase(),
    rules: RULES,
    issued: `Invited by ${v.created_by_name || v.host_name || host?.display_name || 'MaxVolt Energy'}${v.source === 'walk_in' ? ' · Walk-in registration' : ''}${v.registered_at ? ` · ${stamp(v.registered_at)}` : ''}`,
  };
}
