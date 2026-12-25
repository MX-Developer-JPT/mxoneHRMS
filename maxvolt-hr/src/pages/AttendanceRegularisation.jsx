import React, { useState, useEffect } from 'react';
import useAutoRefresh from '@/lib/useAutoRefresh';
import { useSearchParams } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import MobileSelect from '@/components/MobileSelect';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Plus, Clock, FileText, AlertCircle, CheckCircle2, XCircle, RotateCcw, Upload, Edit, Calendar } from 'lucide-react';
import MultiDateCalendarPicker from '@/components/attendance/MultiDateCalendarPicker';
import { toast } from 'sonner';
import { format, isSameMonth } from 'date-fns';
import { safeDate } from '@/lib/dateUtils';
import { deriveDayStatus, DAY_STATUS_CONFIG } from '@/lib/attendanceDayStatus';
import MonthRequestFilter from '@/components/requests/MonthRequestFilter';
import RequestMiniCalendar from '@/components/requests/RequestMiniCalendar';
import { DOCUMENT_ACCEPT } from '@/lib/documentFiles';

const REASON_OPTIONS = [
  { value: 'missed_punch', label: 'Missed Punch' },
  { value: 'biometric_failure', label: 'Biometric Failure' },
  { value: 'official_duty', label: 'Official Duty' },
  { value: 'work_from_home', label: 'Work from Home' },
  { value: 'emergency', label: 'Emergency' },
  { value: 'other', label: 'Other' }
];

const statusConfig = {
  pending: { color: 'bg-yellow-100 text-yellow-800', dot: 'bg-yellow-500', icon: Clock, label: 'Pending' },
  manager_approved: { color: 'bg-blue-100 text-blue-800', dot: 'bg-primary', icon: CheckCircle2, label: 'Manager Approved' },
  hr_approved: { color: 'bg-indigo-100 text-indigo-800', dot: 'bg-primary', icon: CheckCircle2, label: 'HR Approved' },
  completed: { color: 'bg-green-100 text-green-800', dot: 'bg-green-500', icon: CheckCircle2, label: 'Completed' },
  rejected: { color: 'bg-red-100 text-red-800', dot: 'bg-red-500', icon: XCircle, label: 'Rejected' },
  sent_back: { color: 'bg-orange-100 text-orange-800', dot: 'bg-orange-500', icon: RotateCcw, label: 'Sent Back' },
  cancelled: { color: 'bg-gray-100 text-gray-800', dot: 'bg-gray-400', icon: XCircle, label: 'Cancelled' }
};

// Manager decision, distinct from the request's overall status — the
// existing statusConfig above already covers manager_approved as its own
// status, but 'pending' and 'rejected' alone don't say whether the manager
// specifically has acted, so derive it here from the fields processRegularisation
// actually sets: manager_approved_at only ever gets set on a manager approval.
const managerApprovalStatus = (req) => {
  if (req.manager_approved_at) return { label: 'Manager Approved', className: 'bg-green-100 text-green-700 border-green-200' };
  if (req.status === 'rejected') return { label: 'Manager Rejected', className: 'bg-red-100 text-red-700 border-red-200' };
  if (req.status === 'sent_back') return { label: 'Manager Sent Back for Correction', className: 'bg-orange-100 text-orange-700 border-orange-200' };
  return { label: 'Manager Not Approved Yet', className: 'bg-gray-100 text-gray-600 border-gray-200' };
};

const emptyForm = {
  attendance_date: '',
  requested_check_in: '',
  requested_check_out: '',
  reason_category: '',
  reason: '',
  document_url: ''
};

export default function AttendanceRegularisation() {
  const [user, setUser] = useState(null);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingRequest, setEditingRequest] = useState(null);
  const [formData, setFormData] = useState(emptyForm);
  const [existingAttendance, setExistingAttendance] = useState(null);
  const [fetchingAttendance, setFetchingAttendance] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bulkDates, setBulkDates] = useState([]);
  const [bulkMode, setBulkMode] = useState(false);
  const [attendanceData, setAttendanceData] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [dateOfJoining, setDateOfJoining] = useState(null);
  const [historyMonth, setHistoryMonth] = useState(new Date());
  const [historyView, setHistoryView] = useState('list');
  const [calDayReqs, setCalDayReqs] = useState(null);

  useEffect(() => { loadData(); }, []);
  useAutoRefresh(() => loadData(), '/AttendanceRegularisation');

  // Opened from an absence alert or the dashboard: ?new=1 opens the form, ?date= fills in the day.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const date = params.get('date') || '';
    if (loading || !user || !(params.get('new') || date)) return;
    setEditingRequest(null);
    setShowForm(true);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) { setBulkMode(false); setFormData({ ...emptyForm, attendance_date: date }); fetchAttendanceForDate(date); }
    setParams({}, { replace: true });
  }, [loading, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadData = async () => {
    try {
      const currentUser = await base44.auth.me();
      setUser(currentUser);
      const [reqs, records, holidayRecords, empRecords] = await Promise.all([
        base44.entities.AttendanceRegularisation.filter({ user_id: currentUser.id }, '-created_date', 200),
        base44.entities.Attendance.filter({ user_id: currentUser.id }, '-date', 500),
        base44.entities.Holiday.list(),
        base44.entities.Employee.filter({ user_id: currentUser.id }),
      ]);
      setRequests(reqs);
      setAttendanceData(records || []);
      setHolidays(holidayRecords || []);
      setDateOfJoining(empRecords?.[0]?.date_of_joining || null);
    } catch (e) { console.error(e); }
    setLoading(false);
  };

  const fetchAttendanceForDate = async (date) => {
    if (!date || !user) return;
    setFetchingAttendance(true);
    try {
      const records = await base44.entities.Attendance.filter({ user_id: user.id, date });
      setExistingAttendance(records[0] || null);
      if (records[0]) {
        setFormData(prev => ({
          ...prev,
          requested_check_in: records[0].check_in_time ? safeDate(records[0].check_in_time, 'HH:mm') : '',
          requested_check_out: records[0].check_out_time ? safeDate(records[0].check_out_time, 'HH:mm') : ''
        }));
      }
    } catch (e) { console.error(e); }
    setFetchingAttendance(false);
  };

  const handleDateChange = (date) => {
    setFormData(prev => ({ ...prev, attendance_date: date }));
    fetchAttendanceForDate(date);
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setUploading(true);
    try {
      const { file_url } = await base44.integrations.Core.UploadFile({ file });
      setFormData(prev => ({ ...prev, document_url: file_url }));
      toast.success('Document uploaded');
    } catch (err) { toast.error('Upload failed'); }
    setUploading(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.reason_category || !formData.reason.trim()) {
      toast.error('Reason is mandatory');
      return;
    }
    setSaving(true);
    try {
      // Get employee info for manager routing
      const empRecords = await base44.entities.Employee.filter({ user_id: user.id });
      const emp = empRecords[0];

      const datesToProcess = bulkMode
        ? bulkDates
        : [formData.attendance_date];

      if (!datesToProcess.length || (!bulkMode && !formData.attendance_date)) {
        toast.error('Please select a date');
        setSaving(false);
        return;
      }

      // Check for duplicates — 'rejected' and 'cancelled' don't block a new
      // request for the same date (a cancelled request was withdrawn by the
      // employee themselves specifically so they could raise it again), and
      // the request currently being edited must never collide with itself.
      for (const date of datesToProcess) {
        const existing = requests.find(r =>
          r.attendance_date?.split('T')[0] === date &&
          !['rejected', 'cancelled'].includes(r.status) &&
          r.id !== editingRequest?.id
        );
        if (existing) {
          toast.error(`A request already exists for ${date}`);
          setSaving(false);
          return;
        }
      }

      // each date counts against the allowance of ITS OWN month (a September date uses September's five, even when raised in October)
      if (!editingRequest) {
        const need = {};
        for (const date of datesToProcess) { const ym = String(date).slice(0, 7); need[ym] = (need[ym] || 0) + 1; }
        for (const [ym, n] of Object.entries(need)) {
          const left = MONTHLY_LIMIT - usedIn(ym);
          if (n > left) {
            toast.error(left <= 0 ? `You have already used all ${MONTHLY_LIMIT} regularisation requests for ${monthName(ym)}.` : `${monthName(ym)} has only ${left} request(s) left — you selected ${n} date(s) in that month.`);
            setSaving(false);
            return;
          }
        }
      }

      const attRecords = await base44.entities.Attendance.filter({ user_id: user.id });

      for (const date of datesToProcess) {
        const attForDate = attRecords.find(a => a.date?.split('T')[0] === date || a.date === date);
        const payload = {
          user_id: user.id,
          attendance_date: date,
          existing_status: attForDate?.status || 'absent',
          existing_check_in: attForDate?.check_in_time || null,
          existing_check_out: attForDate?.check_out_time || null,
          requested_check_in: formData.requested_check_in,
          requested_check_out: formData.requested_check_out,
          reason_category: formData.reason_category,
          reason: formData.reason,
          document_url: formData.document_url || null,
          manager_id: emp?.reporting_manager_id || null,
          status: 'pending',
          audit_log: [{
            actor_id: user.id,
            actor_name: user.full_name,
            action: 'created',
            comment: formData.reason,
            timestamp: new Date().toISOString(),
            before: { status: attForDate?.status, check_in: attForDate?.check_in_time, check_out: attForDate?.check_out_time },
            after: { requested_check_in: formData.requested_check_in, requested_check_out: formData.requested_check_out }
          }]
        };

        if (editingRequest) {
          await base44.entities.AttendanceRegularisation.update(editingRequest.id, payload);
        } else {
          await base44.entities.AttendanceRegularisation.create(payload);
        }
      }

      toast.success(editingRequest ? 'Request updated' : `${datesToProcess.length} request(s) submitted`);
      setShowForm(false);
      setEditingRequest(null);
      setFormData(emptyForm);
      setBulkDates([]);
      setBulkMode(false);
      setExistingAttendance(null);
      loadData();
    } catch (err) {
      toast.error('Failed to submit: ' + err.message);
    }
    setSaving(false);
  };

  const handleEdit = (req) => {
    setEditingRequest(req);
    setFormData({
      attendance_date: req.attendance_date?.split('T')[0] || '',
      requested_check_in: req.requested_check_in || '',
      requested_check_out: req.requested_check_out || '',
      reason_category: req.reason_category || '',
      reason: req.reason || '',
      document_url: req.document_url || ''
    });
    setShowForm(true);
  };

  const handleCancel = async (req) => {
    if (!window.confirm('Cancel this regularisation request?')) return;
    try {
      await base44.entities.AttendanceRegularisation.update(req.id, { status: 'cancelled' });
      toast.success('Regularisation request cancelled');
      loadData();
    } catch (err) {
      toast.error(err.message || 'Failed to cancel this request');
    }
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingRequest(null);
    setFormData(emptyForm);
    setBulkDates([]);
    setBulkMode(false);
    setExistingAttendance(null);
  };

  if (loading) return <div className="flex items-center justify-center h-screen"><div className="w-8 h-8 border-4 border-blue-200 border-t-primary rounded-full animate-spin" /></div>;

  const stats = {
    pending: requests.filter(r => r.status === 'pending' || r.status === 'sent_back').length,
    approved: requests.filter(r => r.status === 'completed').length,
    rejected: requests.filter(r => r.status === 'rejected').length,
    inProgress: requests.filter(r => r.status === 'manager_approved').length
  };

  // Mirrors the server-side monthly cap (backend/routes/entities.js
  // checkRegularisationLimit) — rejected AND cancelled requests don't count
  // against the quota (declined, or withdrawn before anyone acted — either
  // way not a wasted submission slot). This is a UX nicety only; the
  // backend is the real enforcement. Previously only excluded 'rejected'
  // here, so cancelling a request still showed it as using a slot and could
  // wrongly disable the Submit button even though the backend would have
  // allowed a new request.
  const MONTHLY_LIMIT = 5;
  const nowIST = new Date(Date.now() + 5.5 * 3600000);
  const curYM = `${nowIST.getUTCFullYear()}-${String(nowIST.getUTCMonth() + 1).padStart(2, '0')}`;
  // The allowance belongs to the month of the ATTENDANCE DATE being corrected: a September day corrected in October uses
  // September's five, not October's (mirrors the server).
  const monthOfRequest = (r) => {
    const m = String(r.attendance_date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m)) return m;
    if (!r.created_date) return null;
    const c = new Date(new Date(r.created_date).getTime() + 5.5 * 3600000);
    return `${c.getUTCFullYear()}-${String(c.getUTCMonth() + 1).padStart(2, '0')}`;
  };
  const usedIn = (ym, exceptId) => requests.filter(r => r.id !== exceptId && !['rejected', 'cancelled'].includes(r.status) && monthOfRequest(r) === ym).length;
  const usedThisMonth = usedIn(curYM);
  const limitReached = usedThisMonth >= MONTHLY_LIMIT;
  const monthName = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4 md:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold">Attendance Regularisation</h1>
            <p className="text-gray-600 mt-1">Raise requests to correct missing or incorrect attendance</p>
            <p className={`text-xs mt-1 ${limitReached ? 'text-red-600 font-medium' : 'text-gray-500'}`}>
              {usedThisMonth}/{MONTHLY_LIMIT} requests used for this month's dates
              {limitReached && ' — this month\'s limit reached (earlier months keep their own allowance)'}
            </p>
          </div>
          <Button
            className="bg-primary hover:bg-primary/90"
            onClick={() => setShowForm(true)}
            title={limitReached ? `This month's ${MONTHLY_LIMIT} requests are used — you can still correct a date in an earlier month that has requests left` : undefined}
          >
            <Plus className="w-4 h-4 mr-2" /> New Request
          </Button>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Pending', count: stats.pending, color: 'text-yellow-600', bg: 'bg-yellow-50' },
            { label: 'In Progress', count: stats.inProgress, color: 'text-primary', bg: 'bg-blue-50' },
            { label: 'Completed', count: stats.approved, color: 'text-green-600', bg: 'bg-green-50' },
            { label: 'Rejected', count: stats.rejected, color: 'text-red-600', bg: 'bg-red-50' }
          ].map(s => (
            <Card key={s.label} className={`${s.bg} border-0`}>
              <CardContent className="p-4 text-center">
                <p className={`text-2xl font-bold ${s.color}`}>{s.count}</p>
                <p className="text-sm text-gray-600">{s.label}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Requests List — current month by default */}
        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <CardTitle>My Requests</CardTitle>
            <MonthRequestFilter monthDate={historyMonth} onMonthChange={setHistoryMonth} viewMode={historyView} onViewModeChange={setHistoryView} />
          </CardHeader>
          <CardContent>
            {(() => {
              const monthReqs = requests.filter(r => r.attendance_date && isSameMonth(new Date(r.attendance_date), historyMonth));
              if (historyView === 'calendar') {
                return (
                  <>
                    <RequestMiniCalendar
                      monthDate={historyMonth}
                      items={monthReqs}
                      getDate={r => r.attendance_date}
                      getColor={r => (statusConfig[r.status] || statusConfig.pending).dot}
                      onDayClick={setCalDayReqs}
                    />
                    {monthReqs.length === 0 && <p className="text-center text-gray-400 py-6">No requests in {historyMonth.toLocaleString('en-IN', { month: 'long', year: 'numeric' })}</p>}
                  </>
                );
              }
              return (
            <div className="space-y-3">
              {monthReqs.length === 0 && <p className="text-center text-gray-400 py-6">No requests in {historyMonth.toLocaleString('en-IN', { month: 'long', year: 'numeric' })}</p>}
              {monthReqs.map(req => {
                const cfg = statusConfig[req.status] || statusConfig.pending;
                const StatusIcon = cfg.icon;
                return (
                  <div key={req.id} className="border rounded-xl p-4 hover:bg-gray-50 transition-colors">
                    <div className="flex flex-col sm:flex-row justify-between items-start gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                          <Calendar className="w-5 h-5 text-primary" />
                        </div>
                        <div>
                          <p className="font-semibold">{safeDate(req.attendance_date, 'EEE, MMM d, yyyy')}</p>
                          <p className="text-sm text-gray-500 capitalize">{REASON_OPTIONS.find(r => r.value === req.reason_category)?.label || req.reason_category}</p>
                          <p className="text-xs text-gray-400 mt-0.5 line-clamp-1">{req.reason}</p>
                          <div className="flex gap-3 mt-1 text-xs text-gray-500">
                            {req.requested_check_in && <span>In: {req.requested_check_in}</span>}
                            {req.requested_check_out && <span>Out: {req.requested_check_out}</span>}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge className={`${cfg.color} flex items-center gap-1`}>
                          <StatusIcon className="w-3 h-3" />
                          {cfg.label}
                        </Badge>
                        {(() => { const m = managerApprovalStatus(req); return m ? <Badge className={m.className}>{m.label}</Badge> : null; })()}
                        {(req.status === 'pending' || req.status === 'sent_back') && (
                          <Button size="sm" variant="outline" onClick={() => handleEdit(req)} className="min-h-[44px] text-xs">
                            <Edit className="w-3 h-3 mr-1" /> Edit
                          </Button>
                        )}
                        {(req.status === 'pending' || req.status === 'sent_back') && (
                          <Button size="sm" variant="outline" onClick={() => handleCancel(req)}
                            className="min-h-[44px] text-xs text-red-600 border-red-200 hover:bg-red-50">
                            Cancel
                          </Button>
                        )}
                      </div>
                    </div>
                    {/* Manager/HR comment */}
                    {(req.manager_comment || req.hr_comment) && (
                      <div className="mt-3 pt-3 border-t space-y-1">
                        {req.manager_comment && (
                          <p className="text-xs text-gray-500"><span className="font-medium">Manager:</span> {req.manager_comment}</p>
                        )}
                        {req.hr_comment && (
                          <p className="text-xs text-gray-500"><span className="font-medium">HR:</span> {req.hr_comment}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
              );
            })()}
          </CardContent>
        </Card>

        {/* Calendar day detail dialog */}
        <Dialog open={!!calDayReqs} onOpenChange={() => setCalDayReqs(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader><DialogTitle>Request{calDayReqs?.length > 1 ? 's' : ''} on {calDayReqs?.[0] && safeDate(calDayReqs[0].attendance_date, 'MMMM d, yyyy')}</DialogTitle></DialogHeader>
            <div className="space-y-2">
              {calDayReqs?.map(req => {
                const cfg = statusConfig[req.status] || statusConfig.pending;
                return (
                  <div key={req.id} className="border rounded-lg p-3">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-sm">{REASON_OPTIONS.find(r => r.value === req.reason_category)?.label || req.reason_category}</p>
                      <Badge className={cfg.color}>{cfg.label}</Badge>
                    </div>
                    {req.reason && <p className="text-xs text-gray-500 mt-1">{req.reason}</p>}
                  </div>
                );
              })}
            </div>
          </DialogContent>
        </Dialog>

        {/* Form Dialog */}
        <Dialog open={showForm} onOpenChange={open => { if (!open) closeForm(); }}>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingRequest ? 'Edit Request' : 'New Regularisation Request'}</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Bulk mode toggle */}
              {!editingRequest && (
                <div className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg">
                  <button type="button" onClick={() => setBulkMode(false)}
                    className={`px-3 py-1.5 text-sm rounded-md transition-colors ${!bulkMode ? 'bg-primary text-primary-foreground' : 'text-gray-600'}`}>
                    Single Day
                  </button>
                  <button type="button" onClick={() => setBulkMode(true)}
                    className={`px-3 py-1.5 text-sm rounded-md transition-colors ${bulkMode ? 'bg-primary text-primary-foreground' : 'text-gray-600'}`}>
                    Multiple Days
                  </button>
                </div>
              )}

              {bulkMode ? (
                <div>
                  <Label className="mb-2 block">Select Dates *</Label>
                  <MultiDateCalendarPicker
                    selectedDates={bulkDates}
                    onChange={setBulkDates}
                    maxDate={new Date().toISOString().split('T')[0]}
                    attendanceData={attendanceData}
                    holidays={holidays}
                    dateOfJoining={dateOfJoining}
                  />
                  <p className="text-xs text-gray-500 mt-1">Day colours show your actual attendance — same as the My Attendance page. Same check-in/out time and reason will apply to all selected dates.</p>
                </div>
              ) : (
                <div>
                  <Label>Date *</Label>
                  <Input type="date" value={formData.attendance_date}
                    onChange={e => handleDateChange(e.target.value)} required max={new Date().toISOString().split('T')[0]} />
                </div>
              )}

              {/* Actual attendance for the selected day — same status colours as
                  the My Attendance page, so the employee can confirm the day
                  really needs regularising before submitting. */}
              {!bulkMode && formData.attendance_date && !fetchingAttendance && (() => {
                const selDay = new Date(formData.attendance_date + 'T00:00:00');
                const rec = existingAttendance
                  || attendanceData.find(a => String(a.date).slice(0, 10) === formData.attendance_date)
                  || null;
                const st = deriveDayStatus(selDay, rec, {
                  holidayDates: holidays.map(h => h.date),
                  dateOfJoining,
                });
                const cfg = st ? DAY_STATUS_CONFIG[st] : null;
                const Icon = cfg?.icon;
                return (
                  <div className={`rounded-lg p-3 text-sm border ${cfg ? cfg.color : 'bg-gray-50 border-gray-200 text-gray-600'}`}>
                    <p className="font-medium mb-1 flex items-center gap-1.5">
                      {Icon && <Icon className="w-4 h-4" />}
                      Attendance on {safeDate(formData.attendance_date + 'T00:00:00', 'EEE, MMM d')}: {cfg ? cfg.label : 'No record'}
                      {rec?.regularised && <span className="ml-1 text-[11px] font-normal">(already regularised)</span>}
                    </p>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div><span className="font-medium">Status:</span> {rec?.status || '—'}</div>
                      <div><span className="font-medium">In:</span> {rec?.check_in_time ? safeDate(rec.check_in_time, 'HH:mm') : 'N/A'}</div>
                      <div><span className="font-medium">Out:</span> {rec?.check_out_time ? safeDate(rec.check_out_time, 'HH:mm') : 'N/A'}</div>
                    </div>
                  </div>
                );
              })()}
              {fetchingAttendance && <p className="text-xs text-gray-400">Fetching attendance record...</p>}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Corrected Check-In *</Label>
                  <Input type="time" value={formData.requested_check_in}
                    onChange={e => setFormData(p => ({ ...p, requested_check_in: e.target.value }))} required />
                </div>
                <div>
                  <Label>Corrected Check-Out *</Label>
                  <Input type="time" value={formData.requested_check_out}
                    onChange={e => setFormData(p => ({ ...p, requested_check_out: e.target.value }))} required />
                </div>
              </div>

              <div>
                <Label>Reason Category *</Label>
                <MobileSelect
                  value={formData.reason_category}
                  onValueChange={v => setFormData(p => ({ ...p, reason_category: v }))}
                  placeholder="Select a reason"
                  label="Select Reason"
                  options={REASON_OPTIONS}
                />
              </div>

              <div>
                <Label>Detailed Reason *</Label>
                <Textarea value={formData.reason} onChange={e => setFormData(p => ({ ...p, reason: e.target.value }))}
                  placeholder="Explain why regularisation is needed..." rows={3} required />
              </div>

              <div>
                <Label>Supporting Document <span className="text-gray-400 font-normal">(optional)</span></Label>
                {formData.document_url ? (
                  <div className="flex items-center gap-2 mt-1">
                    <a href={formData.document_url} target="_blank" rel="noopener noreferrer" className="text-primary text-sm hover:underline">View uploaded document</a>
                    <Button type="button" variant="ghost" size="sm" className="text-xs text-red-500" onClick={() => setFormData(p => ({ ...p, document_url: '' }))}>Remove</Button>
                  </div>
                ) : (
                  <div className="mt-1">
                    <label className="flex items-center gap-2 cursor-pointer border-2 border-dashed border-gray-300 rounded-lg p-3 hover:border-primary hover:bg-blue-50 transition-colors">
                      <Upload className="w-4 h-4 text-gray-400" />
                      <span className="text-sm text-gray-500">{uploading ? 'Uploading...' : 'Click to upload'}</span>
                      <input type="file" className="hidden" onChange={handleFileUpload} disabled={uploading} accept={DOCUMENT_ACCEPT} />
                    </label>
                  </div>
                )}
              </div>

              <div className="flex gap-3 justify-end pt-2">
                <Button type="button" variant="outline" onClick={closeForm}>Cancel</Button>
                <Button type="submit" className="bg-primary hover:bg-primary/90" disabled={saving}>
                  {saving ? 'Submitting...' : editingRequest ? 'Update Request' : 'Submit Request'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}