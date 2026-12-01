import React, { useState, useEffect, useRef, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { Users, ArrowDownCircle, ArrowUpCircle, RefreshCw, Search, Zap, CheckCircle, AlertCircle, Upload, ChevronDown, ChevronUp, AlarmClock, ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import BiometricCodeMapping from '@/components/attendance/BiometricCodeMapping';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const getISTDate = () => new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);

// Biometric devices send local IST time without any timezone offset.
// The backend stores the value as-is (Node on Railway/UTC just preserves the digits).
// So the stored string "2024-01-15T09:30:00.000Z" actually MEANS 09:30 IST —
// the Z suffix is misleading; treat the clock digits as IST directly.
// Strategy: strip any tz suffix, parse as UTC (to avoid browser local-tz interference),
// then read the UTC fields — those digits ARE the IST time.
function formatIST(raw) {
  if (!raw) return '-';
  try {
    const s = String(raw).trim().replace(' ', 'T');
    // Strip timezone marker so we read the raw clock digits
    const naive = s.replace(/Z$|[+-]\d{2}:?\d{2}$/, '');
    const d = new Date(naive + 'Z'); // parse as UTC to lock digits
    if (isNaN(d.getTime())) return raw;
    const dd   = String(d.getUTCDate()).padStart(2, '0');
    const yyyy = d.getUTCFullYear();
    let h      = d.getUTCHours();
    const min  = String(d.getUTCMinutes()).padStart(2, '0');
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${dd} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]} ${yyyy}, ${h}:${min} ${ampm} IST`;
  } catch { return raw; }
}

// Format a real UTC timestamp → IST display (for server-generated timestamps like ProcessedAt)
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function formatUTCtoIST(raw) {
  if (!raw) return '-';
  try {
    const d = new Date(raw); // real UTC parse
    if (isNaN(d.getTime())) return raw;
    const ist = new Date(d.getTime() + IST_OFFSET_MS);
    const dd   = String(ist.getUTCDate()).padStart(2, '0');
    let h      = ist.getUTCHours();
    const min  = String(ist.getUTCMinutes()).padStart(2, '0');
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${dd} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}, ${h}:${min} ${ampm} IST`;
  } catch { return raw; }
}


const PAGE_SIZE = 200;

export default function AttendanceLogDashboard() {
  const [activeTab, setActiveTab] = useState('logs');
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [empFilter, setEmpFilter] = useState('');
  const [dateFrom, setDateFrom] = useState(getISTDate);
  const [dateTo, setDateTo] = useState(getISTDate);
  // Pagination
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);
  // Today's summary stats (always from server, regardless of current filter)
  const [todayPunches, setTodayPunches] = useState(0);
  const [todayEmployees, setTodayEmployees] = useState(0);

  const todayIST = getISTDate();
  const [processFrom, setProcessFrom] = useState(todayIST);
  const [processTo, setProcessTo] = useState(todayIST);
  const [processing, setProcessing] = useState(false);
  const [processResult, setProcessResult] = useState(null);

  // Suspicious-record finder — surfaces days whose check-in and check-out
  // ended up within 2 minutes of each other (the exact symptom of a
  // resync/reprocess wholesale-overwriting a selfie/geofence day, or the
  // nightly safety net force-closing a session that never got a real
  // checkout). The original real times can't be algorithmically recovered
  // once overwritten — this just finds who needs a regularisation/manual
  // correction instead of HR hunting through All Attendance by eye.
  const [findingSuspicious, setFindingSuspicious] = useState(false);
  const [suspiciousRecords, setSuspiciousRecords] = useState(null);
  const [repairing, setRepairing] = useState(false);
  const [repairNotRecoverable, setRepairNotRecoverable] = useState(null);

  // Duplicate-record finder/merger — a biometric sync pass can create a
  // SECOND Attendance row for the same (user, date) because an earlier
  // lookup missed the original one (the user_id DB-column/JSON mismatch
  // behind several fixes this session). Every dedup helper elsewhere can
  // only pick one duplicate to DISPLAY; this actually merges the raw
  // punch data from all of them into one record and deletes the rest.
  const [findingDupes, setFindingDupes] = useState(false);
  const [mergingDupes, setMergingDupes] = useState(false);
  const [dupGroups, setDupGroups] = useState(null);

  // Single-record raw inspector — for the case where none of the above
  // finders explain a wrong value (no duplicates, not same-time-in/out):
  // dumps every field of one employee's Attendance record for one date,
  // so a protective flag (regularised/admin_marked/etc.) blocking every
  // resync from correcting it is visible directly instead of guessed at.
  const [inspectCode, setInspectCode] = useState('');
  const [inspectDate, setInspectDate] = useState(todayIST);
  const [inspecting, setInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState(null);

  // Manual import state
  const [showImport, setShowImport] = useState(false);
  const [importJson, setImportJson] = useState('');
  const [importing, setImporting] = useState(false);

  // Refs so auto-refresh closure always sees current state
  const filtersRef = useRef({ empFilter: '', dateFrom: getISTDate(), dateTo: getISTDate(), page: 1 });
  useEffect(() => { filtersRef.current = { empFilter, dateFrom, dateTo, page }; }, [empFilter, dateFrom, dateTo, page]);

  const loadLogs = useCallback(async (pg, filters) => {
    const f = filters || filtersRef.current;
    const p = pg ?? f.page;
    setLoading(true);
    try {
      const res = await base44.functions.invoke('getAttendanceLogs', {
        ...(f.dateFrom ? { date_from: f.dateFrom } : {}),
        ...(f.dateTo   ? { date_to:   f.dateTo   } : {}),
        ...(f.empFilter ? { emp_code: f.empFilter } : {}),
        page: p,
        limit: PAGE_SIZE,
      });
      const d = res.data;
      setLogs(d.logs || []);
      setPage(d.page);
      setTotalPages(d.pages || 1);
      setTotalRecords(d.total || 0);
      setTodayPunches(d.today_punches || 0);
      setTodayEmployees(d.today_employees || 0);
    } catch (err) {
      toast.error('Failed to load logs: ' + (err?.message || 'Unknown error'));
    }
    setLoading(false);
  }, []);

  // Debounce ref for emp filter text input
  const empDebounceRef = useRef(null);

  useEffect(() => {
    loadLogs(1, { empFilter, dateFrom, dateTo, page: 1 });
    const interval = setInterval(() => {
      const { empFilter: ef, dateFrom: df, dateTo: dt, page: pg } = filtersRef.current;
      loadLogs(pg, { empFilter: ef, dateFrom: df, dateTo: dt });
    }, 300000);
    return () => clearInterval(interval);
  }, []);

  const handleProcessToAttendance = async (extraPayload = {}) => {
    setProcessing(true);
    setProcessResult({ success: true, message: 'Starting…', in_progress: true });
    try {
      const res = await base44.functions.invoke('processEbioLogs', {
        date_from: processFrom,
        date_to: processTo,
        ...extraPayload,
      });
      const result = res.data;

      if (result?.status === 'processing' && result?.job_id) {
        // Server responded immediately — poll for completion
        await pollJob(result.job_id);
      } else {
        // Synchronous result (shouldn't happen after this deploy, but handle gracefully)
        applyProcessResult(result);
      }
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Failed to connect to server. Please try again.';
      toast.error(msg);
      setProcessResult({ success: false, message: msg });
      setProcessing(false);
    }
  };

  const pollJob = async (jobId) => {
    const MAX_POLLS = 150; // 5 minutes at 2s intervals
    for (let i = 0; i < MAX_POLLS; i++) {
      await new Promise(r => setTimeout(r, 2000));
      try {
        const res = await base44.functions.invoke('processEbioLogs', { job_id: jobId });
        const job = res.data;
        if (job?.status === 'done' || job?.status === 'error') {
          applyProcessResult(job.status === 'done' ? job : { success: false, message: job.error || 'Processing failed' });
          return;
        }
        // Still running — show live progress
        if (job?.progress) {
          setProcessResult({ success: true, message: job.progress, in_progress: true });
        }
      } catch (_e) {
        // Network hiccup — keep polling
      }
    }
    setProcessResult({ success: false, message: 'Processing is taking longer than expected. Check attendance records — data may have been saved partially.' });
    setProcessing(false);
  };

  const applyProcessResult = (result) => {
    setProcessResult(result);
    if (result?.success && result.records_synced > 0) {
      toast.success(`Synced ${result.records_synced} attendance record(s) successfully.`);
      loadLogs(1, { empFilter, dateFrom, dateTo });
    } else if (result?.success) {
      toast.info(result.message || 'Done.');
    } else {
      toast.error(result?.message || 'Processing failed.');
    }
    setProcessing(false);
  };

  const handleEmpFilterChange = (v) => {
    setEmpFilter(v);
    clearTimeout(empDebounceRef.current);
    empDebounceRef.current = setTimeout(() => loadLogs(1, { empFilter: v, dateFrom, dateTo }), 400);
  };

  const handleDateChange = (field, value) => {
    const newF = { empFilter, dateFrom, dateTo, [field]: value };
    if (field === 'dateFrom') setDateFrom(value);
    if (field === 'dateTo')   setDateTo(value);
    setPage(1);
    loadLogs(1, newF);
  };

  const handleClearFilters = () => {
    const today = getISTDate();
    setEmpFilter(''); setDateFrom(today); setDateTo(today); setPage(1);
    loadLogs(1, { empFilter: '', dateFrom: today, dateTo: today });
  };

  const goToPage = (pg) => { setPage(pg); loadLogs(pg, { empFilter, dateFrom, dateTo }); };

  const handleCloseOpenSessions = async () => {
    setProcessing(true);
    setProcessResult(null);
    try {
      const yesterday = new Date(Date.now() + IST_OFFSET_MS - 86400000).toISOString().slice(0, 10);
      const res = await base44.functions.invoke('closeOpenSessions', { date: yesterday });
      const result = res.data;
      setProcessResult(result);
      if (result?.success) {
        toast.success(`Auto-absent applied: ${result.closed || 0} open session(s) closed for ${result.date}`);
      } else {
        toast.error('Close open sessions failed');
      }
    } catch (err) {
      const msg = err?.message || 'Failed to close open sessions';
      toast.error(msg);
      setProcessResult({ success: false, message: msg });
    }
    setProcessing(false);
  };

  const handleRestoreSelfieStatus = async () => {
    setProcessing(true);
    try {
      const res = await base44.functions.invoke('restoreSelfieDeclaredStatus', { date_from: processFrom, date_to: processTo });
      const r = res.data || res;
      if (r?.success) {
        toast.success(`${r.date_from} to ${r.date_to}: scanned ${r.scanned} records, ${r.selfie_days} selfie days — ${r.updated} set to WFH/OD${r.inferred_without_stored_reason ? ` (${r.inferred_without_stored_reason} inferred: OD if a field trip exists, else WFH)` : ''}, ${r.already_correct} already correct, ${(r.skipped?.regularised_admin_or_leave || 0) + (r.skipped?.off_or_absent_status || 0)} skipped (regularised/leave/off)`, { duration: 12000 });
      } else toast.error(r?.error || 'Failed');
    } catch (err) { toast.error(err?.message || 'Failed'); }
    setProcessing(false);
  };

  const handleReprocessLogs = async () => {
    setProcessing(true);
    setProcessResult(null);
    try {
      const res = await base44.functions.invoke('reprocessAttendanceLogs', {
        date_from: processFrom,
        date_to: processTo,
      });
      const result = res.data;
      setProcessResult(result);
      if (result?.success) {
        const skippedBits = [
          result.skipped_regularised_or_admin_marked > 0 && `${result.skipped_regularised_or_admin_marked} regularised/manual/leave preserved`,
          result.skipped_non_biometric > 0 && `${result.skipped_non_biometric} selfie/geofence day(s) preserved`,
          result.skipped_suspicious > 0 && `${result.skipped_suspicious} suspicious change(s) skipped`,
        ].filter(Boolean).join(', ');
        const msg = `Re-synced: ${result.attendance_updated || 0} updated, ${result.attendance_created || 0} created${skippedBits ? ` (${skippedBits})` : ''}`;
        toast.success(msg);
        loadLogs(1, filtersRef.current);
      } else {
        toast.error(result?.error || 'Reprocess failed.');
      }
    } catch (err) {
      const msg = err?.message || 'Reprocess failed';
      toast.error(msg);
      setProcessResult({ success: false, message: msg });
    }
    setProcessing(false);
  };

  const handleFindSuspicious = async () => {
    setFindingSuspicious(true);
    setSuspiciousRecords(null);
    try {
      const res = await base44.functions.invoke('findSuspiciousAttendanceRecords', {
        date_from: processFrom,
        date_to: processTo,
      });
      const result = res.data;
      if (result?.success) {
        setSuspiciousRecords(result.records || []);
        if (!result.records?.length) toast.success('No suspicious records found in this range.');
        else toast.warning(`${result.suspicious_count} record(s) with a same-time check-in/check-out found.`);
      } else {
        toast.error(result?.error || 'Search failed.');
      }
    } catch (err) {
      toast.error(err?.message || 'Search failed');
    }
    setFindingSuspicious(false);
  };

  const handleRepairSelfieTimes = async () => {
    setRepairing(true);
    setRepairNotRecoverable(null);
    try {
      const dryRes = await base44.functions.invoke('repairSelfieAttendanceTimes', {
        date_from: processFrom, date_to: processTo, dry_run: true,
      });
      const dry = dryRes.data;
      if (!dry?.success) { toast.error(dry?.error || 'Repair check failed.'); setRepairing(false); return; }
      setRepairNotRecoverable(dry.not_recoverable_records || []);
      const totalFixable = (dry.repaired_from_field_trip || 0) + (dry.repaired_from_file_timestamp || 0);
      if (totalFixable === 0 && !dry.not_recoverable) {
        toast.success('No selfie/OD/WFH records with a same-time check-in/check-out found in this range.');
        setRepairing(false);
        return;
      }
      if (totalFixable === 0) {
        toast.warning(`${dry.not_recoverable} record(s) found, but none had a recoverable source — see the table below for why.`);
        setRepairing(false);
        return;
      }
      const confirmMsg = `Found ${totalFixable} recoverable record(s) (${dry.repaired_from_field_trip || 0} from OD field trip data, ${dry.repaired_from_file_timestamp || 0} from selfie upload timestamps)` +
        (dry.not_recoverable ? `, and ${dry.not_recoverable} with no recoverable source (will be left untouched — see table below)` : '') +
        `.\n\nApply these fixes now?`;
      if (!window.confirm(confirmMsg)) { setRepairing(false); return; }
      const res = await base44.functions.invoke('repairSelfieAttendanceTimes', {
        date_from: processFrom, date_to: processTo, dry_run: false,
      });
      const result = res.data;
      if (result?.success) {
        toast.success(`Repaired ${(result.repaired_from_field_trip || 0) + (result.repaired_from_file_timestamp || 0)} record(s)${result.not_recoverable ? ` — ${result.not_recoverable} could not be recovered` : ''}.`);
        setSuspiciousRecords(null);
        loadLogs(1, filtersRef.current);
      } else {
        toast.error(result?.error || 'Repair failed.');
      }
    } catch (err) {
      toast.error(err?.message || 'Repair failed');
    }
    setRepairing(false);
  };

  const handleFindDuplicates = async () => {
    setFindingDupes(true);
    setDupGroups(null);
    try {
      const res = await base44.functions.invoke('findDuplicateAttendanceRecords', {
        date_from: processFrom, date_to: processTo,
      });
      const result = res.data;
      if (!result?.success) { toast.error(result?.error || 'Search failed.'); setFindingDupes(false); return; }
      setDupGroups(result.duplicates || []);
      if (!result.duplicate_count) toast.success('No duplicate Attendance records found in this range.');
      else toast.warning(`${result.duplicate_count} employee-day(s) with duplicate Attendance records found.`);
    } catch (err) {
      toast.error(err?.message || 'Search failed');
    }
    setFindingDupes(false);
  };

  const handleMergeDuplicates = async () => {
    setMergingDupes(true);
    try {
      const dryRes = await base44.functions.invoke('mergeDuplicateAttendanceRecords', {
        date_from: processFrom, date_to: processTo, dry_run: true,
      });
      const dry = dryRes.data;
      if (!dry?.success) { toast.error(dry?.error || 'Merge check failed.'); setMergingDupes(false); return; }
      if (!dry.duplicate_groups_found) {
        toast.success('No duplicate Attendance records found in this range.');
        setMergingDupes(false);
        return;
      }
      const confirmMsg = `Found ${dry.duplicate_groups_found} employee-day(s) with duplicate records — ${dry.merged} can be safely merged (rebuilt from the combined punch history of all duplicates), ${dry.skipped_protected} skipped (contain a regularised/manual/leave/selfie/geofence record and need manual review).\n\nMerge now? This permanently deletes the extra duplicate rows.`;
      if (!window.confirm(confirmMsg)) { setMergingDupes(false); return; }
      const res = await base44.functions.invoke('mergeDuplicateAttendanceRecords', {
        date_from: processFrom, date_to: processTo, dry_run: false,
      });
      const result = res.data;
      if (result?.success) {
        toast.success(`Merged ${result.merged} duplicate group(s)${result.skipped_protected ? ` — ${result.skipped_protected} left for manual review` : ''}.`);
        setDupGroups(null);
        loadLogs(1, filtersRef.current);
      } else {
        toast.error(result?.error || 'Merge failed.');
      }
    } catch (err) {
      toast.error(err?.message || 'Merge failed');
    }
    setMergingDupes(false);
  };

  const handleInspect = async () => {
    if (!inspectCode.trim()) { toast.error('Enter an employee code'); return; }
    setInspecting(true);
    setInspectResult(null);
    try {
      const res = await base44.functions.invoke('inspectAttendanceRecord', {
        employee_code: inspectCode.trim(), date: inspectDate,
      });
      const result = res.data;
      if (!result?.success) { toast.error(result?.error || 'Lookup failed.'); setInspecting(false); return; }
      setInspectResult(result);
    } catch (err) {
      toast.error(err?.message || 'Lookup failed');
    }
    setInspecting(false);
  };

  // Parse TSV/CSV into records with normalised keys
  const parseTSV = (text) => {
    const lines = text.trim().split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return null;
    const delim = lines[0].includes('\t') ? '\t' : ',';
    const headers = lines[0].split(delim).map(h => h.trim().replace(/^"|"$/g, ''));
    const aliasMap = {
      'log date': 'LogDate', 'logdate': 'LogDate', 'punch time': 'LogDate', 'attendance date': 'LogDate',
      'date/time': 'LogDate', 'datetime': 'LogDate', 'punch date/time': 'LogDate',
      'employee code': 'EmployeeCode', 'emp code': 'EmployeeCode', 'enroll no': 'EmployeeCode',
      'enroll number': 'EmployeeCode', 'employee id': 'EmployeeCode', 'pin': 'EmployeeCode',
      'device name': 'DeviceName', 'machine name': 'DeviceName',
      'direction': 'Direction', 'in/out': 'Direction', 'punch type': 'Direction',
      'employee name': 'EmployeeName', 'verification type': 'VerificationType',
      'work code': 'WorkCode', 'location': 'GPS',
    };
    return lines.slice(1).map(line => {
      const vals = line.split(delim).map(v => v.trim().replace(/^"|"$/g, ''));
      const raw = {};
      headers.forEach((h, i) => { raw[h] = vals[i] || ''; });

      // Map to normalised keys
      const obj = {};
      headers.forEach((h, i) => { obj[aliasMap[h.toLowerCase()] || h] = vals[i] || ''; });

      // Handle eBioServer format with separate Date + Time columns
      // e.g. columns: "Date", "Time" OR "Attendance Date", "Punch Time"
      const dateCol = headers.find(h => /^(attendance\s*)?date$/i.test(h.trim()));
      const timeCol = headers.find(h => /^(punch\s*)?time$/i.test(h.trim()));
      if (dateCol && timeCol && !obj.LogDate) {
        const datePart = raw[dateCol];
        const timePart = raw[timeCol];
        if (datePart && timePart) obj.LogDate = `${datePart} ${timePart}`;
      } else if (dateCol && timeCol && obj.LogDate) {
        // LogDate might only have the date — if it looks date-only, combine with time
        const dateOnlyMatch = /^\d{4}-\d{2}-\d{2}$|^\d{2}[\/\-]\d{2}[\/\-]\d{4}$/.test(obj.LogDate?.trim());
        if (dateOnlyMatch && raw[timeCol]) obj.LogDate = `${obj.LogDate} ${raw[timeCol]}`;
      }

      return obj;
    });
  };

  const handleManualImport = async () => {
    const text = importJson.trim();
    let rawRecords;

    // Try JSON first
    if (text.startsWith('[') || text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text);
        rawRecords = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        toast.error('Invalid JSON. Please paste valid JSON or TSV from eBioServer.');
        return;
      }
    } else {
      // Try TSV/CSV
      rawRecords = parseTSV(text);
      if (!rawRecords || rawRecords.length === 0) {
        toast.error('Could not parse data. Paste JSON or tab-separated data from eBioServer.');
        return;
      }
    }

    if (rawRecords.length === 0) {
      toast.error('No records found in pasted data.');
      return;
    }
    setImportJson('');
    setShowImport(false);
    await handleProcessToAttendance({ raw_records: rawRecords });
  };

  const showingFrom = Math.min((page - 1) * PAGE_SIZE + 1, totalRecords);
  const showingTo   = Math.min(page * PAGE_SIZE, totalRecords);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-800">Biometric Attendance Log</h1>
        <Button variant="outline" size="sm" onClick={() => loadLogs(page, { empFilter, dateFrom, dateTo })} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Tabs */}
      <div className="flex border-b gap-0">
        {[
          { key: 'logs', label: 'Punch Logs' },
          { key: 'mapping', label: 'Employee Code Mapping' },
        ].map(tab => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`px-5 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === tab.key
                ? 'border-primary text-primary'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'mapping' && <BiometricCodeMapping />}
      {activeTab !== 'mapping' && <>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-5 flex items-center gap-4">
            <div className="bg-blue-100 p-3 rounded-full"><Users className="w-6 h-6 text-primary" /></div>
            <div>
              <p className="text-sm text-gray-500">Today's Total Punches</p>
              <p className="text-2xl font-bold text-gray-800">{todayPunches.toLocaleString()}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5 flex items-center gap-4">
            <div className="bg-green-100 p-3 rounded-full"><ArrowDownCircle className="w-6 h-6 text-green-600" /></div>
            <div>
              <p className="text-sm text-gray-500">Employees Present Today</p>
              <p className="text-2xl font-bold text-green-700">{todayEmployees.toLocaleString()}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5 flex items-center gap-4">
            <div className="bg-purple-100 p-3 rounded-full"><ArrowUpCircle className="w-6 h-6 text-purple-600" /></div>
            <div>
              <p className="text-sm text-gray-500">Avg Punches / Employee</p>
              <p className="text-2xl font-bold text-purple-700">
                {todayEmployees > 0 ? (todayPunches / todayEmployees).toFixed(1) : '0'}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Process to Attendance Module */}
      <Card className="border-blue-200 bg-blue-50">
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2 text-blue-800">
            <Zap className="w-5 h-5" />
            Process Biometric Logs → Attendance Records
          </CardTitle>
          <p className="text-sm text-primary">
            Alternating punch model · 1st=In, 2nd=Out, 3rd=In… · Multiple sessions per day · Break time calculated · Dedup within 60s · No check-out by 5:30AM next day → <strong>Absent</strong>
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">From Date</label>
              <Input type="date" value={processFrom} onChange={e => setProcessFrom(e.target.value)} className="w-40 bg-white" />
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">To Date</label>
              <Input type="date" value={processTo} onChange={e => setProcessTo(e.target.value)} className="w-40 bg-white" />
            </div>
            <Button onClick={() => handleProcessToAttendance()} disabled={processing} className="bg-primary hover:bg-primary/90 text-primary-foreground">
              {processing ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Processing...</> : <><Zap className="w-4 h-4 mr-2" />Process to Attendance</>}
            </Button>
            <Button onClick={handleReprocessLogs} disabled={processing} variant="outline" className="border-primary text-blue-700 hover:bg-blue-100">
              {processing ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Reprocessing...</> : <><CheckCircle className="w-4 h-4 mr-2" />Re-sync from Stored Logs</>}
            </Button>
            <Button onClick={handleRestoreSelfieStatus} disabled={processing} variant="outline" className="border-teal-400 text-teal-700 hover:bg-teal-50" title="Set selfie-method days in the selected range to Work From Home / On Duty per the employee's declared reason">
              <CheckCircle className="w-4 h-4 mr-2" />Restore WFH/OD (Selfie days)
            </Button>
            <Button onClick={handleCloseOpenSessions} disabled={processing} variant="outline" className="border-red-300 text-red-600 hover:bg-red-50" title="Mark employees who checked in yesterday but never checked out as Absent">
              {processing ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Processing...</> : <><AlarmClock className="w-4 h-4 mr-2" />Auto-Absent (5:30AM Rule)</>}
            </Button>
            <Button onClick={handleFindSuspicious} disabled={findingSuspicious} variant="outline" className="border-amber-400 text-amber-700 hover:bg-amber-100" title="Find records where check-in and check-out ended up within 2 minutes of each other — a sign the real times were lost to a resync/reprocess or an unclosed session">
              {findingSuspicious ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Searching...</> : <><AlertCircle className="w-4 h-4 mr-2" />Find Same-Time In/Out Records</>}
            </Button>
            <Button onClick={handleRepairSelfieTimes} disabled={repairing} variant="outline" className="border-green-400 text-green-700 hover:bg-green-100" title="Recover the real check-in/check-out time for Selfie/OD/WFH days that collapsed to the same instant, using the linked Field Trip (OD) or selfie upload timestamp — neither was ever touched by the resync bug">
              {repairing ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Repairing...</> : <><CheckCircle className="w-4 h-4 mr-2" />Repair Selfie/OD/WFH Times</>}
            </Button>
            <Button onClick={handleFindDuplicates} disabled={findingDupes} variant="outline" className="border-purple-400 text-purple-700 hover:bg-purple-100" title="Find employee-days with more than one Attendance record — a sign a biometric sync created a second row instead of updating the original">
              {findingDupes ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Searching...</> : <><AlertCircle className="w-4 h-4 mr-2" />Find Duplicate Records</>}
            </Button>
            <Button onClick={handleMergeDuplicates} disabled={mergingDupes} variant="outline" className="border-purple-500 text-purple-800 hover:bg-purple-100" title="Merge every duplicate employee-day into one record, rebuilt from the combined punch history of all its duplicates, and delete the extras">
              {mergingDupes ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Merging...</> : <><CheckCircle className="w-4 h-4 mr-2" />Merge Duplicate Records</>}
            </Button>
          </div>

          {dupGroups && dupGroups.length > 0 && (
            <div className="border border-purple-300 bg-purple-50 rounded-lg p-3 overflow-x-auto">
              <p className="text-sm font-semibold text-purple-800 mb-2">
                {dupGroups.length} employee-day(s) with duplicate Attendance records — use "Merge Duplicate Records" above to combine them, or review manually below.
              </p>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-purple-700 border-b border-purple-200">
                    <th className="py-1 pr-3">Employee</th>
                    <th className="py-1 pr-3">Code</th>
                    <th className="py-1 pr-3">Date</th>
                    <th className="py-1 pr-3"># Records</th>
                    <th className="py-1 pr-3">Check-in Times</th>
                    <th className="py-1 pr-3">Statuses</th>
                  </tr>
                </thead>
                <tbody>
                  {dupGroups.map((g, i) => (
                    <tr key={i} className="border-b border-purple-100">
                      <td className="py-1 pr-3">{g.employee_name}</td>
                      <td className="py-1 pr-3">{g.employee_code}</td>
                      <td className="py-1 pr-3">{g.date}</td>
                      <td className="py-1 pr-3">{g.count}</td>
                      <td className="py-1 pr-3">{g.records.map(r => formatIST(r.check_in_time)).join(' | ')}</td>
                      <td className="py-1 pr-3">{g.records.map(r => r.status).join(' | ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="border-t border-blue-200 pt-3">
            <p className="text-sm font-medium text-primary mb-2">Inspect one employee's raw Attendance record</p>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Employee Code</label>
                <Input placeholder="e.g. MVE00338" value={inspectCode} onChange={e => setInspectCode(e.target.value)} className="w-40 bg-white" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Date</label>
                <Input type="date" value={inspectDate} onChange={e => setInspectDate(e.target.value)} className="w-40 bg-white" />
              </div>
              <Button onClick={handleInspect} disabled={inspecting} variant="outline" className="border-gray-400 text-gray-700 hover:bg-gray-100">
                {inspecting ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Looking up...</> : 'Inspect Record'}
              </Button>
            </div>
            {inspectResult && (
              <div className="mt-3 border border-gray-300 bg-gray-50 rounded-lg p-3 overflow-x-auto">
                <p className="text-xs text-gray-600 mb-2">
                  {inspectResult.employee.name} ({inspectResult.employee.code}) — {inspectResult.record_count} record(s) found for {inspectDate}
                </p>
                <pre className="text-[11px] whitespace-pre-wrap break-all">{JSON.stringify(inspectResult.records, null, 2)}</pre>
              </div>
            )}
          </div>

          {suspiciousRecords && suspiciousRecords.length > 0 && (
            <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 overflow-x-auto">
              <p className="text-sm font-semibold text-amber-800 mb-2">
                {suspiciousRecords.length} record(s) with check-in ≈ check-out — these need a regularisation or manual correction; the original real times cannot be recovered automatically.
              </p>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-amber-700 border-b border-amber-200">
                    <th className="py-1 pr-3">Employee</th>
                    <th className="py-1 pr-3">Code</th>
                    <th className="py-1 pr-3">Date</th>
                    <th className="py-1 pr-3">Check-in</th>
                    <th className="py-1 pr-3">Check-out</th>
                    <th className="py-1 pr-3">Status</th>
                    <th className="py-1 pr-3">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {suspiciousRecords.map((r, i) => (
                    <tr key={i} className="border-b border-amber-100">
                      <td className="py-1 pr-3">{r.employee_name}</td>
                      <td className="py-1 pr-3">{r.employee_code}</td>
                      <td className="py-1 pr-3">{r.date}</td>
                      <td className="py-1 pr-3">{formatIST(r.check_in_time)}</td>
                      <td className="py-1 pr-3">{formatIST(r.check_out_time)}</td>
                      <td className="py-1 pr-3 capitalize">{r.status}</td>
                      <td className="py-1 pr-3 capitalize">{r.check_in_source || r.check_out_source || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {repairNotRecoverable && repairNotRecoverable.length > 0 && (
            <div className="border border-red-300 bg-red-50 rounded-lg p-3 overflow-x-auto">
              <p className="text-sm font-semibold text-red-800 mb-2">
                {repairNotRecoverable.length} record(s) could not be auto-repaired — reason shown per row. These need a regularisation/manual correction with the employee's actual times.
              </p>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-red-700 border-b border-red-200">
                    <th className="py-1 pr-3">Employee</th>
                    <th className="py-1 pr-3">Code</th>
                    <th className="py-1 pr-3">Date</th>
                    <th className="py-1 pr-3">Reason (Selfie)</th>
                    <th className="py-1 pr-3">In/Out Source</th>
                    <th className="py-1 pr-3">Why unrecoverable</th>
                  </tr>
                </thead>
                <tbody>
                  {repairNotRecoverable.map((r, i) => (
                    <tr key={i} className="border-b border-red-100">
                      <td className="py-1 pr-3">{r.employee_name}</td>
                      <td className="py-1 pr-3">{r.employee_code}</td>
                      <td className="py-1 pr-3">{r.date}</td>
                      <td className="py-1 pr-3 uppercase">{r.selfie_reason || '-'}</td>
                      <td className="py-1 pr-3">{r.check_in_source || '-'} / {r.check_out_source || '-'}</td>
                      <td className="py-1 pr-3">{r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Manual Import from eBioServer */}
          <div className="border-t border-blue-200 pt-3">
            <button
              className="flex items-center gap-2 text-sm font-medium text-primary hover:text-blue-900"
              onClick={() => setShowImport(v => !v)}
            >
              <Upload className="w-4 h-4" />
              Manually import punch data from eBioServer (paste JSON)
              {showImport ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showImport && (
              <div className="mt-3 space-y-2">
                <p className="text-xs text-gray-500">
                  Paste attendance data from eBioServer — accepts <strong>tab-separated (TSV)</strong>, CSV, or JSON format. Dates are treated as IST automatically.
                </p>
                <Textarea
                  placeholder={"Date\tTime\tEmployee Code\tEmployee Name\tDevice Name\tDirection\n2026-05-11\t09:15:00\tE001\tJohn Doe\tMain Gate\tIN\n2026-05-11\t18:30:00\tE001\tJohn Doe\tMain Gate\tOUT\n\nOR paste as combined: Log Date\tEmployee Code...\n2026-05-11 09:15:00\tE001\t..."}
                  value={importJson}
                  onChange={e => setImportJson(e.target.value)}
                  className="font-mono text-xs h-36 bg-white"
                />
                <div className="flex gap-2">
                  <Button onClick={handleManualImport} disabled={importing || !importJson.trim()} className="bg-green-600 hover:bg-green-600 hover:brightness-95 text-white">
                    {importing ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" />Importing...</> : <><Upload className="w-4 h-4 mr-2" />Import & Process</>}
                  </Button>
                  <Button variant="ghost" onClick={() => { setImportJson(''); setShowImport(false); }}>Cancel</Button>
                </div>
              </div>
            )}
          </div>

          {processResult && (
            <div className={`rounded-lg p-4 flex items-start gap-3 ${
              processResult.in_progress ? 'bg-blue-50 border border-blue-200'
              : processResult.success ? 'bg-green-50 border border-green-200'
              : 'bg-red-50 border border-red-200'
            }`}>
              {processResult.in_progress
                ? <RefreshCw className="w-5 h-5 text-primary flex-shrink-0 mt-0.5 animate-spin" />
                : processResult.success
                  ? <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />
                  : <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
              }
              <div className="text-sm">
                <p className={`font-semibold ${
                  processResult.in_progress ? 'text-blue-800'
                  : processResult.success ? 'text-green-800'
                  : 'text-red-800'
                }`}>{processResult.message}</p>
                {processResult.records_synced != null && (
                  <p className="text-green-700 text-xs mt-1">
                    {processResult.records_synced} attendance record(s) updated · {processResult.logs_stored || 0} new punch log(s) stored
                  </p>
                )}
                {processResult.warnings?.length > 0 && (
                  <div className="mt-2">
                    <p className="text-orange-700 font-medium text-xs">Warnings ({processResult.warnings.length}):</p>
                    <ul className="list-disc list-inside text-orange-600 text-xs mt-1 space-y-0.5">
                      {processResult.warnings.slice(0, 15).map((w, i) => <li key={i}>{w}</li>)}
                      {processResult.warnings.length > 15 && <li>…and {processResult.warnings.length - 15} more</li>}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-end">
        <div className="flex items-center gap-2">
          <Search className="w-4 h-4 text-gray-400" />
          <Input placeholder="Filter by Employee Code" value={empFilter} onChange={e => handleEmpFilterChange(e.target.value)} className="w-52" />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm text-gray-600 whitespace-nowrap">From:</label>
          <Input type="date" value={dateFrom} onChange={e => handleDateChange('dateFrom', e.target.value)} className="w-40" />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm text-gray-600 whitespace-nowrap">To:</label>
          <Input type="date" value={dateTo} onChange={e => handleDateChange('dateTo', e.target.value)} className="w-40" />
        </div>
        <Button variant="ghost" size="sm" onClick={handleClearFilters}>Today</Button>
        {/* Top pagination — mirrors the bottom controls, lives next to the date filter */}
        {totalPages > 1 && (
          <div className="ml-auto flex items-center gap-1.5">
            <span className="text-sm text-gray-500 whitespace-nowrap mr-1">
              {showingFrom.toLocaleString()}–{showingTo.toLocaleString()} / {totalRecords.toLocaleString()}
            </span>
            <Button variant="outline" size="sm" className="h-8 w-8 p-0" disabled={page <= 1 || loading} onClick={() => goToPage(1)}>«</Button>
            <Button variant="outline" size="sm" className="h-8 w-8 p-0" disabled={page <= 1 || loading} onClick={() => goToPage(page - 1)}>
              <ChevronLeft className="w-3.5 h-3.5" />
            </Button>
            <span className="text-sm font-medium px-1 whitespace-nowrap">{page} / {totalPages}</span>
            <Button variant="outline" size="sm" className="h-8 w-8 p-0" disabled={page >= totalPages || loading} onClick={() => goToPage(page + 1)}>
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
            <Button variant="outline" size="sm" className="h-8 w-8 p-0" disabled={page >= totalPages || loading} onClick={() => goToPage(totalPages)}>»</Button>
          </div>
        )}
        {totalPages <= 1 && totalRecords > 0 && (
          <span className="ml-auto text-sm text-gray-500">{totalRecords.toLocaleString()} records</span>
        )}
      </div>

      {/* Table */}
      <div className="rounded-lg border overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 uppercase text-xs">
            <tr>
              <th className="px-4 py-3 text-left">Employee Code</th>
              <th className="px-4 py-3 text-left">Log Date & Time (IST)</th>
              <th className="px-4 py-3 text-left">Direction</th>
              <th className="px-4 py-3 text-left">Device</th>
              <th className="px-4 py-3 text-left">Verification</th>
              <th className="px-4 py-3 text-left">Received At</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="text-center py-10 text-gray-400">Loading...</td></tr>
            ) : logs.length === 0 ? (
              <tr><td colSpan={6} className="text-center py-10 text-gray-400">No records found</td></tr>
            ) : logs.map(log => (
              <tr key={log.id} className="border-t hover:bg-gray-50 transition-colors">
                <td className="px-4 py-3 font-medium text-gray-800">{log.EmployeeCode}</td>
                <td className="px-4 py-3 text-gray-700">{formatIST(log.LogDate)}</td>
                <td className="px-4 py-3">
                  {log.Direction === 'IN' ? (
                    <Badge className="bg-green-100 text-green-700 border-green-200"><ArrowDownCircle className="w-3 h-3 mr-1" /> IN</Badge>
                  ) : log.Direction === 'OUT' ? (
                    <Badge className="bg-red-100 text-red-700 border-red-200"><ArrowUpCircle className="w-3 h-3 mr-1" /> OUT</Badge>
                  ) : log.Direction === 'INOUT' ? (
                    <Badge className="bg-purple-100 text-purple-700 border-purple-200">INOUT</Badge>
                  ) : (
                    <Badge variant="outline">{log.Direction || '-'}</Badge>
                  )}
                </td>
                <td className="px-4 py-3 text-gray-600">{log.DeviceName || '-'}</td>
                <td className="px-4 py-3 text-gray-600">{log.VerificationType || '-'}</td>
                <td className="px-4 py-3 text-gray-500 text-xs">{formatUTCtoIST(log.ProcessedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
          <span className="text-sm text-gray-500">
            Page {page} of {totalPages} · {totalRecords.toLocaleString()} total records
          </span>
          <div className="flex items-center gap-1 flex-wrap">
            <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => goToPage(1)}>
              «
            </Button>
            <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => goToPage(page - 1)}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            {/* Page number pills — show up to 5 around current page */}
            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
              const start = Math.max(1, Math.min(page - 2, totalPages - 4));
              return start + i;
            }).map(pg => (
              <Button
                key={pg}
                variant={pg === page ? 'default' : 'outline'}
                size="sm"
                className="w-9"
                disabled={loading}
                onClick={() => goToPage(pg)}
              >
                {pg}
              </Button>
            ))}
            <Button variant="outline" size="sm" disabled={page >= totalPages || loading} onClick={() => goToPage(page + 1)}>
              <ChevronRight className="w-4 h-4" />
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages || loading} onClick={() => goToPage(totalPages)}>
              »
            </Button>
          </div>
        </div>
      )}
    </>}
    </div>
  );
}