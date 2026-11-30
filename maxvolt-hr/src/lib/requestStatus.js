// How a leave or regularisation request reads, and what it becomes the moment a decision is saved — so every screen
// shows the new status straight away instead of waiting for the list to be read again.

/** A leave that has passed its first approval level is still "pending" in the records; people should see that it moved. */
export const leaveStage = (leave) => (leave?.status === 'pending' && (Number(leave.current_approval_level) || 1) > 1 ? 'manager_approved' : leave?.status || 'pending');

export const leaveStageLabel = (leave) => (leaveStage(leave) === 'manager_approved' ? 'MANAGER APPROVED' : String(leave?.status || 'pending').toUpperCase());

/** The leave as it stands after processLeaveAction answered. */
export function afterLeaveDecision(leave, action, result = {}) {
  const status = result.status || (action === 'reject' ? 'rejected' : 'approved');
  if (status === 'level_approved') {
    const next = result.next_level || (Number(leave.current_approval_level) || 1) + 1;
    return { ...leave, status: 'pending', current_approval_level: next, approval_history: [...(leave.approval_history || []), { level: next - 1, action: 'approved', at: new Date().toISOString() }] };
  }
  return { ...leave, status };
}

/** The regularisation as it stands after processRegularisation answered with its new status. */
export function afterRegDecision(request, status) {
  if (!status) return request;
  const now = new Date().toISOString();
  return { ...request, status, ...(status === 'manager_approved' ? { manager_approved_at: now } : {}), ...(status === 'completed' ? { hr_approved_at: now } : {}), ...(status === 'rejected' ? { rejected_at: now } : {}) };
}
