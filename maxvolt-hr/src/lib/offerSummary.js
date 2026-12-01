// What an offer currently says. Until a letter is sent, the figures live only in the saved offer form (offer_draft);
// once sent, the candidate record holds the terms the candidate received.
const SENT = ['offered', 'offer_accepted', 'offer_declined', 'joined'];
const first = (...v) => v.find((x) => x !== undefined && x !== null && x !== '' && x !== 0) ?? '';

export function offerTerms(c = {}) {
  const d = c.offer_draft || {};
  const sent = SENT.includes(c.status);
  const pick = (record, draft, ...more) => (sent ? first(record, draft, ...more) : first(draft, record, ...more));
  return {
    designation: pick(c.designation, d.designation, c.position_applied),
    department: pick(c.department, d.department),
    location: pick(c.location, d.location),
    joining_date: pick(c.joining_date, d.joining_date),
    annual_ctc: Number(pick(c.offer_ctc_annual, d.annual_ctc, c.offered_ctc)) || 0,
    expected_ctc: Number(c.expected_ctc) || 0,
  };
}
