import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CalendarPlus, RefreshCw } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import CompOffCalendar from '@/components/compoff/CompOffCalendar';
import CompOffApprovals from '@/components/compoff/CompOffApprovals';
import CompOffHistory from '@/components/compoff/CompOffHistory';
import CompOffAdminTab from '@/components/admin/CompOffAdminTab';
import { call, dayText } from '@/components/compoff/shared';

import useAutoRefresh from '@/lib/useAutoRefresh';
const istMonth = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7);

export default function CompOff() {
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}/.test(params.get('date') || '') ? params.get('date').slice(0, 7) : istMonth()));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (m, silent) => {
    if (silent !== true) setLoading(true);
    try { setData(await call('co_calendar', { month: m })); setError(''); }
    catch (e) { setError(e.message); toast.error(e.message); }
    setLoading(false);
  }, []);
  useEffect(() => { load(month); }, [month, load]);
  useAutoRefresh(() => load(month, true), '/CompOff');

  const approvals = data?.approvals || [];
  const pendingDates = approvals.reduce((a, g) => a + g.items.length, 0);
  const showApprovals = approvals.length > 0 || data?.is_hr || params.get('tab') === 'approvals';
  const tab = params.get('tab') || 'calendar';
  const setTab = (t) => setParams((p) => { const next = new URLSearchParams(p); next.set('tab', t); return next; }, { replace: true });
  const balance = data?.balance;
  const waiting = (data?.applications || []).flatMap((a) => a.items).filter((i) => i.status === 'pending').reduce((a, i) => a + (Number(i.days) || 0), 0);

  return (
    <div className="p-3 md:p-6 space-y-4 max-w-6xl mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><CalendarPlus className="w-6 h-6 text-violet-600" /> Compensatory Off</h1>
          <p className="text-muted-foreground text-sm mt-1">Worked on a weekly off or holiday? More than 5 hours earns 1 day, up to 5 hours earns half a day.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={() => load(month)}><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></Button>
          {balance?.available > 0 && <Button asChild className="bg-primary hover:bg-primary/90 text-primary-foreground"><Link to="/Leave?apply=1&policy=CO">Use as leave</Link></Button>}
        </div>
      </div>

      {balance && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 sm:gap-3">
          {[
            ['Available balance', dayText(balance.available), 'text-emerald-600'],
            ['Full-day comp offs', balance.full, 'text-violet-600'],
            ['Half-day comp offs', balance.half, 'text-primary'],
            ['Awaiting approval', dayText(waiting), 'text-amber-600'],
            [`Used in ${balance.year}`, dayText(balance.used), 'text-muted-foreground'],
          ].map(([label, value, colour]) => (
            <Card key={label}><CardContent className="p-3"><p className="text-[11px] sm:text-xs text-muted-foreground leading-tight">{label}</p><p className={`text-xl font-bold ${colour}`}>{value}</p></CardContent></Card>
          ))}
        </div>
      )}
      {balance?.pending > 0 && <p className="text-xs text-muted-foreground">{dayText(balance.pending)} reserved by leave awaiting approval.</p>}

      {error && !data ? <Card><CardContent className="py-10 text-center text-red-600">{error}</CardContent></Card> : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="w-full sm:w-auto flex overflow-x-auto justify-start">
            <TabsTrigger value="calendar">Calendar</TabsTrigger>
            <TabsTrigger value="history">My applications</TabsTrigger>
            {showApprovals && <TabsTrigger value="approvals">Approvals{pendingDates ? ` (${pendingDates})` : ''}</TabsTrigger>}
            {data?.is_hr && <TabsTrigger value="all">All requests</TabsTrigger>}
          </TabsList>
          <TabsContent value="calendar"><CompOffCalendar data={data} month={month} onMonth={setMonth} loading={loading} onSubmitted={() => load(month)} /></TabsContent>
          <TabsContent value="history"><CompOffHistory applications={data?.applications || []} utilisation={balance?.utilisation || []} /></TabsContent>
          {showApprovals && <TabsContent value="approvals"><CompOffApprovals applications={approvals} onDone={() => load(month)} /></TabsContent>}
          {data?.is_hr && <TabsContent value="all"><CompOffAdminTab /></TabsContent>}
        </Tabs>
      )}
    </div>
  );
}
