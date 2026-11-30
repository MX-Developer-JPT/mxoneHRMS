// The total shown on a leave balance. Run: node backend/tests/leaveBalance.test.mjs
import assert from 'node:assert/strict';
import { withCredited } from '../utils/leaveBalance.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const total = (b) => withCredited({ leave_policy_id: 'p', ...b }).total_allocated;

t('the total is what is left, used and pending', () => {
  assert.equal(total({ total_allocated: 22, available: 24, used: 0 }), 24);              // credits raised only the available days
  assert.equal(total({ total_allocated: 7, available: 3, used: 0 }), 3);                 // the yearly cap had been stored as the total
  assert.equal(total({ total_allocated: 6, available: 6, used: 3, pending_approval: 0 }), 9);
  assert.equal(total({ total_allocated: 5, available: 1.5, used: 2, pending_approval: 0.5 }), 4);
});
t('available, used and pending are never altered, and other records pass through', () => {
  const b = { leave_policy_id: 'p', total_allocated: 1, available: 2, used: 3 };
  const out = withCredited(b);
  assert.deepEqual([out.available, out.used, b.total_allocated], [2, 3, 1]);
  const leave = { leave_policy_id: 'p', total_days: 2 }; assert.equal(withCredited(leave), leave);
  assert.equal(withCredited(null), null);
});
t('re-importing the downloaded total leaves the available days as they were', () => {
  const b = withCredited({ leave_policy_id: 'p', total_allocated: 22, available: 24, used: 1, pending_approval: 1 });
  assert.equal(Math.max(b.total_allocated - b.used - b.pending_approval, 0), 24);
});
console.log(`\n${n} passed`);
