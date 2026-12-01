// Monthly comp off calendar with multi-date claiming: pick eligible days (across months), see the total, submit once.
import React, { useState } from 'react';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, Check, Loader2, Send, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { call, dayText, hoursText, dateText, timeText, STATE, dayStyle, StatusBadge } from './shared';

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const shiftMonth = (month, by) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7); };
const monthTitle = (month) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const TYPE = { holiday: 'Public holiday', sunday: 'Weekly off', week_off: 'Weekly off', '': 'Working day' };

export default function CompOffCalendar({ data, month, onMonth, loading, onSubmitted }) {
  const [selected, setSelected] = useState({});      // date -> day
  const [detail, setDetail] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const days = data?.days || [];
  const eligible = data?.eligible || [];
  const lead = days.length ? (new Date(`${days[0].date}T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const claimable = new Set([...eligible.map((d) => d.date), ...days.filter((d) => d.claimable).map((d) => d.date)]);
  const picked = Object.values(selected).filter((d) => claimable.has(d.date)).sort((a, b) => a.date.localeCompare(b.date));
  const full = picked.filter((d) => d.entitlement === 1).length;
  const half = picked.filter((d) => d.entitlement === 0.5).length;
  const total = full + half / 2;

  const toggle = (day) => setSelected((s) => { const next = { ...s }; if (next[day.date]) delete next[day.date]; else next[day.date] = day; return next; });
  const allPicked = eligible.length > 0 && eligible.every((d) => selected[d.date]);

  const submit = async () => {
    setBusy(true);
    try {
      const d = await call('co_apply', { dates: picked.map((x) => x.date), reason });
      toast.success(`Comp off application for ${dayText(d.total)} sent for approval`);
      setSelected({}); setReason('');
      onSubmitted();
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="icon" aria-label="Previous month" onClick={() => onMonth(shiftMonth(month, -1))}><ChevronLeft className="w-4 h-4" /></Button>
            <CardTitle className="text-base sm:text-lg flex items-center gap-2">{monthTitle(month)} {loading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}</CardTitle>
            <Button variant="outline" size="icon" aria-label="Next month" onClick={() => onMonth(shiftMonth(month, 1))}><ChevronRight className="w-4 h-4" /></Button>
          </div>
        </CardHeader>
        <CardContent className="px-2 sm:px-6">
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center">
            {WEEK.map((w) => <div key={w} className="text-[11px] font-medium text-muted-foreground py-1">{w}</div>)}
            {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
            {days.map((d) => {
              const style = STATE[dayStyle(d)] || STATE.working;
              const isPicked = !!selected[d.date];
              return (
                <button key={d.date} type="button" onClick={() => setDetail(d)} data-date={d.date} data-state={d.state}
                  aria-label={`${dateText(d.date)}: ${style.label}${isPicked ? ', selected' : ''}`}
                  className={`relative min-h-[52px] sm:min-h-[70px] rounded-lg border p-1 text-left transition-shadow hover:shadow-md ${style.cell} ${isPicked ? 'ring-2 ring-emerald-600 ring-offset-1' : ''}`}>
                  <span className="text-xs sm:text-sm font-semibold">{Number(d.date.slice(8))}</span>
                  {d.claimable && (
                    <span role="checkbox" aria-checked={isPicked} tabIndex={0} aria-label={`Select ${dateText(d.date)}`}
                      onClick={(e) => { e.stopPropagation(); toggle(d); }}
                      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); toggle(d); } }}
                      className={`absolute top-0.5 right-0.5 w-5 h-5 rounded border flex items-center justify-center ${isPicked ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-emerald-600'}`}>
                      {isPicked && <Check className="w-3.5 h-3.5" />}
                    </span>
                  )}
                  <span className="block text-[10px] sm:text-[11px] leading-tight mt-0.5 truncate">
                    {d.non_working && d.minutes > 0 ? `${(d.minutes / 60).toFixed(1)}h` : d.non_working === 'holiday' ? <span className="hidden sm:inline">{d.name}</span> : ''}
                  </span>
                  {d.entitlement > 0 && <span className="block text-[10px] font-semibold leading-tight">{d.entitlement === 1 ? '1 day' : '½ day'}</span>}
                  {d.discrepancy && <AlertTriangle className="absolute bottom-0.5 right-0.5 w-3 h-3 text-red-600" />}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-4 text-xs text-muted-foreground">
            {Object.entries(STATE).map(([k, s]) => <span key={k} className="flex items-center gap-1.5"><span className={`w-3 h-3 rounded-sm ${s.dot}`} />{s.label}</span>)}
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <Card className={picked.length ? 'border-emerald-500' : ''}>
          <CardHeader className="pb-2"><CardTitle className="text-base">Your application</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-sm">
              {[['Eligible dates selected', picked.length], ['Total claimed', dayText(total)], ['Full days', full], ['Half days', half]].map(([label, value]) => (
                <div key={label} className="rounded-lg bg-muted/50 p-2.5"><p className="text-[11px] text-muted-foreground">{label}</p><p className="text-lg font-bold">{value}</p></div>
              ))}
            </div>
            {picked.length > 0 && (
              <ul className="text-sm divide-y border rounded-lg">
                {picked.map((d) => <li key={d.date} className="flex justify-between gap-2 px-2.5 py-1.5"><span>{dateText(d.date)} · {hoursText(d.minutes)}</span><strong>{d.entitlement}</strong></li>)}
              </ul>
            )}
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Work done on these days (optional)" maxLength={500} />
            <Button className="w-full bg-emerald-600 hover:bg-emerald-600 hover:brightness-95 text-white" disabled={!picked.length || busy} onClick={submit}>
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}Submit Comp Off Application
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center justify-between gap-2">
              <span>Eligible days ({eligible.length})</span>
              {eligible.length > 1 && <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setSelected(allPicked ? {} : Object.fromEntries(eligible.map((d) => [d.date, d])))}>{allPicked ? 'Clear all' : 'Select all'}</Button>}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {eligible.length === 0 ? <p className="text-sm text-muted-foreground">No unclaimed days. A day appears here when you have punched in and out on a weekly off or holiday.</p> : (
              <ul className="divide-y max-h-72 overflow-y-auto">
                {eligible.map((d) => (
                  <li key={d.date}>
                    <label className="flex items-center gap-3 py-2 cursor-pointer text-sm">
                      <Checkbox checked={!!selected[d.date]} onCheckedChange={() => toggle(d)} />
                      <span className="flex-1 min-w-0"><span className="block font-medium">{dateText(d.date)}</span><span className="block text-xs text-muted-foreground truncate">{d.name} · {hoursText(d.minutes)}</span></span>
                      <span className="text-sm font-semibold">{dayText(d.entitlement)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{detail ? dateText(detail.date) : ''}</DialogTitle></DialogHeader>
          {detail && (
            <div className="space-y-3 text-sm">
              <dl className="divide-y">
                {[
                  ['Day', detail.weekday],
                  ['Day type', detail.non_working ? `${TYPE[detail.non_working]} — ${detail.name}` : 'Working day'],
                  ['Punch-in', timeText(detail.check_in)],
                  ['Punch-out', timeText(detail.check_out)],
                  ['Total hours', hoursText(detail.minutes)],
                  ['Comp off entitlement', detail.entitlement ? dayText(detail.entitlement) : 'None'],
                ].map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-1.5"><dt className="text-muted-foreground">{k}</dt><dd className="font-medium text-right">{v}</dd></div>)}
                <div className="flex justify-between gap-4 py-1.5"><dt className="text-muted-foreground">Application</dt><dd>{detail.claim_status ? <StatusBadge status={detail.claim_status} /> : <span className="font-medium">{STATE[dayStyle(detail)]?.label}</span>}</dd></div>
              </dl>
              {detail.reason && <p className="text-xs text-muted-foreground">{detail.claim_status === 'rejected' ? `Remarks: ${detail.reason}` : detail.reason}</p>}
              {detail.discrepancy && <p className="text-xs text-red-600">Attendance for this day changed after approval. HR can correct the entitlement.</p>}
              {detail.claimable && (
                <Button className="w-full bg-emerald-600 hover:bg-emerald-600 hover:brightness-95 text-white" onClick={() => { if (!selected[detail.date]) toggle(detail); setDetail(null); }}>
                  {selected[detail.date] ? 'Selected — close' : 'Apply for Comp Off'}
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
