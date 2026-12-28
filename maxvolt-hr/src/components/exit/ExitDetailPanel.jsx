import ExitRetention from './ExitRetention';
import ExitKT from './ExitKT';
import ClearanceCase from './ClearanceCase';
import ExitDocuments from './ExitDocuments';
import FnFMeta from './FnFMeta';
import FnFEditor from './FnFEditor';
import ExitInterviewView from './ExitInterviewView';
import { exitDisplayStatus } from '@/lib/exitStatus';
import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from 'sonner';
import { format, differenceInCalendarDays } from 'date-fns';
import { safeDate } from '@/lib/dateUtils';
import {
  CheckCircle2, XCircle, AlertCircle, ClipboardList, DollarSign, FileText, User,
  Clock, CalendarClock, CalendarX, Star, Save, Plus, Trash2, Package,
  Laptop, Phone, CreditCard, Key, Headphones, Monitor, Printer as PrintIcon,
  RotateCcw, ChevronRight, BookOpen, ShieldCheck, Activity, Info, Loader2,
  Send, Edit3, Building2, Paperclip, Lock
} from 'lucide-react';
import { openLetterheadPrintWindow, fitOnOnePage, fitLetter } from '@/utils/letterhead';
import { isDirectReport } from '@/lib/hierarchy';

/* ── helpers ─────────────────────────────────────── */
const STATUS_CONFIG = {
  draft:                  { label: 'Draft',              color: 'bg-gray-100 text-gray-700' },
  submitted:              { label: 'Submitted',          color: 'bg-blue-100 text-blue-800' },
  manager_approved:       { label: 'Mgr Approved',       color: 'bg-yellow-100 text-yellow-800' },
  manager_rejected:       { label: 'Mgr Rejected',       color: 'bg-red-100 text-red-800' },
  hr_approved:            { label: 'HR Approved',        color: 'bg-green-100 text-green-800' },
  hr_rejected:            { label: 'HR Rejected',        color: 'bg-red-100 text-red-800' },
  in_notice:              { label: 'In Notice',          color: 'bg-orange-100 text-orange-800' },
  buyout_pending:         { label: 'Buyout Pending',     color: 'bg-amber-100 text-amber-800' },
  clearance_pending:      { label: 'Clearance',          color: 'bg-purple-100 text-purple-800' },
  clearance_done:         { label: 'Clearance Done',     color: 'bg-teal-100 text-teal-800' },
  fnf_prepared:           { label: 'F&F Prepared',       color: 'bg-indigo-100 text-indigo-800' },
  fnf_verified:           { label: 'F&F Verified',       color: 'bg-indigo-100 text-indigo-800' },
  fnf_hr_approved:        { label: 'F&F HR Approved',    color: 'bg-indigo-200 text-indigo-900' },
  fnf_finance_processed:  { label: 'F&F Processed',      color: 'bg-blue-200 text-blue-900' },
  fnf_employee_accepted:  { label: 'F&F Accepted',       color: 'bg-teal-200 text-teal-900' },
  fnf_pending:            { label: 'F&F Pending',        color: 'bg-indigo-100 text-indigo-800' },
  completed:              { label: 'Relieved',           color: 'bg-green-200 text-green-900' },
  withdrawn:              { label: 'Withdrawn',          color: 'bg-gray-200 text-gray-700' },
  cancelled:              { label: 'Cancelled',          color: 'bg-gray-100 text-gray-600' },
};

// Departments are no longer a hardcoded list — each Exit record's own
// clearance_checklist snapshot (built server-side from whatever HR had
// configured when the case reached in_notice) carries its own label per
// department, via `data.label`. This is just a cosmetic icon lookup for the
// departments that ship by default; any custom department HR adds falls
// back to a generic icon.

const DEFAULT_ASSETS = [
  'Laptop/Computer', 'ID Card/Access Card', 'Phone/Tablet', 'Other Equipment/Assets', 'SIM', 'Data/Documents',
].map((name, i) => ({ id: `asset_${i}`, name, serial_no: '', issued_date: '', returned_date: '', condition: '', status: 'pending', notes: '' }));

const BLANK_FNF = {
  f_f_date: '', for_month: '', total_days_in_month: 30, paid_days: 0, earnings: {}, deductions: {},
  other_earnings: { bonus: { eligibility_period: '', amount: 0 }, gratuity: { years: 0, amount: 0 }, leave_encashment: { days: 0, amount: 0 }, ot: 0, others: 0 },
};

const BLANK_HR_INTERVIEW = {
  work_experience_rating: '', management_rating: '', culture_rating: '',
  compensation_rating: '', work_life_balance_rating: '',
  primary_reason: '', things_liked: '', things_disliked: '',
  suggestions: '', would_recommend_company: '', would_rejoin: '',
  hr_notes: '', interviewed_by: '',
};

function fmt(n) { return Number(n || 0).toLocaleString('en-IN'); }
function InfoRow({ label, value }) {
  return (
    <div className="bg-gray-50 p-3 rounded-lg min-w-0">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="font-medium text-sm capitalize mt-0.5 break-words">{value || '—'}</p>
    </div>
  );
}

/* ── main component ──────────────────────────────── */
export default function ExitDetailPanel({ exitRecord: initialRecord, currentUser, onClose, onRefresh, myClearanceDepts = [] }) {
  const [exit, setExit] = useState(initialRecord);
  const [activeTab, setActiveTab] = useState('overview');
  const [comment, setComment] = useState('');
  const [lwdEdit, setLwdEdit] = useState(initialRecord.last_working_date);
  const [waivedDays, setWaivedDays] = useState('');
  const [lwdReason, setLwdReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [fnfData, setFnfData] = useState(initialRecord.fnf_data || { ...BLANK_FNF });
  const [loadingSalary, setLoadingSalary] = useState(false);
  const [generating, setGenerating] = useState('');
  const [acceptName, setAcceptName] = useState('');
  const [paymentRef, setPaymentRef] = useState('');

  useEffect(() => {
    base44.entities.Employee.list().then(list => setEmployees(list || [])).catch(() => {});
  }, []);

  const role = currentUser?.custom_role || currentUser?.role;
  const isOwn = !!currentUser?.id && currentUser.id === exit.user_id;      // nobody acts on their own exit
  const isHR = (role === 'hr' || role === 'admin') && !isOwn;
  // A 'manager' may only act (approve/reject) on a DIRECT report's exit —
  // ExitManagement.jsx broadens the list a manager can VIEW to their whole
  // downstream hierarchy, so this check keeps indirect reports' exits
  // visible-but-read-only here.
  const canManagerAct = !isOwn && isDirectReport(exit.user_id, currentUser?.id, employees);
  // Deliberately NOT `currentUser?.id === exit.manager_id` — that field is a
  // one-time snapshot captured when the resignation was first submitted
  // (ResignationForm.jsx), so a manager reassignment afterward left the OLD
  // manager still able to approve/reject via this stale match. canManagerAct
  // checks the live reporting hierarchy instead.
  const isManager = (role === 'management' && !isOwn) || canManagerAct;
  // The stage waiting now (manager -> HOD -> HR -> management, as configured for this case) and whether this user may act on it.
  const curStage = ['submitted', 'manager_approved'].includes(exit.status) ? ((exit.approval_stages || []).find(s => s.status === 'pending') || {}).stage || '' : '';
  const escalated = !!(exit.stage_escalated || exit.manager_escalated);
  const STAGE_NAME = { manager: 'Reporting Manager', hod: 'HOD', hr: 'HR', management: 'Management' };
  const canActCur = isOwn ? false : curStage === 'manager' ? (canManagerAct || (isHR && escalated))
    : curStage === 'hod' ? (exit.hod_id === currentUser?.id || (isHR && escalated))
    : curStage === 'hr' ? isHR
    : curStage === 'management' ? ['management', 'admin'].includes(role) : false;
  // Working Department clearance is always actioned by the employee's actual
  // reporting manager — every other dept is HR-gated client-side (the
  // backend independently enforces owner_user_ids/HR via canActOnExitClearance).
  const addAudit = (existing, action, cmt) => ([
    ...(existing || []),
    { actor_id: currentUser.id, actor_name: currentUser.full_name, action, comment: cmt || '', timestamp: new Date().toISOString() }
  ]);

  // Every status-changing workflow action goes through a dedicated,
  // server-enforced backend case instead of a raw entity write — the
  // backend independently re-checks authorization for every one of these.
  const callExit = async (fnName, extra = {}, successMsg) => {
    setSaving(true);
    try {
      const res = await base44.functions.invoke(fnName, { exit_id: exit.id, ...extra });
      const d = res?.data || res;
      if (d?.success) {
        toast.success(successMsg || 'Done');
        onRefresh();
        return d;
      }
      toast.error(d?.error || 'Action failed');
      return null;
    } catch (e) { toast.error(e.message); return null; }
    finally { setSaving(false); }
  };

  /* ── Approval Actions ── */
  const handleManagerAction = async (action) => {
    const ok = await callExit('actionExitApproval', { stage: curStage, action, comment }, `Resignation ${action}`);
    if (ok) setComment('');
  };

  const handleHRAction = async (action) => {
    const ok = await callExit('actionExitApproval', { stage: 'hr', action, comment, last_working_date: lwdEdit, waived_days: Number(waivedDays) || 0 }, `Resignation ${action} by HR`);
    if (ok) { setComment(''); setWaivedDays(''); (ok.warnings || []).forEach(w => toast.warning(w, { duration: 9000 })); }
  };

  const handleWithdraw = async () => {
    if (!window.confirm('Are you sure you want to withdraw your resignation?')) return;
    await callExit('ex_withdraw', {}, 'Resignation withdrawn');
  };

  const handleDecideWithdrawal = async (action) => {
    if (comment.trim().length < 3) { toast.error('Please write the reason for your decision in the comment box'); return; }
    const ok = await callExit('ex_decide_withdrawal', { action, comment }, action === 'approved' ? 'Withdrawal accepted' : 'Withdrawal declined');
    if (ok) setComment('');
  };

  const handleChangeLwd = async () => {
    const ok = await callExit('ex_update_lwd', { last_working_date: lwdEdit, reason: lwdReason, ...(waivedDays === '' ? {} : { waived_days: Number(waivedDays) || 0 }) }, 'Last working day updated');
    if (ok) { setLwdReason(''); setWaivedDays(''); }
  };

  const downloadPdf = (base64, filename) => {
    if (!base64) return;
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleGenerateNoDues = async () => {
    setGenerating('no_dues');
    const d = await callExit('generateNoDuesCertificate', {}, 'No Dues Certificate generated');
    if (d) downloadPdf(d.base64, d.filename || 'No_Dues_Certificate.pdf');
    setGenerating('');
  };

  const handleSaveFnF = async () => {
    const ok = await callExit('saveExitFnF', { fnf: fnfData }, 'F&F prepared');
    if (ok?.fnf_data) setFnfData(ok.fnf_data);
  };
  const handleVerifyFnF = () => callExit('verifyExitFnF', {}, 'F&F verified');
  const handleApproveFnF = () => callExit('approveExitFnF', {}, 'F&F approved');
  const handleProcessFinance = async () => {
    setGenerating('fnf_pdf');
    const d = await callExit('processExitFnFFinance', { payment_reference: paymentRef }, 'F&F payment processed');
    if (d) downloadPdf(d.base64, d.filename || 'Full_And_Final_Settlement.pdf');
    setGenerating('');
  };
  const handleCloseCase = () => callExit('closeExitCase', {}, 'Exit case closed');

  /* ── Notice period helpers ── */
  const today = new Date();
  const resignDate = exit.resignation_date ? new Date(exit.resignation_date) : null;
  const lwdDate = exit.last_working_date ? new Date(exit.last_working_date) : null;
  const noticeDays = exit.notice_period_days || 30;
  const daysServed = resignDate ? Math.max(0, differenceInCalendarDays(today, resignDate)) : 0;
  const daysRemaining = lwdDate ? Math.max(0, differenceInCalendarDays(lwdDate, today)) : 0;
  const noticeProgress = Math.min(100, Math.round(daysServed / noticeDays * 100));

  const [clearance, setClearance] = useState(null);
  const loadClearance = () => base44.functions.invoke('ex_my_clearances', { exit_id: initialRecord.id })
    .then(r => setClearance(r?.data?.cases?.[0] || false)).catch(() => setClearance(false));
  useEffect(() => { if (activeTab === 'clearance') loadClearance(); }, [activeTab, exit.status]);

  /* ── Tab config ── */
  const tabs = [
    { id: 'overview',   label: 'Overview',          icon: User },
    { id: 'clearance',  label: 'Clearance',          icon: ClipboardList },
    { id: 'interview',  label: 'Exit Interview',     icon: FileText },
    { id: 'fnf',        label: 'F&F Settlement',     icon: DollarSign },
    { id: 'docs',       label: 'Documents',          icon: FileText },
    { id: 'timeline',   label: 'History',            icon: Activity },
  ];

  const statusCfg = { ...(STATUS_CONFIG[exit.status] || { color: 'bg-gray-100 text-gray-700' }), label: exitDisplayStatus(exit) };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-hidden flex flex-col">
        <DialogHeader className="flex-shrink-0">
          <DialogTitle className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center">
              <span className="text-red-600 font-bold">{exit.user?.full_name?.charAt(0)}</span>
            </div>
            <div>
              <p>{exit.user?.full_name || 'Employee'}</p>
              <div className="flex items-center gap-2 mt-0.5">
                <Badge className={statusCfg.color}>{statusCfg.label}</Badge>
                <span className="text-sm font-normal text-gray-500">{exit.employee?.designation} · {exit.employee?.department}</span>
              </div>
            </div>
          </DialogTitle>
        </DialogHeader>

        <div className="flex gap-0.5 border-b overflow-x-auto flex-shrink-0 pb-0">
          {tabs.map(tab => {
            const Icon = tab.icon;
            return (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1 px-3 py-2 font-medium text-xs border-b-2 whitespace-nowrap transition-colors ${activeTab === tab.id ? 'border-red-600 text-red-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                <Icon className="w-3.5 h-3.5" />{tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto pt-3 pb-2 px-1">

          {/* ══ OVERVIEW ══ */}
          {activeTab === 'overview' && (
            <div className="space-y-4">
              <div className="grid md:grid-cols-3 gap-3 text-sm">
                <InfoRow label="Resignation Date" value={exit.resignation_date ? safeDate(exit.resignation_date, 'dd MMM yyyy') : null} />
                <InfoRow label="Last Working Day" value={exit.last_working_date ? safeDate(exit.last_working_date, 'dd MMM yyyy') : null} />
                <InfoRow label="Notice Period" value={`${noticeDays} days`} />
                <InfoRow label="Exit Type" value={exit.exit_type?.replace(/_/g, ' ')} />
                <InfoRow label="Reason" value={exit.reason_category?.replace(/_/g, ' ')} />
                <InfoRow label="Notice Buyout" value={exit.buyout_requested ? `${exit.buyout_days_requested || 0} days requested` : 'No'} />
              </div>

              {exit.reason_for_leaving && (
                <div className="bg-blue-50 p-3 rounded-lg">
                  <p className="text-xs font-semibold text-gray-600 mb-1">Reason for Leaving</p>
                  <p className="text-sm">{exit.reason_for_leaving}</p>
                </div>
              )}
              {exit.detailed_comments && (
                <div className="bg-gray-50 p-3 rounded-lg">
                  <p className="text-xs font-semibold text-gray-600 mb-1">Detailed Comments</p>
                  <p className="text-sm">{exit.detailed_comments}</p>
                </div>
              )}

              {/* Approval stages */}
              {(exit.approval_stages || []).map(stage => (
                <div key={stage.stage} className={`rounded-lg p-3 border text-sm flex items-start gap-3 ${stage.status === 'approved' ? 'bg-green-50 border-green-200' : stage.status === 'rejected' ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-200'}`}>
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${stage.status === 'approved' ? 'bg-green-500' : stage.status === 'rejected' ? 'bg-red-500' : 'bg-gray-300'}`}>
                    {stage.status === 'approved' ? <CheckCircle2 className="w-4 h-4 text-white" /> : stage.status === 'rejected' ? <XCircle className="w-4 h-4 text-white" /> : <Clock className="w-4 h-4 text-white" />}
                  </div>
                  <div className="flex-1">
                    <p className="font-medium capitalize">{stage.stage} Review</p>
                    {stage.actor_name && <p className="text-xs text-gray-500">{stage.actor_name} · {stage.timestamp ? safeDate(stage.timestamp, 'dd MMM yyyy') : ''}</p>}
                    {stage.comment && <p className="text-xs text-gray-600 mt-0.5">{stage.comment}</p>}
                    {stage.status === 'pending' && <Badge className="bg-yellow-100 text-yellow-700 text-xs mt-1">Pending</Badge>}
                  </div>
                </div>
              ))}

              {isOwn && <p className="text-sm bg-amber-50 border border-amber-200 rounded-lg p-3 text-amber-900">This is your own exit. Approvals, clearance and settlement have to be done by another authorised person.</p>}

              <ExitRetention exit={exit} canRecord={isHR || isManager || exit.hod_id === currentUser?.id} isHR={isHR} saving={saving} callExit={callExit} />

              {/* Action panels */}
              {curStage && curStage !== 'hr' && canActCur && (
                <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 space-y-3">
                  <p className="font-semibold text-yellow-800 flex items-center gap-2"><AlertCircle className="w-4 h-4" /> {(curStage === 'manager' ? canManagerAct : curStage === 'hod' ? exit.hod_id === currentUser?.id : true) ? `${STAGE_NAME[curStage]} decision required` : `The ${STAGE_NAME[curStage]} has not decided in time — HR may decide in their place`}</p>
                  <div><Label className="text-xs">Comment</Label><Textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} placeholder={canManagerAct || exit.hod_id === currentUser?.id ? 'Optional comment...' : 'Required — say why HR is deciding for the manager'} /></div>
                  <div className="flex gap-3">
                    <Button className="bg-green-600 hover:bg-green-600 hover:brightness-95 flex-1" disabled={saving} onClick={() => handleManagerAction('approved')}><CheckCircle2 className="w-4 h-4 mr-2" />Approve</Button>
                    <Button className="bg-red-600 hover:bg-red-600 hover:brightness-95 flex-1" disabled={saving} onClick={() => handleManagerAction('rejected')}><XCircle className="w-4 h-4 mr-2" />Reject</Button>
                  </div>
                </div>
              )}

              {curStage === 'hr' && isHR && (
                <div className="bg-green-50 border border-green-200 rounded-lg p-4 space-y-3">
                  <p className="font-semibold text-green-800 flex items-center gap-2"><AlertCircle className="w-4 h-4" /> HR Action Required</p>
                  <div className="grid md:grid-cols-2 gap-3">
                    <div><Label className="text-xs">Last Working Day</Label><Input type="date" value={lwdEdit} onChange={e => setLwdEdit(e.target.value)} />
                      {(() => { const served = Math.round((new Date(lwdEdit) - new Date(exit.resignation_date)) / 86400000); const short = Math.max(0, (exit.notice_period_days || 30) - (isNaN(served) ? 0 : served)); return (
                        <p className={`text-xs mt-1 ${short > 0 ? 'text-orange-700' : 'text-gray-500'}`}>Notice {exit.notice_period_days || 30} days · standard last day {exit.standard_last_day || '—'}{short > 0 ? ` · ${short} day(s) short` : ''}</p>); })()}
                      <Label className="text-xs mt-2 block">Notice days to waive (company forgives)</Label>
                      <Input type="number" min="0" value={waivedDays} onChange={e => setWaivedDays(e.target.value)} placeholder="0 — the shortfall is recovered in the settlement" /></div>
                    <div><Label className="text-xs">Comment</Label><Textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} /></div>
                  </div>
                  <div className="flex gap-3">
                    <Button className="bg-green-600 hover:bg-green-600 hover:brightness-95 flex-1" disabled={saving} onClick={() => handleHRAction('approved')}><CheckCircle2 className="w-4 h-4 mr-2" />Approve & Start Notice</Button>
                    <Button className="bg-red-600 hover:bg-red-600 hover:brightness-95 flex-1" disabled={saving} onClick={() => handleHRAction('rejected')}><XCircle className="w-4 h-4 mr-2" />Reject</Button>
                  </div>
                </div>
              )}

              {isHR && exit.status === 'in_notice' && exit.withdrawal_request?.status === 'pending' && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-3">
                  <p className="font-semibold text-amber-800 flex items-center gap-2"><RotateCcw className="w-4 h-4" /> Withdrawal request from the employee</p>
                  <p className="text-sm text-gray-700">“{exit.withdrawal_request.reason}”</p>
                  <div><Label className="text-xs">Your reason (required)</Label><Textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} /></div>
                  <div className="flex gap-3">
                    <Button className="bg-green-600 hover:bg-green-600 hover:brightness-95 flex-1" disabled={saving} onClick={() => handleDecideWithdrawal('approved')}>Accept — employee stays</Button>
                    <Button className="bg-red-600 hover:bg-red-600 hover:brightness-95 flex-1" disabled={saving} onClick={() => handleDecideWithdrawal('rejected')}>Decline — exit continues</Button>
                  </div>
                </div>
              )}

              {isHR && exit.status === 'clearance_done' && !exit.no_dues_generated && !exit.declaration_signed_at && (
                <p className="text-sm bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-amber-900">Waiting for the employee to sign the exit declaration. They sign it at the top of <b>My Exit</b> in their own login.</p>
              )}
              {isHR && exit.status === 'clearance_done' && !exit.no_dues_generated && (
                <Button className="w-full bg-primary hover:bg-primary/90" onClick={handleGenerateNoDues} disabled={saving || generating === 'no_dues'}>
                  {generating === 'no_dues' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}Generate No Dues Certificate
                </Button>
              )}
              {exit.no_dues_generated && ['clearance_done', 'fnf_prepared', 'fnf_verified', 'fnf_hr_approved', 'fnf_finance_processed', 'fnf_employee_accepted'].includes(exit.status) && (
                <p className="text-xs text-teal-700 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2 flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />No Dues Certificate generated — see the F&F Settlement tab to proceed with F&F.</p>
              )}
              {isHR && exit.status === 'fnf_employee_accepted' && (
                <Button className="w-full bg-green-600 hover:bg-green-600 hover:brightness-95" onClick={handleCloseCase} disabled={saving}><CheckCircle2 className="w-4 h-4 mr-2" />Close Exit Case — Mark as Relieved</Button>
              )}

              {/* Employee withdraw option */}
              {currentUser?.id === exit.user_id && ['submitted', 'manager_approved'].includes(exit.status) && (
                <Button variant="outline" className="w-full border-orange-300 text-orange-700 hover:bg-orange-50" onClick={handleWithdraw} disabled={saving}>
                  <RotateCcw className="w-4 h-4 mr-2" />Withdraw Resignation
                </Button>
              )}

            </div>
          )}

          {/* ══ NOTICE PERIOD ══ */}
          {activeTab === 'overview' && (
            <div className="space-y-4 mt-4">
              <div className="grid md:grid-cols-2 gap-3">
                {exit.notice_shortfall_days > 0 && <InfoRow label="Notice Shortfall" value={`${exit.notice_shortfall_days} days`} />}
                {exit.notice_waived_days > 0 && <InfoRow label="Waived by HR" value={`${exit.notice_waived_days} days`} />}
                {exit.notice_shortfall_days > 0 && <InfoRow label="Recovered in F&F" value={`${Math.max(0, exit.notice_shortfall_days - (exit.notice_waived_days || 0))} days of notice pay`} />}
                {isHR && ['in_notice', 'clearance_pending', 'clearance_done'].includes(exit.status) && (
                  <div className="col-span-full flex flex-wrap items-end gap-2 border-t pt-3">
                    <div><Label className="text-xs">Change last working day</Label><Input type="date" value={lwdEdit} onChange={e => setLwdEdit(e.target.value)} /></div>
                    {exit.notice_shortfall_days > 0 && <div><Label className="text-xs">Waive notice days</Label><Input type="number" min="0" value={waivedDays} onChange={e => setWaivedDays(e.target.value)} placeholder={String(exit.notice_waived_days || 0)} /></div>}
                    <div className="flex-1 min-w-[180px]"><Label className="text-xs">Reason (required)</Label><Input value={lwdReason} onChange={e => setLwdReason(e.target.value)} placeholder="e.g. early release agreed" /></div>
                    <Button size="sm" variant="outline" disabled={saving || !lwdReason.trim() || (lwdEdit === exit.last_working_date && waivedDays === '')} onClick={handleChangeLwd}>Update</Button>
                  </div>
                )}
              </div>

              {exit.buyout_requested && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                  <p className="font-semibold text-amber-800 mb-3">Buyout Request</p>
                  <div className="grid md:grid-cols-3 gap-3 text-sm">
                    <InfoRow label="Buyout Days Requested" value={`${exit.buyout_days_requested} days`} />
                    <InfoRow label="Buyout Status" value={exit.buyout_approved ? 'Approved' : exit.buyout_rejected ? 'Rejected' : 'Pending'} />
                    <InfoRow label="Approved Days" value={exit.buyout_approved_days ? `${exit.buyout_approved_days} days` : '—'} />
                  </div>
                  {isHR && !exit.buyout_approved && !exit.buyout_rejected && (
                    <div className="mt-3 flex gap-3">
                      <Input type="number" className="w-32" placeholder="Days to approve"
                        onChange={e => { exit._buyoutApproveDays = e.target.value; }} />
                      <Button size="sm" className="bg-green-600 hover:bg-green-600 hover:brightness-95" disabled={saving} onClick={() => callExit('ex_buyout_decision', { action: 'approved', days: Number(exit._buyoutApproveDays || exit.buyout_days_requested || 0) }, 'Buy-out approved')}>Approve Buyout</Button>
                      <Button size="sm" variant="outline" className="border-red-300 text-red-600" disabled={saving} onClick={() => callExit('ex_buyout_decision', { action: 'rejected' }, 'Buy-out rejected')}>Reject</Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ══ EXIT INTERVIEW ══ */}
          {activeTab === 'interview' && (
            <div className="space-y-5">
              {/* Employee interview */}
              <div>
                <p className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-2"><User className="w-4 h-4 text-gray-400" />Employee Self-Interview</p>
                {exit.exit_interview_completed ? (
                  exit.exit_interview?.form === 'company' ? <ExitInterviewView exit={exit} /> :
                  exit.exit_interview?.primary_reason === 'Skipped by manager' ? (
                    <div className="text-center py-6 text-gray-400 bg-gray-50 rounded-lg text-sm"><CalendarX className="w-8 h-8 mx-auto mb-2" />Interview was skipped</div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-5 gap-2">
                        {[['Work Exp', 'work_experience_rating'],['Management','management_rating'],['Culture','culture_rating'],['Compensation','compensation_rating'],['Work-Life','work_life_balance_rating']].map(([label, key]) => {
                          const rating = exit.exit_interview?.[key];
                          return (
                            <div key={key} className="bg-gray-50 p-2 rounded text-center">
                              <p className="text-xs text-gray-500">{label}</p>
                              <p className={`text-xl font-bold mt-1 ${rating >= 4 ? 'text-green-600' : rating >= 3 ? 'text-yellow-600' : 'text-red-600'}`}>{rating || '—'}</p>
                              <p className="text-xs text-gray-400">/5</p>
                            </div>
                          );
                        })}
                      </div>
                      {[['Primary Reason', 'primary_reason'],['Things Liked','things_liked'],['Could Improve','things_disliked'],['Suggestions','suggestions']].map(([label, key]) => exit.exit_interview?.[key] && (
                        <div key={key} className="bg-blue-50 p-3 rounded">
                          <p className="text-xs font-semibold text-gray-600 mb-1">{label}</p>
                          <p className="text-sm">{exit.exit_interview[key]}</p>
                        </div>
                      ))}
                      <div className="flex gap-4 text-sm">
                        <span>Would Recommend: <strong>{exit.exit_interview?.would_recommend_company === true ? 'Yes' : exit.exit_interview?.would_recommend_company === false ? 'No' : '—'}</strong></span>
                        <span>Would Rejoin: <strong>{exit.exit_interview?.would_rejoin === true ? 'Yes' : exit.exit_interview?.would_rejoin === false ? 'No' : '—'}</strong></span>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="text-center py-6 text-gray-400 bg-gray-50 rounded-lg">
                    <FileText className="w-8 h-8 mx-auto mb-2" />
                    <p className="text-sm mb-2">Employee has not yet submitted the interview</p>
                    {isHR && (
                      <div className="flex gap-2 justify-center">
                        <Button size="sm" className="bg-primary hover:bg-primary/90" disabled={saving} onClick={() => callExit('ex_remind_interview', {}, 'Reminder sent to the employee')}><CalendarClock className="w-3.5 h-3.5 mr-1" />Remind Employee</Button>
                        <Button size="sm" variant="outline" disabled={saving} onClick={() => { const why = window.prompt('Why is the exit interview being skipped?'); if (why && why.trim()) callExit('ex_skip_interview', { reason: why }, 'Interview skipped'); }}><CalendarX className="w-3.5 h-3.5 mr-1" />Skip</Button>
                      </div>
                    )}
                  </div>
                )}
              </div>

            </div>
          )}

          {activeTab === 'docs' && (
            <ExitDocuments exit={exit} name={exit.user?.full_name} canEmail={isHR} />
          )}

          {/* ══ CLEARANCE (departments, assets, access and handover) ══ */}
          {activeTab === 'clearance' && (
            <div className="space-y-4">
              {Object.keys(exit.clearance_checklist || {}).length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-8">Clearance opens automatically once the resignation is approved.</p>
              ) : clearance === null ? (
                <p className="text-sm text-gray-400 text-center py-8">Loading…</p>
              ) : clearance ? (
                <ClearanceCase data={clearance} onChanged={async () => { await loadClearance(); await onRefresh(); }} />
              ) : (
                <p className="text-sm text-gray-400 text-center py-8">You have no part in this clearance.</p>
              )}
              <details className="border rounded-lg p-3">
                <summary className="cursor-pointer text-sm font-medium">Knowledge transfer{(exit.kt_items || []).length ? ` (${exit.kt_items.length})` : ''}</summary>
                <div className="mt-3"><ExitKT exit={exit} currentUser={currentUser} canManage={isHR || isManager || exit.hod_id === currentUser?.id} employees={employees} onChanged={onRefresh} /></div>
              </details>
            </div>
          )}

          {/* ══ F&F SETTLEMENT ══ */}
          {activeTab === 'fnf' && (
            <FnFTab
              onRefresh={onRefresh}
              exit={exit} isHR={isHR} currentUser={currentUser} saving={saving} generating={generating}
              fnfData={fnfData} setFnfData={setFnfData}
              loadingSalary={loadingSalary} setLoadingSalary={setLoadingSalary}
              onSave={handleSaveFnF} onVerify={handleVerifyFnF} onApprove={handleApproveFnF}
              onProcessFinance={handleProcessFinance} paymentRef={paymentRef} setPaymentRef={setPaymentRef}
              acceptName={acceptName} setAcceptName={setAcceptName}
              onAccept={() => callExit('acceptExitFnF', { typed_name: acceptName }, 'F&F accepted')}
              downloadPdf={downloadPdf}
            />
          )}

          {/* ══ TIMELINE ══ */}
          {activeTab === 'timeline' && (
            <div className="space-y-0 relative">
              <div className="absolute left-5 top-0 bottom-0 w-0.5 bg-gray-200" />
              {(exit.audit_log || []).length === 0 ? (
                <div className="text-center py-8 text-gray-400 text-sm"><Activity className="w-8 h-8 mx-auto mb-2" />No activity recorded yet</div>
              ) : (
                [...(exit.audit_log || [])].reverse().map((entry, i) => (
                  <div key={i} className="flex items-start gap-3 pb-5 relative">
                    <div className="w-10 h-10 rounded-full bg-white border-2 border-blue-300 flex items-center justify-center flex-shrink-0 z-10">
                      <span className="text-xs font-bold text-primary">{entry.actor_name?.charAt(0) || '?'}</span>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3 flex-1 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold">{entry.action}</p>
                        <span className="text-xs text-gray-400 flex-shrink-0">{entry.timestamp ? safeDate(entry.timestamp, 'dd MMM yyyy, hh:mm a') : ''}</span>
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">{entry.actor_name}</p>
                      {entry.comment && <p className="text-xs text-gray-600 mt-1 italic">{entry.comment}</p>}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ── F&F Settlement tab — Actual/Earned statement matching the reference
   document, with the full Prepare → Verify → Approve → Process Finance →
   Employee Accept stage pipeline. ── */
function FnFTab({ onRefresh, exit, isHR, currentUser, saving, generating, fnfData: fnfTyped, setFnfData, loadingSalary, setLoadingSalary, onSave, onVerify, onApprove, onProcessFinance, paymentRef, setPaymentRef, acceptName, setAcceptName, onAccept, downloadPdf }) {
  const canEdit = isHR && exit.status === 'clearance_done' && exit.no_dues_generated;
  const fnfData = fnfTyped;
  const letter = async () => {
    try {
      const res = await base44.functions.invoke('ex_no_claim_letter', { exit_id: exit.id });
      if (res?.data?.success) downloadPdf(res.data.base64, res.data.filename); else toast.error(res?.data?.error || 'Could not create the letter');
    } catch (e) { toast.error(e.message); }
  };
  const canSendBack = currentUser?.id !== exit.user_id && (isHR || (currentUser?.custom_role || currentUser?.role) === 'management') && ['fnf_prepared', 'fnf_verified', 'fnf_hr_approved'].includes(exit.status);
  const sendBack = async () => {
    const reason = window.prompt('What needs to be corrected? The settlement goes back to HR to edit and prepare again.');
    if (reason === null) return;
    try {
      const res = await base44.functions.invoke('ex_fnf_send_back', { exit_id: exit.id, reason });
      if (res?.data?.success) { toast.success('Sent back for correction'); onRefresh(); }
      else toast.error(res?.data?.error || 'Could not send it back');
    } catch (e) { toast.error(e.message); }
  };
  const isEmployee = currentUser?.id === exit.user_id;

  const autoFill = async () => {
    setLoadingSalary(true);
    try {
      const res = await base44.functions.invoke('getEmployeeSalaryForFnF', { user_id: exit.user_id });
      const d = res.data;
      if (d?.success && d.draft) {
        const dr = d.draft;
        setFnfData(p => ({ ...p, ...dr, notes: undefined }));
        toast.success(`Draft filled from records · ${dr.paid_days} paid day(s) in the last month · ${dr.gratuity_eligible ? 'gratuity eligible' : 'gratuity not eligible'}. Review every figure.`);
        (dr.notes || []).forEach(n => toast.message(n, { duration: 12000 }));
      } else toast.error(d?.error || 'Could not fetch salary data');
    } catch (e) { toast.error('Failed: ' + e.message); }
    setLoadingSalary(false);
  };

  if (!exit.no_dues_generated) {
    return <div className="text-center py-10 text-gray-400 text-sm"><DollarSign className="w-8 h-8 mx-auto mb-2" />F&F Settlement becomes available once the No Dues Certificate is generated.</div>;
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">Full & Final Settlement Statement — Actual vs Earned, matching the standard MaxVolt format.</p>
      {isHR && <FnFMeta exit={exit} onChanged={onRefresh} />}
      {canEdit && (
        <Button size="sm" variant="outline" onClick={autoFill} disabled={loadingSalary}>
          {loadingSalary ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : null}Auto-fill from Payroll
        </Button>
      )}

      <FnFEditor value={fnfData} onChange={setFnfData} canEdit={canEdit} />

      {isHR && exit.fnf_data?.prepared_at && <Button size="sm" variant="outline" onClick={letter}>No Claim Agreement (PDF)</Button>}

      {canEdit && (
        <Button className="w-full bg-primary hover:bg-primary/90" onClick={onSave} disabled={saving}><Save className="w-4 h-4 mr-2" />Prepare F&F</Button>
      )}
      {exit.status === 'clearance_done' && fnfData.sent_back && <p className="text-sm bg-amber-50 border border-amber-200 rounded-lg p-3 text-amber-900">Sent back by {fnfData.sent_back.by}: {fnfData.sent_back.reason}</p>}
      {canSendBack && <Button variant="outline" size="sm" className="border-amber-300 text-amber-800" onClick={sendBack} disabled={saving}><RotateCcw className="w-4 h-4 mr-2" />Send back for correction</Button>}
      {isHR && exit.status === 'fnf_prepared' && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 text-sm">
          <p className="font-medium text-indigo-800 mb-2">F&F prepared by {fnfData.prepared_by_name} — needs independent verification.</p>
          <Button size="sm" onClick={onVerify} disabled={saving}>Verify F&F</Button>
        </div>
      )}
      {isHR && exit.status === 'fnf_verified' && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 text-sm">
          <p className="font-medium text-indigo-800 mb-2">F&F verified by {fnfData.verified_by_name} — awaiting HR/Management approval.</p>
          <Button size="sm" onClick={onApprove} disabled={saving}>Approve F&F</Button>
        </div>
      )}
      {isHR && exit.status === 'fnf_hr_approved' && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm space-y-2">
          <p className="font-medium text-blue-800">Approved by {fnfData.hr_approved_by_name} — process the payment in Finance to generate the settlement PDF.</p>
          <Input placeholder="Payment reference / UTR (optional)" value={paymentRef} onChange={e => setPaymentRef(e.target.value)} />
          <Button size="sm" onClick={onProcessFinance} disabled={saving || generating === 'fnf_pdf'}>{generating === 'fnf_pdf' ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : null}Process Payment & Generate PDF</Button>
        </div>
      )}
      {['fnf_finance_processed', 'fnf_employee_accepted', 'completed'].includes(exit.status) && fnfData.finance_processed_by_id && (
        <p className="text-xs text-gray-500 text-center">Processed {fnfData.payment_reference ? `(ref: ${fnfData.payment_reference}) ` : ''}on {fnfData.finance_processed_at ? safeDate(fnfData.finance_processed_at, 'dd MMM yyyy') : ''}</p>
      )}
      {isEmployee && exit.status === 'fnf_finance_processed' && (
        <div className="bg-teal-50 border border-teal-200 rounded-lg p-3 space-y-2">
          <p className="font-medium text-teal-800 text-sm">Please review the settlement above and type your full name to accept.</p>
          <Input placeholder="Type your full name to accept" value={acceptName} onChange={e => setAcceptName(e.target.value)} />
          <Button className="w-full bg-primary hover:bg-primary/90" disabled={!acceptName.trim() || saving} onClick={onAccept}><CheckCircle2 className="w-4 h-4 mr-2" />I Accept This Settlement</Button>
        </div>
      )}
      {fnfData.employee_accepted && (
        <p className="text-xs text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2 text-center">Accepted by {fnfData.employee_accepted_name} on {fnfData.employee_accepted_at ? safeDate(fnfData.employee_accepted_at, 'dd MMM yyyy') : ''}</p>
      )}
    </div>
  );
}
