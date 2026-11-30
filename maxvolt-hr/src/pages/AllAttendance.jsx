import React, { useState, useEffect, useMemo } from 'react';
import { base44 } from '@/api/base44Client';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Search, Building2, Clock, AlertTriangle, Fingerprint, Camera, MapPin, RefreshCw, ChevronDown, ChevronUp, Download, UserX, FileSpreadsheet, Coffee, BarChart3, CalendarDays, List, ChevronLeft, ChevronRight, Loader2, Wrench } from 'lucide-react';
import { getAttendanceMethod, getCheckInMethod, getCheckOutMethod, getGeofenceDetail, scheduledOffStatus, isCurrentlyInProgress, isHalfDayLeave } from '@/lib/attendanceSource';
import EmployeeAttendanceCalendar, { getDisplayStatus, EMP_STATUS_CAL_COLORS } from '@/components/attendance/EmployeeAttendanceCalendar';

const METHOD_SHORT_LABEL = { biometric: 'Bio', geofence: 'Geo', selfie: 'Selfie', manual: 'Manual' };
import { format } from 'date-fns';
import { safeTime } from '@/lib/dateUtils';
import { toast } from 'sonner';
import MobileSelect from '@/components/MobileSelect';
import AttendanceDetailsDialog from '@/components/attendance/AttendanceDetailsDialog';
import BiometricSyncStatus from '@/components/attendance/BiometricSyncStatus';
import { PlacesMap } from '@/components/maps/GeoMaps';
import { fenceOf, signedDistanceM } from '@/lib/geofenceShape';
import { resolveHierarchy } from '@/lib/hierarchy';
import { rosterFor, joinedFrom } from '@/lib/leavers';

const STATUS_COLORS = {
  present: 'bg-green-100 text-green-800 border-green-200',
  absent: 'bg-red-100 text-red-800 border-red-200',
  half_day: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  leave: 'bg-blue-100 text-blue-800 border-blue-200',
  holiday: 'bg-purple-100 text-purple-800 border-purple-200',
  week_off: 'bg-gray-100 text-gray-700 border-gray-200',
  on_duty: 'bg-teal-100 text-teal-800 border-teal-200',
  work_from_home: 'bg-indigo-100 text-indigo-800 border-indigo-200',
};

// Abbreviated labels for the statuses the spec calls out explicitly —
// everything else still falls back to the raw status.replace('_',' ').
const STATUS_LABELS = { on_duty: 'OD', work_from_home: 'WFH' };

// Times on attendance / gate-pass records are stored as IST clock digits: read them as written (no timezone shift).
const clock12 = (iso) => {
  const m = /T(\d{2}):(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  let h = Number(m[1]); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${m[2]} ${ap}`;
};
const hhmm12 = (t) => clock12(`T${t || '18:00'}`);
// A gate time from another day than the one on screen carries its date, so it can never read as a time still to come.
const gateTime = (iso, day) => {
  const d = String(iso || '').slice(0, 10);
  return d && d !== day ? `${new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${clock12(iso)}` : clock12(iso);
};
const earlyLabel = (mins) => (mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}` : `${mins}m`);

const GATE_PASS_OUTING_LABELS = {
  official_outing: 'Official Outing', unofficial_outing: 'Unofficial Outing',
  half_day: 'Half Day', short_break: 'Short Break', early_leave: 'Early Leave',
  travelling_to_another_office: 'Travelling to Another Office',
};

function toDateStr(val) {
  if (!val) return '';
  return String(val).slice(0, 10);
}


export default function AllAttendance() {
  const navigate = useNavigate();
  // ?scope=org opts a manager/management viewer OUT of their own team scope
  // and into the unrestricted org-wide attendance view — powers the
  // separate "All Attendance" nav entry (Layout.jsx) alongside the default
  // team-scoped "Team Attendance" one, both pointing at this same page.
  const [searchParams] = useSearchParams();
  const forceOrgScope = searchParams.get('scope') === 'org';
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [canExportLocations, setCanExportLocations] = useState(false);   // HR / admin / management only
  const [exportingLoc, setExportingLoc] = useState(false);
  const [canAdminister, setCanAdminister] = useState(false);   // HR / admin only: Mark Absent and Repair Sessions change records and are refused for everyone else
  const [isTeamScoped, setIsTeamScoped] = useState(false); // drives the page title only — actual filtering happens in loadData
  const [attendanceMap, setAttendanceMap] = useState({});
  const [gatePasses, setGatePasses] = useState({}); // user_id -> { status, outing_type, reason, is_out, ... } for the selected date
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [shiftMap, setShiftMap] = useState({});
  const [defaultShift, setDefaultShift] = useState(null);
  const [holidaySet, setHolidaySet] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [locationFilter, setLocationFilter] = useState('all');
  const [placesMap, setPlacesMap] = useState(null); // { title, entries: [{ id, name, kind, lat, lng, time, address, accuracy, selfie }] }
  const [locations, setLocations] = useState([]); // AppLocation rows, each optionally carrying biometric_devices[]
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [collapsedDepts, setCollapsedDepts] = useState({});
  const [markingAbsent, setMarkingAbsent] = useState(false);
  const [repairingSessions, setRepairingSessions] = useState(false);
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'calendar'
  const [calMonthRecords, setCalMonthRecords] = useState([]); // all records for the month (calendar view)
  const [silentRefreshing, setSilentRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState(null);
  const [empCal, setEmpCal] = useState({ open: false, emp: null, year: new Date().getFullYear(), month: new Date().getMonth() + 1, records: [], leaveBalances: [], loading: false });

  // Shifts and Holidays are reference data, not per-day — loaded once rather
  // than on every date change / 30s silent refresh below.
  useEffect(() => {
    (async () => {
      try {
        const [shifts, holidays, appLocations] = await Promise.all([
          base44.entities.Shift.list(),
          base44.entities.Holiday.list(),
          base44.entities.AppLocation.list(),
        ]);
        const map = {};
        let def = null;
        shifts.forEach(s => { map[s.id] = s; if (s.is_default) def = s; });
        setShiftMap(map);
        setDefaultShift(def || { days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] });
        setHolidaySet(new Set(holidays.map(h => toDateStr(h.date))));
        setLocations(appLocations);
      } catch { /* best-effort — falls back to treating every missing record as absent */ }
    })();
  }, []);

  const [feed, setFeed] = useState([]);   // when each attendance machine last delivered a punch
  useEffect(() => {
    const pull = async () => { try { const r = await base44.functions.invoke('getPunchFeedStatus', {}); const d = r.data || r; if (d.success) setFeed(d.devices || []); } catch { /* optional */ } };
    pull(); const t = setInterval(pull, 60000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => { loadData(false); }, [date]);

  useEffect(() => {
    const interval = setInterval(() => loadData(true), 30000);
    return () => clearInterval(interval);
  }, [date]);

  // Auto-mark absent: silently runs for yesterday on page load (HR/admin only)
  useEffect(() => {
    const runAutoAbsent = async () => {
      try {
        const me = await base44.auth.me();
        const role = me.custom_role || me.role;
        if (role !== 'hr' && role !== 'admin') return;
        const yesterday = format(new Date(Date.now() - 86400000), 'yyyy-MM-dd');
        const res = await base44.functions.invoke('markAbsentEmployees', { date: yesterday });
        if (res.data?.marked > 0) {
          toast.info(`Auto-marked ${res.data.marked} absent for ${yesterday}`);
          loadData(true);
        }
      } catch (_) {}
    };
    runAutoAbsent();
  }, []);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    else setSilentRefreshing(true);
    try {
      // The 30s background poll only needs fresh Attendance rows — the
      // employee roster, user directory and department list it used to
      // refetch alongside them are effectively static for the page's
      // lifetime, so re-pulling all of them (Employee up to 500 rows,
      // every user, every department) every 30 seconds was four full
      // requests' worth of wasted work per tick for zero behavioral gain.
      // A full reload still happens on date change and the manual Refresh
      // button (both call loadData(false)).
      if (silent && employees.length > 0) {
        const attendanceResp = await base44.functions.invoke('getAllAttendance', { date });
        const dayRecords = attendanceResp.data?.records || [];
        const map = {};
        dayRecords.forEach(r => { map[r.user_id] = r; });
        setAttendanceMap(map);
        setGatePasses(attendanceResp.data?.gate_passes || {});
        return;
      }

      const currentUser = await base44.auth.me();
      const userRole = currentUser.custom_role || currentUser.role;
      setIsTeamScoped(['manager', 'management'].includes(userRole) && !forceOrgScope);
      setCanAdminister(['hr', 'admin'].includes(userRole));
      setCanExportLocations(['hr', 'admin', 'management'].includes(userRole));

      const [empRecords, usersResp, attendanceResp, deptRecords] = await Promise.all([
        // 5000, not the 500 several other pages use — this is the org-wide
        // attendance roster, so silently truncating it once headcount grows
        // past a small cap would make the newest-hired employees (sorted
        // last if this ever changed to ascending, or simply pushed out by
        // any future growth past the old 500 cap) disappear from view here.
        base44.entities.Employee.list('-created_date', 5000),
        base44.functions.invoke('getAllUsers', {}),
        base44.functions.invoke('getAllAttendance', { date }),
        base44.entities.Department.list(),
      ]);

      const users = usersResp.data?.users || [];
      const dayRecords = attendanceResp.data?.records || [];
      // active employees, plus leavers up to and including their last working day
      let emps = rosterFor(empRecords, date, new Set(dayRecords.map(r => r.user_id))).map(e => ({ ...e, _user: users.find(u => u.id === e.user_id) }));

      // Both 'manager' and 'management' default to their own team here —
      // "Team Attendance" means their WHOLE downstream hierarchy (direct +
      // indirect reports), not just direct reports or the entire org. Only
      // HR/admin, and a manager/management viewer on the separate org-wide
      // "All Attendance" nav entry (?scope=org), see everyone unfiltered.
      // This page has no approve/reject action, so there's no
      // approval-authority concern here; that's enforced independently on
      // the actual approval pages (Leave/Regularisation/Reimbursement/
      // GatePass) and again server-side regardless of what this shows.
      if (['manager', 'management'].includes(userRole) && !forceOrgScope) {
        const { directIds, downstreamIds } = resolveHierarchy(currentUser.id, empRecords);
        emps = emps.map(e => ({ ...e, _isDirectReport: directIds.has(e.user_id) })).filter(e => downstreamIds.has(e.user_id));
      }
      // hr, admin see all employees always; management/manager see all only with ?scope=org

      const map = {};
      dayRecords.forEach(r => { map[r.user_id] = r; });

      // Only show employees who had joined by the selected date. Compares
      // via toDateStr (not a raw string `<=`) so a date_of_joining stored
      // with a time component (e.g. a full ISO timestamp instead of a plain
      // YYYY-MM-DD) can't silently sort as "later" than a plain date string
      // and wrongly hide an employee who joined today.
      const selDate = date;
      emps = emps.filter(e => {
        if (!e.date_of_joining) return true; // no DOJ stored → always show
        return toDateStr(joinedFrom(e) || e.date_of_joining) <= selDate;
      });

      setEmployees(emps);
      setAttendanceMap(map);
      setGatePasses(attendanceResp.data?.gate_passes || {});
      setDepartments(deptRecords.map(d => ({ value: d.name, label: d.name })));
    } catch (e) {
      if (!silent) toast.error('Failed to load attendance: ' + e.message);
    } finally {
      setLoading(false);
      setSilentRefreshing(false);
      setLastRefreshed(new Date());
    }
  };

  const rows = useMemo(() => {
    return employees.map(emp => {
      const record = attendanceMap[emp.user_id];
      const gatePass = gatePasses[emp.user_id] || null;
      if (record) return { ...record, _emp: emp, _gatePass: gatePass };
      // someone on the road between offices (e.g. an overnight trip) with no record yet is on duty, not absent
      const offStatus = scheduledOffStatus(emp, date, holidaySet, shiftMap, defaultShift) || (gatePass?.travel?.length ? 'on_duty' : null);
      return {
        id: `virtual_${emp.user_id}`,
        user_id: emp.user_id,
        date,
        status: offStatus || 'absent',
        working_hours: 0,
        _virtual: true,
        _emp: emp,
        _gatePass: gatePass,
      };
    });
  }, [employees, attendanceMap, gatePasses, date, holidaySet, shiftMap, defaultShift]);

  // Which configured location a biometric device belongs to — e.g. punches
  // from a "Biomatrice 2" or "LabourAtt" device mean the employee is
  // physically at the Duhai site, while "Biometric" means Ghaziabad. Device
  // names are configured per-location in Location Master (AppLocation.
  // biometric_devices), not hardcoded, so HR can add/rename devices there
  // without a code change.
  const deviceLocationMap = useMemo(() => {
    const map = new Map();
    for (const loc of locations) {
      for (const device of (loc.biometric_devices || [])) {
        const key = String(device || '').trim().toUpperCase();
        if (key) map.set(key, loc.name);
      }
    }
    return map;
  }, [locations]);

  const resolveRecordLocation = (record) => {
    const device = String(record?.device_id || '').trim().toUpperCase();
    if (!device) return null;
    return deviceLocationMap.get(device) || null;
  };

  // Selfie attendance carries the phone's GPS position at check-in and check-out; turn a day's record into map entries.
  const selfieEntries = (r) => {
    const name = r._emp?.display_name || r._emp?._user?.full_name || 'Employee';
    const out = [];
    for (const [kind, loc, time, selfie, src] of [['Check-in', r.check_in_location, r.check_in_time, r.check_in_selfie_url, getCheckInMethod(r)], ['Check-out', r.check_out_location, r.check_out_time, r.check_out_selfie_url, getCheckOutMethod(r)]]) {
      if (loc?.latitude == null || loc?.longitude == null || !Number.isFinite(Number(loc.latitude))) continue;
      if (src?.key && src.key !== 'selfie' && !selfie) continue;
      out.push({ id: `${r.user_id || name}:${kind}`, name, kind, lat: Number(loc.latitude), lng: Number(loc.longitude), time: time ? safeTime(time) : '', address: loc.location_address || loc.address || '', accuracy: loc.accuracy, selfie });
    }
    return out;
  };
  const officeFences = useMemo(() => locations.filter(l => l.is_active !== false && l.latitude != null && Number(l.geofence_radius) > 0).map(fenceOf), [locations]);
  const nearestOffice = (lat, lng) => {
    let best = null;
    for (const f of officeFences) {
      const sd = signedDistanceM(f, lat, lng);   // negative inside; works for circles and drawn rectangles
      if (!best || sd < best.sd) best = { sd, d: Math.max(0, sd), name: f.name, inside: sd <= 0 };
    }
    return best;
  };

  // One definition per card: the number on the card and the rows shown when it is clicked always agree.
  const CARD_TESTS = {
    present: r => ['present','late','on_duty','work_from_home','short_attendance','half_day'].includes(r.status) || (r.check_in_time && !['absent','leave','holiday','week_off'].includes(r.status)),
    absent: r => !r._gatePass?.in_transit && (r.status === 'absent' || (!r.check_in_time && !r.status)),
    half_day: r => r.status === 'half_day' && !isHalfDayLeave(r),
    half_day_leave: r => isHalfDayLeave(r),
    leave: r => r.status === 'leave',
    late: r => r.late_minutes > 0 || r.late_arrival_minutes > 0,
    early_out: r => r.early_departure || r.early_departure_minutes > 0,
    gate_pass: r => !!r._gatePass,
    travelling: r => !!r._gatePass?.in_transit,
    left_no_gp: r => !!r.left_without_gate_pass,
  };
  const filtered = useMemo(() => {
    return rows.filter(r => {
      if (CARD_TESTS[statusFilter] && !CARD_TESTS[statusFilter](r)) return false;
      if (CARD_TESTS[statusFilter]) { /* card filter handled above; continue with the other filters */ } else {
      const displayStatus = getDisplayStatus(r);
      if (statusFilter !== 'all' && displayStatus !== statusFilter) return false;
      }
      if (deptFilter !== 'all' && r._emp?.department !== deptFilter) return false;
      if (methodFilter !== 'all' && getAttendanceMethod(r).key !== methodFilter) return false;
      if (locationFilter !== 'all') {
        const loc = resolveRecordLocation(r);
        if (locationFilter === '__unresolved__' ? !!loc : loc !== locationFilter) return false;
      }
      if (searchTerm) {
        const t = searchTerm.toLowerCase();
        const name = (r._emp?.display_name || r._emp?._user?.full_name || '').toLowerCase();
        const code = (r._emp?.employee_code || '').toLowerCase();
        if (!name.includes(t) && !code.includes(t)) return false;
      }
      return true;
    });
  }, [rows, statusFilter, deptFilter, methodFilter, locationFilter, deviceLocationMap, searchTerm]);


  const grouped = useMemo(() => {
    return filtered.reduce((acc, r) => {
      const dept = r._emp?.department || 'Unknown';
      if (!acc[dept]) acc[dept] = [];
      acc[dept].push(r);
      return acc;
    }, {});
  }, [filtered]);

  const stats = useMemo(() => ({
    total: rows.length,
    // Present = any employee who has ANY attendance record for the day at
    // all — late, half day, early out, and on-gate-pass are all sub-
    // classifications of a present day (shown in their own cards below),
    // not separate exclusive buckets. Only a genuine absence, leave,
    // holiday, or week-off is NOT present.
    present: rows.filter(CARD_TESTS.present).length,
    absent: rows.filter(CARD_TESTS.absent).length,
    halfDay: rows.filter(CARD_TESTS.half_day).length,
    halfDayLeave: rows.filter(CARD_TESTS.half_day_leave).length,
    leave: rows.filter(CARD_TESTS.leave).length,
    late: rows.filter(CARD_TESTS.late).length,
    earlyOut: rows.filter(CARD_TESTS.early_out).length,
    totalHours: rows.reduce((s, r) => s + (r.working_hours || 0), 0),
    gatePass: rows.filter(CARD_TESTS.gate_pass).length,
    travelling: rows.filter(CARD_TESTS.travelling).length,
    leftNoGp: rows.filter(CARD_TESTS.left_no_gp).length,
    currentlyOut: rows.filter(r => r._gatePass?.is_out).length,
  }), [rows]);

  const toggleDept = (dept) => setCollapsedDepts(p => ({ ...p, [dept]: !p[dept] }));

  const handleMarkAbsent = async () => {
    if (!window.confirm(`Mark all employees without attendance records for ${date} as absent? This will skip employees on approved leave.`)) return;
    setMarkingAbsent(true);
    try {
      const res = await base44.functions.invoke('markAbsentEmployees', { date });
      if (res.data?.success) {
        toast.success(`Marked ${res.data.marked} employee(s) absent for ${date}`);
        loadData();
      } else {
        toast.error(res.data?.error || 'Failed to mark absent');
      }
    } catch (e) {
      toast.error('Error: ' + e.message);
    }
    setMarkingAbsent(false);
  };

  const handleRepairSessions = async () => {
    if (!window.confirm('Scan all auto-closed attendance records and strip synthetic "ghost" checkout punches left over from a past bug (late biometric syncs splitting one work session into fake 1-minute sessions with a bogus break)? This is safe to run any time.')) return;
    setRepairingSessions(true);
    try {
      const res = await base44.functions.invoke('repairSyntheticAttendancePunches', {});
      if (res.data?.success) {
        toast.success(res.data.message || `Repaired ${res.data.repaired} record(s)`);
        loadData();
      } else {
        toast.error(res.data?.error || 'Repair failed');
      }
    } catch (e) {
      toast.error('Error: ' + e.message);
    }
    setRepairingSessions(false);
  };

  const exportToExcel = async () => {
    const [yr, mo] = date.split('-').map(Number);
    try {
      toast.info('Generating muster roll…');
      const res = await base44.functions.invoke('exportAttendanceMuster', { month: mo, year: yr, team_only: isTeamScoped });
      if (!res.data?.success) { toast.error(res.data?.error || 'Muster export failed'); return; }
      const byteChars = atob(res.data.base64);
      const byteNums = new Array(byteChars.length).fill(0).map((_, i) => byteChars.charCodeAt(i));
      const blob = new Blob([new Uint8Array(byteNums)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.data.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Muster exported — ${res.data.total_employees} employees`);
    } catch (e) { toast.error('Muster export error: ' + e.message); }
  };

  // HR / admin / management: every check-in / check-out location for the day (or the whole month) with a map link per point.
  const exportLocations = async (scope) => {
    const [yr, mo] = date.split('-').map(Number);
    const from = scope === 'month' ? `${yr}-${String(mo).padStart(2, '0')}-01` : date;
    const to = scope === 'month' ? `${yr}-${String(mo).padStart(2, '0')}-${String(new Date(yr, mo, 0).getDate()).padStart(2, '0')}` : date;
    setExportingLoc(true);
    try {
      toast.info('Preparing location export…');
      const res = await base44.functions.invoke('exportAttendanceLocations', { from, to });
      if (!res.data?.success) { toast.error(res.data?.error || 'Location export failed'); return; }
      const bytes = Uint8Array.from(atob(res.data.base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = res.data.filename; a.click(); URL.revokeObjectURL(url);
      toast.success(`${res.data.records} record(s) exported, ${res.data.map_links} map link(s)`);
    } catch (e) { toast.error('Location export error: ' + e.message); }
    finally { setExportingLoc(false); }
  };

  // Everyone who left short without a gate pass, for the month of the selected date (a manager gets their own team).
  const exportLeftNoGatePass = async () => {
    const [yr, mo] = date.split('-').map(Number);
    const from = `${yr}-${String(mo).padStart(2, '0')}-01`;
    const to = `${yr}-${String(mo).padStart(2, '0')}-${String(new Date(yr, mo, 0).getDate()).padStart(2, '0')}`;
    try {
      toast.info('Preparing the export…');
      const res = await base44.functions.invoke('exportLeftWithoutGatePass', { from, to, team_only: isTeamScoped });
      if (!res.data?.success) { toast.error(res.data?.error || 'Export failed'); return; }
      const bytes = Uint8Array.from(atob(res.data.base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url; a.download = res.data.filename; a.click(); URL.revokeObjectURL(url);
      toast.success(`${res.data.records} case(s) exported`);
    } catch (e) { toast.error('Export error: ' + e.message); }
  };

  const exportDetailedReport = async () => {
    const [yr, mo] = date.split('-').map(Number);
    try {
      toast.info('Generating attendance report…');
      const res = await base44.functions.invoke('exportAttendanceReport', { month: mo, year: yr, team_only: isTeamScoped });
      if (!res.data?.success) { toast.error(res.data?.error || 'Export failed'); return; }
      let blob;
      if (res.data.base64) {
        const byteChars = atob(res.data.base64);
        const byteNums = new Array(byteChars.length).fill(0).map((_, i) => byteChars.charCodeAt(i));
        blob = new Blob([new Uint8Array(byteNums)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      } else {
        blob = new Blob([res.data.csv], { type: 'text/csv;charset=utf-8;' });
      }
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url;
      a.download = res.data.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Report exported — ${res.data.total_employees} employees`);
    } catch (e) { toast.error('Export error: ' + e.message); }
  };

  const [exportingSwipe, setExportingSwipe] = useState(false);
  const exportSwipeDetails = async () => {
    const [yr, mo] = date.split('-').map(Number);
    setExportingSwipe(true);
    try {
      toast.info('Generating swipe details…');
      const res = await base44.functions.invoke('exportSwipeDetails', { month: mo, year: yr, department: deptFilter, team_only: isTeamScoped });
      if (!res.data?.success) { toast.error(res.data?.error || 'Swipe details export failed'); return; }
      const byteChars = atob(res.data.base64);
      const byteNums = new Array(byteChars.length).fill(0).map((_, i) => byteChars.charCodeAt(i));
      const blob = new Blob([new Uint8Array(byteNums)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.data.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Swipe details exported — ${res.data.total_employees} employees`);
    } catch (e) { toast.error('Swipe details export error: ' + e.message); }
    setExportingSwipe(false);
  };

  const openEmployeeCalendar = async (emp, e) => {
    e?.stopPropagation();
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    setEmpCal({ open: true, emp, year, month, records: [], leaveBalances: [], loading: true });
    try {
      const monthStart = `${year}-${String(month).padStart(2,'0')}-01`;
      const daysInM = new Date(year, month, 0).getDate();
      const monthEnd = `${year}-${String(month).padStart(2,'0')}-${String(daysInM).padStart(2,'0')}`;
      const recs = await base44.entities.Attendance.filter({ user_id: emp.user_id, date: { $gte: monthStart, $lte: monthEnd } });
      setEmpCal(prev => ({ ...prev, records: recs, loading: false }));
    } catch {
      setEmpCal(prev => ({ ...prev, loading: false }));
    }
  };

  const navigateEmpCalMonth = async (delta) => {
    const { year, month, emp } = empCal;
    const d = new Date(year, month - 1 + delta, 1);
    const newYear = d.getFullYear(), newMonth = d.getMonth() + 1;
    setEmpCal(prev => ({ ...prev, year: newYear, month: newMonth, loading: true, records: [] }));
    try {
      const monthStart = `${newYear}-${String(newMonth).padStart(2,'0')}-01`;
      const daysInM = new Date(newYear, newMonth, 0).getDate();
      const monthEnd = `${newYear}-${String(newMonth).padStart(2,'0')}-${String(daysInM).padStart(2,'0')}`;
      const recs = await base44.entities.Attendance.filter({ user_id: emp.user_id, date: { $gte: monthStart, $lte: monthEnd } });
      setEmpCal(prev => ({ ...prev, records: recs, loading: false }));
    } catch {
      setEmpCal(prev => ({ ...prev, loading: false }));
    }
  };

  const placesDialog = (
    <Dialog open={!!placesMap} onOpenChange={(o) => !o && setPlacesMap(null)}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><MapPin className="w-5 h-5 text-blue-600" />{placesMap?.title}</DialogTitle></DialogHeader>
        {placesMap && (
          <div className="space-y-3">
            <PlacesMap fences={officeFences} markers={placesMap.entries.map(e => ({ id: e.id, lat: e.lat, lng: e.lng, color: e.kind === 'Check-in' ? '#16a34a' : '#dc2626', label: `${e.name} · ${e.kind}${e.time ? ' ' + e.time : ''}` }))} />
            <p className="text-xs text-gray-500"><span className="inline-block w-2.5 h-2.5 rounded-full bg-green-600 mr-1" />Check-in <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-600 ml-3 mr-1" />Check-out · blue circles are office geofences</p>
            <div className="max-h-56 overflow-y-auto divide-y rounded-lg border">
              {placesMap.entries.map(e => { const near = nearestOffice(e.lat, e.lng); return (
                <div key={e.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  {e.selfie ? <img src={e.selfie} alt="" className="w-9 h-9 rounded-full object-cover border" /> : <Camera className="w-5 h-5 text-gray-300" />}
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-gray-800 truncate">{e.name} <span className={e.kind === 'Check-in' ? 'text-green-700' : 'text-red-700'}>· {e.kind}{e.time ? ` ${e.time}` : ''}</span></p>
                    <p className="text-xs text-gray-500 truncate">{e.address || `${e.lat.toFixed(5)}, ${e.lng.toFixed(5)}`}{e.accuracy != null ? ` · ±${Math.round(e.accuracy)}m` : ''}</p>
                  </div>
                  {near && <span className={`text-[11px] px-2 py-0.5 rounded-full whitespace-nowrap ${near.inside ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'}`}>{near.inside ? `Inside ${near.name}` : `${near.d >= 1000 ? (near.d / 1000).toFixed(1) + ' km' : Math.round(near.d) + ' m'} from ${near.name}`}</span>}
                  <a href={`https://www.google.com/maps?q=${e.lat},${e.lng}`} target="_blank" rel="noreferrer" className="text-xs text-blue-600 underline whitespace-nowrap">Open in Maps</a>
                </div>); })}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );

  if (loading) return (
    <div className="flex items-center justify-center h-screen">
      <RefreshCw className="animate-spin w-6 h-6 text-blue-500 mr-2" /> Loading attendance...
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-50 p-4 md:p-6">
      {placesDialog}
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{isTeamScoped ? 'Team Attendance' : 'All Attendance'}</h1>
            <p className="text-sm text-gray-500 mt-0.5">
              {isTeamScoped ? "Biometric + Selfie attendance for your team (direct and indirect reports)" : 'Biometric + Selfie attendance for all active employees'}
            </p>
          </div>
          {/* flex-wrap so every action (Analytics, Mark Absent, Muster, Report)
              stays reachable on narrow phones instead of overflowing off-screen */}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate('/AttendanceReports')} title="View Attendance Analytics">
              <BarChart3 className="w-4 h-4 mr-1" /> Analytics
            </Button>
            <Button variant="outline" size="sm" title="Show where selfie check-ins / check-outs were made, on a map (uses the filters below)"
              onClick={() => { const entries = filtered.flatMap(selfieEntries); if (!entries.length) { toast.info('No selfie attendance with a location in the current list'); return; } setPlacesMap({ title: `Selfie attendance map - ${entries.length} location${entries.length > 1 ? 's' : ''}`, entries }); }}>
              <MapPin className="w-4 h-4 mr-1" /> Selfie Map
            </Button>
            <BiometricSyncStatus />
            {canAdminister && (<>
            <Button variant="outline" size="sm" onClick={handleMarkAbsent} disabled={markingAbsent} title="Mark employees without attendance as Absent">
              <UserX className="w-4 h-4 mr-1" /> {markingAbsent ? 'Marking...' : 'Mark Absent'}
            </Button>
            <Button variant="outline" size="sm" onClick={handleRepairSessions} disabled={repairingSessions} title="Fix records with fake 1-minute sessions/bogus breaks caused by late biometric syncs">
              {repairingSessions ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Wrench className="w-4 h-4 mr-1" />} {repairingSessions ? 'Repairing...' : 'Repair Sessions'}
            </Button>
            </>)}
            <Button variant="outline" size="sm" onClick={exportToExcel} title={isTeamScoped ? 'Export the Attendance Muster of your team (monthly summary)' : 'Export Attendance Muster (monthly summary)'}>
              <Download className="w-4 h-4 mr-1" /> Muster
            </Button>
            <Button variant="outline" size="sm" onClick={exportDetailedReport} title={isTeamScoped ? 'Export the detailed report (session hours, overtime) of your team' : 'Export detailed report with session hours and overtime'}>
              <FileSpreadsheet className="w-4 h-4 mr-1" /> Report
            </Button>
            <Button variant="outline" size="sm" onClick={exportSwipeDetails} disabled={exportingSwipe} title="Export first check-in/last check-out, method (biometric/selfie/geofence) and locations for every day of the month">
              {exportingSwipe ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Fingerprint className="w-4 h-4 mr-1" />} Swipe Details
            </Button>
            <Button variant="outline" size="sm" onClick={exportLeftNoGatePass} title="Download everyone who left short (short attendance / half day) without a gate pass, for the month of the selected date">
              <AlertTriangle className="w-4 h-4 mr-1" /> Left w/o Gate Pass
            </Button>
            {canExportLocations && (<>
              <Button variant="outline" size="sm" onClick={() => exportLocations('day')} disabled={exportingLoc} title="Download every check-in / check-out location for the selected date, each with a link to the exact point on the map">
                {exportingLoc ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <MapPin className="w-4 h-4 mr-1" />} Locations
              </Button>
              <Button variant="outline" size="sm" onClick={() => exportLocations('month')} disabled={exportingLoc} title="Same, for the whole month of the selected date">
                <MapPin className="w-4 h-4 mr-1" /> Locations (month)
              </Button>
            </>)}
            <div className="flex items-center gap-1.5">
              {silentRefreshing && <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" title="Refreshing…" />}
              {!silentRefreshing && lastRefreshed && (
                <span className="text-[10px] text-gray-400 hidden sm:block" title={`Last refreshed ${lastRefreshed.toLocaleTimeString()}`}>
                  {format(lastRefreshed, 'h:mm a')}
                </span>
              )}
              <Button variant="outline" size="sm" onClick={() => loadData(false)} title="Refresh now"><RefreshCw className="w-4 h-4" /></Button>
            </div>
            <div className="flex border rounded-lg overflow-hidden">
              <button onClick={() => setViewMode('list')} className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 transition-colors ${viewMode === 'list' ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                <List className="w-3.5 h-3.5" /> List
              </button>
              <button onClick={async () => {
                setViewMode('calendar');
                // Load full month records for calendar
                const [yr, mo] = date.split('-').map(Number);
                const monthStart = `${yr}-${String(mo).padStart(2,'0')}-01`;
                const daysInMonth = new Date(yr, mo, 0).getDate();
                const monthEnd = `${yr}-${String(mo).padStart(2,'0')}-${String(daysInMonth).padStart(2,'0')}`;
                try {
                  const res = await base44.functions.invoke('getAllAttendance', { date_from: monthStart, date_to: monthEnd });
                  setCalMonthRecords(res.data?.records || []);
                } catch {}
              }} className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 transition-colors ${viewMode === 'calendar' ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                <CalendarDays className="w-3.5 h-3.5" /> Calendar
              </button>
            </div>
          </div>
        </div>

        {feed.length > 0 && (
          <div className={`rounded-lg border px-3 py-2 text-xs flex flex-wrap gap-x-4 gap-y-1 ${feed.some(f => f.attention) ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-white text-gray-600'}`}>
            <span className="font-semibold">Attendance machines</span>
            {feed.map(f => (
              <span key={f.device} className={f.attention ? 'font-medium' : ''}>
                {f.device}: {f.quiet_minutes == null ? 'nothing received' : `last punch received ${f.quiet_minutes < 1 ? 'just now' : f.quiet_minutes < 60 ? f.quiet_minutes + ' min ago' : Math.floor(f.quiet_minutes / 60) + ' h ' + (f.quiet_minutes % 60) + ' min ago'}`}{f.attention ? ' - check the sync computer' : ''}
              </span>))}
          </div>)}

        {/* Stats */}
        <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
          {[
            { label: 'Total', value: stats.total, color: 'text-gray-700', filter: 'all' },
            { label: 'Present', value: stats.present, color: 'text-green-600', filter: 'present' },
            { label: 'Absent', value: stats.absent, color: 'text-red-600', filter: 'absent' },
            { label: 'Half Day', value: stats.halfDay, color: 'text-yellow-600', filter: 'half_day' },
            { label: 'Half Day Leave', value: stats.halfDayLeave, color: 'text-indigo-600', filter: 'half_day_leave' },
            { label: 'On Leave', value: stats.leave, color: 'text-blue-600', filter: 'leave' },
            { label: 'Late', value: stats.late, color: 'text-orange-600', filter: 'late' },
            { label: 'Early Out', value: stats.earlyOut, color: 'text-amber-600', filter: 'early_out' },
            { label: 'On Gate Pass', value: stats.gatePass, color: 'text-orange-600', filter: 'gate_pass' },
            { label: 'Travelling', value: stats.travelling, color: 'text-indigo-600', filter: 'travelling' },
            { label: 'Left w/o Gate Pass', value: stats.leftNoGp, color: 'text-red-600', filter: 'left_no_gp' },
          ].map(s => (
            <Card
              key={s.label}
              className={`cursor-pointer hover:shadow-md transition-shadow ${s.filter && statusFilter === s.filter ? 'ring-2 ring-blue-400' : ''}`}
              role="button" tabIndex={0} title={s.filter === 'all' ? 'Show everyone' : `Show only: ${s.label}`}
              onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && s.filter) { e.preventDefault(); setStatusFilter(statusFilter === s.filter ? 'all' : s.filter); } }}
              onClick={() => s.filter && setStatusFilter(statusFilter === s.filter ? 'all' : s.filter)}
            >
              <CardContent className="p-3 text-center">
                <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
                <p className="text-xs text-gray-500 mt-0.5">{s.label}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Filters */}
        <Card>
          <CardContent className="p-4">
            <div className="flex flex-wrap gap-3">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <Input placeholder="Search by name or code..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="pl-9" />
              </div>
              <input
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                className="border border-input rounded-md px-3 py-2 text-sm bg-background h-9"
              />
              <MobileSelect value={statusFilter} onValueChange={setStatusFilter} label="Status" className="w-[150px]" options={[
                { value: 'all', label: 'All Status' },
                { value: 'present', label: 'Present' },
                { value: 'absent', label: 'Absent' },
                { value: 'half_day', label: 'Half Day' },
                { value: 'half_day_leave', label: 'Half Day Leave' },
                { value: 'leave', label: 'On Leave' },
                { value: 'holiday', label: 'Holiday' },
                { value: 'week_off', label: 'Week Off' },
                { value: 'on_duty', label: 'OD (Outduty)' },
                { value: 'work_from_home', label: 'WFH' },
                { value: 'late', label: 'Late arrival' },
                { value: 'early_out', label: 'Early out' },
                { value: 'gate_pass', label: 'On Gate Pass' },
                { value: 'travelling', label: 'Travelling between offices' },
                { value: 'left_no_gp', label: 'Left without Gate Pass' },
              ]} />
              <MobileSelect value={deptFilter} onValueChange={setDeptFilter} label="Department" className="w-[160px]" options={[
                { value: 'all', label: 'All Departments' },
                ...departments
              ]} />
              <MobileSelect value={methodFilter} onValueChange={setMethodFilter} label="Method" className="w-[150px]" options={[
                { value: 'all', label: 'All Methods' },
                { value: 'biometric', label: 'Biometric' },
                { value: 'geofence', label: 'Geofence' },
                { value: 'selfie', label: 'Selfie' },
                { value: 'manual', label: 'Manual' },
              ]} />
              <MobileSelect value={locationFilter} onValueChange={setLocationFilter} label="Location" className="w-[160px]" options={[
                { value: 'all', label: 'All Locations' },
                ...locations.filter(l => (l.biometric_devices || []).length > 0).map(l => ({ value: l.name, label: l.name })),
                { value: '__unresolved__', label: 'Unmapped Device' },
              ]} />
            </div>
          </CardContent>
        </Card>

        {/* Calendar View */}
        {viewMode === 'calendar' && (() => {
          const [yr, mo] = date.split('-').map(Number);
          const navigateCalMonth = async (delta) => {
            const d = new Date(yr, mo - 1 + delta, 1);
            const newYr = d.getFullYear(), newMo = d.getMonth() + 1;
            const newDate = `${newYr}-${String(newMo).padStart(2,'0')}-01`;
            setDate(newDate);
            const daysInM = new Date(newYr, newMo, 0).getDate();
            const monthEnd = `${newYr}-${String(newMo).padStart(2,'0')}-${String(daysInM).padStart(2,'0')}`;
            try {
              const res = await base44.functions.invoke('getAllAttendance', { date_from: newDate, date_to: monthEnd });
              setCalMonthRecords(res.data?.records || []);
            } catch {}
          };
          const daysInMonth = new Date(yr, mo, 0).getDate();
          const firstDow = new Date(yr, mo - 1, 1).getDay(); // 0=Sun
          // Build map: date → { present, absent, leave, half_day, total }
          const dayMap = {};
          for (let d = 1; d <= daysInMonth; d++) {
            const ds = `${yr}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
            const dayRecs = calMonthRecords.filter(r => r.date?.slice(0,10) === ds);
            const recordedIds = new Set(dayRecs.map(r => r.user_id));
            const leave = dayRecs.filter(r => r.status === 'leave').length;
            const halfDay = dayRecs.filter(r => r.status === 'half_day' && !isHalfDayLeave(r)).length;
            const present = dayRecs.filter(r => isHalfDayLeave(r) || (!['leave','half_day','absent'].includes(r.status) && (r.check_in_time || ['present','late','on_duty','work_from_home','short_attendance'].includes(r.status)))).length;
            // Employees with no record on a day they weren't even scheduled to
            // work (a declared Holiday, or outside their Shift's working days —
            // typically Sunday) are on a paid day off, not absent.
            const off = employees.filter(e => !recordedIds.has(e.user_id) && scheduledOffStatus(e, ds, holidaySet, shiftMap, defaultShift)).length;
            const absent = employees.length - present - leave - halfDay - off;
            dayMap[ds] = { present, absent: Math.max(absent, 0), leave, halfDay, off, total: employees.length };
          }
          const weeks = [];
          let week = Array(firstDow).fill(null);
          for (let d = 1; d <= daysInMonth; d++) {
            week.push(d);
            if (week.length === 7) { weeks.push(week); week = []; }
          }
          if (week.length) { while (week.length < 7) week.push(null); weeks.push(week); }
          const today = format(new Date(), 'yyyy-MM-dd');
          const monthLabel = new Date(yr, mo - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
          return (
            <Card>
              <CardContent className="p-4">
                {/* Month navigation */}
                <div className="flex items-center justify-between mb-3">
                  <button onClick={() => navigateCalMonth(-1)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-600">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                  </button>
                  <span className="font-semibold text-gray-800 text-sm">{monthLabel}</span>
                  <button onClick={() => navigateCalMonth(1)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-600">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                  </button>
                </div>
                <div className="grid grid-cols-7 mb-2">
                  {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => (
                    <div key={d} className="text-center text-xs font-semibold text-gray-400 py-1">{d}</div>
                  ))}
                </div>
                <div className="space-y-1">
                  {weeks.map((wk, wi) => (
                    <div key={wi} className="grid grid-cols-7 gap-1">
                      {wk.map((d, di) => {
                        if (!d) return <div key={di} />;
                        const ds = `${yr}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
                        const info = dayMap[ds];
                        const isToday = ds === today;
                        const isSelected = ds === date;
                        const isSun = di === 0;
                        return (
                          <button
                            key={di}
                            onClick={() => { setDate(ds); setViewMode('list'); }}
                            className={`rounded-lg p-1.5 text-left transition-all hover:ring-2 hover:ring-blue-400 ${isSelected ? 'ring-2 ring-blue-500' : ''} ${isToday ? 'bg-blue-50' : 'bg-white'} border ${isSun ? 'border-gray-100' : 'border-gray-100'}`}
                          >
                            <div className={`text-xs font-bold mb-1 ${isToday ? 'text-blue-600' : isSun ? 'text-red-400' : 'text-gray-700'}`}>{d}</div>
                            {info && employees.length > 0 ? (
                              <div className="space-y-0.5">
                                {info.present > 0 && <div className="text-[10px] leading-tight text-green-700 font-medium">{info.present} In</div>}
                                {info.absent > 0 && <div className="text-[10px] leading-tight text-red-500">{info.absent} Ab</div>}
                                {info.leave > 0 && <div className="text-[10px] leading-tight text-blue-500">{info.leave} Lv</div>}
                                {info.halfDay > 0 && <div className="text-[10px] leading-tight text-yellow-600">{info.halfDay} HD</div>}
                                {info.off > 0 && <div className="text-[10px] leading-tight text-gray-400">{info.off} Off</div>}
                              </div>
                            ) : (
                              <div className="text-[10px] text-gray-300">{isSun ? 'Off' : ''}</div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
                <p className="text-xs text-gray-400 mt-3 text-center">Click a day to view that day's attendance in list view</p>
              </CardContent>
            </Card>
          );
        })()}

        {/* Department Groups */}
        {viewMode === 'list' && <div className="space-y-4">
          {Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)).map(([dept, records]) => (
            <Card key={dept}>
              <CardHeader className="p-4 pb-2 cursor-pointer" onClick={() => toggleDept(dept)}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold text-gray-800">
                    <Building2 className="w-4 h-4 text-blue-500" />
                    {dept}
                    <span className="text-sm font-normal text-gray-500">({records.length})</span>
                    <span className="text-xs text-green-600 font-medium">{records.filter(r => ['present','late','on_duty','work_from_home','short_attendance'].includes(r.status) || isHalfDayLeave(r) || (r.check_in_time && !['absent','leave','holiday','week_off','half_day'].includes(r.status))).length} present</span>
                    {records.filter(r => r.status === 'absent' || (!r.check_in_time && !r.status)).length > 0 && (
                      <span className="text-xs text-red-500 font-medium">{records.filter(r => r.status === 'absent' || (!r.check_in_time && !r.status)).length} absent</span>
                    )}
                  </div>
                  {collapsedDepts[dept] ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronUp className="w-4 h-4 text-gray-400" />}
                </div>
              </CardHeader>
              {!collapsedDepts[dept] && (
                <CardContent className="p-4 pt-0">
                  <div className="space-y-2">
                    {records.map(record => {
                      const emp = record._emp;
                      const name = emp?.display_name || emp?._user?.full_name || record.user_id || '?';
                      const displayStatus = getDisplayStatus(record);

                      // Resolve first-in / last-out from all possible sources
                      const richSess = record.sessions || [];
                      const legacySess = (record.punch_sessions || []).filter(s => s.punch_in);
                      const firstIn = record.check_in_time
                        || richSess[0]?.check_in
                        || legacySess[0]?.punch_in
                        || null;
                      const completeSess = richSess.filter(s => s.check_out || s.is_complete);
                      const lastOut = record.check_out_time
                        || (completeSess.length ? completeSess[completeSess.length - 1].check_out : null)
                        || (legacySess.length > 1 ? legacySess[legacySess.length - 1].punch_out : null)
                        || null;

                      return (
                        <div
                          key={record.id}
                          className={`grid grid-cols-1 sm:grid-cols-[minmax(160px,240px)_1fr] gap-3 p-3 rounded-lg border ${record.left_without_gate_pass ? 'bg-red-50 border-red-300' : 'bg-white'} hover:shadow-sm transition-shadow ${!record._virtual ? 'cursor-pointer' : ''}`}
                          onClick={() => !record._virtual && setSelectedRecord(record)}
                        >
                          {/* Name column — a hard grid track, not a flex sibling, so it can
                              never be squeezed or overlapped no matter how many chips the
                              other column ends up wrapping (multi-session rows previously
                              overlapped the name entirely once there were enough chips to
                              overflow a shared flex line). */}
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                              <span className="text-blue-600 font-semibold text-sm">{name.charAt(0).toUpperCase()}</span>
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-sm text-gray-900 truncate">{name}</p>
                              <p className="text-xs text-gray-400 truncate">{[emp?.employee_code, emp?.designation].filter(Boolean).join(' • ')}</p>
                            </div>
                          </div>

                          {/* Everything else — its own grid column, free to wrap onto as
                              many internal lines as it needs without ever touching the
                              name column's space. */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 min-w-0">
                            {/* First In / Last Out — always shown as dedicated block */}
                            <div className="flex items-center gap-4 shrink-0">
                              <div className="text-center min-w-[64px]">
                                <p className="text-[10px] text-gray-400 uppercase tracking-wide leading-none mb-0.5">First In</p>
                                <p className={`text-sm font-semibold ${firstIn ? 'text-green-700' : 'text-gray-300'}`}>
                                  {firstIn ? safeTime(firstIn) : '—'}
                                </p>
                              </div>
                              <div className="text-center min-w-[64px]">
                                <p className="text-[10px] text-gray-400 uppercase tracking-wide leading-none mb-0.5">Last Out</p>
                                {/* is_in_progress must win over a stale lastOut — that
                                    value only ever reflects the LAST *completed*
                                    session's checkout, so an employee who checked
                                    out then checked back in later the same day
                                    (new session) still has an old lastOut sitting
                                    there even though they're genuinely active again. */}
                                {(() => {
                                  // Only genuinely TODAY's record can be "Active" — a
                                  // stale is_in_progress on a past day (missed closing
                                  // punch not yet auto-closed, or auto-closed but a
                                  // later punch reopened the raw timeline) must never
                                  // read as still active once that day is over.
                                  const isActive = isCurrentlyInProgress(record);
                                  return (
                                    <p className={`text-sm font-semibold ${isActive ? 'text-green-500' : lastOut ? 'text-red-600' : 'text-gray-300'}`}>
                                      {isActive ? '● Active' : lastOut ? safeTime(lastOut) : '—'}
                                    </p>
                                  );
                                })()}
                              </div>
                            </div>

                          {/* Right: chips */}
                          <div className="flex flex-wrap items-center gap-2">
                            {/* Multi-session pills — only when 2+ sessions */}
                            {richSess.length > 1 && richSess.map((s, idx) => (
                              <span key={idx} className="text-xs text-gray-600 bg-gray-50 px-2 py-1 rounded border border-gray-100">
                                <span className="text-gray-400 mr-1">S{idx + 1}</span>
                                <span className="text-green-600 font-medium">In</span> {safeTime(s.check_in)}
                                {s.check_out && <><span className="text-gray-300 mx-1">·</span><span className="text-red-500 font-medium">Out</span> {safeTime(s.check_out)}</>}
                                {!s.check_out && <span className="text-green-500 ml-1">●</span>}
                              </span>
                            ))}
                            {/* Working time */}
                            {(record.total_working_minutes > 0 || record.working_hours > 0) && (
                              <span className="text-xs font-semibold text-blue-700 bg-blue-50 px-2 py-1 rounded">
                                {record.total_working_minutes
                                  ? `${Math.floor(record.total_working_minutes/60)}h${record.total_working_minutes%60>0?`${record.total_working_minutes%60}m`:''}`
                                  : `${record.working_hours.toFixed(1)}h`}
                              </span>
                            )}
                            {/* Break time */}
                            {(record.total_break_minutes > 0 || record.break_hours > 0) && (
                              <span className="inline-flex items-center gap-0.5 text-xs text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                <Coffee className="w-3 h-3" />
                                {record.total_break_minutes
                                  ? `${Math.floor(record.total_break_minutes/60)}h${record.total_break_minutes%60>0?`${record.total_break_minutes%60}m`:''}`
                                  : `${record.break_hours.toFixed(1)}h`} break
                              </span>
                            )}
                            {(() => {
                              const inM = getCheckInMethod(record);
                              const outM = getCheckOutMethod(record);
                              if (record.check_out_time && inM.key !== outM.key) {
                                return (
                                  <span
                                    title={`Checked in: ${inM.label} · Checked out: ${outM.label}`}
                                    className="inline-flex items-center gap-0.5 text-xs text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200"
                                  >
                                    In: {METHOD_SHORT_LABEL[inM.key]} · Out: {METHOD_SHORT_LABEL[outM.key]}
                                  </span>
                                );
                              }
                              const method = getAttendanceMethod(record);
                              if (method.key === 'biometric') return (
                                <span className="inline-flex items-center gap-0.5 text-xs text-green-700 bg-green-50 px-1.5 py-0.5 rounded border border-green-200">
                                  <Fingerprint className="w-3 h-3" /> Bio
                                </span>
                              );
                              if (method.key === 'geofence') return (
                                <span title={getGeofenceDetail(record)} className="inline-flex items-center gap-0.5 text-xs text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">
                                  <MapPin className="w-3 h-3" /> Geofence
                                </span>
                              );
                              if (method.key === 'selfie') {
                                const selfieUrl = record.check_in_selfie_url || record.check_out_selfie_url;
                                const loc = record.check_in_location || record.check_out_location;
                                const locLabel = loc?.location_address || loc?.address || (loc?.latitude != null ? `${Number(loc.latitude).toFixed(4)}, ${Number(loc.longitude).toFixed(4)}` : '');
                                const entries = selfieEntries(record);
                                return (
                                  <span
                                    title={locLabel ? `Selfie — ${locLabel} (click to see on map)` : 'Selfie'}
                                    onClick={entries.length ? (e) => { e.stopPropagation(); setPlacesMap({ title: record._emp?.display_name || 'Selfie attendance', entries }); } : undefined}
                                    className={`inline-flex items-center gap-1 text-xs text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 ${entries.length ? 'cursor-pointer hover:bg-blue-100' : ''}`}
                                  >
                                    {selfieUrl ? (
                                      <img src={selfieUrl} alt="Selfie" className="w-4 h-4 rounded-full object-cover border border-blue-300" />
                                    ) : (
                                      <Camera className="w-3 h-3" />
                                    )}
                                    Selfie
                                    {locLabel && <><MapPin className="w-3 h-3 ml-0.5" /><span className="max-w-[140px] truncate">{locLabel}</span></>}
                                  </span>
                                );
                              }
                              return null;
                            })()}
                            {(() => {
                              const loc = resolveRecordLocation(record);
                              return loc ? (
                                <span title={`Resolved from biometric device: ${record.device_id}`} className="inline-flex items-center gap-0.5 text-xs text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                                  <MapPin className="w-3 h-3" /> {loc}
                                </span>
                              ) : null;
                            })()}
                            {(record.late_arrival || record.late_minutes > 0) && (record.late_arrival_minutes || record.late_minutes) > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-xs text-orange-600">
                                <AlertTriangle className="w-3 h-3" /> {record.late_arrival_minutes || record.late_minutes}m late
                              </span>
                            )}
                            {emp?.overtime_eligible && record.overtime_minutes > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                                <Clock className="w-3 h-3" /> OT {Math.floor(record.overtime_minutes/60)}h{record.overtime_minutes%60>0?`${record.overtime_minutes%60}m`:''}
                              </span>
                            )}
                            <button
                              onClick={(e) => openEmployeeCalendar(emp, e)}
                              className="p-1 rounded text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                              title="View individual calendar"
                            >
                              <CalendarDays className="w-4 h-4" />
                            </button>
                            <Badge className={`text-xs border ${STATUS_COLORS[displayStatus] || 'bg-gray-100 text-gray-700'}`}>
                              {STATUS_LABELS[displayStatus] || displayStatus.replace('_', ' ')}
                            </Badge>
                            {isHalfDayLeave(record) && (
                              <Badge className="text-xs border bg-indigo-100 text-indigo-800 border-indigo-200" title={`Half day leave applied${record.leave_policy_code ? ` (${record.leave_policy_code})` : ''}`}>
                                Half Day Leave
                              </Badge>
                            )}
                            {(record._gatePass?.travel || []).map((leg) => (
                              <span key={leg.id} title={`Gate pass ${leg.pass_no}`}
                                className={`inline-flex flex-wrap items-center gap-x-1.5 text-xs font-medium border rounded px-1.5 py-0.5 ${leg.unconfirmed ? 'bg-amber-50 text-amber-900 border-amber-300' : leg.status === 'departed' ? 'bg-indigo-100 text-indigo-900 border-indigo-300' : leg.status === 'completed' ? 'bg-emerald-50 text-emerald-900 border-emerald-200' : leg.status === 'cancelled' ? 'bg-red-50 text-red-800 border-red-300' : 'bg-sky-50 text-sky-900 border-sky-200'}`}>
                                <span className="font-semibold">{leg.label || `Travel to ${leg.to}`}</span>
                                <span>· {leg.from} → {leg.to}</span>
                                {leg.departure_time && <span>· Left {gateTime(leg.departure_time, date)}</span>}
                                {leg.arrival_time && <span>· Arrived {gateTime(leg.arrival_time, date)}</span>}
                              </span>
                            ))}
                            {record._gatePass && !record._gatePass.travel?.length && (
                              <Badge
                                className={`text-xs border ${record._gatePass.is_out ? 'bg-orange-100 text-orange-800 border-orange-300 animate-pulse' : 'bg-sky-100 text-sky-800 border-sky-200'}`}
                                title={record._gatePass.reason || ''}
                              >
                                {record._gatePass.is_out ? '🚪 Out' : 'Gate Pass'}
                                {(GATE_PASS_OUTING_LABELS[record._gatePass.outing_type] || record._gatePass.outing_type) &&
                                  ` — ${GATE_PASS_OUTING_LABELS[record._gatePass.outing_type] || record._gatePass.outing_type}`}
                              </Badge>
                            )}
                            {record._gatePass && !record._gatePass.travel?.length && (record._gatePass.departure_time || record._gatePass.return_time) && (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-900 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5" title="Gate pass movement">
                                🚪 Out {record._gatePass.departure_time ? clock12(record._gatePass.departure_time) : '—'}
                                {' · '}
                                {record._gatePass.return_time ? `Back ${clock12(record._gatePass.return_time)}` : (record._gatePass.is_out ? 'not back yet' : 'did not return')}
                              </span>
                            )}
                            {record.left_without_gate_pass && (
                              <Badge className="text-xs border bg-red-100 text-red-800 border-red-300" title={`Last check-out ${clock12(record.check_out_time)}; shift ends ${hhmm12(record.shift_end_time)}. No gate pass was taken.`}>
                                ⚠ Left without gate pass — out {clock12(record.check_out_time)}, {earlyLabel(record.left_early_minutes)} before shift end
                              </Badge>
                            )}
                            {record.regularised && (
                              <Badge className="text-xs bg-violet-100 text-violet-800 border border-violet-200" title="Marked present after regularisation approval">
                                Regularised
                              </Badge>
                            )}
                          </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              )}
            </Card>
          ))}

          {Object.keys(grouped).length === 0 && (
            <div className="text-center py-16 text-gray-400">
              <Clock className="w-12 h-12 mx-auto mb-3 opacity-40" />
              <p className="text-lg font-medium">No records found</p>
              <p className="text-sm mt-1">Try changing the date or filters</p>
            </div>
          )}
        </div>}
      </div>

      {/* Employee Individual Calendar Dialog */}
      <Dialog open={empCal.open} onOpenChange={open => setEmpCal(prev => ({ ...prev, open }))}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-blue-500" />
              {empCal.emp?.display_name || empCal.emp?._user?.full_name || 'Employee'}
              {empCal.emp?.employee_code && <span className="text-xs font-normal text-gray-400">({empCal.emp.employee_code})</span>}
              {' '}— Attendance Calendar
            </DialogTitle>
          </DialogHeader>
          <EmployeeAttendanceCalendar
            emp={empCal.emp}
            year={empCal.year}
            month={empCal.month}
            records={empCal.records}
            loading={empCal.loading}
            onNavigate={navigateEmpCalMonth}
            onDayClick={setSelectedRecord}
            holidaySet={holidaySet}
            shiftMap={shiftMap}
            defaultShift={defaultShift}
          />
        </DialogContent>
      </Dialog>

      <AttendanceDetailsDialog
        record={selectedRecord}
        employee={selectedRecord ? employees.find(e => e.user_id === selectedRecord.user_id) : null}
        open={!!selectedRecord}
        onClose={() => setSelectedRecord(null)}
      />
    </div>
  );
}