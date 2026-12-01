// The approver's queue: every date of an application with its attendance, approved or rejected one by one or together.
import React, { useState } from 'react';
import { toast } from 'sonner';
import { Check, X, Loader2, AlertTriangle, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { call, dayText, hoursText, dateText, timeText } from './shared';

function Application({ app, onDone }) {
  const [choice, setChoice] = useState({});          // claim id -> 'approve' | 'reject'
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = app.items.filter((i) => choice[i.id]);
  const approving = chosen.filter((i) => choice[i.id] === 'approve').reduce((a, i) => a + (i.current.qualifies ? i.current.entitlement : i.days), 0);
  const needsRemarks = chosen.some((i) => choice[i.id] === 'reject');
  const set = (id, action) => setChoice((c) => ({ ...c, [id]: c[id] === action ? undefined : action }));
  const setAll = (action) => setChoice(Object.fromEntries(app.items.filter((i) => action === 'reject' || i.current.qualifies || !i.attendance).map((i) => [i.id, action])));

  const submit = async () => {
    if (needsRemarks && !remarks.trim()) { toast.error('Enter remarks for the rejected date(s).'); return; }
    setBusy(true);
    try {
      // when something is rejected the remarks explain the rejection, so they are not attached to the approved dates
      const d = await call('co_decide', { decisions: chosen.map((i) => ({ id: i.id, action: choice[i.id], note: choice[i.id] === 'approve' && needsRemarks ? '' : remarks })) });
      (d.errors || []).forEach((e) => toast.error(e.error));
      toast.success(`${d.results.length} date(s) decided`);
      onDone();
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };

  return (
    <Card className="border-amber-300 dark:border-amber-800">
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold">{app.employee_name} <span className="text-xs font-normal text-muted-foreground">{[app.employee_code, app.department].filter(Boolean).join(' · ')}</span></p>
            <p className="text-xs text-muted-foreground">Applied {dateText(String(app.applied_at).slice(0, 10))} · {app.items.length} date(s) · {dayText(app.total_claimed)} claimed</p>
            {app.reason && <p className="text-sm mt-1">“{app.reason}”</p>}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="text-red-600" onClick={() => setAll('reject')}>Reject all</Button>
            <Button size="sm" variant="outline" className="text-green-700" onClick={() => setAll('approve')}>Approve all</Button>
          </div>
        </div>
        <div className="divide-y border rounded-lg">
          {app.items.map((i) => {
            const now = i.current;
            const changed = i.attendance && now.entitlement !== i.days;
            return (
              <div key={i.id} className="p-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex-1 min-w-[200px]">
                  <p className="text-sm font-medium">{dateText(i.work_date)} <span className="text-xs font-normal text-muted-foreground">{i.holiday_name}</span></p>
                  <p className="text-xs text-muted-foreground">In {timeText(now.check_in)} · Out {timeText(now.check_out)} · {hoursText(now.minutes)}{i.total_levels > 1 ? ` · level ${i.current_level} of ${i.total_levels}` : ''}</p>
                  {(!now.qualifies || changed) && (
                    <p className="text-xs text-red-600 flex items-center gap-1 mt-0.5"><AlertTriangle className="w-3 h-3" />{!now.qualifies ? `Attendance does not qualify now: ${now.reason}` : `Attendance now earns ${dayText(now.entitlement)} (claimed ${dayText(i.days)})`}</p>
                  )}
                </div>
                <span className="text-sm font-semibold">{dayText(i.days)}</span>
                <div className="flex gap-1.5">
                  <Button size="sm" variant={choice[i.id] === 'reject' ? 'default' : 'outline'} className={choice[i.id] === 'reject' ? 'bg-red-600 hover:bg-red-600 hover:brightness-95 text-white' : ''} aria-pressed={choice[i.id] === 'reject'} onClick={() => set(i.id, 'reject')}><X className="w-4 h-4 mr-1" />Reject</Button>
                  <Button size="sm" variant={choice[i.id] === 'approve' ? 'default' : 'outline'} className={choice[i.id] === 'approve' ? 'bg-green-600 hover:bg-green-600 hover:brightness-95 text-white' : ''} aria-pressed={choice[i.id] === 'approve'} disabled={!!i.attendance && !now.qualifies} onClick={() => set(i.id, 'approve')}><Check className="w-4 h-4 mr-1" />Approve</Button>
                </div>
              </div>
            );
          })}
        </div>
        <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={500} placeholder={needsRemarks ? 'Remarks (required for rejection)' : 'Remarks (optional)'} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{chosen.length ? `${chosen.length} of ${app.items.length} marked · ${dayText(approving)} to approve` : 'Mark each date, or use Approve all / Reject all.'}</p>
          <Button size="sm" disabled={!chosen.length || busy} onClick={submit}>{busy && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}Submit decision</Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function CompOffApprovals({ applications, onDone }) {
  if (!applications.length) return <Card><CardContent className="py-10 text-center text-muted-foreground"><Inbox className="w-8 h-8 mx-auto mb-2 opacity-50" />Nothing is waiting for your approval.</CardContent></Card>;
  return <div className="space-y-4">{applications.map((a) => <Application key={`${a.application_id}-${a.items.length}`} app={a} onDone={onDone} />)}</div>;
}
