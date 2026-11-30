// The top of every role's dashboard: today, alerts, what needs a decision, quick actions and the personal summary.
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Clock, RefreshCw, ChevronRight, Bell, CalendarCheck, Wallet, Inbox, DoorOpen, DoorClosed, Users, UserCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { call, dayText, timeText, dateText } from '@/components/compoff/shared';
import { LopAlert, CompOffAlert, monthName } from '@/components/alerts/AttendanceAlerts';
import { quickActionsFor } from '@/lib/quickActions';

const TONE = {
  emerald: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300', blue: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  violet: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300', amber: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  orange: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300', cyan: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300',
  indigo: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300', pink: 'bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300',
  teal: 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300', rose: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
};
const VISIBLE_ACTIONS = 10;

function Tile({ a }) {
  const Icon = a.icon;
  return (
    <Link to={a.to} data-quick-action={a.label} className="relative flex flex-col items-center justify-center gap-2 rounded-2xl border bg-card p-3 sm:p-4 min-h-[96px] text-center hover:shadow-md hover:-translate-y-0.5 transition-all">
      <span className={`w-11 h-11 rounded-xl flex items-center justify-center ${TONE[a.tone]}`}><Icon className="w-5 h-5" /></span>
      <span className="text-xs sm:text-sm font-medium text-foreground leading-tight">{a.label}</span>
      {a.count > 0 && <span className="absolute top-1.5 right-1.5 min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center">{a.count > 99 ? '99+' : a.count}</span>}
    </Link>
  );
}

const Stat = ({ label, value, colour = '' }) => (
  <div className="rounded-lg bg-muted/50 p-2.5"><p className="text-[11px] text-muted-foreground leading-tight">{label}</p><p className={`text-lg font-bold ${colour}`}>{value}</p></div>
);
const Header = ({ icon: Icon, title, to, link }) => (
  <CardHeader className="pb-2">
    <CardTitle className="text-base flex items-center justify-between gap-2">
      <span className="flex items-center gap-2"><Icon className="w-4 h-4 text-primary" />{title}</span>
      {to && <Link to={to} className="text-sm text-primary font-normal hover:underline whitespace-nowrap">{link}</Link>}
    </CardTitle>
  </CardHeader>
);

export default function DashboardHome({ user }) {
  const role = user.custom_role || user.role || 'employee';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [all, setAll] = useState(false);
  const { pathname } = useLocation();
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true; setLoading(true);
    try { setData(await call('db_summary')); } catch (e) { console.error('dashboard summary:', e.message); }
    busy.current = false; setLoading(false);
  }, []);
  // the dashboard stays mounted behind other pages: read again whenever it comes back, and every minute while open
  const showing = pathname === '/' || pathname.toLowerCase() === '/dashboard';
  useEffect(() => {
    if (!showing) return undefined;
    load();
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    const t = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', refresh); };
  }, [showing, load]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
  const firstName = (user.display_name || user.full_name || '').split(' ')[0];
  const approvals = data?.approvals || [];
  const waiting = approvals.reduce((a, x) => a + x.count, 0);
  const actions = quickActionsFor(role, approvals);
  const today = data?.attendance?.today;
  const todayText = !today?.check_in ? (today?.status && today.status !== 'absent' ? today.status.replace(/_/g, ' ') : 'Not marked yet') : today.in_progress ? 'Checked in' : 'Day complete';

  return (
    <div className="space-y-5" data-testid="dashboard-home">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl md:text-3xl font-bold text-foreground">{greeting}{firstName ? `, ${firstName}` : ''}!</h1>
          <p className="text-muted-foreground text-sm mt-1">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        <div className="flex items-center gap-2">
          {data?.is_employee && (
            <Link to="/MarkAttendance" className={`flex items-center gap-2.5 rounded-xl border-2 px-3.5 py-2 ${today?.check_in ? (today.in_progress ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/40' : 'border-blue-400 bg-blue-50 dark:bg-blue-950/40') : 'border-amber-400 bg-amber-50 dark:bg-amber-950/40'}`}>
              <Clock className="w-5 h-5" />
              <span className="text-left leading-tight">
                <span className="block text-sm font-semibold capitalize">{todayText}</span>
                <span className="block text-xs text-muted-foreground">{today?.check_in ? `In ${timeText(today.check_in)}${today.check_out ? ` · Out ${timeText(today.check_out)}` : ''}` : 'Tap to mark attendance'}</span>
              </span>
            </Link>
          )}
          <Button variant="ghost" size="icon" onClick={load} disabled={loading} aria-label="Refresh dashboard"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></Button>
        </div>
      </div>

      {data?.lop && <LopAlert totals={data.lop.totals} month={data.lop.month} />}
      {data?.comp_off && <CompOffAlert dates={data.comp_off.eligible_dates} days={data.comp_off.eligible_days} />}

      {waiting > 0 && (
        <section aria-label="Needs your approval" data-testid="approvals" className="rounded-2xl border-2 border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4">
          <h2 className="font-semibold flex items-center gap-2 mb-3"><Inbox className="w-5 h-5 text-amber-600" />Waiting for your approval ({waiting})</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {approvals.map((a) => (
              <Link key={a.key} to={`/${a.page}`} className="flex items-center justify-between gap-2 rounded-xl bg-card border px-3 py-2.5 hover:shadow-md transition-shadow">
                <span className="min-w-0"><span className="block text-2xl font-bold text-amber-700 dark:text-amber-400">{a.count}</span><span className="block text-xs text-muted-foreground leading-tight">{a.label}</span></span>
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {data?.gate && (
        <section aria-label="Gate desk" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ['Approved to leave', data.gate.to_exit, DoorOpen, '/GateAdminDashboard'], ['Outside, to return', data.gate.to_return, DoorClosed, '/GateAdminDashboard'],
            ['Visitors inside', data.gate.visitors_inside, UserCheck, '/VisitorManagement'], ['Visitors expected today', data.gate.visitors_expected, Users, '/VisitorManagement'],
          ].map(([label, value, Icon, to]) => (
            <Link key={label} to={to}><Card className="hover:shadow-md transition-shadow"><CardContent className="p-4 flex items-center gap-3"><Icon className="w-6 h-6 text-orange-600 shrink-0" /><div><p className="text-2xl font-bold">{value}</p><p className="text-xs text-muted-foreground">{label}</p></div></CardContent></Card></Link>
          ))}
        </section>
      )}

      <section aria-label="Quick actions" data-testid="quick-actions">
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-semibold">Quick Actions</h2>
          {actions.length > VISIBLE_ACTIONS && <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all (${actions.length})`}</Button>}
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 sm:gap-3">
          {(all ? actions : actions.slice(0, VISIBLE_ACTIONS)).map((a) => <Tile key={a.label} a={a} />)}
        </div>
      </section>

      {data && (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {data.lop && (
            <Card>
              <Header icon={CalendarCheck} title="My attendance" to="/AttendanceHistory" link="Details →" />
              <CardContent className="space-y-2">
                <p className="text-xs text-muted-foreground">{monthName(data.month)}, up to yesterday</p>
                <div className="grid grid-cols-3 gap-2">
                  <Stat label="Present" value={data.lop.totals.present} colour="text-emerald-600" />
                  <Stat label="Potential LOP" value={data.lop.totals.lop} colour={data.lop.totals.lop ? 'text-red-600' : ''} />
                  <Stat label="Approved leave" value={data.lop.totals.approved_leave} colour="text-blue-600" />
                  <Stat label="Awaiting approval" value={data.lop.totals.pending} colour={data.lop.totals.pending ? 'text-amber-600' : ''} />
                  <Stat label="Weekly offs" value={data.lop.totals.week_off} />
                  <Stat label="Holidays" value={data.lop.totals.holiday} />
                </div>
              </CardContent>
            </Card>
          )}
          {data.is_employee && (
            <Card>
              <Header icon={Wallet} title="Leave balances" to="/Leave?apply=1" link="Apply →" />
              <CardContent className="space-y-3">
                {data.balances.length === 0 && <p className="text-sm text-muted-foreground">No leave balance yet.</p>}
                {data.balances.map((b) => (
                  <div key={b.policy_id}>
                    <div className="flex justify-between gap-2 text-sm"><span className="font-medium">{b.name}</span><span className="text-muted-foreground whitespace-nowrap">{b.available} / {b.total}{b.pending ? ` · ${b.pending} pending` : ''}</span></div>
                    <div className="w-full h-1.5 rounded-full bg-muted mt-1"><div className="h-1.5 rounded-full bg-indigo-500" style={{ width: `${Math.min(100, (b.available / (b.total || 1)) * 100)}%` }} /></div>
                    {b.comp_off && data.comp_off && <p className="text-xs text-muted-foreground mt-1">{data.comp_off.full} full-day and {data.comp_off.half} half-day comp off(s)</p>}
                  </div>
                ))}
                {data.comp_off?.eligible_days > 0 && <p className="text-xs text-emerald-700 dark:text-emerald-400">{dayText(data.comp_off.eligible_days)} of comp off waiting to be claimed.</p>}
              </CardContent>
            </Card>
          )}
          <Card>
            <Header icon={Bell} title={`Notifications${data.notifications.unread ? ` (${data.notifications.unread} unread)` : ''}`} />
            <CardContent className="space-y-2">
              {data.requests.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pb-1">
                  {data.requests.map((r) => <Link key={r.key} to={`/${r.page}`} className="text-xs rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 px-2.5 py-1 hover:underline">{r.count} {r.label.toLowerCase()} {r.key === 'ticket' ? 'open' : 'pending'}</Link>)}
                </div>
              )}
              {data.notifications.latest.length === 0 && <p className="text-sm text-muted-foreground">Nothing new.</p>}
              {data.notifications.latest.map((n) => {
                const body = (
                  <div className={`rounded-lg p-2.5 ${n.is_read ? 'bg-muted/40' : 'bg-blue-50 dark:bg-blue-950/40'}`}>
                    <p className="text-sm font-medium leading-tight">{n.title}</p>
                    <p className="text-xs text-muted-foreground line-clamp-2">{n.message}</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">{dateText(String(n.created_at).slice(0, 10))}</p>
                  </div>
                );
                return n.link?.startsWith('/') ? <Link key={n.id} to={n.link} className="block">{body}</Link> : <div key={n.id}>{body}</div>;
              })}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
