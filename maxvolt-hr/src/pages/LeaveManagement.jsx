import React, { useState, useEffect, useRef } from 'react';
import useAutoRefresh from '@/lib/useAutoRefresh';
import { afterLeaveDecision, leaveStage, leaveStageLabel } from '@/lib/requestStatus';
import LeaveTimeline from '@/components/leave/LeaveTimeline';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileText, Check, X, Clock, Filter, Plus, CheckCheck, XCircle, Loader2, Users, Download, Upload, Search } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { safeDate } from '@/lib/dateUtils';
import LeavePolicyManager from '../components/leave/LeavePolicyManager';
import LeaveImportUndo from '../components/leave/LeaveImportUndo';
import LeaveAllocationPanel from '../components/leave/LeaveAllocationPanel';
import HRApplyOnBehalf from '../components/leave/HRApplyOnBehalf';
import { balanceFor } from '@/lib/leaveYear';
import { LeaveCreditsAll } from '../components/leave/LeaveCredits';
import { resolveHierarchy } from '@/lib/hierarchy';

const STATUS_COLORS = {
  pending: 'bg-yellow-100 text-yellow-800',
  approved: 'bg-green-100 text-green-800',
  rejected: 'bg-red-100 text-red-800',
  cancelled: 'bg-gray-100 text-gray-800'
};

const POLICY_COLORS = {
  CL: 'bg-blue-100 text-blue-700',
  EL: 'bg-green-100 text-green-700',
  SL: 'bg-purple-100 text-purple-700'
};

export default function LeaveManagement() {
  const [user, setUser] = useState(null);
  const [userEmployee, setUserEmployee] = useState(null);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [leavePolicies, setLeavePolicies] = useState([]);
  const [selectedLeave, setSelectedLeave] = useState(null);
  const [actionType, setActionType] = useState(null); // 'approve' | 'reject'
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState('pending');
  const [filterPolicy, setFilterPolicy] = useState('all');
  const [search, setSearch] = useState('');
  const [balanceSearch, setBalanceSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [leaveBalances, setLeaveBalances] = useState({}); // { userId_policyId: LeaveBalance }
  const [balanceRows, setBalanceRows] = useState([]);   // every year: a request draws from the year of its dates
  const [leaveWorkflow, setLeaveWorkflow] = useState(null); // configurable chain from Workflow Builder
  const [importingBalances, setImportingBalances] = useState(false);
  const balanceFileInputRef = useRef(null);
  const [leaveHistory, setLeaveHistory] = useState([]);
  const [historyYear, setHistoryYear] = useState(new Date().getFullYear());
  const [historyLoading, setHistoryLoading] = useState(false);
  const [importingHistory, setImportingHistory] = useState(false);
  const [musterMonth, setMusterMonth] = useState(String(new Date().getMonth() + 1));
  const [exportingMuster, setExportingMuster] = useState(false);
  const [exportingRequests, setExportingRequests] = useState(false);
  const [reqFrom, setReqFrom] = useState('');
  const [reqTo, setReqTo] = useState('');
  const [historyImportResult, setHistoryImportResult] = useState(null);
  const [expandedHistoryUser, setExpandedHistoryUser] = useState(null);
  const historyFileInputRef = useRef(null);

  useEffect(() => { loadData(); }, []);
  useAutoRefresh(() => loadData(), '/LeaveManagement');
  const [acting, setActing] = useState(false);

  const loadData = async () => {
    try {
      const currentUser = await base44.auth.me();
      setUser(currentUser);

      const [empRecords, policies, allBalances] = await Promise.all([
        base44.entities.Employee.list(),
        base44.entities.LeavePolicy.list(),
        base44.entities.LeaveBalance.list('-created_date').catch(() => []),   // every row: a cap silently showed older balances as "Not set"
      ]);

      const empUserRec = empRecords.find(e => e.user_id === currentUser.id);
      setUserEmployee(empUserRec);

      // NOTE: leave balances intentionally still include HR/admin/recruiter —
      // they're operators of the app for org-chart/directory/headcount
      // purposes, but still take leave and need entitlement/balance tracking.
      setEmployees(empRecords);

      // Build a map: userId_policyId → balance for quick lookup
      const currentYear = new Date().getFullYear();
      const balMap = {};
      allBalances.filter(b => b.year === currentYear || !b.year).forEach(b => {
        const key = `${b.user_id}_${b.leave_policy_id}`;
        balMap[key] = b;
      });
      setLeaveBalances(balMap);
      setBalanceRows(allBalances);

      // every request: a cap hid older ones, including some still awaiting approval, and froze the counts at that number
      let requests = await base44.entities.Leave.list('-created_date');

      const isHR = ['hr', 'admin'].includes(currentUser.role) || ['hr', 'admin'].includes(currentUser.custom_role);
      // Both 'manager' and 'management' are scoped to their own downstream
      // team (direct + indirect reports) here — only hr/admin see the whole
      // org. Previously 'management' was treated as unrestricted/org-wide,
      // same as HR, letting a management user see every employee's leave
      // requests regardless of hierarchy — this is the fix.
      const isTeamScoped = ['manager', 'management'].includes(currentUser.role) || ['manager', 'management'].includes(currentUser.custom_role);

      if (isTeamScoped && !isHR) {
        // Visibility is hierarchical — sees leave requests from their whole
        // downstream team (direct + indirect reports). For 'manager' this is
        // VISIBILITY only: canApproveLevel() below independently checks
        // direct-report-ness (leaveEmp.reporting_manager_id === user.id)
        // before ever showing an Approve/Reject control, so an indirect
        // report's request is visible here but stays read-only — the
        // "monitor, don't override" split the hierarchy model requires for
        // a plain manager. 'management' is different: canApproveLevel DOES
        // grant them action authority anywhere in this same downstream set
        // (matching runLeaveAction's isManagementInHierarchy on the
        // backend), since 'management' is meant to actually approve within
        // their whole team, not just watch it.
        const { downstreamIds } = resolveHierarchy(currentUser.id, empRecords);
        requests = requests.filter(r => downstreamIds.has(r.user_id));
      }

      setLeaveRequests(requests);
      setLeavePolicies(policies);

      // Configurable approval chain (Workflow Builder) — falls back to built-in 2-level flow
      try {
        const wfRes = await base44.functions.invoke('getApprovalWorkflows', {});
        const wfData = wfRes.data || wfRes;
        const lwf = (wfData.workflows || []).find(w => w.module === 'leave' && w.is_active !== false);
        setLeaveWorkflow(lwf?.steps?.length ? lwf : null);
      } catch { setLeaveWorkflow(null); }

    } catch (error) {
      console.error('Error loading:', error);
    } finally {
      setLoading(false);
    }
  };

  const isHR = user && (['hr', 'admin'].includes(user.role) || ['hr', 'admin'].includes(user.custom_role));
  const isAdmin = user && (user.role === 'admin' || user.custom_role === 'admin');
  const isManagement = user && (['management', 'manager'].includes(user.role) || ['management', 'manager'].includes(user.custom_role));
  // 'management' specifically (not 'manager') gets the same final-approval
  // authority HR has — level 2 / a workflow 'hr'-type step — but only within
  // their own downstream hierarchy, mirroring runLeaveAction's
  // isManagementInHierarchy on the backend. Computed once here and reused
  // per-leave below rather than resolving hierarchy on every call.
  const isManagementRole = user && (user.role === 'management' || user.custom_role === 'management');
  // Who a leave is waiting on at a given approval level (the configured workflow step, else reporting manager then HR).
  const approverNameFor = (leave) => (level) => {
    const emp = employees.find(e => e.user_id === leave.user_id);
    const mgr = employees.find(e => e.user_id === emp?.reporting_manager_id)?.display_name || 'Reporting manager';
    if (leaveWorkflow) {
      const step = leaveWorkflow.steps[level - 1];
      if (!step) return 'HR';
      if (step.approver_type === 'reporting_manager') return mgr;
      if (step.approver_type === 'specific_user') return employees.find(e => e.user_id === step.specific_user_id)?.display_name || 'Named approver';
      return step.approver_type === 'admin' ? 'Admin' : 'HR';
    }
    return level === 1 ? mgr : 'HR / HOD';
  };
  const managementDownstreamIds = isManagementRole ? resolveHierarchy(user.id, employees).downstreamIds : null;
  const isMgmtScopedTo = (targetUserId) => !!managementDownstreamIds && managementDownstreamIds.has(targetUserId);
  // Direct OR indirect reporting manager of the leave's owner.
  const myDownstreamIds = user ? resolveHierarchy(user.id, employees).downstreamIds : new Set();

  const canApproveLevel = (leave) => {
    if (!leave || leave.status !== 'pending') return false;
    // Admin can approve/reject any pending leave at any level
    if (isAdmin) return true;
    const isMgmtScoped = isMgmtScopedTo(leave.user_id);
    // Configurable chain (Workflow Builder): match the step at the current level
    if (leaveWorkflow) {
      const step = leaveWorkflow.steps[(leave.current_approval_level || 1) - 1];
      if (!step) return isHR || isMgmtScoped;
      const leaveEmp = employees.find(e => e.user_id === leave.user_id);
      if (step.approver_type === 'reporting_manager') return leaveEmp?.reporting_manager_id === user?.id || myDownstreamIds.has(leave.user_id) || isHR;
      if (step.approver_type === 'hr') return isHR || isMgmtScoped;
      if (step.approver_type === 'admin') return false; // isAdmin already returned true above
      if (step.approver_type === 'specific_user') return step.specific_user_id === user?.id;
      return false;
    }
    // Built-in flow — Level 1: Reporting Manager approves first
    if (leave.current_approval_level === 1) {
      const leaveEmp = employees.find(e => e.user_id === leave.user_id);
      return leaveEmp?.reporting_manager_id === user?.id || myDownstreamIds.has(leave.user_id) || isHR;
    }
    // Level 2: HR/HOD approves (or 'management', within their own hierarchy)
    if (leave.current_approval_level === 2) {
      return isHR || isMgmtScoped;
    }
    return false;
  };

  const handleAction = async () => {
    if (actionType === 'reject' && !comment.trim()) {
      toast.error('Please provide a rejection reason');
      return;
    }

    // Delegates entirely to processLeaveAction — this used to reimplement
    // level-advancement, balance updates, and attendance-marking here
    // client-side, which is how that logic drifted from the backend's own
    // version (wrong Attendance status, no WFH handling, bulk actions not
    // touching balance/attendance at all since they never shared this code).
    // The backend now resolves the approval chain and authorization the
    // same way canApproveLevel() above does, so nothing level/workflow-
    // related needs to be sent from here.
    if (acting) return;
    setActing(true);
    try {
      const res = await base44.functions.invoke('processLeaveAction', {
        leave_id: selectedLeave.id,
        action: actionType,
        note: comment,
      });
      const d = res.data || res;
      if (d?.success === false) {
        toast.error(d.error || 'Action failed');
        return;
      }
      if (d.status === 'level_approved') {
        toast.success(`Level ${d.next_level - 1} approved. Sent to level ${d.next_level} of ${d.total_levels} for ${d.next_level === d.total_levels ? 'final ' : ''}approval.`);
      } else if (d.status === 'approved') {
        toast.success('Leave fully approved.');
      } else {
        toast.success('Leave rejected and balance restored.');
      }
      const decidedId = selectedLeave.id;
      setLeaveRequests(list => list.map(l => (l.id === decidedId ? afterLeaveDecision(l, actionType, d) : l)));
      setSelectedLeave(null);
      setActionType(null);
      setComment('');
      loadData();
    } catch (error) {
      toast.error('Action failed: ' + error.message);
    } finally {
      setActing(false);
    }
  };

  const handleBulkAction = async (action) => {
    if (selectedIds.size === 0) return;
    setBulkProcessing(true);
    try {
      const fn = action === 'approve' ? 'bulkApproveLeave' : 'bulkRejectLeave';
      const payload = action === 'approve'
        ? { leave_ids: [...selectedIds], approved_by: user?.id, comment: 'Bulk approved by HR' }
        : { leave_ids: [...selectedIds], rejected_by: user?.id, reason: 'Bulk rejected by HR' };
      const res = await base44.functions.invoke(fn, payload);
      const r = res.data;
      const succeeded = r.approved ?? r.rejected ?? 0;
      toast.success(`${action === 'approve' ? 'Approved' : 'Rejected'} ${succeeded} leave request(s).`);
      // A multi-level pending request advances one level per bulk-approve
      // call rather than fully completing in one shot — surface that so it
      // doesn't look like nothing happened for those rows.
      if (r.errors?.length) {
        const notFinal = r.errors.filter(e => e.error?.startsWith('This request is at approval level'));
        if (notFinal.length) toast.info(`${notFinal.length} request(s) need approval from a different approver at their current level — not affected by this action.`);
        const other = r.errors.filter(e => !e.error?.startsWith('This request is at approval level'));
        if (other.length) toast.error(`${other.length} request(s) failed: ${other[0].error}`);
      }
      const failed = new Set((r.errors || []).map(e => e.leave_id));
      setLeaveRequests(list => list.map(l => (selectedIds.has(l.id) && !failed.has(l.id)
        ? afterLeaveDecision(l, action, action === 'approve' && (Number(l.current_approval_level) || 1) < 2 ? { status: 'level_approved' } : {}) : l)));
      setSelectedIds(new Set());
      loadData();
    } catch (e) { toast.error('Bulk action failed: ' + e.message); }
    setBulkProcessing(false);
  };

  // Template columns are the active LeavePolicy codes (CL/SL/EL/...) so the
  // import can key strictly on leave_policy_id server-side — the same
  // identifier every other leave-balance read/write path already uses.
  // Prefilled with each employee's CURRENT total_allocated so the sheet
  // doubles as an editable export of what's on file today, not a blank form.
  const downloadBalanceTemplate = async () => {
    // Loaded on demand — xlsx is a ~430KB chunk this page shouldn't pay for
    // until someone actually clicks a Template/Export/Import action.
    const XLSX = await import('xlsx');
    const activeEmployees = employees.filter(e => !['resigned', 'terminated', 'retired'].includes(e.status));
    const currentYear = new Date().getFullYear();
    const header = ['Employee Code', 'Employee Name', 'Department', 'Designation', ...leavePolicies.map(p => p.code)];
    const rows = activeEmployees.map(emp => {
      const row = [emp.employee_code || '', emp.display_name || '', emp.department || '', emp.designation || ''];
      leavePolicies.forEach(p => {
        const bal = leaveBalances[`${emp.user_id}_${p.id}`];
        row.push(bal?.total_allocated ?? '');
      });
      return row;
    });
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
    ws['!cols'] = [{ wch: 14 }, { wch: 24 }, { wch: 18 }, { wch: 20 }, ...leavePolicies.map(() => ({ wch: 8 }))];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Leave Balances');
    XLSX.writeFile(wb, `Leave_Balance_Template_${currentYear}.xlsx`);
  };

  const handleImportBalances = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setImportingBalances(true);
    try {
      const buf = await file.arrayBuffer();
      const XLSX = await import('xlsx');
      const wb = XLSX.read(buf, { type: 'array' });
      // A full multi-sheet Leave Book ledger (e.g. "LEAVE DETAILS JAN-DEC.xlsx",
      // sheets: Other EMP Data / Manager Leave Data / Intern Leave data / Left
      // Employee) is a completely different format from this simple single-sheet
      // importer — it has no "Employee Code" column at all (uses "Card No"
      // instead), so every row would silently fail to match here. Detect that
      // specific file shape up front and point at the right tool instead of
      // just reporting "no rows found" with no explanation.
      const LEAVE_BOOK_SHEET_NAMES = new Set(['other emp data', 'manager leave data', 'intern leave data', 'left employee']);
      const looksLikeLeaveBook = wb.SheetNames.some(n => LEAVE_BOOK_SHEET_NAMES.has(n.trim().toLowerCase()));
      if (looksLikeLeaveBook) {
        toast.error('This looks like the full Leave Book ledger (multiple sheets) — use "Import Leave History" on the Leave History tab instead, which reads all of its sheets.', { duration: 10000 });
        setImportingBalances(false);
        e.target.value = '';
        return;
      }
      const ws = wb.Sheets[wb.SheetNames[0]];
      const parsed = XLSX.utils.sheet_to_json(ws, { defval: '' });
      const rows = parsed
        .map(r => {
          const row = { employee_code: String(r['Employee Code'] || '').trim() };
          leavePolicies.forEach(p => { if (r[p.code] !== undefined && r[p.code] !== '') row[p.code] = r[p.code]; });
          return row;
        })
        .filter(r => r.employee_code);

      if (!rows.length) { toast.error('No valid rows found — check the Employee Code column'); setImportingBalances(false); return; }

      const res = await base44.functions.invoke('importLeaveBalances', { rows, year: new Date().getFullYear() });
      const d = res.data || res;
      if (d.success) {
        toast.success(`Leave balances updated — ${d.created} created, ${d.updated} updated${d.skipped ? `, ${d.skipped} skipped` : ''}`);
        if (d.errors?.length) toast.warning(`${d.errors.length} issue(s) — first: ${d.errors[0].error}`);
        loadData();
      } else toast.error(d.error || 'Import failed');
    } catch (err) {
      toast.error('Import failed: ' + err.message);
    }
    setImportingBalances(false);
    e.target.value = '';
  };

  // ── Leave History (the full month-by-month "Leave Book" ledger) ─────────
  const loadLeaveHistory = async (year = historyYear) => {
    setHistoryLoading(true);
    try {
      const res = await base44.functions.invoke('getLeaveHistory', { year });
      const d = res.data || res;
      if (d.success) setLeaveHistory(d.history || []);
      else toast.error(d.error || 'Failed to load leave history');
    } catch (e) {
      toast.error('Failed to load leave history: ' + e.message);
    }
    setHistoryLoading(false);
  };

  const handleImportHistory = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setImportingHistory(true);
    setHistoryImportResult(null);
    try {
      const { file_url } = await base44.integrations.Core.UploadFile({ file });
      const res = await base44.functions.invoke('importLeaveHistory', { fileUrl: file_url, mode: 'import' });
      const d = res.data || res;
      if (d.success) {
        setHistoryImportResult(d);
        toast.success(`Leave history imported — ${d.leave_balances_created} balances created, ${d.leave_balances_updated} updated, ${d.history_records_created + d.history_records_updated} history records saved`);
        if (d.not_found_count) toast.warning(`${d.not_found_count} employee(s) in the file were not found by Employee ID`);
        setHistoryYear(d.year);
        loadLeaveHistory(d.year);
      } else toast.error(d.error || 'Import failed');
    } catch (err) {
      toast.error('Import failed: ' + err.message);
    }
    setImportingHistory(false);
    e.target.value = '';
  };

  // Leave Requests → Excel (HR / admin). Uses the filters on this tab (status, leave type, search) plus an optional date range.
  const downloadLeaveRequests = async () => {
    setExportingRequests(true);
    try {
      const res = await base44.functions.invoke('exportLeaveRequests', { status: filterStatus, policy_code: filterPolicy, search, from: reqFrom || undefined, to: reqTo || undefined });
      const d = res.data || res;
      if (!d.success) { toast.error(d.error || 'Leave requests export failed'); setExportingRequests(false); return; }
      const bytes = Uint8Array.from(atob(d.base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = d.filename; a.click(); URL.revokeObjectURL(url);
      toast.success(`Exported ${d.total} leave request${d.total === 1 ? '' : 's'} — ${d.by_status.approved} approved, ${d.by_status.pending} pending, ${d.by_status.rejected} rejected`);
    } catch (e) { toast.error('Leave requests export error: ' + e.message); }
    setExportingRequests(false);
  };

  const downloadLeaveMuster = async () => {
    setExportingMuster(true);
    try {
      toast.info('Generating leave history muster…');
      const res = await base44.functions.invoke('exportLeaveHistoryMuster', { year: historyYear, month: musterMonth });
      const d = res.data || res;
      if (!d.success) { toast.error(d.error || 'Leave muster export failed'); setExportingMuster(false); return; }
      const bytes = Uint8Array.from(atob(d.base64), c => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = d.filename; a.click();
      URL.revokeObjectURL(url);
      toast.success(`Leave muster exported — ${d.total_employees} employees, ${d.total_leave_days} approved leave days${d.pending_leave_days ? `, ${d.pending_leave_days} pending approval` : ''}${d.rejected_leave_days ? `, ${d.rejected_leave_days} rejected` : ''}`);
    } catch (e) { toast.error('Leave muster export error: ' + e.message); }
    setExportingMuster(false);
  };

  const downloadLeaveHistory = async () => {
    if (!leaveHistory.length) { toast.error('No leave history loaded for this year yet'); return; }
    const XLSX = await import('xlsx');
    const header = ['Employee Code', 'Employee Name', 'Designation', 'Source', 'EL Allocated', 'EL Taken', 'EL Available', 'CL Allocated', 'CL Taken', 'CL Available', 'SL Allocated', 'SL Taken', 'SL Available',
      ...leaveHistory[0].months.flatMap(m => [`${m.month} Working Day`, `${m.month} Taken EL`, `${m.month} Taken CL`, `${m.month} Taken SL`, `${m.month} Balance EL`, `${m.month} Balance CL`, `${m.month} Balance SL`])];
    const rows = leaveHistory.map(h => {
      const el = h.leaves?.EL, cl = h.leaves?.CL, sl = h.leaves?.SL;
      return [
        h.employee_code, h.employee_name, h.designation || '', h.source_sheet || '',
        el?.total_allocated ?? '', el?.taken ?? '', el?.available ?? '',
        cl?.total_allocated ?? '', cl?.taken ?? '', cl?.available ?? '',
        sl?.total_allocated ?? '', sl?.taken ?? '', sl?.available ?? '',
        ...h.months.flatMap(m => [m.working_day ?? '', m.taken_el ?? '', m.taken_cl ?? '', m.taken_sl ?? '', m.balance_el ?? '', m.balance_cl ?? '', m.balance_sl ?? '']),
      ];
    });
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Leave History ${historyYear}`);
    XLSX.writeFile(wb, `Leave_History_${historyYear}.xlsx`);
  };

  if (loading) return <div className="flex items-center justify-center h-screen">Loading...</div>;

  const searchQ = search.trim().toLowerCase();
  const filteredRequests = leaveRequests.filter(l => {
    const statusMatch = filterStatus === 'all' || l.status === filterStatus;
    const policyMatch = filterPolicy === 'all' || (leavePolicies.find(p => p.id === l.leave_policy_id)?.code === filterPolicy);
    if (!statusMatch || !policyMatch) return false;
    if (!searchQ) return true;
    const emp = employees.find(e => e.user_id === l.user_id);
    return (emp?.display_name || '').toLowerCase().includes(searchQ)
      || (emp?.employee_code || '').toLowerCase().includes(searchQ)
      || (emp?.department || '').toLowerCase().includes(searchQ)
      || (l.reason || '').toLowerCase().includes(searchQ);
  });

  const pendingL1 = leaveRequests.filter(l => l.status === 'pending' && l.current_approval_level === 1).length;
  const pendingL2 = leaveRequests.filter(l => l.status === 'pending' && l.current_approval_level === 2).length;
  const approvedCount = leaveRequests.filter(l => l.status === 'approved').length;

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Leave Management</h1>
            <p className="text-gray-500 text-sm mt-1">Review and approve employee leave requests</p>
          </div>
        </div>

        <Tabs defaultValue="requests" className="space-y-6" onValueChange={(v) => { if (v === 'history' && !leaveHistory.length) loadLeaveHistory(); }}>
          <TabsList>
            <TabsTrigger value="requests">Leave Requests</TabsTrigger>
            {isHR && <TabsTrigger value="balances">Employee Balances</TabsTrigger>}
            {isHR && <TabsTrigger value="history">Leave History</TabsTrigger>}
            {isHR && <TabsTrigger value="allocate">Allocate Leaves</TabsTrigger>}
            {isHR && <TabsTrigger value="credits">Leave Credits</TabsTrigger>}
            {isHR && <TabsTrigger value="policies">Leave Policies</TabsTrigger>}
            {isHR && <TabsTrigger value="onBehalf">Apply on Behalf</TabsTrigger>}
          </TabsList>

          {isHR && (
            <TabsContent value="balances">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between flex-wrap gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Users className="w-4 h-4" /> Employee Leave Balances — {new Date().getFullYear()}
                  </CardTitle>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={downloadBalanceTemplate}>
                      <Download className="w-3.5 h-3.5 mr-1" /> Download Template
                    </Button>
                    <input ref={balanceFileInputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportBalances} />
                    <Button size="sm" onClick={() => balanceFileInputRef.current?.click()} disabled={importingBalances}
                      className="bg-emerald-600 hover:bg-emerald-600 hover:brightness-95 text-white">
                      {importingBalances ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Upload className="w-3.5 h-3.5 mr-1" />}
                      {importingBalances ? 'Importing…' : 'Import Balances'}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-xs text-gray-500 mb-3">Download the template to get every active employee with their current balances pre-filled, edit the leave-type columns (e.g. CL/SL/EL), then re-upload to update balances in bulk. Existing used/pending days are preserved — only the total allocation changes. <strong>Have the full multi-sheet Leave Book ledger instead</strong> (e.g. "LEAVE DETAILS JAN-DEC.xlsx")? Use <strong>Import Leave History</strong> on the Leave History tab — this simple importer only reads one sheet and won't accept it.</p>
                  <div className="relative mb-3 max-w-sm">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <Input
                      value={balanceSearch}
                      onChange={e => setBalanceSearch(e.target.value)}
                      placeholder="Search name, code, department..."
                      className="pl-9"
                    />
                    {balanceSearch && (
                      <button type="button" onClick={() => setBalanceSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left">
                          <th className="pb-2 font-semibold text-gray-700 pr-4">Employee</th>
                          <th className="pb-2 font-semibold text-gray-700 pr-4">Dept</th>
                          {leavePolicies.map(p => (
                            <th key={p.id} className="pb-2 font-semibold text-gray-700 pr-4 text-center whitespace-nowrap">
                              {p.code}
                              <span className="block text-xs font-normal text-gray-500">{p.name}</span>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {employees.filter(e => {
                          if (['resigned', 'terminated', 'retired'].includes(e.status)) return false;
                          const q = balanceSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (e.display_name || '').toLowerCase().includes(q)
                            || (e.employee_code || '').toLowerCase().includes(q)
                            || (e.department || '').toLowerCase().includes(q);
                        }).map(emp => (
                          <tr key={emp.id} className="border-b hover:bg-gray-50 transition-colors">
                            <td className="py-2 pr-4">
                              <div className="font-medium text-gray-900">{emp.display_name}</div>
                              <div className="text-xs text-gray-500">{emp.employee_code}</div>
                            </td>
                            <td className="py-2 pr-4 text-gray-600 text-xs">{emp.department}</td>
                            {leavePolicies.map(p => {
                              const bal = leaveBalances[`${emp.user_id}_${p.id}`];
                              const avail = bal?.available ?? '—';
                              const total = bal?.total_allocated ?? '—';
                              const used  = bal?.used ?? 0;
                              const low   = typeof avail === 'number' && avail <= 1;
                              return (
                                <td key={p.id} className="py-2 pr-4 text-center">
                                  {bal ? (
                                    <div>
                                      <span className={`font-semibold ${low ? 'text-red-600' : 'text-green-700'}`}>{avail}</span>
                                      <span className="text-gray-400">/{total}</span>
                                      {used > 0 && <div className="text-xs text-gray-400">Used: {used}</div>}
                                    </div>
                                  ) : (
                                    <span className="text-gray-300 text-xs">Not set</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {employees.length === 0 && (
                      <p className="text-center text-gray-400 py-8">No employees found</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          )}

          {isHR && (
            <TabsContent value="history">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between flex-wrap gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FileText className="w-4 h-4" /> Leave History — {historyYear}
                  </CardTitle>
                  <div className="flex flex-wrap gap-2 items-center">
                    <Select value={String(historyYear)} onValueChange={(v) => { const y = Number(v); setHistoryYear(y); loadLeaveHistory(y); }}>
                      <SelectTrigger className="w-24 h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {[historyYear + 1, historyYear, historyYear - 1, historyYear - 2].filter((y, i, a) => a.indexOf(y) === i).map(y => (
                          <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" onClick={downloadLeaveHistory} disabled={!leaveHistory.length}>
                      <Download className="w-3.5 h-3.5 mr-1" /> Download Leave Details
                    </Button>
                    <Select value={musterMonth} onValueChange={setMusterMonth}>
                      <SelectTrigger className="w-32 h-9"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Full year</SelectItem>
                        {['January','February','March','April','May','June','July','August','September','October','November','December'].map((mn, i) => (
                          <SelectItem key={mn} value={String(i + 1)}>{mn}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" onClick={downloadLeaveMuster} disabled={exportingMuster}>
                      {exportingMuster ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Download className="w-3.5 h-3.5 mr-1" />}
                      Leave History Muster
                    </Button>
                    <input ref={historyFileInputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportHistory} />
                    <Button size="sm" onClick={() => historyFileInputRef.current?.click()} disabled={importingHistory}
                      className="bg-emerald-600 hover:bg-emerald-600 hover:brightness-95 text-white">
                      {importingHistory ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Upload className="w-3.5 h-3.5 mr-1" />}
                      {importingHistory ? 'Importing…' : 'Import Leave History'}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-xs text-gray-500 mb-3">
                    Import the full Leave Book workbook (e.g. "LEAVE DETAILS JAN-DEC.xlsx" — sheets: Other EMP Data / Manager Leave Data / Intern Leave data / Left Employee) to set every employee's EL/CL/SL balance from the ledger and save the month-by-month history below. Re-importing the same file is safe — unchanged balances are left untouched.
                  </p>
                  <LeaveImportUndo onChanged={() => { loadLeaveHistory(historyYear); }} />
                  {historyImportResult && (
                    <div className="mb-4 grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                      <div className="bg-green-50 border border-green-100 rounded-lg p-2"><p className="text-lg font-bold text-green-700">{historyImportResult.leave_balances_created}</p><p className="text-green-600">Balances Created</p></div>
                      <div className="bg-blue-50 border border-blue-100 rounded-lg p-2"><p className="text-lg font-bold text-primary">{historyImportResult.leave_balances_updated}</p><p className="text-primary">Balances Updated</p></div>
                      <div className="bg-gray-50 border border-gray-100 rounded-lg p-2"><p className="text-lg font-bold text-gray-700">{historyImportResult.leave_balances_unchanged}</p><p className="text-gray-600">Unchanged</p></div>
                      <div className="bg-red-50 border border-red-100 rounded-lg p-2"><p className="text-lg font-bold text-red-700">{historyImportResult.not_found_count}</p><p className="text-red-600">Not Found</p></div>
                    </div>
                  )}
                  {historyLoading ? (
                    <div className="flex items-center justify-center py-8 gap-2 text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Loading leave history…</div>
                  ) : leaveHistory.length === 0 ? (
                    <p className="text-center text-gray-400 py-8">No leave history imported for {historyYear} yet</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b text-left">
                            <th className="pb-2 font-semibold text-gray-700 pr-4">Employee</th>
                            <th className="pb-2 font-semibold text-gray-700 pr-4">Source</th>
                            <th className="pb-2 font-semibold text-gray-700 pr-4 text-center">EL</th>
                            <th className="pb-2 font-semibold text-gray-700 pr-4 text-center">CL</th>
                            <th className="pb-2 font-semibold text-gray-700 pr-4 text-center">SL</th>
                            <th className="pb-2 font-semibold text-gray-700 pr-4"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {leaveHistory.map(h => (
                            <React.Fragment key={h.user_id}>
                              <tr className="border-b hover:bg-gray-50 transition-colors">
                                <td className="py-2 pr-4">
                                  <div className="font-medium text-gray-900">{h.employee_name}{h.is_left_employee && <Badge className="ml-2 bg-gray-100 text-gray-600 text-xs">Left</Badge>}</div>
                                  <div className="text-xs text-gray-500">{h.employee_code} · {h.designation}</div>
                                </td>
                                <td className="py-2 pr-4 text-xs text-gray-500">{h.source_sheet}</td>
                                {['EL', 'CL', 'SL'].map(lt => {
                                  const l = h.leaves?.[lt];
                                  return (
                                    <td key={lt} className="py-2 pr-4 text-center">
                                      {l ? <span><span className="font-semibold text-green-700">{l.available}</span><span className="text-gray-400">/{l.total_allocated}</span></span> : <span className="text-gray-300 text-xs">—</span>}
                                    </td>
                                  );
                                })}
                                <td className="py-2 pr-4">
                                  <Button size="sm" variant="ghost" onClick={() => setExpandedHistoryUser(expandedHistoryUser === h.user_id ? null : h.user_id)}>
                                    {expandedHistoryUser === h.user_id ? 'Hide months' : 'Show months'}
                                  </Button>
                                </td>
                              </tr>
                              {expandedHistoryUser === h.user_id && (
                                <tr>
                                  <td colSpan={6} className="pb-3">
                                    <div className="overflow-x-auto bg-gray-50 rounded-lg p-2">
                                      <table className="text-xs w-full">
                                        <thead>
                                          <tr className="text-gray-500">
                                            <th className="px-2 py-1 text-left">Month</th>
                                            <th className="px-2 py-1 text-center">Working Days</th>
                                            <th className="px-2 py-1 text-center">Taken EL</th>
                                            <th className="px-2 py-1 text-center">Taken CL</th>
                                            {h.leaves?.SL && <th className="px-2 py-1 text-center">Taken SL</th>}
                                            <th className="px-2 py-1 text-center">Balance EL</th>
                                            <th className="px-2 py-1 text-center">Balance CL</th>
                                            {h.leaves?.SL && <th className="px-2 py-1 text-center">Balance SL</th>}
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {h.months.map(m => (
                                            <tr key={m.month} className="border-t border-gray-200">
                                              <td className="px-2 py-1 font-medium">{m.month}</td>
                                              <td className="px-2 py-1 text-center">{m.working_day ?? '—'}</td>
                                              <td className="px-2 py-1 text-center">{m.taken_el ?? '—'}</td>
                                              <td className="px-2 py-1 text-center">{m.taken_cl ?? '—'}</td>
                                              {h.leaves?.SL && <td className="px-2 py-1 text-center">{m.taken_sl ?? '—'}</td>}
                                              <td className="px-2 py-1 text-center">{m.balance_el ?? '—'}</td>
                                              <td className="px-2 py-1 text-center">{m.balance_cl ?? '—'}</td>
                                              {h.leaves?.SL && <td className="px-2 py-1 text-center">{m.balance_sl ?? '—'}</td>}
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          )}

          {isHR && (
            <TabsContent value="policies">
              <LeavePolicyManager onUpdate={loadData} />
            </TabsContent>
          )}

          {isHR && (
            <TabsContent value="onBehalf">
              <HRApplyOnBehalf employees={employees} leavePolicies={leavePolicies} loadData={loadData} user={user} />
            </TabsContent>
          )}

          {isHR && (
            <TabsContent value="credits">
              <LeaveCreditsAll policies={leavePolicies} />
            </TabsContent>
          )}

          <TabsContent value="allocate">
            <LeaveAllocationPanel employees={employees} leavePolicies={leavePolicies} />
          </TabsContent>

          <TabsContent value="requests" className="space-y-6">

            {/* Stats */}
            <div className="grid md:grid-cols-4 gap-4">
              {[
                { label: 'Pending (Manager)', value: pendingL1, color: 'text-yellow-600', filterVal: 'pending' },
                { label: 'Pending (HR/HOD)', value: pendingL2, color: 'text-orange-600', filterVal: 'pending' },
                { label: 'Approved', value: approvedCount, color: 'text-green-600', filterVal: 'approved' },
                { label: 'Total', value: leaveRequests.length, color: 'text-primary', filterVal: 'all' }
              ].map((s, i) => (
                <Card key={i} className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => setFilterStatus(s.filterVal)}>
                  <CardContent className="p-5 text-center">
                    <p className={`text-3xl font-bold ${s.color}`}>{s.value}</p>
                    <p className="text-xs text-gray-500 mt-1">{s.label}</p>
                    <p className="text-xs text-gray-400">Click to filter</p>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Bulk Actions */}
            {(isHR || isManagement) && selectedIds.size > 0 && (
              <div className="flex items-center gap-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                <span className="text-sm font-medium text-blue-800">{selectedIds.size} selected</span>
                <Button size="sm" className="bg-green-600 hover:bg-green-600 hover:brightness-95" disabled={bulkProcessing} onClick={() => handleBulkAction('approve')}>
                  <CheckCheck className="w-4 h-4 mr-1" /> Bulk Approve
                </Button>
                <Button size="sm" variant="destructive" disabled={bulkProcessing} onClick={() => handleBulkAction('reject')}>
                  <XCircle className="w-4 h-4 mr-1" /> Bulk Reject
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>Clear</Button>
              </div>
            )}

            {/* Filters */}
            <div className="flex gap-3 items-center flex-wrap">
              <Filter className="w-4 h-4 text-gray-500" />
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <Input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search name, code, department, reason..."
                  className="pl-9 pr-8"
                />
                {search && (
                  <button type="button" onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="approved">Approved</SelectItem>
                  <SelectItem value="rejected">Rejected</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filterPolicy} onValueChange={setFilterPolicy}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Leave Types</SelectItem>
                  {leavePolicies.map(p => <SelectItem key={p.id} value={p.code}>{p.code} – {p.name}</SelectItem>)}
                </SelectContent>
              </Select>
              {isHR && (
                <>
                  <div className="flex items-center gap-1 text-xs text-gray-500">
                    <span>Leave from</span>
                    <Input type="date" value={reqFrom} onChange={e => setReqFrom(e.target.value)} className="h-9 w-36" />
                    <span>to</span>
                    <Input type="date" value={reqTo} onChange={e => setReqTo(e.target.value)} className="h-9 w-36" />
                  </div>
                  <Button size="sm" variant="outline" onClick={downloadLeaveRequests} disabled={exportingRequests} title="Download the requests below (current filters and dates) as a colour-coded Excel file">
                    {exportingRequests ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Download className="w-4 h-4 mr-1" />}
                    Export to Excel
                  </Button>
                </>
              )}
            </div>

            {/* Leave Requests */}
            <Card>
              <CardHeader>
                <CardTitle>Leave Requests ({filteredRequests.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {isHR && filteredRequests.some(l => l.status === 'pending') && (
                    <label className="flex items-center gap-2 pb-2 border-b py-2 -my-2 cursor-pointer">
                      <input type="checkbox" className="w-4 h-4"
                        checked={filteredRequests.filter(l=>l.status==='pending').every(l=>selectedIds.has(l.id))}
                        onChange={e => {
                          const pending = filteredRequests.filter(l=>l.status==='pending').map(l=>l.id);
                          setSelectedIds(e.target.checked ? new Set(pending) : new Set());
                        }} />
                      <span className="text-xs text-gray-500">Select all pending</span>
                    </label>
                  )}

                  {filteredRequests.map(leave => {
                    const emp = employees.find(e => e.user_id === leave.user_id);
                    const policy = leavePolicies.find(p => p.id === leave.leave_policy_id);
                    const canAct = canApproveLevel(leave);

                    return (
                      <div key={leave.id} className={`border rounded-lg p-4 ${selectedIds.has(leave.id) ? 'border-primary bg-blue-50' : canAct ? 'border-blue-200 bg-blue-50/30' : ''}`}>
                        <div className="flex flex-wrap justify-between items-start gap-4">
                          {isHR && leave.status === 'pending' && (
                            <label className="p-2.5 -m-2.5 -mr-1 flex-shrink-0 cursor-pointer">
                              <input type="checkbox" className="w-4 h-4 block"
                                checked={selectedIds.has(leave.id)}
                                onChange={e => { const s = new Set(selectedIds); e.target.checked ? s.add(leave.id) : s.delete(leave.id); setSelectedIds(s); }} />
                            </label>
                          )}
                          <div className="flex-1">
                            <div className="flex items-center gap-3 mb-2">
                              <div className="w-9 h-9 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 font-semibold text-sm">
                                 {emp?.display_name?.charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <p className="font-semibold">{emp?.display_name} {emp?.employee_code && <span className="text-xs font-normal text-gray-400">({emp.employee_code})</span>}</p>
                                <p className="text-xs text-gray-500">{emp?.designation} · {emp?.department}</p>
                              </div>
                            </div>

                            <div className="ml-12 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${POLICY_COLORS[policy?.code] || 'bg-gray-100'}`}>{policy?.code}</span>
                                <span className="font-medium text-sm">{policy?.name}</span>
                                <Badge className={leaveStage(leave) === 'manager_approved' ? 'bg-blue-100 text-blue-800' : STATUS_COLORS[leave.status]}>{leaveStageLabel(leave)}</Badge>
                                {leave.status === 'pending' && (
                                  <Badge className={leave.current_approval_level === 1 ? 'bg-yellow-100 text-yellow-800' : 'bg-orange-100 text-orange-800'}>
                                    <Clock className="w-3 h-3 mr-1 inline" />
                                    {leave.current_approval_level === 1 ? 'Awaiting Manager' : 'Awaiting HR/HOD'}
                                  </Badge>
                                )}
                                {/* Leave balance for this policy */}
                                {(() => {
                                  const bal = balanceFor(balanceRows.filter(b => b.user_id === leave.user_id), leave.leave_policy_id, Number(String(leave.start_date).slice(0, 4)));
                                  if (!bal) return null;
                                  const avail = bal.available ?? 0;
                                  const total = bal.total_allocated ?? 0;
                                  const color = avail < leave.total_days ? 'text-red-600' : 'text-green-700';
                                  return (
                                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100 ${color}`}>
                                      Balance: {avail}/{total} days
                                    </span>
                                  );
                                })()}
                              </div>
                              <p className="text-sm text-gray-600">
                                {safeDate(leave.start_date, 'MMM d')} – {safeDate(leave.end_date, 'MMM d, yyyy')}
                                <span className="ml-2 font-medium">{leave.total_days} day(s)</span>
                                {leave.half_day && <span className="ml-2 text-xs bg-orange-100 text-orange-700 px-1.5 rounded">Half Day</span>}
                              </p>
                              <p className="text-sm text-gray-600">{leave.reason}</p>

                              <LeaveTimeline leave={leave} applicantName={employees.find(e => e.user_id === leave.user_id)?.display_name} resolveApprover={approverNameFor(leave)} />

                            </div>
                          </div>

                          {canAct && (
                            <div className="flex gap-2">
                              <Button size="sm" className="bg-green-600 hover:bg-green-600 hover:brightness-95"
                                onClick={() => { setSelectedLeave(leave); setActionType('approve'); }}>
                                <Check className="w-4 h-4 mr-1" />
                                {leave.current_approval_level === 1 ? 'Approve (L1)' : 'Final Approve'}
                              </Button>
                              <Button size="sm" variant="destructive"
                                onClick={() => { setSelectedLeave(leave); setActionType('reject'); }}>
                                <X className="w-4 h-4 mr-1" /> Reject
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {filteredRequests.length === 0 && (
                    <p className="text-center text-gray-500 py-8">No leave requests found</p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* Action Dialog */}
      <Dialog open={!!selectedLeave} onOpenChange={() => { setSelectedLeave(null); setActionType(null); setComment(''); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{actionType === 'approve' ? '✓ Approve Leave Request' : '✗ Reject Leave Request'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {selectedLeave && (
              <div className="bg-gray-50 rounded-lg p-3 text-sm">
                <p><strong>Employee:</strong> {employees.find(e => e.user_id === selectedLeave.user_id)?.display_name} {employees.find(e => e.user_id === selectedLeave.user_id)?.employee_code && `(${employees.find(e => e.user_id === selectedLeave.user_id)?.employee_code})`}</p>
                <p><strong>Leave Type:</strong> {leavePolicies.find(p => p.id === selectedLeave.leave_policy_id)?.name}</p>
                <p><strong>Duration:</strong> {selectedLeave.total_days} day(s) — {safeDate(selectedLeave.start_date, 'MMM d')} to {safeDate(selectedLeave.end_date, 'MMM d, yyyy')}</p>
                {actionType === 'approve' && selectedLeave.current_approval_level === 1 && (
                  <p className="mt-2 text-primary text-xs">This will move the request to Level 2 (HR/HOD) for final approval.</p>
                )}
              </div>
            )}
            <div>
              <label className="text-sm font-medium">{actionType === 'reject' ? 'Rejection Reason *' : 'Comments (Optional)'}</label>
              <Textarea value={comment} onChange={(e) => setComment(e.target.value)}
                placeholder={actionType === 'reject' ? 'Enter reason for rejection...' : 'Optional comments...'}
                rows={3} className="mt-1" />
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => { setSelectedLeave(null); setActionType(null); setComment(''); }}>
                Cancel
              </Button>
              <Button
                className={actionType === 'approve' ? 'bg-green-600 hover:bg-green-600 hover:brightness-95' : ''}
                variant={actionType === 'reject' ? 'destructive' : 'default'}
                disabled={acting} onClick={handleAction}>
                {acting ? 'Saving…' : actionType === 'approve' ? 'Confirm Approval' : 'Confirm Rejection'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}