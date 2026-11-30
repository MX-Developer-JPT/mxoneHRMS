// Every application the employee has made, with its dates and the decision, and how the balance has been used.
import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { dayText, hoursText, dateText, timeText, StatusBadge } from './shared';

export default function CompOffHistory({ applications, utilisation }) {
  return (
    <div className="space-y-4">
      {applications.length === 0 && <Card><CardContent className="py-10 text-center text-muted-foreground">No comp off applications yet.</CardContent></Card>}
      {applications.map((a) => (
        <Card key={a.application_id}>
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">Applied {dateText(String(a.applied_at).slice(0, 10))}</p>
                <p className="text-xs text-muted-foreground">{a.items.length} date(s) · {a.full_days} full, {a.half_days} half</p>
              </div>
              <StatusBadge status={a.status} />
            </div>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
              {[
                ['Total claimed', dayText(a.total_claimed)], ['Approved', dayText(a.total_approved)],
                [a.decided_at ? 'Decided by' : 'Approver', a.approver_name || 'HR'],
                ['Approval date', a.decided_at ? dateText(String(a.decided_at).slice(0, 10)) : '—'],
              ].map(([k, v]) => <div key={k} className="rounded-lg bg-muted/50 p-2"><dt className="text-[11px] text-muted-foreground">{k}</dt><dd className="font-semibold">{v}</dd></div>)}
            </dl>
            <ul className="divide-y border rounded-lg text-sm">
              {a.items.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2.5">
                  <span className="flex-1 min-w-[180px]">
                    <span className="block font-medium">{dateText(i.work_date)} <span className="text-xs font-normal text-muted-foreground">{i.holiday_name}</span></span>
                    {i.attendance && <span className="block text-xs text-muted-foreground">In {timeText(i.attendance.check_in)} · Out {timeText(i.attendance.check_out)} · {hoursText(i.attendance.minutes)}</span>}
                    {i.correction_reason && <span className="block text-xs text-blue-700 dark:text-blue-400">Corrected by HR: {i.correction_reason}</span>}
                    {i.cancel_reason && <span className="block text-xs text-muted-foreground">Cancelled: {i.cancel_reason}</span>}
                  </span>
                  <span className="font-semibold">{dayText(i.days || 1)}</span>
                  <StatusBadge status={i.status} />
                </li>
              ))}
            </ul>
            {a.remarks && <p className="text-sm"><span className="text-muted-foreground">Remarks: </span>{a.remarks}</p>}
          </CardContent>
        </Card>
      ))}
      {utilisation.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Comp off used through leave (this year)</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {utilisation.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{dateText(u.start_date)}{u.end_date && u.end_date !== u.start_date ? ` – ${dateText(u.end_date)}` : ''}{u.half_day ? ' · half day' : ''}</span>
                  <span className="flex items-center gap-2"><strong>{dayText(u.days)}</strong><StatusBadge status={u.status} /></span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
