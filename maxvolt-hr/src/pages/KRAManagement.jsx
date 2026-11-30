import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Loader2, Target, ChevronRight, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import useAutoRefresh from '@/lib/useAutoRefresh';
import { kra, Empty, Tile, Stage, Health, DataTable, Field, fmt, inputCls } from '@/components/kra/shared';
import Detail from '@/components/kra/Detail';
import Editor from '@/components/kra/Editor';
import Pips from '@/components/kra/Pips';
import { Overview, Filtered } from '@/components/kra/Boards';
import { Cycles, Settings, Templates, AuditLog, Reports } from '@/components/kra/Admin';

// Section → what it shows. Each role sees only its own group; the server enforces the same on every request.
const GROUPS = [
  { key: 'me', label: 'My performance', show: (r) => r.employee, items: [['my', 'My KRA'], ['update', 'Update Progress'], ['self', 'Self Assessment'], ['history', 'Performance History'], ['feedback', 'Manager Feedback']] },
  { key: 'team', label: 'My team', show: (r) => r.manager, items: [['team', "My Team's KRAs"], ['allocate', 'Create & Allocate KRA'], ['acks', 'Pending Acknowledgements'], ['tracking', 'Team Progress Tracking'], ['reviews', 'Periodic Reviews'], ['assess', 'Pending Assessments'], ['overview', 'Team Performance Overview'], ['team_templates', 'KRA Templates'], ['team_reports', 'Team Reports']] },
  { key: 'hod', label: 'My department', show: (r) => r.hod || r.management, items: [['dept', 'Department KRA Overview'], ['compliance', 'Manager Compliance'], ['dept_perf', 'Department Performance'], ['dept_pending', 'Pending Reviews'], ['analytics', 'Performance Analytics']] },
  { key: 'hr', label: 'HR administration', show: (r) => r.hr, items: [['hr', 'KRA Dashboard'], ['cycles', 'Assessment Cycle Configuration'], ['templates', 'KRA Templates'], ['all', 'All Employee KRAs'], ['approvals', 'KRA Approval & Monitoring'], ['assessments', 'Assessment Management'], ['moderation', 'Performance Moderation'], ['ratings', 'Rating Configuration'], ['pips', 'Improvement Plans'], ['reports', 'Reports & Analytics'], ['audit', 'Audit Logs']] },
];

export default function KRAManagement() {
  const [params, setParams] = useSearchParams();
  const [cycleId, setCycleId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [pips, setPips] = useState([]);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await kra('kr_overview', { cycle_id: cycleId || undefined })); setError(''); }
    catch (e) { setError(e.message); }
    setLoading(false);
  }, [cycleId]);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(() => { if (!params.get('id') && !params.get('emp')) load(); }, '/KRAManagement', 60000);

  const section = params.get('s') || '';
  const openId = params.get('id') || '';
  const allocating = params.get('emp') || '';
  const go = (patch) => setParams((p) => { const next = new URLSearchParams(p); Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k))); return next; });
  useEffect(() => { if (section === 'pips') kra('kr_pips').then((d) => setPips(d.pips)).catch((e) => toast.error(e.message)); }, [section, data]);

  if (!data) return <div className="p-10 text-center">{error ? <Empty>{error}</Empty> : <Loader2 className="inline w-6 h-6 animate-spin text-muted-foreground" />}</div>;
  const { roles, rows, cycle, mine, my_row: myRow, history } = data;
  const groups = GROUPS.filter((g) => g.show(roles));
  const first = groups.find((g) => (roles.hr ? g.key === 'hr' : roles.manager ? g.key === 'team' : true)) || groups[0];
  const current = groups.flatMap((g) => g.items).some(([k]) => k === section) ? section : first?.items[0][0] || 'my';
  const group = groups.find((g) => g.items.some(([k]) => k === current)) || first;
  const title = group?.items.find(([k]) => k === current)?.[1] || 'KRA Management';

  const team = rows.filter((r) => r.rel.team);
  // a department head sees their department; the management role (when HR allows) sees the organisation
  const dept = roles.management ? rows.filter((r) => !r.rel.own) : rows.filter((r) => r.rel.department);
  const open = (id) => go({ id, emp: '', tab: '' });
  const allocate = (r) => go({ emp: r.user_id, id: '' });
  const canAllocate = cycle?.status === 'active';
  const categories = cycle?.config?.categories || [];

  const myDetail = (tab) => (mine ? <Detail key={`${mine}${tab}`} assignmentId={mine} tab={tab} people={data.people} userId={data.me.id} onChanged={load} />
    : <Empty>{myRow ? 'Your reporting manager has not submitted your KRAs yet.' : 'There is no KRA record for you in this cycle.'}{myRow && !myRow.manager_id ? ' No reporting manager is recorded for you — please contact HR.' : ''}</Empty>);

  const content = () => {
    if (openId) return <Detail assignmentId={openId} tab={params.get('tab') || ''} people={data.people} userId={data.me.id} onChanged={load} />;
    if (allocating) return <Editor cycleId={cycle.id} userId={allocating} onCancel={() => go({ emp: '' })} onDone={async () => { go({ emp: '' }); await load(); }} />;
    if (current === 'cycles') return <Cycles cycles={data.cycles} onChanged={load} />;
    if (current === 'ratings') return <Settings />;
    if (current === 'templates') return <Templates canEdit />;
    if (current === 'team_templates') return <Templates canEdit={false} />;
    if (current === 'history') return (
      <div className="space-y-3">
        <DataTable search={['name', 'assessment_year']} rows={history} empty="No performance history yet." onRow={(h) => open(h.id)} columns={[{ key: 'name', label: 'Cycle' }, { key: 'assessment_year', label: 'Year' }, { key: 'status', label: 'Status', render: (h) => <Stage stage={h.status} /> }, { key: 'final_score', label: 'Final score', render: (h) => h.final_score ?? '—' }, { key: 'category', label: 'Category' }, { key: 'finalized_at', label: 'Published', render: (h) => fmt(h.finalized_at) }]} />
        <p className="text-xs text-muted-foreground">Each assessment year is kept separately. Select a row to read it.</p>
      </div>
    );
    if (!cycle) return <Empty>No assessment cycle is open yet.{roles.hr ? ' Create one under Assessment Cycle Configuration.' : ' HR will open it.'}</Empty>;
    if (current === 'audit') return <AuditLog cycleId={cycle.id} />;
    if (current === 'reports') return <Reports cycleId={cycle.id} rows={rows} leader />;
    if (current === 'team_reports') return <Reports cycleId={cycle.id} rows={team} leader />;
    if (current === 'analytics') return <><Overview kind="department" rows={dept} categories={categories} onOpen={open} /><div className="mt-4"><Reports cycleId={cycle.id} rows={dept} leader /></div></>;
    if (current === 'pips') return <Pips plans={pips} userId={data.me.id} isHr={roles.hr} onOpen={(id) => go({ id, tab: 'pip' })} onChanged={() => kra('kr_pips').then((d) => setPips(d.pips))} />;
    if (current === 'my') return (
      <div className="space-y-3">
        {myRow && mine && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2" data-testid="my-kra-tiles">
            <Tile label="KRAs assigned" value={myRow.kra_count} />
            <Tile label="Overall completion" value={`${Math.round(myRow.progress)}%`} />
            <Tile label="Upcoming deadline" value={<span className="text-base">{fmt(myRow.next_due)}</span>} />
            <Tile label="Pending progress updates" value={myRow.overdue_updates} tone={myRow.overdue_updates ? 'text-red-600' : ''} onClick={() => go({ s: 'update' })} />
            <Tile label="Last review" value={<span className="text-base">{fmt(myRow.last_review)}</span>} onClick={() => go({ s: 'feedback' })} />
            <Tile label="Current status" value={<span className="block text-sm leading-snug">{myRow.health ? <Health value={myRow.health} /> : myRow.stage_label}</span>} />
          </div>
        )}
        {myDetail('kras')}
      </div>
    );
    if (current === 'update') return myDetail('progress');
    if (current === 'self') return myDetail('self');
    if (current === 'feedback') return myDetail('reviews');
    const table = (list, preset, columns, extra = {}) => <Filtered rows={list} preset={preset} columns={columns} onOpen={(id) => go({ id, tab: extra.tab || '' })} onAllocate={extra.allocate && canAllocate ? allocate : undefined} filters={extra.filters !== false} empty={extra.empty} />;
    if (current === 'team') return table(team, 'all', 'allocation', { allocate: true, filters: false, empty: 'Nobody reports to you.' });
    if (current === 'allocate') return table(team, 'to_allocate', 'allocation', { allocate: true, filters: false, empty: 'Every team member has KRAs.' });
    if (current === 'acks') return table(team, 'pending_ack', 'allocation', { filters: false, empty: 'No acknowledgements are pending.' });
    if (current === 'tracking') return table(team, 'progress', 'progress', { tab: 'progress', filters: false });
    if (current === 'reviews') return table(team, 'reviews', 'reviews', { tab: 'reviews', filters: false, empty: 'No periodic review or update is waiting.' });
    if (current === 'assess') return table(team, 'assessments', 'assessments', { tab: 'assessment', filters: false, empty: 'No assessment is pending.' });
    if (current === 'overview') return <Overview kind="team" rows={team} categories={categories} onOpen={open} onAllocate={canAllocate ? allocate : undefined} />;
    if (current === 'dept') return table(dept, 'all', 'allocation', {});
    if (current === 'compliance') return <Overview kind="department" rows={dept} categories={categories} onOpen={open} />;
    if (current === 'dept_perf') return table(dept, 'all', 'assessments', { tab: 'assessment' });
    if (current === 'dept_pending') return table(dept, 'reviews', 'reviews', { tab: 'reviews', empty: 'No review is pending in the department.' });
    if (current === 'hr') return <Overview kind="org" rows={rows} categories={categories} onOpen={open} onAllocate={canAllocate ? allocate : undefined} />;
    if (current === 'all') return table(rows, 'all', 'allocation', { allocate: true });
    if (current === 'approvals') return <div className="space-y-4"><div><p className="font-semibold text-sm mb-2">Waiting for approval or a response</p>{table(rows, 'approvals', 'allocation', { tab: 'history', filters: false, empty: 'Nothing is waiting.' })}</div><div><p className="font-semibold text-sm mb-2">Pending acknowledgements</p>{table(rows, 'pending_ack', 'allocation', { filters: false })}</div></div>;
    if (current === 'assessments') return table(rows, 'assessments', 'assessments', { tab: 'assessment' });
    if (current === 'moderation') return table(rows, 'moderation', 'assessments', { tab: 'assessment', empty: 'No assessment is waiting for moderation.' });
    return null;
  };

  return (
    <div className="p-3 md:p-6 max-w-7xl mx-auto space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-foreground"><span>KRA Management</span><ChevronRight className="w-3 h-3" /><button type="button" className="hover:underline" onClick={() => go({ id: '', emp: '' })}>{title}</button>{(openId || allocating) && <><ChevronRight className="w-3 h-3" /><span>{rows.find((r) => (openId ? r.assignment_id === openId : r.user_id === allocating))?.name || 'Record'}</span></>}</nav>
          <h1 className="text-2xl font-bold flex items-center gap-2"><Target className="w-6 h-6 text-primary" />{title}</h1>
        </div>
        <div className="flex items-end gap-2">
          {data.cycles.length > 0 && <Field label="Assessment year / cycle"><select className={inputCls} value={cycle?.id || ''} onChange={(e) => { setCycleId(e.target.value); go({ id: '', emp: '' }); }}>{data.cycles.map((c) => <option key={c.id} value={c.id}>{c.assessment_year} — {c.name}{c.status === 'active' ? '' : ` (${c.status})`}</option>)}</select></Field>}
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></Button>
        </div>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[230px_minmax(0,1fr)] gap-4 items-start">
        <Card>
          <CardContent className="p-2">
            <label className="lg:hidden block"><span className="sr-only">Section</span>
              <select className={inputCls} value={current} onChange={(e) => go({ s: e.target.value, id: '', emp: '' })}>{groups.map((g) => <optgroup key={g.key} label={g.label}>{g.items.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>)}</select>
            </label>
            <nav aria-label="KRA sections" className="hidden lg:block space-y-3">
              {groups.map((g) => (
                <div key={g.key}><p className="px-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</p>
                  {g.items.map(([k, l]) => <button key={k} type="button" data-section={k} onClick={() => go({ s: k, id: '', emp: '' })} aria-current={k === current ? 'page' : undefined} className={`block w-full text-left rounded-md px-2 py-1.5 text-sm ${k === current ? 'bg-primary/10 text-primary font-medium' : 'hover:bg-muted'}`}>{l}</button>)}
                </div>
              ))}
            </nav>
          </CardContent>
        </Card>
        <main className="min-w-0">
          {(openId || allocating) && <Button variant="ghost" size="sm" className="mb-2" onClick={() => go({ id: '', emp: '', tab: '' })}>← Back</Button>}
          {cycle && cycle.status !== 'active' && !['history', 'cycles', 'ratings', 'templates', 'audit'].includes(current) && <p className="mb-3 rounded-lg border bg-muted/50 p-2.5 text-sm">This cycle is {cycle.status}; records are read only.</p>}
          {!groups.length ? <Empty>You have no KRA access.</Empty> : content()}
        </main>
      </div>
    </div>
  );
}
