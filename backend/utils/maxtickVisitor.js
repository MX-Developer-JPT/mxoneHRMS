// Visitor approval over WhatsApp (MAXTICK). Pure rules, like maxtickGatePass.js, which supplies phone helpers and reply reading.
export const visitRef = (visitId) => `VM-${String(visitId || '').replace(/-/g, '').slice(0, 6).toUpperCase()}`;
export const visitButtonIds = (id) => ({ approve: `vp:approve:${id}`, reject: `vp:reject:${id}` });

const clean = (s, n = 200) => String(s || '-').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, n) || '-';
const who = (v) => `${clean(v.visitor_name, 80)}${(v.visitor_count || 1) > 1 ? ` + ${v.visitor_count - 1} more` : ''}${v.company ? ` (${clean(v.company, 60)})` : ''}`;
const CATEGORY = { guest: 'Guest', vendor: 'Vendor', interview: 'Interview candidate', contractor: 'Contractor', client: 'Client', delivery: 'Delivery' };

const clock = (iso) => {
  const t = Date.parse(String(iso || '')); if (!Number.isFinite(t)) return '';
  const d = new Date(t + 5.5 * 3600000), h = d.getUTCHours();
  return `${d.getUTCDate()}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}, ${(h % 12) || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
// expected_departure is stored as India clock digits with a "Z"
const clockDigits = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(s || '')); if (!m) return ''; const h = Number(m[4]); return `${Number(m[3])}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]}, ${(h % 12) || 12}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`; };

/** Every fact about the visit that helps the host decide, as [label, value] pairs (empty ones left out). */
export function detailRows(v) {
  const names = Array.isArray(v.companion_names) ? v.companion_names.filter(Boolean) : [];
  const rows = [
    ['Visitor', who(v)],
    names.length ? ['Also with', names.join(', ')] : null,
    v.visitor_category ? ['Category', CATEGORY[v.visitor_category] || String(v.visitor_category).replace(/_/g, ' ')] : null,
    v.mobile_number ? ['Mobile', v.mobile_number] : null,
    v.visitor_email ? ['Email', v.visitor_email] : null,
    v.purpose ? ['Purpose', String(v.purpose).slice(0, 250)] : null,
    v.vehicle_number ? ['Vehicle', v.vehicle_number] : null,
    v.location_name ? ['At', `${v.location_name} gate${v.source_kiosk_name ? ` (kiosk: ${v.source_kiosk_name})` : ''}`] : null,
    v.registered_at ? ['Arrived', clock(v.registered_at)] : null,
    v.expected_departure ? ['Staying until', clockDigits(v.expected_departure)] : null,
  ];
  return rows.filter((r) => r && r[1]);
}

/** The photo's public address, when the visitor was photographed (kiosk / gate). */
export function photoUrl(v, appUrl) {
  const u = String(v.photo_url || '').trim();
  if (!u) return '';
  return /^https?:\/\//i.test(u) ? u : `${String(appUrl || '').replace(/\/+$/, '')}${u.startsWith('/') ? '' : '/'}${u}`;
}

/** The free-form WhatsApp message to the host (inside the 24-hour window): all the facts and two buttons. */
export function requestMessage({ visit, link = '' }) {
  const lines = [
    `*Visitor waiting for your approval* – ${visitRef(visit.id)}`,
    ...detailRows(visit).map(([k, val], i) => (i === 0 ? `*${val}*` : `${k}: ${val}`)),
    link ? `Or review it in Maxvolt One: ${link}` : '',
  ].filter(Boolean);
  const ids = visitButtonIds(visit.id);
  return { body: lines.join('\n').slice(0, 1000), buttons: [{ id: ids.approve, title: 'Approve' }, { id: ids.reject, title: 'Reject' }] };
}

/** Template fallback {{1}}..{{4}}: visitor, details (everything else, with a link to the photo), purpose, reference. */
export function templateParams({ visit, appUrl = '' }) {
  const rest = detailRows(visit).filter(([k]) => !['Visitor', 'Purpose'].includes(k)).map(([k, val]) => `${k}: ${val}`);
  const photo = photoUrl(visit, appUrl);
  return [clean(who(visit)), clean([...(photo ? [`Photo: ${photo}`] : []), ...rest].join(' | '), 600), clean(visit.purpose), visitRef(visit.id)];
}
