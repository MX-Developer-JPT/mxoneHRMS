// Browser copy of openYear in backend/utils/leaveBalance.js: the balance row a leave dated in `year` is drawn from.
export function openYear(balances, policyId, year) {
  let y = Number(year);
  while ((balances || []).some((b) => b.leave_policy_id === policyId && Number(b.year) === y && b.closed_on)) y++;
  return y;
}
export const balanceFor = (balances, policyId, year) => {
  const y = openYear(balances, policyId, year);
  return (balances || []).find((b) => b.leave_policy_id === policyId && Number(b.year) === y);
};
