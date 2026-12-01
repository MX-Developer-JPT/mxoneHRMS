// The two attendance alerts shown on the dashboard and My Attendance: potential loss of pay, and unclaimed comp off.
import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarPlus, FileText, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { dayText, dateText } from '@/components/compoff/shared';

export const monthName = (month) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

export function LopAlert({ totals, month, compact = false }) {
  if (!totals?.lop) return null;
  const waiting = totals.pending;
  return (
    <div role="alert" data-testid="lop-alert" className={`rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 flex flex-col md:flex-row md:items-center gap-3 ${compact ? 'p-3 text-sm' : 'p-4'}`}>
      <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-red-900 dark:text-red-200">
          You have accumulated {dayText(totals.lop)} of absence. {dayText(totals.lop)} of LOP may be deducted from your salary. Apply Leave or Regularisation to resolve the discrepancy.
        </p>
        <p className="text-xs text-red-800/80 dark:text-red-300/80 mt-1">
          {monthName(month)}{waiting > 0 ? ` · ${dayText(totals.unregularised)} not yet applied for, ${dayText(waiting)} waiting for approval (still counted until approved)` : ''}
        </p>
      </div>
      <div className="flex flex-wrap gap-2 shrink-0">
        <Button asChild size={compact ? 'sm' : 'default'} className="bg-red-600 hover:bg-red-600 hover:brightness-95 text-white"><Link to="/Leave?apply=1"><FileText className="w-4 h-4 mr-1.5" />Apply Leave</Link></Button>
        <Button asChild size={compact ? 'sm' : 'default'} variant="outline" className="border-red-400 bg-white dark:bg-transparent"><Link to="/AttendanceRegularisation?new=1"><Clock className="w-4 h-4 mr-1.5" />Apply Regularisation</Link></Button>
      </div>
    </div>
  );
}

export function CompOffAlert({ dates = [], days = 0, compact = false }) {
  if (!dates.length) return null;
  const shown = [...dates].sort().reverse();
  return (
    <div role="status" data-testid="compoff-alert" className={`rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 flex flex-col md:flex-row md:items-center gap-3 ${compact ? 'p-3 text-sm' : 'p-4'}`}>
      <CalendarPlus className="w-6 h-6 text-emerald-600 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-emerald-900 dark:text-emerald-200">You worked on a non-working day! You are eligible to claim Comp Off for this day. Apply now.</p>
        <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80 mt-1">
          {dates.length} day(s), {dayText(days)}: {shown.slice(0, 3).map(dateText).join(' · ')}{shown.length > 3 ? ` and ${shown.length - 3} more` : ''}
        </p>
      </div>
      <Button asChild size={compact ? 'sm' : 'default'} className="bg-emerald-600 hover:bg-emerald-600 hover:brightness-95 text-white shrink-0"><Link to={`/CompOff?tab=calendar&date=${shown[0]}`}>Apply for Comp Off</Link></Button>
    </div>
  );
}
