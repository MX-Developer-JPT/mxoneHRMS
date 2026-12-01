// The one dashboard every role sees: header, alerts, quick actions (approvals waiting show as badges), the role's own
// figures (passed in as children) and the personal summary. `mineFirst` puts the personal summary above the role's figures.
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Clock, RefreshCw, Bell, CalendarCheck, Wallet, DoorOpen, DoorClosed, Users, UserCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { call, dayText, timeText, dateText } from '@/components/compoff/shared';
import { LopAlert, CompOffAlert, monthName } from '@/components/alerts/AttendanceAlerts';
import { quickActionsFor } from '@/lib/quickActions';

// each action keeps its own accent colour, on one quiet surface
const TONE = {
  emerald: 'text-emerald-700 dark:text-emerald-300', blue: 'text-blue-600 dark:text-blue-300', violet: 'text-violet-700 dark:text-violet-300',
  amber: 'text-gold-700 dark:text-gold-300', orange: 'text-orange-700 dark:text-orange-300', cyan: 'text-cyan-700 dark:text-cyan-300',
  indigo: 'text-indigo-600 dark:text-indigo-300', pink: 'text-pink-700 dark:text-pink-300', teal: 'text-teal-700 dark:text-teal-300', rose: 'text-rose-700 dark:text-rose-300',
};
const VISIBLE_ACTIONS = 10;
const ROLE_TITLE = { employee: 'My dashboard', manager: 'Team dashboard', management: 'Management dashboard', hr: 'HR dashboard', admin: 'HR & admin dashboard', recruiter: 'Recruitment dashboard', ld_trainer: 'Trainer desk', front_desk_admin: 'Front desk', gate_admin: 'Gate desk' };

function Tile({ a }) {
  const Icon = a.icon;
  return (
    <Link to={a.to} data-quick-action={a.label} className="group relative flex flex-col items-center gap-2 rounded-2xl px-1 py-3 text-center transition-all duration-200 hover:-translate-y-0.5 hover:bg-accent/50">
      <span className={`relative w-12 h-12 rounded-2xl flex items-center justify-center border border-border/80 bg-gradient-to-b from-card to-muted shadow-sm transition-all group-hover:border-gold-400 group-hover:shadow-gold ${TONE[a.tone]}`}>
        <Icon className="w-5 h-5" />
        {a.count > 0 && <span className="absolute -top-1.5 -right-2 min-w-[20px] h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center">{a.count > 99 ? '99+' : a.count}</span>}
      </span>
      <span className="text-[11px] sm:text-xs font-medium text-foreground leading-tight">{a.label}</span>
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

export default function DashboardHome({ user, children, mineFirst = false }) {
  const role = user.custom_role || user.role || 'employee';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [all, setAll] = useState(false);
  const { pathname } = useLocation();
  const busy = useRef(false);
  const [version, setVersion] = useState(0);          // Refresh also reloads the role's own figures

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
  const visible = all ? actions : actions.filter((a, i) => i < VISIBLE_ACTIONS || a.count > 0);
  const today = data?.attendance?.today;
  const todayText = !today?.check_in ? (today?.status && today.status !== 'absent' ? today.status.replace(/_/g, ' ') : 'Not marked yet') : today.in_progress ? 'Checked in' : 'Day complete';

  const mine = data && (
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
  );

  return (
    <div className="space-y-4" data-testid="dashboard-home">
      <div className="brand-panel relative overflow-hidden rounded-3xl px-5 py-6 md:px-8 md:py-7 flex flex-wrap items-center justify-between gap-4 shadow-md ring-1 ring-inset ring-gold-400/35 dark:shadow-xl dark:ring-gold-400/20">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-gold-700 dark:text-gold-300/80">{ROLE_TITLE[role] || ROLE_TITLE.employee}</p>
          <h1 className="mt-1.5 text-2xl md:text-[34px] md:leading-tight font-extrabold text-foreground dark:text-white">{greeting}{firstName ? <>, <span className="gold-text">{firstName}</span></> : ''}</h1>
          <p className="mt-1 text-muted-foreground dark:text-white/55 text-sm">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        <div className="flex items-center gap-2">
          {data?.is_employee && (
            <Link to="/MarkAttendance" className="flex items-center gap-3 rounded-2xl bg-card/90 px-4 py-3 text-foreground ring-1 ring-inset ring-gold-400/40 shadow-sm backdrop-blur transition-colors hover:bg-card dark:bg-white/[0.07] dark:text-white dark:ring-white/15 dark:hover:bg-white/[0.12]">
              <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${today?.check_in ? (today.in_progress ? 'bg-emerald-400/20 text-emerald-700 dark:text-emerald-300' : 'bg-blue-400/20 text-blue-700 dark:text-blue-200') : 'gold-fill'}`}><Clock className="w-5 h-5" /></span>
              <span className="text-left leading-tight">
                <span className="block text-sm font-semibold capitalize">{todayText}</span>
                <span className="block text-xs text-muted-foreground dark:text-white/55">{today?.check_in ? `In ${timeText(today.check_in)}${today.check_out ? ` · Out ${timeText(today.check_out)}` : ''}` : 'Tap to mark attendance'}</span>
              </span>
            </Link>
          )}
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:bg-gold-400/15 hover:text-gold-700 dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-gold-300" onClick={() => { load(); setVersion((v) => v + 1); }} disabled={loading} aria-label="Refresh dashboard"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></Button>
        </div>
      </div>

      {data?.lop && <LopAlert compact totals={data.lop.totals} month={data.lop.month} />}
      {data?.comp_off && <CompOffAlert compact dates={data.comp_off.eligible_dates} days={data.comp_off.eligible_days} />}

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

      <Card data-testid="quick-actions">
        <CardContent className="p-2 sm:p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-1">
            <h2 className="text-base font-bold">Quick Actions{waiting > 0 && <span data-testid="approvals" className="ml-2 font-normal text-red-600">{waiting} waiting for your approval</span>}</h2>
            {actions.length > visible.length || all ? <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all (${actions.length})`}</Button> : null}
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-5 lg:grid-cols-10 gap-1">
            {visible.map((a) => <Tile key={a.label} a={a} />)}
          </div>
        </CardContent>
      </Card>

      {mineFirst && mine}
      <React.Fragment key={version}>{children}</React.Fragment>
      {!mineFirst && mine}
    </div>
  );
}
