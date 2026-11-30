// A leave balance shows "available / total". The total is what has been credited to the person: what is left, plus what has
// been used, plus what is waiting for approval. Stored totals fell behind (automatic credits raised only the available
// days, and rows they created stored the yearly cap), which showed figures such as 24 of 22.
const num = (v) => Number(v) || 0;
const r2 = (v) => Math.round(v * 100) / 100;

export const creditedDays = (b) => r2(num(b?.available) + num(b?.used) + num(b?.pending_approval));

/** The balance with its total brought in line; anything that is not a leave balance is returned untouched. */
export function withCredited(b) {
  if (!b || b.leave_policy_id === undefined || b.available === undefined) return b;
  return { ...b, total_allocated: creditedDays(b) };
}
