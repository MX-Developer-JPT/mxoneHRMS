// Visitor approval over WhatsApp (MAXTICK). Pure rules, like maxtickGatePass.js, which supplies phone helpers and reply reading.
export const visitRef = (visitId) => `VM-${String(visitId || '').replace(/-/g, '').slice(0, 6).toUpperCase()}`;
export const visitButtonIds = (id) => ({ approve: `vp:approve:${id}`, reject: `vp:reject:${id}` });

const clean = (s, n = 200) => String(s || '-').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, n) || '-';
const who = (v) => `${clean(v.visitor_name, 80)}${(v.visitor_count || 1) > 1 ? ` + ${v.visitor_count - 1} more` : ''}${v.company ? ` (${clean(v.company, 60)})` : ''}`;

/** The free-form WhatsApp message to the host (inside the 24-hour window): the facts and two buttons. */
export function requestMessage({ visit, link = '' }) {
  const lines = [
    `*Visitor waiting for your approval* – ${visitRef(visit.id)}`,
    `*${who(visit)}*`,
    visit.purpose ? `Purpose: ${String(visit.purpose).slice(0, 300)}` : '',
    visit.location_name ? `At: ${visit.location_name} gate` : '',
    visit.mobile_number ? `Mobile: ${visit.mobile_number}` : '',
    link ? `Or review it in Maxvolt One: ${link}` : '',
  ].filter(Boolean);
  const ids = visitButtonIds(visit.id);
  return { body: lines.join('\n').slice(0, 1000), buttons: [{ id: ids.approve, title: 'Approve' }, { id: ids.reject, title: 'Reject' }] };
}

/** Template fallback {{1}}..{{4}}: visitor, where, purpose, reference. */
export const templateParams = ({ visit }) => [clean(who(visit)), clean(visit.location_name ? `at the ${visit.location_name} gate` : 'at the gate'), clean(visit.purpose), visitRef(visit.id)];
