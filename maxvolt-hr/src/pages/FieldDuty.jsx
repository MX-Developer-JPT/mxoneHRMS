import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Route, Play, Square, RefreshCw, IndianRupee, MapPin, Navigation, Settings2,
  CheckCircle2, Car, Bike, FileText, Printer, Download, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { toast } from 'sonner';
import { RouteMap, LiveMap } from '@/components/maps/GeoMaps';
import FieldTrackingPanel from '@/components/fieldduty/FieldTrackingPanel';
import { fenceOf } from '@/lib/geofenceShape';
import { subscribe as subscribeTracker, startTracking, stopTracking, flushNow } from '@/lib/fieldTripTracker';

const fmtKm = (n) => `${(n || 0).toFixed(2)} km`;
const fmt = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');

function printHtml(html, title) {
  const w = window.open('', '_blank');
  w.document.write(`<!DOCTYPE html><html><head><title>${title || 'Reimbursement Form'}</title></head><body>${html}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 400);
}

export default function FieldDuty() {
  const [loading, setLoading] = useState(true);
  const [trips, setTrips] = useState([]);
  const [rates, setRates] = useState({ two_wheeler: 0, four_wheeler: 0 });
  const [canManage, setCanManage] = useState(false);
  const [isHrView, setIsHrView] = useState(false);
  const [trackOpen, setTrackOpen] = useState(false);
  const [myTracking, setMyTracking] = useState({ eligible: true, reason: '' });
  const [scope, setScope] = useState('mine');

  const [activeTrip, setActiveTrip] = useState(null);
  const [liveKm, setLiveKm] = useState(0);
  const [gpsAccuracy, setGpsAccuracy] = useState(null);
  const [purpose, setPurpose] = useState('');
  const [vehicleType, setVehicleType] = useState('2_wheeler');
  const [startDialog, setStartDialog] = useState(false);
  const [endDialog, setEndDialog] = useState(false);
  const [tollAmount, setTollAmount] = useState('');
  const [endNotes, setEndNotes] = useState('');
  const [busy, setBusy] = useState(false);

  // Route + live maps
  const [routeFor, setRouteFor] = useState(null);      // trip row being viewed
  const [routeData, setRouteData] = useState(null);
  const [liveOpen, setLiveOpen] = useState(false);
  const [livePeople, setLivePeople] = useState([]);
  const [liveSel, setLiveSel] = useState(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [fences, setFences] = useState([]);
  const [liveTrail, setLiveTrail] = useState([]);   // the selected employee's route so far

  useEffect(() => {
    if (!routeFor) { setRouteData(null); return undefined; }
    let dead = false;
    const pull = async () => {
      try {
        const r = await base44.functions.invoke('getFieldTripTrail', { trip_id: routeFor.id }); const d = r.data || r;
        if (!dead) setRouteData(prev => (d.success ? d : prev?.points ? prev : { error: d.error || 'Could not load the route' }));
      } catch (e) { if (!dead) setRouteData(prev => (prev?.points ? prev : { error: e.message })); }   // a failed refresh keeps the map as it is
    };
    pull();
    const t = routeFor.status === 'active' ? setInterval(pull, 20000) : null;
    return () => { dead = true; if (t) clearInterval(t); };
  }, [routeFor]);

  useEffect(() => {
    if (!liveOpen) return undefined;
    let dead = false;
    setLiveLoading(true);   // spinner for the first load only; later refreshes are silent
    const pull = async () => {
      try {
        const r = await base44.functions.invoke('getFieldLive', {}); const d = r.data || r;
        if (!dead && d.success) setLivePeople(d.people || []);
      } catch { /* keep the last picture */ }
      if (!dead) setLiveLoading(false);
    };
    pull();
    base44.entities.AppLocation.list().then(ls => { if (!dead) setFences((ls || []).filter(l => l.is_active !== false && l.latitude != null && Number(l.geofence_radius) > 0).map(fenceOf)); }).catch(() => {});
    const t = setInterval(pull, 20000);
    return () => { dead = true; clearInterval(t); };
  }, [liveOpen]);

  // The route the selected employee has actually travelled so far (every recorded GPS point), refreshed with the live pull.
  useEffect(() => {
    const person = livePeople.find(p => p.trip_id === liveSel);
    if (!liveOpen || !person) { setLiveTrail([]); return undefined; }
    let dead = false;
    (async () => {
      try {
        const r = await base44.functions.invoke('getFieldTripTrail', { trip_id: liveSel }); const d = r.data || r;
        if (!dead && d.success) setLiveTrail(d.points || []);
      } catch { /* keep the previous trail */ }
    })();
    return () => { dead = true; };
  }, [liveOpen, liveSel, livePeople]);

  const [rateDialog, setRateDialog] = useState(false);
  const [new2w, setNew2w] = useState('');
  const [new4w, setNew4w] = useState('');

  // Consolidated reimbursement form
  const [formOpen, setFormOpen] = useState(false);
  const [targetUser, setTargetUser] = useState(null); // { id, name } — null = self
  const [periodType, setPeriodType] = useState('week');
  const [periodDate, setPeriodDate] = useState(new Date().toISOString().slice(0, 10));
  const [formPreview, setFormPreview] = useState(null);
  const [formLoading, setFormLoading] = useState(false);
  const [mealAllowance, setMealAllowance] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pickEmployeeOpen, setPickEmployeeOpen] = useState(false);

  useEffect(() => { load(); }, [scope]);
  useEffect(() => { if (formOpen) loadFormPreview(); }, [formOpen, periodType, periodDate, targetUser]);

  // Live distance/accuracy come from the shared tracker singleton, not a page-local
  // watcher — this trip may have been started from Gate Pass Request, or resumed by
  // Layout.jsx on page load, so this page only ever reads/subscribes, never owns it.
  useEffect(() => {
    const unsub = subscribeTracker(({ tripId, km, accuracy }) => {
      if (!tripId) return; // tracker stopped — this page's own endTrip()/load() already updated activeTrip
      setLiveKm(km);
      setGpsAccuracy(accuracy);
    });
    return unsub;
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const res = await base44.functions.invoke('getFieldTrips', { scope });
      const d = res.data || res;
      if (d.success) {
        setTrips(d.trips || []);
        setRates(d.rates || { two_wheeler: 0, four_wheeler: 0 });
        setCanManage(!!d.can_manage);
        setIsHrView(!!d.is_hr);
        if (d.my_tracking) setMyTracking(d.my_tracking);
        // Only "mine" ever reflects/attaches the tracker — an active row seen while
        // viewing the team's trips (scope=all) belongs to someone else.
        const myActive = scope === 'mine' ? (d.trips || []).find(t => t.status === 'active') : null;
        if (myActive) {
          setActiveTrip(myActive);
          setLiveKm(myActive.distance_km || 0);
          startTracking(myActive.id, myActive.distance_km || 0); // no-op if already tracking this trip
        } else if (scope === 'mine') {
          setActiveTrip(null);
        }
      }
    } catch (e) { toast.error('Error: ' + e.message); }
    setLoading(false);
  };

  const startTrip = async () => {
    setBusy(true);
    try {
      const res = await base44.functions.invoke('startFieldTrip', { purpose, vehicle_type: vehicleType });
      const d = res.data || res;
      if (d.success) {
        setActiveTrip(d.trip); setLiveKm(0); setStartDialog(false); setPurpose('');
        startTracking(d.trip.id, 0);
        toast.success('Trip started — keep the app open while travelling. Distance is being recorded.');
      } else toast.error(d.error || 'Could not start trip');
    } catch (e) { toast.error('Error: ' + e.message); }
    setBusy(false);
  };

  const openEndDialog = () => { setTollAmount(''); setEndNotes(''); setEndDialog(true); };

  const endTrip = async () => {
    if (!activeTrip) return;
    setBusy(true);
    try {
      await flushNow();
      const res = await base44.functions.invoke('endFieldTrip', {
        trip_id: activeTrip.id, toll_parking_amount: Number(tollAmount) || 0, notes: endNotes,
      });
      const d = res.data || res;
      if (d.success) {
        stopTracking();
        setActiveTrip(null);
        setEndDialog(false);
        toast.success(`Trip ended — ${fmtKm(d.trip.distance_km)} recorded`);
        load();
      } else toast.error(d.error || 'Could not end trip');
    } catch (e) { toast.error('Error: ' + e.message); }
    setBusy(false);
  };

  const saveRates = async () => {
    try {
      const payload = {};
      if (new2w !== '') payload.rate_2w = Number(new2w);
      if (new4w !== '') payload.rate_4w = Number(new4w);
      const res = await base44.functions.invoke('setFieldRate', payload);
      const d = res.data || res;
      if (d.success) { toast.success('Rates updated'); setRates(d.rates); setRateDialog(false); }
      else toast.error(d.error || 'Failed');
    } catch (e) { toast.error('Error: ' + e.message); }
  };

  // ── Consolidated reimbursement form ──
  const shiftPeriod = (dir) => {
    const d = new Date(periodDate + 'T00:00:00Z');
    if (periodType === 'week') d.setUTCDate(d.getUTCDate() + dir * 7);
    else d.setUTCMonth(d.getUTCMonth() + dir);
    setPeriodDate(d.toISOString().slice(0, 10));
  };

  const loadFormPreview = async () => {
    setFormLoading(true);
    setFormPreview(null);
    try {
      const res = await base44.functions.invoke('previewFieldReimbursementForm', { period_type: periodType, period_date: periodDate, user_id: targetUser?.id });
      const d = res.data || res;
      if (d.success) setFormPreview(d);
      else toast.error(d.error || 'Could not load period');
    } catch (e) { toast.error('Error: ' + e.message); }
    setFormLoading(false);
  };

  const downloadPreview = () => {
    if (formPreview?.html) printHtml(formPreview.html, 'Local Conveyance Expense Reimbursement Form');
  };

  const submitForm = async () => {
    if (!formPreview?.rows?.length) return;
    setSubmitting(true);
    try {
      const res = await base44.functions.invoke('submitFieldReimbursementForm', {
        period_type: periodType, period_date: periodDate, meal_allowance_total: Number(mealAllowance) || 0, user_id: targetUser?.id,
      });
      const d = res.data || res;
      if (d.success) {
        toast.success(`Reimbursement form submitted: ${fmt(d.amount)} — routed for manager approval`);
        setFormOpen(false); setMealAllowance('');
        load();
      } else toast.error(d.error || 'Submission failed');
    } catch (e) { toast.error('Error: ' + e.message); }
    setSubmitting(false);
  };

  const openFormFor = (user) => { setTargetUser(user); setFormOpen(true); setPickEmployeeOpen(false); };

  // Distinct employees among team trips, for HR/Management to generate a form on their behalf
  const distinctEmployees = React.useMemo(() => {
    const map = new Map();
    for (const t of trips) if (t.user_id && t.employee?.name && !map.has(t.user_id)) map.set(t.user_id, { id: t.user_id, name: t.employee.name, department: t.employee.department });
    return [...map.values()];
  }, [trips]);

  const downloadSubmittedForm = async (claimId) => {
    try {
      const res = await base44.functions.invoke('getFieldReimbursementFormByClaimId', { claim_id: claimId });
      const d = res.data || res;
      if (d.success) printHtml(d.html, 'Local Conveyance Expense Reimbursement Form');
      else toast.error(d.error || 'Could not load form');
    } catch (e) { toast.error('Error: ' + e.message); }
  };

  const unclaimedCompletedCount = trips.filter(t => scope === 'mine' && t.status === 'completed' && !t.claimed).length;
  // Distinct claim ids among my trips, for "download submitted form" per claim
  const myClaims = [...new Set(trips.filter(t => t.claimed && t.claim_id).map(t => t.claim_id))];

  return (
    <div className="p-4 md:p-6 space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            <Route className="w-6 h-6 text-orange-600" /> Field Duty
          </h1>
          <p className="text-gray-500 text-sm mt-1">
            GPS-tracked out-duty travel for sales & marketing — 4-Wheeler ₹{rates.four_wheeler || '—'}/km, 2-Wheeler ₹{rates.two_wheeler || '—'}/km (Maxvolt Travel Policy).
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {canManage && (
            <>
              <Button variant="outline" size="sm" onClick={() => { setNew2w(String(rates.two_wheeler || '')); setNew4w(String(rates.four_wheeler || '')); setRateDialog(true); }}>
                <Settings2 className="w-4 h-4 mr-1" /> Set Rates
              </Button>
              <Button variant="outline" size="sm" className={trackOpen ? 'border-orange-400 text-orange-700' : ''} onClick={() => setTrackOpen(o => !o)}>
                <Route className="w-4 h-4 mr-1" /> {trackOpen ? 'Hide Employee Routes' : 'Employee Routes'}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setLiveOpen(o => !o)}>
                <Navigation className="w-4 h-4 mr-1" /> {liveOpen ? 'Hide Live Map' : 'Live Map'}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setScope(scope === 'mine' ? 'all' : 'mine')}>
                {scope === 'mine' ? 'View Team Trips' : 'View My Trips'}
              </Button>
            </>
          )}
          {scope === 'mine' && (
            <Button size="sm" className="bg-primary hover:bg-primary/90 text-primary-foreground" onClick={() => openFormFor(null)}>
              <FileText className="w-4 h-4 mr-1" /> Reimbursement Form
              {unclaimedCompletedCount > 0 && <Badge className="ml-1.5 bg-white/20 text-white">{unclaimedCompletedCount}</Badge>}
            </Button>
          )}
          {scope === 'all' && canManage && distinctEmployees.length > 0 && (
            <Button size="sm" className="bg-primary hover:bg-primary/90 text-primary-foreground" onClick={() => setPickEmployeeOpen(true)}>
              <FileText className="w-4 h-4 mr-1" /> Generate Form for Employee
            </Button>
          )}
        </div>
      </div>

      {/* Per-employee route by date + all-on-duty live view + tracking rules (eligible employees only) */}
      {canManage && trackOpen && <FieldTrackingPanel isHR={isHrView} />}

      {/* Live map: managers and HR see everyone on an active trip right now */}
      {canManage && liveOpen && (
        <Card>
          <CardContent className="py-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div><h2 className="text-base font-semibold text-gray-700 flex items-center gap-2"><Navigation className="w-4 h-4 text-green-600" />Live field map</h2>
                <p className="text-xs text-gray-500">Shows employees with a Field Duty trip in progress, refreshed every 20 seconds. Location is recorded only while a trip is running. Grey = no recent signal. Select a person to see the route they have travelled.</p></div>
              {liveLoading && <RefreshCw className="w-4 h-4 animate-spin text-gray-400" />}
            </div>
            <div className="grid lg:grid-cols-3 gap-3">
              <div className="lg:col-span-2"><LiveMap people={livePeople} fences={fences} selected={liveSel} onSelect={setLiveSel} trail={liveTrail} /></div>
              <div className="space-y-2 max-h-[460px] overflow-y-auto">
                {livePeople.length === 0 && <p className="text-sm text-gray-400 text-center py-8">Nobody is on a field trip right now.</p>}
                {livePeople.map(p => (
                  <div key={p.trip_id} onClick={() => setLiveSel(p.trip_id)} className={`cursor-pointer rounded-lg border p-3 ${liveSel === p.trip_id ? 'border-orange-400 bg-orange-50' : 'hover:bg-gray-50'}`}>
                    <div className="flex items-center justify-between gap-2"><span className="font-medium text-gray-800">{p.employee?.name}</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full ${p.stale ? 'bg-gray-100 text-gray-600' : 'bg-green-100 text-green-700'}`}>{p.position ? (p.age_minutes < 1 ? 'live' : `${p.age_minutes} min ago`) : 'no fix yet'}</span></div>
                    <p className="text-xs text-gray-500">{p.employee?.department} · {p.vehicle_type === '4_wheeler' ? '4-wheeler' : '2-wheeler'} · {fmtKm(p.distance_km)}</p>
                    {p.purpose && <p className="text-xs text-gray-400 truncate">{p.purpose}</p>}
                    <button className="text-xs text-orange-600 underline" onClick={(e) => { e.stopPropagation(); setRouteFor({ id: p.trip_id, status: 'active', employee: p.employee, date: p.start_time?.slice(0, 10) }); }}>View route</button>
                  </div>))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Active trip / start */}
      {activeTrip ? (
        <Card className="border-orange-300 bg-gradient-to-br from-orange-50 to-amber-50">
          <CardContent className="py-6 text-center space-y-4">
            <div className="flex items-center justify-center gap-2 text-orange-600">
              {activeTrip.vehicle_type === '4_wheeler' ? <Car className="w-5 h-5" /> : <Bike className="w-5 h-5" />}
              <Navigation className="w-5 h-5 animate-pulse" />
              <span className="font-semibold">Trip in progress{activeTrip.purpose ? ` — ${activeTrip.purpose}` : ''}</span>
            </div>
            <p className="text-5xl font-bold text-gray-800">{fmtKm(liveKm)}</p>
            {(() => { const r = activeTrip.vehicle_type === '4_wheeler' ? rates.four_wheeler : rates.two_wheeler; return r > 0 ? <p className="text-sm text-gray-500">≈ {fmt(liveKm * r)} claimable at ₹{r}/km ({activeTrip.vehicle_type === '4_wheeler' ? '4-Wheeler' : '2-Wheeler'})</p> : null; })()}
            {gpsAccuracy != null && (
              <p className={`text-xs font-medium ${gpsAccuracy <= 25 ? 'text-green-600' : gpsAccuracy <= 60 ? 'text-amber-600' : 'text-red-600'}`}>
                GPS accuracy: {gpsAccuracy}m {gpsAccuracy > 60 ? '— weak signal, distance paused until it improves' : ''}
              </p>
            )}
            <p className="text-xs text-gray-400">Keep the app open (screen stays awake). Points sync every 20 seconds.</p>
            {activeTrip.source === 'od_attendance' && (
              <p className="text-xs text-primary font-medium">Started automatically for your Outduty attendance — it'll stop automatically when you check out.</p>
            )}
            <Button className="bg-red-600 hover:bg-red-600 hover:brightness-95 text-white" onClick={openEndDialog} disabled={busy}>
              <Square className="w-4 h-4 mr-2" /> End Trip
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="py-6 text-center space-y-3">
            <MapPin className="w-10 h-10 mx-auto text-orange-400" />
            {myTracking.eligible ? (<>
              <p className="text-gray-600 text-sm">Start a trip when you leave for field work. Your route distance is measured by GPS.</p>
              <Button className="bg-primary hover:bg-primary/90 text-primary-foreground" onClick={() => setStartDialog(true)}>
                <Play className="w-4 h-4 mr-2" /> Start Field Trip
              </Button>
            </>) : (
              <p className="text-gray-600 text-sm">Field Duty tracking is not enabled for your account, so you cannot start a trip. If you do field work, ask HR to enable you under Field Duty Eligibility.</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* History */}
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-gray-700">{scope === 'all' ? 'All trips (team)' : 'My trips'}</h2>
        {loading ? (
          <div className="text-center py-10 text-gray-400"><RefreshCw className="w-5 h-5 mx-auto animate-spin" /></div>
        ) : trips.length === 0 ? (
          <Card><CardContent className="py-10 text-center text-gray-400">No field trips yet.</CardContent></Card>
        ) : (
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 uppercase text-xs">
                <tr>
                  <th className="px-4 py-2.5 text-left">Date</th>
                  {scope === 'all' && <th className="px-4 py-2.5 text-left">Employee</th>}
                  <th className="px-4 py-2.5 text-left">Vehicle</th>
                  <th className="px-4 py-2.5 text-left">Purpose</th>
                  <th className="px-4 py-2.5 text-right">Distance</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5 text-center">Status</th>
                  <th className="px-4 py-2.5 text-center">Route</th>
                </tr>
              </thead>
              <tbody>
                {trips.map(t => {
                  const rate = t.vehicle_type === '4_wheeler' ? rates.four_wheeler : rates.two_wheeler;
                  return (
                    <tr key={t.id} className="border-t hover:bg-gray-50">
                      <td className="px-4 py-2.5 text-gray-700">{t.date}</td>
                      {scope === 'all' && <td className="px-4 py-2.5"><p className="font-medium text-gray-800">{t.employee?.name}</p><p className="text-xs text-gray-400">{t.employee?.department}</p></td>}
                      <td className="px-4 py-2.5 text-gray-600">
                        <span className="inline-flex items-center gap-1">{t.vehicle_type === '4_wheeler' ? <Car className="w-3.5 h-3.5" /> : <Bike className="w-3.5 h-3.5" />} {t.vehicle_type === '4_wheeler' ? '4-Wheeler' : '2-Wheeler'}</span>
                      </td>
                      <td className="px-4 py-2.5 text-gray-600 max-w-[180px] truncate">
                        {t.source === 'od_attendance' && <Badge className="bg-indigo-100 text-indigo-700 text-[10px] mr-1.5 align-middle">AUTO · OD</Badge>}
                        {t.purpose || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium">{fmtKm(t.distance_km)}
                        {t.quality && t.quality.level !== 'none' && <p title={`${t.quality.gap_count} signal gap(s) covering about ${t.quality.gap_km} km are drawn as straight lines; ${t.quality.weak_fix_pct}% of GPS fixes were too weak to use`} className={`text-[10px] font-normal ${t.quality.level === 'good' ? 'text-green-600' : t.quality.level === 'fair' ? 'text-amber-600' : 'text-red-600'}`}>{t.quality.label}{t.quality.gap_km > 0 ? ` · ${t.quality.gap_km} km est.` : ''}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-right text-gray-700">{t.claimed ? fmt(t.claim_amount) : rate > 0 ? fmt((t.distance_km || 0) * rate + (t.toll_parking_amount || 0)) : '—'}</td>
                      <td className="px-4 py-2.5 text-center">
                        {t.status === 'active' && Date.now() - Date.parse(t.last_point_at || t.start_time) > 18 * 3600000
                          ? <div className="space-y-1"><Badge className="bg-gray-100 text-gray-600">NEVER ENDED</Badge>{canManage && <button className="block mx-auto text-[11px] text-red-600 underline" onClick={async () => { if (!window.confirm('Close this trip at its last recorded moment?')) return; const r = await base44.functions.invoke('closeFieldTrip', { trip_id: t.id }); const d = r.data || r; if (d.success) { toast.success('Trip closed'); load(); } else toast.error(d.error || 'Could not close'); }}>Close</button>}</div>
                          : t.status === 'active' ? <Badge className="bg-orange-100 text-orange-700">LIVE</Badge>
                          : t.claimed ? <Badge className="bg-green-100 text-green-700"><CheckCircle2 className="w-3 h-3 mr-1" />CLAIMED</Badge>
                          : <Badge variant="outline">COMPLETED</Badge>}
                      </td>
                      <td className="px-4 py-2.5 text-center">{(t.trail_points || 0) > 0 ? <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setRouteFor(t)}><MapPin className="w-3.5 h-3.5 mr-1" />Map</Button> : <span className="text-gray-300">&mdash;</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Submitted claims — download the form as it was submitted */}
      {scope === 'mine' && myClaims.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-base font-semibold text-gray-700">My submitted reimbursement forms</h2>
          <div className="flex flex-wrap gap-2">
            {myClaims.map(cid => (
              <Button key={cid} size="sm" variant="outline" onClick={() => downloadSubmittedForm(cid)}>
                <Download className="w-3.5 h-3.5 mr-1" /> Form {cid.slice(0, 8)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* Route dialog */}
      <Dialog open={!!routeFor} onOpenChange={(o) => !o && setRouteFor(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><Route className="w-5 h-5 text-orange-600" />Trip route{routeFor?.employee?.name ? ` - ${routeFor.employee.name}` : ''}{routeFor?.date ? ` · ${routeFor.date}` : ''}</DialogTitle></DialogHeader>
          {!routeData ? <div className="py-16 text-center text-gray-400"><RefreshCw className="w-5 h-5 mx-auto animate-spin" /></div>
            : routeData.error ? <p className="text-sm text-red-600 py-6">{routeData.error}</p>
            : <div className="space-y-2">
                <RouteMap points={routeData.points} lastPos={routeData.last_pos} snapped={routeData.snapped} links={routeData.links} tail={routeData.tail} />
                {routeData.quality && routeData.quality.gap_count > 0 && <p className="text-xs rounded-md bg-amber-50 border border-amber-200 text-amber-800 p-2">GPS signal was lost {routeData.quality.gap_count} time(s). About {routeData.quality.gap_km} km of this route is a straight line across the gap, so the real road distance there may be longer.</p>}
                <p className="text-xs text-gray-500">{fmtKm(routeData.trip.distance_km)} · {routeData.points.length} recorded points{routeData.trip.status === 'active' ? ' · live, refreshing every 20 seconds' : ''}. Green = start, red = {routeData.trip.status === 'active' ? 'latest position' : 'last recorded position'}.</p>
              </div>}
        </DialogContent>
      </Dialog>

      {/* Start dialog */}
      <Dialog open={startDialog} onOpenChange={setStartDialog}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><Route className="w-5 h-5 text-orange-600" /> Start Field Trip</DialogTitle></DialogHeader>
          <div className="space-y-4 text-sm">
            <div>
              <Label className="text-xs text-gray-500 mb-1.5 block">Vehicle used for this trip</Label>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setVehicleType('2_wheeler')}
                  className={`flex items-center justify-center gap-2 py-2.5 rounded-lg border text-sm font-medium transition-colors ${vehicleType === '2_wheeler' ? 'bg-orange-600 text-white border-orange-600' : 'bg-white text-gray-600 hover:border-orange-300'}`}>
                  <Bike className="w-4 h-4" /> 2-Wheeler {rates.two_wheeler > 0 ? `(₹${rates.two_wheeler}/km)` : ''}
                </button>
                <button type="button" onClick={() => setVehicleType('4_wheeler')}
                  className={`flex items-center justify-center gap-2 py-2.5 rounded-lg border text-sm font-medium transition-colors ${vehicleType === '4_wheeler' ? 'bg-orange-600 text-white border-orange-600' : 'bg-white text-gray-600 hover:border-orange-300'}`}>
                  <Car className="w-4 h-4" /> 4-Wheeler {rates.four_wheeler > 0 ? `(₹${rates.four_wheeler}/km)` : ''}
                </button>
              </div>
            </div>
            <div>
              <Label className="text-xs text-gray-500">Purpose / client visit (optional)</Label>
              <Input className="mt-1" placeholder="e.g. Dealer visits — Meerut route" value={purpose} onChange={e => setPurpose(e.target.value)} />
            </div>
            <p className="text-xs text-gray-400">Location permission is required. Keep the app open while travelling — the screen will stay awake and distance is recorded from GPS.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStartDialog(false)}>Cancel</Button>
              <Button size="sm" className="bg-primary hover:bg-primary/90 text-primary-foreground" onClick={startTrip} disabled={busy}>
                {busy ? <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> : <Play className="w-4 h-4 mr-2" />} Start
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* End trip dialog — toll/parking per policy (reimbursed at actual) */}
      <Dialog open={endDialog} onOpenChange={setEndDialog}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><Square className="w-5 h-5 text-red-600" /> End Field Trip</DialogTitle></DialogHeader>
          <div className="space-y-4 text-sm">
            <p className="text-gray-600">{fmtKm(liveKm)} recorded on this trip.</p>
            <div>
              <Label className="text-xs text-gray-500">Toll / Parking charges (₹, if any)</Label>
              <Input type="number" className="mt-1" placeholder="0" value={tollAmount} onChange={e => setTollAmount(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs text-gray-500">Notes (optional)</Label>
              <Input className="mt-1" placeholder="e.g. Toll on NH24 both ways" value={endNotes} onChange={e => setEndNotes(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setEndDialog(false)}>Cancel</Button>
              <Button size="sm" className="bg-red-600 hover:bg-red-600 hover:brightness-95 text-white" onClick={endTrip} disabled={busy}>
                {busy ? <RefreshCw className="w-4 h-4 mr-2 animate-spin" /> : <Square className="w-4 h-4 mr-2" />} End Trip
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Rate dialog (HR/Admin/Management) */}
      <Dialog open={rateDialog} onOpenChange={setRateDialog}>
        <DialogContent className="max-w-xs">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><IndianRupee className="w-5 h-5 text-orange-600" /> Per-KM Rates by Vehicle</DialogTitle></DialogHeader>
          <div className="space-y-4 text-sm">
            <div>
              <Label className="text-xs text-gray-500 flex items-center gap-1"><Bike className="w-3.5 h-3.5" /> 2-Wheeler rate (₹ per km)</Label>
              <Input type="number" className="mt-1" placeholder="e.g. 5" value={new2w} onChange={e => setNew2w(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs text-gray-500 flex items-center gap-1"><Car className="w-3.5 h-3.5" /> 4-Wheeler rate (₹ per km)</Label>
              <Input type="number" className="mt-1" placeholder="e.g. 9" value={new4w} onChange={e => setNew4w(e.target.value)} />
            </div>
            <p className="text-xs text-gray-400">Per Maxvolt Travel Policy (Annexure 2): ₹9/km for 4-Wheeler, ₹5/km for 2-Wheeler, petrol/diesel/CNG.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setRateDialog(false)}>Cancel</Button>
              <Button size="sm" className="bg-primary hover:bg-primary/90 text-primary-foreground" onClick={saveRates}>Save</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Pick an employee to generate a form on their behalf (HR/Admin/Management) */}
      <Dialog open={pickEmployeeOpen} onOpenChange={setPickEmployeeOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><FileText className="w-5 h-5 text-orange-600" /> Generate Form for Employee</DialogTitle></DialogHeader>
          <div className="space-y-1.5 max-h-80 overflow-y-auto">
            {distinctEmployees.map(e => (
              <button key={e.id} onClick={() => openFormFor(e)}
                className="w-full text-left px-3 py-2 rounded-lg border hover:border-orange-300 hover:bg-orange-50 transition-colors">
                <p className="text-sm font-medium text-gray-800">{e.name}</p>
                <p className="text-xs text-gray-400">{e.department || ''}</p>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Consolidated reimbursement form generator */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><FileText className="w-5 h-5 text-orange-600" /> Local Conveyance Expense Reimbursement Form{targetUser ? ` — ${targetUser.name}` : ''}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <Tabs value={periodType} onValueChange={(v) => setPeriodType(v)}>
                <TabsList>
                  <TabsTrigger value="week">Weekly</TabsTrigger>
                  <TabsTrigger value="month">Monthly</TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="outline" onClick={() => shiftPeriod(-1)}><ChevronLeft className="w-4 h-4" /></Button>
                <span className="text-sm font-medium text-gray-700 min-w-[160px] text-center">{formPreview?.period?.label || '…'}</span>
                <Button size="sm" variant="outline" onClick={() => shiftPeriod(1)}><ChevronRight className="w-4 h-4" /></Button>
              </div>
            </div>

            {formLoading ? (
              <div className="text-center py-10 text-gray-400"><RefreshCw className="w-5 h-5 mx-auto animate-spin" /></div>
            ) : !formPreview?.rows?.length ? (
              <Card><CardContent className="py-10 text-center text-gray-400">No unclaimed completed trips in this period.</CardContent></Card>
            ) : (
              <>
                <div className="rounded-lg border overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-gray-600 uppercase text-xs">
                      <tr>
                        <th className="px-3 py-2 text-left">Date</th>
                        <th className="px-3 py-2 text-left">Vehicle</th>
                        <th className="px-3 py-2 text-left">Purpose</th>
                        <th className="px-3 py-2 text-right">Km</th>
                        <th className="px-3 py-2 text-right">Rate</th>
                        <th className="px-3 py-2 text-right">Toll/Parking</th>
                        <th className="px-3 py-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {formPreview.rows.map(r => (
                        <tr key={r.trip_id} className="border-t">
                          <td className="px-3 py-2">{r.date}</td>
                          <td className="px-3 py-2">{r.vehicle_label}</td>
                          <td className="px-3 py-2 max-w-[160px] truncate">{r.purpose || '—'}</td>
                          <td className="px-3 py-2 text-right">{r.distance_km.toFixed(2)}</td>
                          <td className="px-3 py-2 text-right">₹{r.rate_per_km}/km</td>
                          <td className="px-3 py-2 text-right">{fmt(r.toll_parking_amount)}</td>
                          <td className="px-3 py-2 text-right font-medium">{fmt(r.total_amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-gray-50 font-semibold border-t">
                        <td colSpan={3} className="px-3 py-2">Sub-Total ({formPreview.rows.length} trips)</td>
                        <td className="px-3 py-2 text-right">{formPreview.totals.distance_km.toFixed(2)}</td>
                        <td></td>
                        <td className="px-3 py-2 text-right">{fmt(formPreview.totals.toll_parking_amount)}</td>
                        <td className="px-3 py-2 text-right">{fmt(formPreview.totals.km_amount + formPreview.totals.toll_parking_amount)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <div>
                    <Label className="text-xs text-gray-500">Meal Allowance total (₹, optional)</Label>
                    <Input type="number" className="mt-1 w-40" placeholder="0" value={mealAllowance} onChange={e => setMealAllowance(e.target.value)} />
                  </div>
                  <div className="ml-auto text-right">
                    <p className="text-xs text-gray-500">Grand Total</p>
                    <p className="text-xl font-bold text-orange-700">{fmt(formPreview.totals.km_amount + formPreview.totals.toll_parking_amount + (Number(mealAllowance) || 0))}</p>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t flex-wrap">
                  <Button variant="outline" size="sm" onClick={downloadPreview}><Printer className="w-4 h-4 mr-1" /> Download / Print</Button>
                  <Button size="sm" className="bg-primary hover:bg-primary/90 text-primary-foreground" onClick={submitForm} disabled={submitting}>
                    {submitting ? <RefreshCw className="w-4 h-4 mr-1 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-1" />} Submit for Approval
                  </Button>
                </div>
                <p className="text-xs text-gray-400">Submitting combines all {formPreview.rows.length} trips above into a single expense claim, routed to your reporting manager for approval — matching the Maxvolt Local Conveyance Expense Reimbursement Form (Annexure 6).</p>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
