// Dashboards and monitoring tables for managers, department heads and HR. Every figure comes from the same per-employee
// rows, and every figure opens the people behind it.
import React, { useState, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tile, DataTable, Stage, Health, Bar, Field, fmt, inputCls } from './shared';

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const STARTED = ['active', 'self_open', 'manager_pending', 'moderation', 'completed'];
export const PRESETS = {
  all: () => true,
  to_allocate: (r) => ['not_allocated', 'draft', 'returned'].includes(r.stage) && r.employee_status === 'active',
  pending_ack: (r) => r.stage === 'pending_ack' || r.flags.includes('Revision not acknowledged'),
  approvals: (r) => r.stage === 'pending_approval' || r.flags.includes('Revision awaiting HR') || r.flags.includes('Concern raised'),
  overdue: (r) => r.overdue_updates > 0,
  progress: (r) => STARTED.includes(r.stage),
  reviews: (r) => r.reviews_due > r.reviews_done || r.unreviewed_updates > 0,
  assessments: (r) => ['self_open', 'manager_pending', 'moderation'].includes(r.stage),
  manager_pending: (r) => r.stage === 'manager_pending',
  moderation: (r) => r.stage === 'moderation',
  completed: (r) => r.stage === 'completed',
  attention: (r) => ['at_risk', 'overdue', 'needs_attention'].includes(r.health),
};

export function stats(rows) {
  const active = rows.filter((r) => r.employee_status === 'active');
  const assigned = active.filter((r) => r.kra_count > 0 && !['draft', 'returned'].includes(r.stage));
  const sum = (k) => active.reduce((a, r) => a + r[k], 0);
  return {
    total: active.length, assigned: assigned.length, to_allocate: active.filter(PRESETS.to_allocate).length, pending_ack: active.filter(PRESETS.pending_ack).length, active: active.filter((r) => STARTED.includes(r.stage)).length,
    overdue: active.filter(PRESETS.overdue).length, upcoming: active.filter(PRESETS.assessments).length, allocation: pct(assigned.length, active.length),
    monthly: pct(sum('monthly_done'), sum('monthly_due')), quarterly: pct(sum('quarterly_done'), sum('quarterly_due')),
    self_pending: active.filter((r) => r.stage === 'self_open').length, manager_pending: active.filter((r) => r.stage === 'manager_pending').length, moderation: active.filter((r) => r.stage === 'moderation').length,
    annual: pct(active.filter((r) => r.stage === 'completed').length, active.length), no_manager: active.filter((r) => !r.manager_id).length, late: active.filter((r) => r.flags.includes('Allocation overdue')).length,
  };
}

const FILTERS = [['department', 'Department'], ['location', 'Location'], ['designation', 'Designation'], ['manager_name', 'Reporting manager'], ['employee_status', 'Employee status'], ['stage_label', 'KRA status'], ['category', 'Performance rating']];
export function useFilters(rows) {
  const [f, setF] = useState({});
  const shown = useMemo(() => rows.filter((r) => Object.entries(f).every(([k, v]) => !v || r[k] === v)), [rows, f]);
  const options = (k) => [...new Set(rows.map((r) => r[k]).filter(Boolean))].sort();
  const bar = (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2" data-testid="kra-filters">
      {FILTERS.map(([k, label]) => <Field key={k} label={label}><select className={inputCls} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">All</option>{options(k).map((o) => <option key={o} value={o}>{o}</option>)}</select></Field>)}
    </div>
  );
  return { shown, bar, filters: f, setF };
}

const person = { key: 'name', label: 'Employee', render: (r) => <><span className="font-medium">{r.name}</span><span className="block text-xs text-muted-foreground">{[r.code, r.designation, r.department].filter(Boolean).join(' · ')}</span></> };
const status = { key: 'stage_label', label: 'Status', render: (r) => <><Stage stage={r.stage} label={r.stage_label} />{r.flags.length > 0 && <span className="block text-xs text-red-600 mt-1">{r.flags.join(', ')}</span>}</> };
const COLS = {
  allocation: [person, { key: 'manager_name', label: 'Manager', render: (r) => r.manager_name || <span className="text-red-600">Not set</span> }, status, { key: 'kra_count', label: 'KRAs' }, { key: 'weight', label: 'Weightage', render: (r) => (r.kra_count ? `${r.weight}%` : '—') }],
  progress: [person, status, { key: 'progress', label: 'Progress', render: (r) => (r.kra_count ? <div className="min-w-[130px]"><Bar value={r.progress} /></div> : '—') }, { key: 'health', label: 'Health', render: (r) => <Health value={r.health} /> }, { key: 'monthly_done', label: 'Monthly updates', render: (r) => `${r.monthly_done}/${r.monthly_due}` }, { key: 'overdue_updates', label: 'Overdue' }, { key: 'unreviewed_updates', label: 'To review' }, { key: 'next_due', label: 'Next deadline', render: (r) => fmt(r.next_due) }],
  reviews: [person, status, { key: 'quarterly_done', label: 'Quarterly', render: (r) => `${r.quarterly_done}/${r.quarterly_due}` }, { key: 'reviews_done', label: 'All periodic', render: (r) => `${r.reviews_done}/${r.reviews_due}` }, { key: 'unreviewed_updates', label: 'Updates to review' }, { key: 'last_review', label: 'Last review', render: (r) => fmt(r.last_review) }],
  assessments: [person, status, { key: 'self_status', label: 'Self-assessment' }, { key: 'manager_status', label: 'Manager' }, { key: 'assessor_name', label: 'Assessor' }, { key: 'provisional_score', label: 'Provisional', render: (r) => r.provisional_score ?? '—' }, { key: 'final_score', label: 'Final', render: (r) => r.final_score ?? '—' }, { key: 'category', label: 'Category' }],
};

export function People({ rows, columns = 'allocation', onOpen, onAllocate, empty }) {
  const [first, ...rest] = COLS[columns];
  // the action sits next to the name so it is reachable without scrolling the table sideways
  const cols = [first, ...(onAllocate ? [{ key: 'action', label: 'Action', render: (r) => (PRESETS.to_allocate(r) && !r.rel.own ? <Button size="sm" onClick={(e) => { e.stopPropagation(); onAllocate(r); }}>{r.stage === 'not_allocated' ? 'Create KRAs' : 'Edit KRAs'}</Button> : null) }] : []), ...rest];
  return <DataTable columns={cols} rows={rows} search={['name', 'code', 'department', 'manager_name']} empty={empty} onRow={(r) => (r.assignment_id ? onOpen(r.assignment_id) : onAllocate && !r.rel.own ? onAllocate(r) : null)} />;
}

function Distribution({ rows, categories }) {
  const labels = [...categories].sort((a, b) => b.min - a.min).map((c) => c.label);
  const depts = [...new Set(rows.map((r) => r.department || '—'))].sort();
  const scored = rows.filter((r) => r.category);
  return (
    <Card><CardHeader className="pb-2"><CardTitle className="text-base">Department-wise performance distribution</CardTitle></CardHeader><CardContent>
      {!scored.length ? <p className="text-sm text-muted-foreground">No final results yet.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-muted-foreground"><th className="py-1">Department</th>{labels.map((l) => <th key={l} className="px-2">{l}</th>)}<th>Average</th></tr></thead>
          <tbody>{depts.map((d) => { const list = scored.filter((r) => (r.department || '—') === d); return list.length ? <tr key={d} className="border-t"><td className="py-1">{d}</td>{labels.map((l) => <td key={l} className="px-2">{list.filter((r) => r.category === l).length}</td>)}<td className="font-semibold">{(list.reduce((a, r) => a + r.final_score, 0) / list.length).toFixed(2)}</td></tr> : null; })}</tbody></table></div>
      )}
    </CardContent></Card>
  );
}

function GroupTable({ rows, by, label, onPick }) {
  const groups = Object.entries(rows.reduce((m, r) => ((m[r[by] || '—'] ||= []).push(r), m), {})).map(([name, list]) => ({ id: name, name, ...stats(list) }));
  return (
    <Card><CardHeader className="pb-2"><CardTitle className="text-base">{label} — select a row to see the people</CardTitle></CardHeader><CardContent>
      <DataTable search={['name']} pageSize={15} rows={groups} onRow={(g) => onPick(g.name)} columns={[
        { key: 'name', label: label.split(' ')[0] }, { key: 'total', label: 'Employees' }, { key: 'assigned', label: 'Allocated' }, { key: 'allocation', label: 'Allocation %', render: (g) => `${g.allocation}%` }, { key: 'to_allocate', label: 'Pending creation' }, { key: 'pending_ack', label: 'Pending ack.' },
        { key: 'monthly', label: 'Monthly %', render: (g) => `${g.monthly}%` }, { key: 'quarterly', label: 'Quarterly %', render: (g) => `${g.quarterly}%` }, { key: 'manager_pending', label: 'Assessments pending' }, { key: 'annual', label: 'Completed %', render: (g) => `${g.annual}%` },
      ]} />
    </CardContent></Card>
  );
}

/** kind: 'team' | 'department' | 'org' */
export function Overview({ rows, kind, categories, onOpen, onAllocate }) {
  const { shown, bar, setF, filters } = useFilters(rows);
  const [preset, setPreset] = useState(null);
  const s = stats(shown);
  const t = (label, value, key, tone) => <Tile label={label} value={value} tone={tone} onClick={key ? () => setPreset(key) : undefined} />;
  const scored = shown.filter((r) => r.final_score !== null);
  return (
    <div className="space-y-4">
      {kind !== 'team' && bar}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2" data-testid="kra-tiles">
        {t(kind === 'team' ? 'Team members' : 'Active employees', s.total, 'all')}
        {t('With KRAs assigned', s.assigned, 'all', 'text-emerald-600')}
        {t('KRAs pending creation', s.to_allocate, 'to_allocate', s.to_allocate ? 'text-red-600' : '')}
        {t('Pending acknowledgement', s.pending_ack, 'pending_ack', s.pending_ack ? 'text-amber-600' : '')}
        {t('Active KRAs', s.active, 'progress')}
        {t('Overdue updates', s.overdue, 'overdue', s.overdue ? 'text-red-600' : '')}
        {t('Allocation completion', `${s.allocation}%`)}
        {t('Monthly update compliance', `${s.monthly}%`)}
        {t('Quarterly review completion', `${s.quarterly}%`)}
        {t('Pending self-assessments', s.self_pending, 'assessments')}
        {t('Pending manager assessments', s.manager_pending, 'manager_pending')}
        {t('Annual assessment completion', `${s.annual}%`, 'completed')}
        {kind === 'org' && t('Pending moderation', s.moderation, 'moderation')}
        {kind === 'org' && t('Without reporting manager', s.no_manager, null, s.no_manager ? 'text-red-600' : '')}
        {kind === 'org' && t('Allocation overdue', s.late, 'to_allocate', s.late ? 'text-red-600' : '')}
        {t('Needing attention', shown.filter(PRESETS.attention).length, 'attention')}
      </div>
      {preset && (
        <div className="space-y-2" data-testid="kra-drill">
          <div className="flex items-center justify-between"><p className="font-semibold text-sm">{preset.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</p><Button variant="ghost" size="sm" onClick={() => setPreset(null)}>Close list</Button></div>
          <People rows={shown.filter(PRESETS[preset])} columns={['progress', 'overdue', 'attention'].includes(preset) ? 'progress' : ['assessments', 'manager_pending', 'moderation', 'completed'].includes(preset) ? 'assessments' : 'allocation'} onOpen={onOpen} onAllocate={onAllocate} />
        </div>
      )}
      {kind === 'org' && <GroupTable rows={shown} by="department" label="Department summary" onPick={(d) => { setF({ ...filters, department: d === '—' ? '' : d }); setPreset('all'); }} />}
      {kind !== 'team' && <GroupTable rows={shown} by="manager_name" label="Manager compliance" onPick={(d) => { setF({ ...filters, manager_name: d === '—' ? '' : d }); setPreset('all'); }} />}
      {kind !== 'team' && <Distribution rows={shown} categories={categories} />}
      {scored.length > 0 && (
        <div className="grid md:grid-cols-2 gap-4">
          {[['Highest final scores', [...scored].sort((a, b) => b.final_score - a.final_score).slice(0, 5)], ['Lowest final scores', [...scored].sort((a, b) => a.final_score - b.final_score).slice(0, 5)]].map(([title, list]) => (
            <Card key={title}><CardHeader className="pb-2"><CardTitle className="text-base">{title}</CardTitle></CardHeader><CardContent><ul className="divide-y text-sm">{list.map((r) => <li key={r.user_id}><button type="button" className="w-full flex justify-between py-1.5 text-left" onClick={() => onOpen(r.assignment_id)}><span>{r.name} <span className="text-muted-foreground">{r.department}</span></span><strong>{r.final_score} · {r.category}</strong></button></li>)}</ul></CardContent></Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function Filtered({ rows, preset, columns, onOpen, onAllocate, filters = true, empty }) {
  const { shown, bar } = useFilters(rows.filter(PRESETS[preset]));
  return <div className="space-y-3">{filters && <Card><CardContent className="p-3">{bar}</CardContent></Card>}<People rows={shown} columns={columns} onOpen={onOpen} onAllocate={onAllocate} empty={empty} /></div>;
}
