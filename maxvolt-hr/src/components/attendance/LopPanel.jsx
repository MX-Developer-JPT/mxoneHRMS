// My Attendance: how the month stands for pay — every day that may be deducted, what is waiting for approval, and the
// approved leave, weekly offs and holidays that are not absence.
import React from 'react';
import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { dayText, dateText } from '@/components/compoff/shared';
import { monthName } from '@/components/alerts/AttendanceAlerts';

const KIND = {
  absent: ['Absent — not regularised', 'bg-red-100 text-red-800'],
  half_day: ['Half day — not regularised', 'bg-yellow-100 text-yellow-800'],
  short_attendance: ['Short attendance', 'bg-rose-100 text-rose-800'],
  sandwich: ['Sunday between absences', 'bg-red-100 text-red-800'],
  pending_leave: ['Leave awaiting approval', 'bg-amber-100 text-amber-800'],
  pending_regularisation: ['Regularisation awaiting approval', 'bg-amber-100 text-amber-800'],
};

export default function LopPanel({ lop }) {
  if (!lop) return null;
  const { totals, days, month } = lop;
  const charged = days.filter((d) => d.lop > 0);
  const tiles = [
    ['Potential LOP', dayText(totals.lop), totals.lop ? 'text-red-600' : 'text-green-600'],
    ['Unregularised', dayText(totals.unregularised), 'text-red-600'],
    ['Leave pending', dayText(totals.pending_leave), 'text-amber-600'],
    ['Regularisation pending', dayText(totals.pending_regularisation), 'text-amber-600'],
    ['Approved leave days', totals.approved_leave, 'text-blue-600'],
    ['Weekly offs', totals.week_off, 'text-slate-600'],
    ['Holidays', totals.holiday, 'text-purple-600'],
  ];
  return (
    <Card data-testid="lop-panel">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Loss of Pay check — {monthName(month)}</CardTitle>
        <p className="text-xs text-muted-foreground">Counted up to yesterday. A request that is still waiting for approval does not remove the deduction.</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {tiles.map(([label, value, colour]) => (
            <div key={label} className="rounded-lg bg-muted/50 p-2.5"><p className="text-[11px] text-muted-foreground leading-tight">{label}</p><p className={`text-lg font-bold ${colour}`}>{value}</p></div>
          ))}
        </div>
        {charged.length === 0 ? <p className="text-sm text-green-700 dark:text-green-400">No deduction is indicated for this month.</p> : (
          <ul className="divide-y border rounded-lg">
            {charged.map((d) => {
              const [label, colour] = KIND[d.kind] || KIND.absent;
              const open = d.lop - d.pending > 0;
              return (
                <li key={d.date} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 p-2.5">
                  <span className="text-sm font-medium flex-1 min-w-[150px]">{dateText(d.date)}</span>
                  <Badge className={`border-0 ${colour}`}>{label}</Badge>
                  <span className="text-sm font-semibold w-16 text-right">{dayText(d.lop)}</span>
                  {open && (
                    <span className="flex gap-1.5">
                      <Button asChild size="sm" variant="outline"><Link to={`/Leave?apply=1&date=${d.date}`}>Apply Leave</Link></Button>
                      <Button asChild size="sm" variant="outline"><Link to={`/AttendanceRegularisation?date=${d.date}`}>Regularise</Link></Button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
