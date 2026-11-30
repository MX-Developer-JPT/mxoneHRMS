// The employee's own records below the shared dashboard top (attendance, alerts, quick actions and balances live there).
import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { FileText, CheckCircle2, Briefcase, GraduationCap, Shield } from 'lucide-react';
import { safeDate } from '@/lib/dateUtils';

const LEAVE_COLOUR = {
  pending:   'bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300',
  approved:  'bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300',
  rejected:  'bg-red-100 dark:bg-red-950/40 text-red-800 dark:text-red-300',
  cancelled: 'bg-muted text-muted-foreground',
};

const Section = ({ icon: Icon, title, page, link, children, className = '' }) => (
  <Card className={className}>
    <CardHeader className="pb-3">
      <CardTitle className="text-base flex items-center justify-between text-foreground">
        <span className="flex items-center gap-2"><Icon className="w-4 h-4 text-primary" /> {title}</span>
        <Link to={createPageUrl(page)} className="text-sm text-primary font-normal hover:underline">{link}</Link>
      </CardTitle>
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
);

export default function EmployeeDashboard({ user }) {
  const [data, setData] = useState(null);

  useEffect(() => { load().catch((e) => console.error('EmployeeDashboard:', e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const load = async () => {
    const [recentLeaves, trainingNotifs, myAssets, myEmp] = await Promise.all([
      base44.entities.Leave.filter({ user_id: user.id }, '-created_date', 5).catch(() => []),
      base44.entities.TrainingNotification.filter({ user_id: user.id, is_read: false }, '-created_date', 10).catch(() => []),
      // 'signed' is a sub-state of 'assigned' (the employee has acknowledged the asset)
      base44.entities.Asset.filter({ assigned_to_user_id: user.id, status: { $in: ['assigned', 'signed'] } }).catch(() => []),
      base44.entities.Employee.filter({ user_id: user.id }).catch(() => []),
    ]);
    const record = myEmp?.[0];
    setData({ recentLeaves, trainingNotifs, myAssets, hasInsurance: record?.insurance?.has_insurance || record?.insurance_policies?.length > 0 });
  };

  if (!data) return null;

  return (
    <div className="p-4 md:p-6">
      <div className="max-w-6xl mx-auto grid md:grid-cols-2 gap-6">
        <Section icon={FileText} title="Recent Leave Requests" page="Leave" link="View All →">
          {data.recentLeaves.length > 0 ? (
            <div className="space-y-3">
              {data.recentLeaves.map((lv) => (
                <div key={lv.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-muted/50">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{safeDate(lv.start_date, 'MMM d')} – {safeDate(lv.end_date, 'MMM d, yyyy')}</p>
                    <p className="text-xs text-muted-foreground line-clamp-1">{lv.reason}</p>
                  </div>
                  <Badge className={`text-xs border-0 ${LEAVE_COLOUR[lv.status] || 'bg-muted text-muted-foreground'}`}>{lv.status}</Badge>
                </div>
              ))}
            </div>
          ) : <p className="text-muted-foreground text-sm text-center py-6">No recent leave requests</p>}
        </Section>

        <Section icon={Briefcase} title="My Assets" page="MyAssets" link="View All →">
          {data.myAssets.length > 0 ? (
            <div className="space-y-2">
              {data.myAssets.slice(0, 4).map((a) => (
                <div key={a.id} className="flex items-center justify-between p-2 rounded-lg bg-muted/50">
                  <div>
                    <p className="text-sm font-medium text-foreground">{a.asset_name}</p>
                    <p className="text-xs text-muted-foreground font-mono">{a.asset_id}</p>
                  </div>
                  <Badge className="text-xs bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 border-0">{a.condition}</Badge>
                </div>
              ))}
            </div>
          ) : <p className="text-muted-foreground text-sm text-center py-4">No assets assigned</p>}
        </Section>

        <Section icon={Shield} title="Insurance" page="MyInsurance" link="Details →">
          {data.hasInsurance ? (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
              <div>
                <p className="text-sm font-medium text-emerald-800 dark:text-emerald-300">Insurance Active</p>
                <p className="text-xs text-emerald-600 dark:text-emerald-400/80">Policy coverage confirmed</p>
              </div>
            </div>
          ) : (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 rounded-xl">
              <p className="text-sm text-amber-800 dark:text-amber-300">No insurance policy on record</p>
              <p className="text-xs text-amber-600 dark:text-amber-400/80">Contact HR for details</p>
            </div>
          )}
        </Section>

        {data.trainingNotifs.length > 0 && (
          <Section icon={GraduationCap} title="Training Updates" page="MyTraining" link="View My Training →">
            <div className="space-y-2">
              {data.trainingNotifs.map((n) => (
                <div key={n.id} className="flex items-start gap-3 p-3 bg-blue-50 dark:bg-blue-950/40 rounded-xl border border-blue-100 dark:border-blue-900/50">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-foreground">{n.title}</p>
                    <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{n.message}</p>
                  </div>
                  <button
                    onClick={async () => {
                      await base44.entities.TrainingNotification.update(n.id, { is_read: true });
                      setData((prev) => ({ ...prev, trainingNotifs: prev.trainingNotifs.filter((x) => x.id !== n.id) }));
                    }}
                    className="text-xs text-primary hover:underline shrink-0 whitespace-nowrap">Dismiss</button>
                </div>
              ))}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
