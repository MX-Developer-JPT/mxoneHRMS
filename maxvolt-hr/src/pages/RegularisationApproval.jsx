import DataExportBar from '@/components/mis/DataExportBar';
import React, { useState, useEffect, useRef } from 'react';
import useAutoRefresh from '@/lib/useAutoRefresh';
import { afterRegDecision } from '@/lib/requestStatus';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, XCircle, RotateCcw, Clock, Filter, Users, Eye, FileText, Calendar, AlertCircle, ChevronsUpDown, Check, Search, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { toast } from 'sonner';
import { format } from 'date-fns';
import { safeDate } from '@/lib/dateUtils';
import { resolveHierarchy, isDirectReport } from '@/lib/hierarchy';

const REASON_LABELS = {
  missed_punch: 'Missed Punch', biometric_failure: 'Biometric Failure',
  official_duty: 'Official Duty', work_from_home: 'Work from Home',
  emergency: 'Emergency', other: 'Other'
};

const statusConfig = {
  pending: { color: 'bg-yellow-100 text-yellow-800', label: 'Pending' },
  manager_approved: { color: 'bg-blue-100 text-blue-800', label: 'Manager Approved' },
  hr_approved: { color: 'bg-indigo-100 text-indigo-800', label: 'HR Approved' },
  completed: { color: 'bg-green-100 text-green-800', label: 'Completed' },
  rejected: { color: 'bg-red-100 text-red-800', label: 'Rejected' },
  sent_back: { color: 'bg-orange-100 text-orange-800', label: 'Sent Back' }
};

export default function RegularisationApproval() {
  const [user, setUser] = useState(null);
  const [userRole, setUserRole] = useState('');
  const [requests, setRequests] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [actionDialog, setActionDialog] = useState(null); // { request, action }
  const [comment, setComment] = useState('');
  const [processing, setProcessing] = useState(false);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterEmployee, setFilterEmployee] = useState('all');
  const [filterDept, setFilterDept] = useState('all');
  const [regEmpOpen, setRegEmpOpen] = useState(false);
  const [departments, setDepartments] = useState([]);
  const [bulkSelected, setBulkSelected] = useState([]);

  useEffect(() => { loadData(); }, []);
  useAutoRefresh(() => loadData(), '/RegularisationApproval');
  const healed = useRef(false);
  // the new status shows the moment the server confirms it; the full list is read again behind it
  const showDecision = (id, status) => setRequests(list => list.map(r => (r.id === id ? afterRegDecision(r, status) : r)));

  const loadData = async () => {
    try {
      const currentUser = await base44.auth.me();
      setUser(currentUser);
      const role = currentUser.custom_role || currentUser.role;
      setUserRole(role);

      // 'management' deliberately excluded here (was previously lumped in
      // with hr/admin, seeing every employee's requests org-wide) — it now
      // falls into the same downstream-hierarchy visibility branch below as
      // 'manager', matching the scoping entities.js/processRegularisation
      // now enforce server-side (isInManagementDownstream).
      const isHR = role === 'hr' || role === 'admin';
      const [allReqs, empRecords, deptRecords] = await Promise.all([
        base44.entities.AttendanceRegularisation.list('-created_date', 500),
        base44.entities.Employee.list(),
        base44.entities.Department.list(),
      ]);

      let filtered = allReqs;
      if (!isHR) {
        // Visibility is hierarchical — sees regularisation requests from
        // their whole downstream team (direct + indirect reports), all
        // statuses. This is VISIBILITY only: for a plain 'manager' the
        // per-request canManagerAct check below independently requires the
        // request's employee to be a DIRECT report before showing Approve/
        // Reject/Send Back, so an indirect report's request is visible but
        // read-only — 'management' gets full action authority anywhere in
        // this same downstream set instead (see canFullyAct below).
        const { downstreamIds } = resolveHierarchy(currentUser.id, empRecords);
        filtered = allReqs.filter(r => downstreamIds.has(r.user_id));
      }

      setRequests(filtered);
      setEmployees(empRecords);
      setDepartments(deptRecords);
      setUsers([]);

      // One-time self-heal: requests approved before the attendance-sync fix
      // shipped never got their Attendance record updated, so the employee
      // still shows absent despite an approved request. Runs silently and
      // is idempotent (skips anything already regularised), so it's safe to
      // fire on every HR/admin/management page load.
      if (isHR && !healed.current) {
        healed.current = true;
        base44.functions.invoke('backfillRegularisedAttendance', {}).then(r => {
          if (r?.data?.fixed > 0) {
            toast.success(`Synced ${r.data.fixed} previously-approved regularisation${r.data.fixed === 1 ? '' : 's'} to attendance`);
          }
        }).catch(() => {});
      }
    } catch (e) { console.error(e); }
    setLoading(false);
  };

  const isHR = ['hr', 'admin'].includes(userRole);
  const isManagementRole = userRole === 'management';
  const isManager = userRole === 'manager';
  // 'management' gets full-approver authority (same as HR) but only for
  // employees within their own downstream hierarchy — computed once here
  // and checked per-employee-group/per-request below via canFullyAct(uid),
  // mirroring processRegularisation's isManagementInHierarchy on the backend.
  const managementDownstreamIds = isManagementRole ? resolveHierarchy(user?.id, employees).downstreamIds : null;
  // Direct OR indirect reporting manager — anyone up the employee's chain.
  const myDownstreamIds = user?.id ? resolveHierarchy(user.id, employees).downstreamIds : new Set();
  const canFullyAct = (uid) => isHR || (isManagementRole && !!managementDownstreamIds?.has(uid));

  // Role sent to backend: admin/hr/management → 'hr' (full approve), manager → 'manager' (step-1)
  // Note: processRegularisation ignores this client-supplied value for
  // actual authorization (derives role server-side) — kept only for
  // display/logging purposes.
  const approvalRole = (isHR || isManagementRole) ? 'hr' : 'manager';

  const handleAction = async () => {
    if (!actionDialog) return;
    setProcessing(true);
    try {
      const role = approvalRole;
      const response = await base44.functions.invoke('processRegularisation', {
        regularisation_id: actionDialog.request.id,
        action: actionDialog.action,
        comment,
        role
      });
      if (response.data?.success) {
        showDecision(actionDialog.request.id, response.data.status);
        toast.success(`Request ${actionDialog.action} successfully`);
        setActionDialog(null);
        setComment('');
        setBulkSelected([]);
        loadData();
      } else {
        toast.error(response.data?.error || 'Action failed');
      }
    } catch (e) {
      toast.error('Error: ' + e.message);
    }
    setProcessing(false);
  };

  const handleBulkAction = async (action, ids = bulkSelected, bulkCommentText = '') => {
    if (!ids.length) { toast.error('Select requests first'); return; }
    setProcessing(true);
    let successCount = 0;
    const role = approvalRole;
    const commentToSend = bulkCommentText.trim() || 'Bulk action';
    for (const id of ids) {
      try {
        const res = await base44.functions.invoke('processRegularisation', { regularisation_id: id, action, comment: commentToSend, role });
        if (res.data?.success) { successCount++; showDecision(id, res.data.status); }
      } catch (e) { console.error(e); }
    }
    toast.success(`${successCount}/${ids.length} requests ${action}d`);
    setBulkSelected([]);
    setProcessing(false);
    loadData();
  };

  const [bulkCommentDialog, setBulkCommentDialog] = useState(null); // { ids }
  const [bulkComment, setBulkComment] = useState('');

  // Bulk approve skipped the mandatory-comment dialog entirely (it always
  // sent a hardcoded 'Bulk action' comment) — a manager could bulk-approve
  // without ever being asked to justify it, defeating the whole point of
  // the single-approval requirement above. Any id in this batch that a
  // reporting manager (not a full HR/management approver) is deciding now
  // requires a real comment before the batch proceeds; that one comment is
  // applied to every request in the batch.
  const openBulkApprove = (ids) => {
    const needsComment = ids.some(id => {
      const req = requests.find(r => r.id === id);
      return req && !canFullyAct(req.user_id);
    });
    if (needsComment) {
      setBulkComment('');
      setBulkCommentDialog({ ids });
    } else {
      handleBulkAction('approve', ids);
    }
  };

  const getEmployeeName = (userId) => employees.find(e => e.user_id === userId)?.display_name || 'Unknown';
  const getEmployeeDept = (userId) => employees.find(e => e.user_id === userId)?.department || '';


  const searchQ = search.trim().toLowerCase();
  const filtered = requests.filter(r => {
    const matchStatus = filterStatus === 'all' || r.status === filterStatus;
    const matchEmp = filterEmployee === 'all' || r.user_id === filterEmployee;
    const dept = getEmployeeDept(r.user_id);
    const matchDept = filterDept === 'all' || dept === filterDept;
    if (!matchStatus || !matchEmp || !matchDept) return false;
    if (!searchQ) return true;
    const emp = employees.find(e => e.user_id === r.user_id);
    return (emp?.display_name || '').toLowerCase().includes(searchQ)
      || (emp?.employee_code || '').toLowerCase().includes(searchQ)
      || (dept || '').toLowerCase().includes(searchQ)
      || (REASON_LABELS[r.reason_category] || r.reason_category || '').toLowerCase().includes(searchQ)
      || (r.reason || '').toLowerCase().includes(searchQ);
  });

  // `filtered` is already scoped to the viewer's visible set (org-wide for
  // HR/admin, downstream hierarchy for management/manager) — so treating a
  // management viewer the same as HR here (once something IS in `filtered`,
  // it's already confirmed in-hierarchy) is safe.
  const pending = filtered.filter(r => r.status === 'pending' || ((isHR || isManagementRole) && r.status === 'manager_approved'));

  if (loading) return <div className="flex items-center justify-center h-screen"><div className="w-8 h-8 border-4 border-blue-200 border-t-primary rounded-full animate-spin" /></div>;

  // Group filtered requests by employee (computed outside JSX to avoid IIFE-in-JSX issues)
  const employeeGroups = Object.entries(
    filtered.reduce((acc, req) => {
      if (!acc[req.user_id]) acc[req.user_id] = [];
      acc[req.user_id].push(req);
      return acc;
    }, {})
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4 md:p-6">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold">Regularisation Approvals</h1>
            <p className="text-gray-600 mt-1">{isHR ? 'HR Dashboard — all employee requests' : isManagementRole ? 'Requests for your direct and indirect team' : 'Approve or reject team regularisation requests'}</p>
          </div>
          <div className="flex items-center gap-2">
            {bulkSelected.length > 0 && (
              <>
                <span className="text-sm text-gray-600">{bulkSelected.length} selected</span>
                <Button size="sm" className="bg-green-600 hover:bg-green-600 hover:brightness-95 h-8" onClick={() => openBulkApprove(bulkSelected)} disabled={processing}>
                  <CheckCircle2 className="w-3 h-3 mr-1" /> Bulk Approve
                </Button>
                <Button size="sm" variant="destructive" className="h-8" onClick={() => handleBulkAction('reject')} disabled={processing}>
                  <XCircle className="w-3 h-3 mr-1" /> Bulk Reject
                </Button>
              </>
            )}
          </div>
        </div>

        {(isHR || isManagementRole) && <DataExportBar fn="exportRegularisationData" label="Export regularisation requests" statuses={[['pending','Pending'],['manager_approved','Manager approved'],['completed','Approved'],['rejected','Rejected']]} />}

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Pending', count: requests.filter(r => r.status === 'pending').length, color: 'text-yellow-600', filterVal: 'pending' },
            { label: 'Manager Approved', count: requests.filter(r => r.status === 'manager_approved').length, color: 'text-primary', filterVal: 'manager_approved' },
            { label: 'Completed', count: requests.filter(r => r.status === 'completed').length, color: 'text-green-600', filterVal: 'completed' },
            { label: 'Rejected', count: requests.filter(r => r.status === 'rejected').length, color: 'text-red-600', filterVal: 'rejected' }
          ].map(s => (
            <Card key={s.label} className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => setFilterStatus(s.filterVal)}>
              <CardContent className="p-4 text-center">
                <p className={`text-2xl font-bold ${s.color}`}>{s.count}</p>
                <p className="text-sm text-gray-600">{s.label}</p>
                <p className="text-xs text-gray-400 mt-1">Click to filter</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3">
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search name, code, department, reason..."
              className="pl-9 pr-8 bg-white"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="w-40 bg-white"><SelectValue placeholder="All Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              {Object.entries(statusConfig).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
            </SelectContent>
          </Select>
          {isHR && (
            <>
              <Select value={filterDept} onValueChange={setFilterDept}>
                <SelectTrigger className="w-44 bg-white"><SelectValue placeholder="All Departments" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Departments</SelectItem>
                  {departments.map(d => <SelectItem key={d.id} value={d.name}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <Popover open={regEmpOpen} onOpenChange={setRegEmpOpen}>
                <PopoverTrigger asChild>
                  <button type="button" className="flex items-center justify-between rounded-md border border-input bg-white px-3 py-2 text-sm h-9 min-w-[200px] hover:bg-accent">
                    <span className="text-foreground">
                      {filterEmployee === 'all' ? 'All Employees' : (employees.find(e => e.user_id === filterEmployee)?.display_name || filterEmployee)}
                    </span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-[260px] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search employee..." />
                    <CommandList>
                      <CommandEmpty>No employee found.</CommandEmpty>
                      <CommandGroup>
                        <CommandItem value="all employees" onSelect={() => { setFilterEmployee('all'); setRegEmpOpen(false); }}>
                          <Check className={`mr-2 h-4 w-4 ${filterEmployee === 'all' ? 'opacity-100' : 'opacity-0'}`} /> All Employees
                        </CommandItem>
                        {employees.map(e => (
                          <CommandItem key={e.user_id} value={`${e.display_name || ''} ${e.employee_code || ''}`} onSelect={() => { setFilterEmployee(e.user_id); setRegEmpOpen(false); }}>
                            <Check className={`mr-2 h-4 w-4 ${filterEmployee === e.user_id ? 'opacity-100' : 'opacity-0'}`} />
                            {e.display_name || e.employee_code} ({e.employee_code})
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </>
          )}
        </div>

        {/* Request Cards — grouped by employee with per-employee bulk actions */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Requests ({filtered.length})</CardTitle>
              {pending.length > 0 && (
                <Badge className="bg-yellow-100 text-yellow-800">{pending.length} awaiting action</Badge>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-6">
              {employeeGroups.length === 0 && (
                <div className="text-center py-12">
                  <CheckCircle2 className="w-12 h-12 mx-auto text-gray-300 mb-3" />
                  <p className="text-gray-500">No requests found</p>
                </div>
              )}
              {employeeGroups.map(([uid, empReqs]) => {
                const empName = getEmployeeName(uid);
                const empDept = getEmployeeDept(uid);
                // Full-approver authority for THIS employee specifically —
                // true for hr/admin unconditionally, or for 'management'
                // only when uid is within their own downstream hierarchy.
                const fullyActOnThisEmp = canFullyAct(uid);
                // Only a DIRECT report's requests are actionable by a plain
                // manager — an indirect report (visible via the downstream
                // hierarchy filter above) never gets bulk actions either.
                const empIsDirectReport = fullyActOnThisEmp || myDownstreamIds.has(uid);
                // A management user in the chain acts as the employee's manager
                // for the first (pending) step, then gives final sign-off.
                const mgmtActsAsMgr = !isHR && fullyActOnThisEmp;
                // HR/management may only act once the reporting manager has
                // approved — mirrors the same rule now enforced server-side
                // in processRegularisation — unless this employee has no
                // reporting manager configured at all, the one fallback that
                // still lets HR act directly so the request never gets stuck.
                const empHasManager = !!employees.find(e => e.user_id === uid)?.reporting_manager_id;
                const actionableIds = empReqs
                  .filter(r => fullyActOnThisEmp
                    ? (r.status === 'manager_approved' || (r.status === 'pending' && (!empHasManager || mgmtActsAsMgr)) || (mgmtActsAsMgr && r.status === 'sent_back'))
                    : (empIsDirectReport && (r.status === 'pending' || r.status === 'sent_back')))
                  .map(r => r.id);
                return (
                  <div key={uid} className="border rounded-xl overflow-hidden">
                    {/* Employee group header */}
                    <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 border-b flex-wrap gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-7 h-7 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 font-bold text-xs flex-shrink-0">
                          {empName.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <span className="font-semibold text-sm break-words">{empName}</span>
                          {empDept && <span className="text-xs text-gray-500 ml-2">· {empDept}</span>}
                        </div>
                        <Badge className="bg-blue-100 text-blue-700 text-xs border-0 ml-1">
                          {empReqs.length} request{empReqs.length > 1 ? 's' : ''}
                        </Badge>
                      </div>
                      {actionableIds.length > 0 && (
                        <div className="flex gap-1.5 flex-wrap">
                          <Button size="sm" className="h-6 text-xs bg-green-600 hover:bg-green-600 hover:brightness-95 px-2"
                            disabled={processing}
                            onClick={() => openBulkApprove(actionableIds)}>
                            <CheckCircle2 className="w-3 h-3 mr-1" /> Approve All ({actionableIds.length})
                          </Button>
                          <Button size="sm" variant="destructive" className="h-6 text-xs px-2"
                            disabled={processing}
                            onClick={() => handleBulkAction('reject', actionableIds)}>
                            <XCircle className="w-3 h-3 mr-1" /> Reject All
                          </Button>
                        </div>
                      )}
                    </div>
                    {/* Individual request rows */}
                    <div className="divide-y">
                      {empReqs.map(req => {
                        const cfg = statusConfig[req.status] || statusConfig.pending;
                        const canManagerAct = (!fullyActOnThisEmp || mgmtActsAsMgr) && empIsDirectReport && (req.status === 'pending' || req.status === 'sent_back');
                        const canHRAct = fullyActOnThisEmp && (req.status === 'manager_approved' || (req.status === 'pending' && !empHasManager));
                        const canAct = canManagerAct || canHRAct;
                        const awaitingManager = fullyActOnThisEmp && !canHRAct && !canManagerAct && req.status === 'pending';
                        const isSelected = bulkSelected.includes(req.id);
                        return (
                          <div key={req.id} className={`p-4 transition-colors ${isSelected ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                            <div className="flex flex-col sm:flex-row justify-between items-start gap-3">
                              <div className="flex items-start gap-3">
                                {canAct && (
                                  <input type="checkbox" className="mt-1 rounded" checked={isSelected}
                                    onChange={e => setBulkSelected(prev => e.target.checked ? [...prev, req.id] : prev.filter(id => id !== req.id))} />
                                )}
                                <div>
                                  <div className="flex items-center gap-2 mt-1 text-sm text-gray-600">
                                    <Calendar className="w-3.5 h-3.5" />
                                    <span>{safeDate(req.attendance_date, 'EEE, MMM d, yyyy')}</span>
                                  </div>
                                  <p className="text-xs text-gray-500 mt-0.5">{REASON_LABELS[req.reason_category] || req.reason_category}</p>
                                  <p className="text-xs text-gray-400 mt-0.5 line-clamp-1">{req.reason}</p>
                                  <div className="flex gap-3 text-xs text-gray-500 mt-1">
                                    {req.existing_status && <span>Was: <strong>{req.existing_status}</strong></span>}
                                    {req.requested_check_in && <span>Req In: <strong>{req.requested_check_in}</strong></span>}
                                    {req.requested_check_out && <span>Req Out: <strong>{req.requested_check_out}</strong></span>}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <Badge className={cfg.color}>{cfg.label}</Badge>
                                {awaitingManager && <Badge className="bg-gray-100 text-gray-600">Awaiting Manager Approval</Badge>}
                                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSelectedRequest(req)}>
                                  <Eye className="w-3 h-3 mr-1" /> Details
                                </Button>
                                {canAct && (
                                  <React.Fragment>
                                    <Button size="sm" className="bg-green-600 hover:bg-green-600 hover:brightness-95 h-7 text-xs"
                                      onClick={() => { setActionDialog({ request: req, action: 'approve', isManagerAction: !fullyActOnThisEmp }); setComment(''); }}>
                                      <CheckCircle2 className="w-3 h-3 mr-1" /> Approve
                                    </Button>
                                    {!fullyActOnThisEmp && (
                                      <Button size="sm" variant="outline" className="h-7 text-xs"
                                        onClick={() => { setActionDialog({ request: req, action: 'send_back' }); setComment(''); }}>
                                        <RotateCcw className="w-3 h-3 mr-1" /> Send Back
                                      </Button>
                                    )}
                                    <Button size="sm" variant="destructive" className="h-7 text-xs"
                                      onClick={() => { setActionDialog({ request: req, action: 'reject' }); setComment(''); }}>
                                      <XCircle className="w-3 h-3 mr-1" /> Reject
                                    </Button>
                                  </React.Fragment>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Action Dialog */}
      <Dialog open={!!actionDialog} onOpenChange={open => { if (!open) { setActionDialog(null); setComment(''); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {actionDialog?.action === 'approve' && <CheckCircle2 className="w-5 h-5 text-green-600" />}
              {actionDialog?.action === 'reject' && <XCircle className="w-5 h-5 text-red-600" />}
              {actionDialog?.action === 'send_back' && <RotateCcw className="w-5 h-5 text-orange-600" />}
              {actionDialog?.action === 'approve' ? 'Approve' : actionDialog?.action === 'reject' ? 'Reject' : 'Send Back'} Request
            </DialogTitle>
          </DialogHeader>
          {actionDialog && (
            <div className="space-y-4">
              <div className="bg-gray-50 rounded-lg p-3 text-sm space-y-1">
                <p><strong>Employee:</strong> {getEmployeeName(actionDialog.request.user_id)}</p>
                <p><strong>Date:</strong> {safeDate(actionDialog.request.attendance_date, 'MMM d, yyyy')}</p>
                <p><strong>Reason:</strong> {actionDialog.request.reason}</p>
              </div>
              {(() => {
                // Reporting managers must justify a regularisation approval
                // with a comment — only the manager's OWN first-level
                // approve is mandatory; HR/management's final sign-off
                // stays optional, matching reject/send-back which were
                // already mandatory for everyone.
                const commentRequired = actionDialog.action !== 'approve' || actionDialog.isManagerAction;
                return (
                  <div>
                    <Label>Comment {commentRequired ? '*' : '(optional)'}</Label>
                    <Textarea value={comment} onChange={e => setComment(e.target.value)} rows={3}
                      placeholder={commentRequired ? 'Provide a reason...' : 'Optional comment...'}
                      required={commentRequired} />
                  </div>
                );
              })()}
              {actionDialog.action === 'approve' && canFullyAct(actionDialog.request.user_id) && (
                <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  <p>Approval will automatically update the attendance record and recalculate working hours.</p>
                </div>
              )}
              <div className="flex gap-3 justify-end">
                <Button variant="outline" onClick={() => { setActionDialog(null); setComment(''); }}>Cancel</Button>
                <Button
                  onClick={handleAction}
                  disabled={processing || ((actionDialog.action !== 'approve' || actionDialog.isManagerAction) && !comment.trim())}
                  className={actionDialog.action === 'approve' ? 'bg-green-600 hover:bg-green-600 hover:brightness-95' : actionDialog.action === 'reject' ? 'bg-red-600 hover:bg-red-600 hover:brightness-95' : 'bg-primary hover:bg-primary/90'}
                >
                  {processing ? 'Processing...' : `Confirm ${actionDialog.action === 'approve' ? 'Approval' : actionDialog.action === 'reject' ? 'Rejection' : 'Send Back'}`}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Bulk Approve — Mandatory Comment Dialog */}
      <Dialog open={!!bulkCommentDialog} onOpenChange={open => { if (!open) { setBulkCommentDialog(null); setBulkComment(''); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-green-600" /> Approve {bulkCommentDialog?.ids.length} Request{bulkCommentDialog?.ids.length > 1 ? 's' : ''}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Comment *</Label>
              <Textarea value={bulkComment} onChange={e => setBulkComment(e.target.value)} rows={3}
                placeholder="Provide a reason — applied to every request in this batch..." required />
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => { setBulkCommentDialog(null); setBulkComment(''); }}>Cancel</Button>
              <Button
                onClick={() => { handleBulkAction('approve', bulkCommentDialog.ids, bulkComment); setBulkCommentDialog(null); setBulkComment(''); }}
                disabled={processing || !bulkComment.trim()}
                className="bg-green-600 hover:bg-green-600 hover:brightness-95"
              >
                {processing ? 'Processing...' : 'Confirm Approval'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Details Dialog */}
      <Dialog open={!!selectedRequest} onOpenChange={open => { if (!open) setSelectedRequest(null); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Request Details</DialogTitle>
          </DialogHeader>
          {selectedRequest && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div><p className="text-xs text-gray-500">Employee</p><p className="font-medium">{getEmployeeName(selectedRequest.user_id)}</p></div>
                <div><p className="text-xs text-gray-500">Date</p><p className="font-medium">{safeDate(selectedRequest.attendance_date, 'MMM d, yyyy')}</p></div>
                <div><p className="text-xs text-gray-500">Status</p><Badge className={statusConfig[selectedRequest.status]?.color}>{statusConfig[selectedRequest.status]?.label}</Badge></div>
                <div><p className="text-xs text-gray-500">Reason Category</p><p className="font-medium">{REASON_LABELS[selectedRequest.reason_category]}</p></div>
              </div>
              <div><p className="text-xs text-gray-500">Reason</p><p className="bg-gray-50 rounded p-2">{selectedRequest.reason}</p></div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs text-gray-500 mb-1">Original</p>
                  <div className="bg-red-50 rounded p-2 text-xs space-y-1">
                    <p>Status: {selectedRequest.existing_status || 'N/A'}</p>
                    <p>In: {selectedRequest.existing_check_in ? safeDate(selectedRequest.existing_check_in, 'HH:mm') : 'N/A'}</p>
                    <p>Out: {selectedRequest.existing_check_out ? safeDate(selectedRequest.existing_check_out, 'HH:mm') : 'N/A'}</p>
                  </div>
                </div>
                <div>
                  <p className="text-xs text-gray-500 mb-1">Requested</p>
                  <div className="bg-green-50 rounded p-2 text-xs space-y-1">
                    <p>In: {selectedRequest.requested_check_in || 'N/A'}</p>
                    <p>Out: {selectedRequest.requested_check_out || 'N/A'}</p>
                  </div>
                </div>
              </div>
              {selectedRequest.document_url && (
                <div><a href={selectedRequest.document_url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline flex items-center gap-1"><FileText className="w-4 h-4" /> View Supporting Document</a></div>
              )}
              {/* Audit Log */}
              {selectedRequest.audit_log?.length > 0 && (
                <div>
                  <p className="font-medium mb-2">Audit Trail</p>
                  <div className="space-y-2">
                    {selectedRequest.audit_log.map((log, idx) => (
                      <div key={idx} className="border-l-2 border-blue-300 pl-3 py-1">
                        <p className="text-xs font-medium">{log.actor_name} — <span className="text-gray-500 capitalize">{log.action.replace('_', ' ')}</span></p>
                        {log.comment && <p className="text-xs text-gray-600">{log.comment}</p>}
                        <p className="text-xs text-gray-400">{log.timestamp ? safeDate(log.timestamp, 'MMM d, yyyy HH:mm') : ''}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}