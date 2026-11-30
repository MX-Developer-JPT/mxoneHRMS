import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Users, CheckCircle2, AlertCircle,
  Calendar, UserPlus, BarChart3, Briefcase, HelpCircle,
  ChevronRight, Building2, TrendingDown,
  Gift, Star, Timer, LogIn
} from 'lucide-react';
import { safeTime } from '@/lib/dateUtils';

export default function HRDashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [detailModal, setDetailModal] = useState(null);
  const [upcomingEvents, setUpcomingEvents] = useState([]);
  const [complianceInsights, setComplianceInsights] = useState([]);

  useEffect(() => { loadData().catch(e => { console.error('HRDashboard:', e.message); setLoading(false); }); }, []);

  const loadData = async () => {
    // Was ~15 independent parallel requests (each its own browser->server
    // round trip) computing all of this client-side — now one request; the
    // backend runs the equivalent queries in parallel against the DB
    // directly, which is far cheaper than 15 separate HTTP round trips.
    const res = await base44.functions.invoke('getHRDashboardSummary', {});
    const d = res?.data || res;
    if (!d?.success) { setLoading(false); return; }

    // Upcoming events & compliance insights in parallel (non-blocking)
    base44.functions.invoke('getUpcomingEvents', {}).then(r => setUpcomingEvents(r?.data?.events || [])).catch(() => {});
    base44.functions.invoke('getComplianceInsights', {}).then(r => setComplianceInsights(r?.data?.insights || [])).catch(() => {});

    setData({
      ...d,
      presentDetails: (d.presentDetails || []).map(e => ({ ...e, checkIn: safeTime(e.checkIn) })),
    });
    setLoading(false);
  };

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-[3px] border-indigo-200 dark:border-indigo-900 border-t-indigo-600 rounded-full animate-spin" />
    </div>
  );
  if (!data) return <div className="p-8 text-center text-gray-400">Could not load dashboard. Please refresh the page.</div>;

  const openModal = (title, content) => setDetailModal({ title, content });

  return (
    <div>
      <div className="space-y-4">
        {/* Attendance Stats Row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {/* Active Employees */}
          <Card className="cursor-pointer hover:shadow-md transition-all group"
            onClick={() => openModal('Active Employees by Department',
              <div className="space-y-2">
                {data.deptBreakdown.map(([dept, count]) => (
                  <div key={dept} className="flex justify-between items-center p-3 bg-muted/50 rounded-lg">
                    <span className="text-sm capitalize font-medium text-foreground">{dept}</span>
                    <span className="text-sm font-bold text-indigo-600 dark:text-indigo-400">{count} employees</span>
                  </div>
                ))}
              </div>
            )}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between mb-3">
                <div className="w-10 h-10 bg-indigo-100 dark:bg-indigo-950/60 rounded-xl flex items-center justify-center">
                  <Users className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
              </div>
              <p className="text-2xl font-bold text-foreground">{data.activeEmployeeCount}</p>
              <p className="text-sm text-muted-foreground mt-0.5">Active Employees</p>
              <p className="text-xs text-muted-foreground/70 mt-1">Click to see by dept</p>
            </CardContent>
          </Card>

          {/* Present Today */}
          <Card className="cursor-pointer hover:shadow-md transition-all group"
            onClick={() => openModal(`Present Today (${data.presentToday})`,
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {data.presentDetails.length === 0
                  ? <p className="text-muted-foreground text-sm text-center py-4">No one checked in yet</p>
                  : data.presentDetails.map((e, i) => (
                    <div key={i} className="flex justify-between items-center p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg">
                      <div>
                        <p className="text-sm font-medium text-foreground">{e.name} {e.code && <span className="text-xs font-normal text-muted-foreground">({e.code})</span>}</p>
                        <p className="text-xs text-muted-foreground capitalize">{e.dept}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">{e.checkIn}</p>
                        <Badge className="text-xs bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 capitalize border-0">{e.status}</Badge>
                      </div>
                    </div>
                  ))
                }
              </div>
            )}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between mb-3">
                <div className="w-10 h-10 bg-emerald-100 dark:bg-emerald-950/60 rounded-xl flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                </div>
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{data.attendanceRate}%</span>
              </div>
              <p className="text-2xl font-bold text-foreground">{data.presentToday}</p>
              <p className="text-sm text-muted-foreground mt-0.5">Present Today</p>
              <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1 font-medium">Click to see who</p>
            </CardContent>
          </Card>

          {/* Non Attendance Marked */}
          <Card className="cursor-pointer hover:shadow-md transition-all group"
            onClick={() => openModal(`Non Attendance Marked (${data.absentToday})`,
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {data.absentDetails.length === 0
                  ? <p className="text-muted-foreground text-sm text-center py-4">Everyone is present!</p>
                  : data.absentDetails.map((e, i) => (
                    <div key={i} className="flex justify-between items-center p-3 bg-red-50 dark:bg-red-950/40 rounded-lg">
                      <p className="text-sm font-medium text-foreground">{e.name} {e.code && <span className="text-xs font-normal text-muted-foreground">({e.code})</span>}</p>
                      <span className="text-xs text-muted-foreground capitalize">{e.dept}</span>
                    </div>
                  ))
                }
              </div>
            )}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between mb-3">
                <div className="w-10 h-10 bg-red-100 dark:bg-red-950/60 rounded-xl flex items-center justify-center">
                  <AlertCircle className="w-5 h-5 text-red-500 dark:text-red-400" />
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
              </div>
              <p className="text-2xl font-bold text-foreground">{data.absentToday}</p>
              <p className="text-sm text-muted-foreground mt-0.5">Non Attendance Marked</p>
              <p className="text-xs text-red-500 dark:text-red-400 mt-1 font-medium">Click to see who</p>
            </CardContent>
          </Card>

          {/* On Leave */}
          <Card className="cursor-pointer hover:shadow-md transition-all group"
            onClick={() => openModal('Leave Applied Today',
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground text-center py-4">{data.onLeaveToday} employee(s) are on approved leave today.</p>
                <Link to={createPageUrl('AllAttendance')} className="block text-center text-sm text-primary hover:underline">View full attendance →</Link>
              </div>
            )}>
            <CardContent className="p-5">
              <div className="flex items-start justify-between mb-3">
                <div className="w-10 h-10 bg-amber-100 dark:bg-amber-950/60 rounded-xl flex items-center justify-center">
                  <Calendar className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
              </div>
              <p className="text-2xl font-bold text-foreground">{data.onLeaveToday}</p>
              <p className="text-sm text-muted-foreground mt-0.5">Leave Applied</p>
              <p className="text-xs text-amber-600 dark:text-amber-400 mt-1 font-medium">Today · click</p>
            </CardContent>
          </Card>
        </div>

        {/* Tickets, Asset, Exit & Compliance Row */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
          <Card className="cursor-pointer hover:shadow-md transition-all group"
            onClick={() => openModal('Open Support Tickets',
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground text-center py-4">{data.openTickets} ticket(s) currently open or in progress.</p>
                <Link to={createPageUrl('Helpdesk')} className="block text-center text-sm text-primary hover:underline">View tickets →</Link>
              </div>
            )}>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-10 h-10 bg-pink-100 dark:bg-pink-950/60 rounded-xl flex items-center justify-center shrink-0">
                <HelpCircle className="w-5 h-5 text-pink-600 dark:text-pink-400" />
              </div>
              <div>
                <p className="text-xl font-bold text-foreground">{data.openTickets}</p>
                <p className="text-xs text-muted-foreground">Open Tickets</p>
              </div>
            </CardContent>
          </Card>

          <Card className="cursor-pointer hover:shadow-md transition-all group"
            onClick={() => openModal('Asset Inventory',
              <div className="space-y-3">
                {[
                  { label: 'Total Assets', value: data.totalAssets, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950/40' },
                  { label: 'Available', value: data.availableAssets, color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/40' },
                  { label: 'Assigned', value: data.assignedAssets, color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-950/40' },
                ].map(({ label, value, color, bg }) => (
                  <div key={label} className={`flex justify-between items-center p-3 ${bg} rounded-lg`}>
                    <span className="text-sm font-medium text-foreground">{label}</span>
                    <span className={`text-sm font-bold ${color}`}>{value}</span>
                  </div>
                ))}
                {data.overdueReturns > 0 && (
                  <div className="flex justify-between items-center p-3 bg-red-50 dark:bg-red-950/40 rounded-lg">
                    <span className="text-sm font-medium text-red-700 dark:text-red-400">Overdue Returns</span>
                    <span className="text-sm font-bold text-red-600 dark:text-red-400">{data.overdueReturns}</span>
                  </div>
                )}
                <Link to={createPageUrl('AssetTracking')} className="block text-center text-sm text-primary hover:underline pt-2">Manage Assets →</Link>
              </div>
            )}>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 dark:bg-blue-950/60 rounded-xl flex items-center justify-center shrink-0">
                <Briefcase className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <p className="text-xl font-bold text-foreground">{data.totalAssets}</p>
                <p className="text-xs text-muted-foreground">Assets ({data.availableAssets} avail)</p>
              </div>
            </CardContent>
          </Card>

          <Card className={`cursor-pointer hover:shadow-md transition-all group ${data.pendingExits > 0 ? 'ring-1 ring-red-300 dark:ring-red-800' : ''}`}
            onClick={() => openModal('Active Exits',
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground text-center py-4">{data.pendingExits} active exit case(s) in progress.</p>
                <Link to={createPageUrl('ExitManagement')} className="block text-center text-sm text-primary hover:underline">Manage Exits →</Link>
              </div>
            )}>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-10 h-10 bg-red-100 dark:bg-red-950/60 rounded-xl flex items-center justify-center shrink-0">
                <TrendingDown className="w-5 h-5 text-red-500 dark:text-red-400" />
              </div>
              <div>
                <p className="text-xl font-bold text-foreground">{data.pendingExits}</p>
                <p className="text-xs text-muted-foreground">Active Exits</p>
              </div>
            </CardContent>
          </Card>

          <Card className={`cursor-pointer hover:shadow-md transition-all group ${data.overdueDeadlines > 0 ? 'ring-1 ring-red-300 dark:ring-red-800' : ''}`}
            onClick={() => openModal('Compliance Deadlines',
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground text-center py-4">
                  {data.overdueDeadlines > 0
                    ? `⚠️ ${data.overdueDeadlines} compliance deadline(s) overdue!`
                    : '✓ All compliance deadlines on track'}
                </p>
                <Link to={createPageUrl('ComplianceDashboard')} className="block text-center text-sm text-primary hover:underline">View Compliance →</Link>
              </div>
            )}>
            <CardContent className="p-4 flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${data.overdueDeadlines > 0 ? 'bg-red-100 dark:bg-red-950/60' : 'bg-emerald-100 dark:bg-emerald-950/60'}`}>
                <AlertCircle className={`w-5 h-5 ${data.overdueDeadlines > 0 ? 'text-red-500 dark:text-red-400' : 'text-emerald-500 dark:text-emerald-400'}`} />
              </div>
              <div>
                <p className={`text-xl font-bold ${data.overdueDeadlines > 0 ? 'text-red-600 dark:text-red-400' : 'text-foreground'}`}>{data.overdueDeadlines}</p>
                <p className="text-xs text-muted-foreground">Overdue Compliance</p>
              </div>
            </CardContent>
          </Card>

          <Card className="cursor-pointer hover:shadow-md transition-all group"
            onClick={() => openModal('Quick Summary',
              <div className="space-y-2">
                <div className="flex justify-between items-center p-3 bg-muted/50 rounded-lg">
                  <span className="text-sm font-medium text-foreground">Pending Payroll</span>
                  <span className="text-sm font-bold text-orange-600 dark:text-orange-400">{data.pendingPayrolls} records</span>
                </div>
                <div className="flex justify-between items-center p-3 bg-muted/50 rounded-lg">
                  <span className="text-sm font-medium text-foreground">Active Candidates</span>
                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400">{data.activeCandidates}</span>
                </div>
                <Link to={createPageUrl('MISDashboard')} className="block text-center text-sm text-primary hover:underline pt-2">MIS Analytics →</Link>
              </div>
            )}>
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-10 h-10 bg-violet-100 dark:bg-violet-950/60 rounded-xl flex items-center justify-center shrink-0">
                <BarChart3 className="w-5 h-5 text-violet-600 dark:text-violet-400" />
              </div>
              <div>
                <p className="text-xl font-bold text-foreground">{data.pendingPayrolls + data.activeCandidates}</p>
                <p className="text-xs text-muted-foreground">Pending Actions</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Detail Cards Grid */}
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Department Breakdown */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center justify-between text-foreground">
                Dept. Headcount
                <Link to={createPageUrl('Employees')} className="text-sm text-primary font-normal hover:underline">View →</Link>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.deptBreakdown.length > 0 ? (
                <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                  {data.deptBreakdown.map(([dept, count]) => (
                    <div key={dept} className="flex items-center gap-3">
                      <div className="w-8 h-8 bg-indigo-100 dark:bg-indigo-950/60 rounded-lg flex items-center justify-center shrink-0">
                        <Building2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      </div>
                      <div className="flex-1">
                        <div className="flex justify-between text-sm mb-1">
                          <span className="font-medium capitalize text-foreground">{dept}</span>
                          <span className="text-muted-foreground">{count}</span>
                        </div>
                        <div className="w-full bg-muted rounded-full h-1.5">
                          <div className="bg-indigo-500 h-1.5 rounded-full" style={{ width: `${(count / data.activeEmployeeCount) * 100}%` }} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground text-sm text-center py-6">No data available</p>
              )}
            </CardContent>
          </Card>

          {/* Open Positions */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center justify-between text-foreground">
                Open Positions
                <Link to={createPageUrl('JobRequisitions')} className="text-sm text-primary font-normal hover:underline">View →</Link>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.openPositionsList?.length > 0 ? (
                <div className="space-y-2">
                  {data.openPositionsList.map(jr => (
                    <div key={jr.id} className="flex items-center justify-between p-2 rounded-lg bg-blue-50 dark:bg-blue-950/40">
                      <div>
                        <p className="text-sm font-medium text-foreground">{jr.position_title}</p>
                        <p className="text-xs text-muted-foreground">{jr.department} · {jr.number_of_positions || 1} opening(s)</p>
                      </div>
                      <Badge className="text-xs bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 capitalize border-0">{jr.status?.replace(/_/g, ' ')}</Badge>
                    </div>
                  ))}
                  <p className="text-xs text-muted-foreground text-center">{data.openPositions} total open</p>
                </div>
              ) : (
                <div className="text-center py-4">
                  <Briefcase className="w-8 h-8 mx-auto text-muted-foreground/40 mb-2" />
                  <p className="text-muted-foreground text-sm">No open positions</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Recruitment Pipeline */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center justify-between text-foreground">
                Recruitment Pipeline
                <Link to={createPageUrl('Recruitment')} className="text-sm text-primary font-normal hover:underline">View →</Link>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.recentCandidates.length > 0 ? (
                <div className="space-y-3">
                  {data.recentCandidates.map(c => (
                    <div key={c.id} className="flex items-start justify-between p-2 rounded-lg bg-blue-50 dark:bg-blue-950/40">
                      <div>
                        <p className="text-sm font-medium text-foreground">{c.full_name}</p>
                        <p className="text-xs text-muted-foreground">{c.position_applied}</p>
                      </div>
                      <Badge className="text-xs capitalize bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 shrink-0 border-0">{c.status?.replace(/_/g, ' ')}</Badge>
                    </div>
                  ))}
                  <p className="text-xs text-muted-foreground text-center">{data.activeCandidates} total active</p>
                </div>
              ) : (
                <div className="text-center py-6">
                  <UserPlus className="w-10 h-10 mx-auto text-muted-foreground/40 mb-2" />
                  <p className="text-muted-foreground text-sm">No active candidates</p>
                </div>
              )}
            </CardContent>
          </Card>

        </div>

        {/* Upcoming Events & Compliance Insights Row */}
        <div className="grid md:grid-cols-2 gap-4">
          {/* Upcoming Events */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2 text-foreground">
                <Calendar className="w-4 h-4 text-indigo-500" /> Upcoming Events
                <span className="ml-auto text-xs font-normal text-muted-foreground">Next 30 days</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {upcomingEvents.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">No upcoming events in the next 30 days</p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {upcomingEvents.slice(0, 10).map((ev, i) => {
                    const icons = { birthday: <Gift className="w-3.5 h-3.5 text-pink-500" />, anniversary: <Star className="w-3.5 h-3.5 text-yellow-500" />, probation: <Timer className="w-3.5 h-3.5 text-orange-500" />, probation_overdue: <AlertCircle className="w-3.5 h-3.5 text-red-500" />, leave_return: <LogIn className="w-3.5 h-3.5 text-green-500" /> };
                    const colors = { birthday: 'bg-pink-50 border-pink-200', anniversary: 'bg-yellow-50 border-yellow-200', probation: 'bg-orange-50 border-orange-200', probation_overdue: 'bg-red-50 border-red-200', leave_return: 'bg-green-50 border-green-200' };
                    return (
                      <div key={i} className={`flex items-center gap-3 p-2 rounded-lg border text-sm ${colors[ev.type] || 'bg-gray-50 border-gray-200'}`}>
                        {icons[ev.type] || <Calendar className="w-3.5 h-3.5 text-gray-400" />}
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-gray-800 truncate">{ev.label}</p>
                          <p className="text-xs text-gray-500">{ev.date}{ev.department ? ` · ${ev.department}` : ''}</p>
                        </div>
                        <span className={`text-xs font-semibold px-1.5 py-0.5 rounded ${ev.days_away === 0 ? 'bg-blue-100 text-blue-700' : ev.days_away < 0 ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'}`}>
                          {ev.days_away === 0 ? 'Today' : ev.days_away < 0 ? `${Math.abs(ev.days_away)}d ago` : `${ev.days_away}d`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Compliance Insights */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2 text-foreground">
                <CheckCircle2 className="w-4 h-4 text-green-500" /> Compliance Insights
                <Link to={createPageUrl('ComplianceDashboard')} className="ml-auto text-xs text-primary font-normal hover:underline">View All →</Link>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {complianceInsights.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">All compliance checks passed</p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {complianceInsights.map((ins, i) => {
                    const styles = { error: 'bg-red-50 border-red-300 text-red-800', warning: 'bg-orange-50 border-orange-300 text-orange-800', info: 'bg-blue-50 border-blue-200 text-blue-800' };
                    return (
                      <div key={i} className={`p-2.5 rounded-lg border text-sm ${styles[ins.type] || styles.info}`}>
                        <p className="font-semibold">{ins.title}</p>
                        {ins.detail && <p className="text-xs mt-0.5 opacity-80 line-clamp-2">{ins.detail}</p>}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Detail Modal */}
        <Dialog open={!!detailModal} onOpenChange={() => setDetailModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{detailModal?.title}</DialogTitle>
            </DialogHeader>
            <div className="mt-2">{detailModal?.content}</div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
