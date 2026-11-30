// HR configuration: assessment cycles and their calendar, rating scale and rules, templates, audit log and reports.
import React, { useEffect, useState, useCallback } from 'react';
import { toast } from 'sonner';
import { Loader2, Plus, Trash2, Download, Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { kra, Field, Errors, Empty, Ask, DataTable, Stage, download, fmt, words, inputCls } from './shared';
import { ItemsEditor, weightTotal } from './Editor';

const Check = ({ label, value, onChange }) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
const Input = ({ label, value, onChange, type = 'text', hint }) => <Field label={label} hint={hint}><input type={type} className={inputCls} value={value ?? ''} onChange={(e) => onChange(type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} /></Field>;
const csv = (v) => (v || []).join(', ');
const list = (s) => String(s).split(',').map((x) => x.trim()).filter(Boolean);

/** Everything configurable: used for a cycle, and for the defaults new cycles start with. */
function ConfigFields({ c, set, cycle }) {
  const patch = (k, v) => set({ ...c, [k]: v });
  const rows = (key, i, field, v) => patch(key, c[key].map((x, n) => (n === i ? { ...x, [field]: v } : x)));
  const comp = c.competency;
  return (
    <div className="space-y-4">
      {cycle && (
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">Deadlines</CardTitle></CardHeader><CardContent className="grid sm:grid-cols-3 gap-3">
          <Input type="date" label="KRA submission deadline" value={c.allocation_due} onChange={(v) => patch('allocation_due', v)} />
          <Input type="date" label="Self-assessment opens" value={c.self_open} onChange={(v) => patch('self_open', v)} />
          <Input type="date" label="Self-assessment deadline" value={c.self_due} onChange={(v) => patch('self_due', v)} />
          <Input type="date" label="Manager assessment deadline" value={c.manager_due} onChange={(v) => patch('manager_due', v)} />
          <Input type="date" label="Moderation deadline" value={c.moderation_due} onChange={(v) => patch('moderation_due', v)} />
        </CardContent></Card>
      )}
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Review frequencies</CardTitle></CardHeader><CardContent className="space-y-3">
        <div className="flex flex-wrap gap-4">{[['monthly', 'Monthly updates'], ['quarterly', 'Quarterly reviews'], ['half_yearly', 'Half-yearly'], ['annual', 'Annual assessment']].map(([k, l]) => <Check key={k} label={l} value={c.frequencies[k]} onChange={(v) => patch('frequencies', { ...c.frequencies, [k]: v })} />)}</div>
        <div className="grid sm:grid-cols-4 gap-3">
          <Input type="number" label="Monthly update due (days after month end)" value={c.monthly_due_days} onChange={(v) => patch('monthly_due_days', v)} />
          <Input type="number" label="Quarterly review due (days after)" value={c.quarterly_due_days} onChange={(v) => patch('quarterly_due_days', v)} />
          <Input type="number" label="Half-yearly due (days after)" value={c.half_yearly_due_days} onChange={(v) => patch('half_yearly_due_days', v)} />
          <Input type="number" label="Days allowed to acknowledge" value={c.ack_days} onChange={(v) => patch('ack_days', v)} />
        </div>
      </CardContent></Card>
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Approvals, acknowledgement, closure and visibility</CardTitle></CardHeader><CardContent className="grid sm:grid-cols-2 gap-2">
        <Check label="HR approves KRAs before the employee sees them" value={c.approval_required} onChange={(v) => patch('approval_required', v)} />
        <Check label="HR approves revisions" value={c.revision_approval} onChange={(v) => patch('revision_approval', v)} />
        <Check label="Acknowledgement required before progress tracking" value={c.require_ack} onChange={(v) => patch('require_ack', v)} />
        <Check label="HR moderates before results are published" value={c.moderation} onChange={(v) => patch('moderation', v)} />
        <Check label="Allow late monthly updates" value={c.allow_late_updates} onChange={(v) => patch('allow_late_updates', v)} />
        <Check label="Allow a duplicate KRA when the manager says so" value={c.allow_duplicate} onChange={(v) => patch('allow_duplicate', v)} />
        <Check label="Department heads may moderate their department" value={c.hod_moderation} onChange={(v) => patch('hod_moderation', v)} />
        <Check label="Department heads see confidential manager notes" value={c.hod_see_confidential} onChange={(v) => patch('hod_see_confidential', v)} />
        <Check label="Management role can view the organisation" value={c.management_view} onChange={(v) => patch('management_view', v)} />
      </CardContent></Card>
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Reminders and escalation</CardTitle></CardHeader><CardContent className="grid sm:grid-cols-2 gap-3">
        <Field label="Remind this many days before a deadline" hint="Comma separated; 0 means on the day."><input className={inputCls} defaultValue={csv(c.reminders)} onChange={(e) => patch('reminders', list(e.target.value).map(Number))} /></Field>
        <Input type="number" label="Escalate this many days after the deadline" value={c.escalate_after} onChange={(v) => patch('escalate_after', v)} hint="Goes to the next reporting level and HR." />
      </CardContent></Card>
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Rating scale and performance categories</CardTitle></CardHeader><CardContent className="grid md:grid-cols-2 gap-4">
        {[['scale', 'value', 'Rating'], ['categories', 'min', 'From score']].map(([key, field, label]) => (
          <div key={key} className="space-y-2">
            {c[key].map((x, i) => (
              <div key={i} className="flex gap-2">
                <input aria-label={`${label} ${i + 1}`} type="number" step="0.01" className={`${inputCls} w-24`} value={x[field]} onChange={(e) => rows(key, i, field, Number(e.target.value))} />
                <input aria-label={`Label ${i + 1}`} className={inputCls} value={x.label} onChange={(e) => rows(key, i, 'label', e.target.value)} />
                <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => patch(key, c[key].filter((_, n) => n !== i))}><Trash2 className="w-4 h-4" /></Button>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => patch(key, [...c[key], { [field]: key === 'scale' ? c[key].length + 1 : 0, label: '' }])}><Plus className="w-4 h-4 mr-1" />Add {key === 'scale' ? 'rating level' : 'category'}</Button>
          </div>
        ))}
        <p className="md:col-span-2 text-xs text-muted-foreground">Score = sum of (KRA rating × weightage) ÷ 100. Achievement percentage is kept separately and never sets a rating by itself.</p>
        <div className="grid grid-cols-3 gap-3 md:col-span-2">
          <Input type="number" label="Decimals in scores" value={c.decimals} onChange={(v) => patch('decimals', v)} />
          <Input type="number" label="“Needs attention” when behind by more than %" value={c.attention_gap} onChange={(v) => patch('attention_gap', v)} />
          <Input type="number" label="“At risk” when behind by more than %" value={c.risk_gap} onChange={(v) => patch('risk_gap', v)} />
        </div>
      </CardContent></Card>
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Competency assessment (optional)</CardTitle></CardHeader><CardContent className="space-y-3">
        <Check label="Assess competencies" value={comp.enabled} onChange={(v) => patch('competency', { ...comp, enabled: v })} />
        {comp.enabled && (
          <>
            <div className="max-w-xs"><Input type="number" label="Share of the final score % (0 keeps them separate)" value={comp.weight} onChange={(v) => patch('competency', { ...comp, weight: v })} /></div>
            <p className="text-xs text-muted-foreground">Leave a box empty to apply a competency to everyone; otherwise list departments, designations or grades, separated by commas.</p>
            {comp.items.map((x, i) => (
              <div key={x.id} className="grid grid-cols-2 sm:grid-cols-[2fr_2fr_2fr_1fr_auto] gap-2">
                <input aria-label="Competency" className={inputCls} value={x.name} onChange={(e) => patch('competency', { ...comp, items: comp.items.map((y, n) => (n === i ? { ...y, name: e.target.value } : y)) })} />
                {[['departments', 'Departments'], ['designations', 'Designations'], ['grades', 'Grades']].map(([k, l]) => <input key={k} aria-label={l} placeholder={l} className={inputCls} defaultValue={csv(x[k])} onBlur={(e) => patch('competency', { ...comp, items: comp.items.map((y, n) => (n === i ? { ...y, [k]: list(e.target.value) } : y)) })} />)}
                <Button size="icon" variant="ghost" aria-label="Remove competency" onClick={() => patch('competency', { ...comp, items: comp.items.filter((_, n) => n !== i) })}><Trash2 className="w-4 h-4" /></Button>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => patch('competency', { ...comp, items: [...comp.items, { id: `c${Date.now()}`, name: '', departments: [], designations: [], grades: [] }] })}><Plus className="w-4 h-4 mr-1" />Add competency</Button>
          </>
        )}
      </CardContent></Card>
    </div>
  );
}

export function Cycles({ cycles, onChanged }) {
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState([]);
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [rebuild, setRebuild] = useState(false);
  const open = async (id) => {
    try {
      if (id) { const d = await kra('kr_overview', { cycle_id: id }); const c = d.cycle; setForm({ cycle_id: c.id, name: c.name, assessment_year: c.assessment_year, start_date: c.start_date, end_date: c.end_date, status: c.status, config: c.config }); }
      else { const s = await kra('kr_settings_get'); setForm({ name: '', assessment_year: '', start_date: '', end_date: '', status: 'draft', config: { ...s.settings, periods: [] } }); }
      setErrors([]); setRebuild(false);
    } catch (e) { toast.error(e.message); }
  };
  const save = async () => {
    setBusy(true); setErrors([]);
    try { await kra('kr_cycle_save', { ...form, rebuild_periods: rebuild }); toast.success('Cycle saved'); setForm(null); await onChanged(); }
    catch (e) { setErrors(e.data?.errors || [e.message]); toast.error(e.message); }
    setBusy(false);
  };
  const move = async (c, status, reason = '', force = false) => {
    try { await kra('kr_cycle_status', { cycle_id: c.id, status, reason, force }); toast.success('Cycle updated'); await onChanged(); return true; }
    catch (e) {
      if (e.data?.needs_exception) setAsk({ title: 'Close with an exception', note: `${e.message} ${e.data.names.join('; ')}`, label: 'Reason for the exception', run: (v) => move(c, 'closed', v, true) });
      else toast.error(e.message);
      return !!e.data?.needs_exception;
    }
  };
  if (form) {
    const p = form.config.periods || [];
    const setPeriod = (i, k, v) => setForm({ ...form, config: { ...form.config, periods: p.map((x, n) => (n === i ? { ...x, [k]: v } : x)) } });
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => setForm(null)}>← All cycles</Button>
        <Card><CardContent className="p-4 grid sm:grid-cols-4 gap-3">
          <Input label="Cycle name *" value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
          <Input label="Assessment year *" value={form.assessment_year} onChange={(v) => setForm({ ...form, assessment_year: v })} />
          <Input type="date" label="Starts *" value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} />
          <Input type="date" label="Ends *" value={form.end_date} onChange={(v) => setForm({ ...form, end_date: v })} />
        </CardContent></Card>
        <ConfigFields cycle c={form.config} set={(config) => setForm({ ...form, config })} />
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">Assessment calendar</CardTitle></CardHeader><CardContent className="space-y-2">
          <Check label="Rebuild the calendar from the dates and frequencies when saving" value={rebuild || !p.length} onChange={setRebuild} />
          {p.map((x, i) => (
            <div key={x.key} className="grid grid-cols-2 sm:grid-cols-[2fr_1fr_1fr_1fr] gap-2 text-sm items-center">
              <input aria-label="Period name" className={inputCls} value={x.label} onChange={(e) => setPeriod(i, 'label', e.target.value)} />
              {['from', 'to', 'due'].map((k) => <input key={k} aria-label={`${x.label} ${k}`} type="date" className={inputCls} value={x[k]} onChange={(e) => setPeriod(i, k, e.target.value)} />)}
            </div>
          ))}
        </CardContent></Card>
        <Errors list={errors} />
        <div className="flex justify-end"><Button onClick={save} disabled={busy}>{busy && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}Save cycle</Button></div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2"><Button onClick={() => open()}><Plus className="w-4 h-4 mr-1.5" />New assessment cycle</Button>
        <Button variant="outline" onClick={async () => { try { const r = await kra('kr_send_reminders'); toast.success(`${r.sent} reminder(s) sent`); } catch (e) { toast.error(e.message); } }}><Bell className="w-4 h-4 mr-1.5" />Send due reminders now</Button></div>
      {!cycles.length && <Empty>No assessment cycle yet. Create one, then activate it so managers can allocate KRAs.</Empty>}
      {cycles.map((c) => (
        <Card key={c.id}><CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-semibold">{c.name}</p><p className="text-sm text-muted-foreground">{c.assessment_year} · {fmt(c.start_date)} – {fmt(c.end_date)}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <Stage stage={c.status === 'active' ? 'active' : c.status === 'draft' ? 'draft' : 'completed'} label={words(c.status)} />
            {['draft', 'active'].includes(c.status) && <Button size="sm" variant="outline" onClick={() => open(c.id)}>Configure</Button>}
            {c.status === 'draft' && <Button size="sm" onClick={() => move(c, 'active')}>Activate</Button>}
            {c.status === 'active' && <Button size="sm" variant="outline" onClick={() => { if (window.confirm('Close this cycle? Records become read only.')) move(c, 'closed'); }}>Close cycle</Button>}
            {c.status === 'closed' && <><Button size="sm" variant="outline" onClick={() => setAsk({ title: 'Reopen the cycle', label: 'Reason', run: (v) => move(c, 'active', v) })}>Reopen</Button><Button size="sm" variant="outline" onClick={() => move(c, 'archived')}>Archive</Button></>}
          </div>
        </CardContent></Card>
      ))}
      <Ask open={ask} onClose={() => setAsk(null)} />
    </div>
  );
}

export function Settings() {
  const [c, setC] = useState(null);
  const [errors, setErrors] = useState([]);
  useEffect(() => { kra('kr_settings_get').then((d) => setC(d.settings)).catch((e) => toast.error(e.message)); }, []);
  if (!c) return <Loader2 className="w-5 h-5 animate-spin" />;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">These are the defaults a new cycle starts with. A cycle keeps its own copy, edited under Assessment Cycle Configuration.</p>
      <ConfigFields c={c} set={setC} />
      <Errors list={errors} />
      <div className="flex justify-end"><Button onClick={async () => { setErrors([]); try { await kra('kr_settings_save', { settings: c }); toast.success('Settings saved'); } catch (e) { setErrors(e.data?.errors || [e.message]); toast.error(e.message); } }}>Save defaults</Button></div>
    </div>
  );
}

export function Templates({ canEdit }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState([]);
  const load = useCallback(() => kra('kr_templates').then(setData).catch((e) => toast.error(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!data) return <Loader2 className="w-5 h-5 animate-spin" />;
  if (form) {
    return (
      <div className="space-y-3">
        <Button variant="ghost" size="sm" onClick={() => setForm(null)}>← All templates</Button>
        <div className="grid sm:grid-cols-3 gap-3">
          <Input label="Template name *" value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
          <Field label="Department *"><input className={inputCls} list="kra-departments" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /><datalist id="kra-departments">{data.departments.map((d) => <option key={d} value={d} />)}</datalist></Field>
          <div className="flex items-end pb-2"><Check label="Available to managers" value={form.active} onChange={(v) => setForm({ ...form, active: v })} /></div>
        </div>
        <ItemsEditor templateMode items={form.items} setItems={(items) => setForm({ ...form, items })} />
        {weightTotal(form.items) !== 100 && <p className="text-xs text-muted-foreground">A template may be incomplete; weightages are checked when KRAs are submitted for an employee.</p>}
        <Errors list={errors} />
        <div className="flex justify-end"><Button onClick={async () => { setErrors([]); try { await kra('kr_template_save', { template_id: form.id, ...form }); toast.success('Template saved'); setForm(null); load(); } catch (e) { setErrors([e.message]); } }}>Save template</Button></div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {canEdit && <Button onClick={() => setForm({ name: '', department: '', active: true, items: [] })}><Plus className="w-4 h-4 mr-1.5" />New template</Button>}
      <p className="text-sm text-muted-foreground">Templates are starting points. A manager copies one into an employee&apos;s KRAs and tailors it; nobody receives identical KRAs automatically.</p>
      {!data.templates.length && <Empty>No templates yet. Departments to cover: {data.departments.join(', ')}.</Empty>}
      <div className="grid md:grid-cols-2 gap-3">
        {data.templates.map((t) => (
          <Card key={t.id}><CardContent className="p-4 space-y-2 text-sm">
            <div className="flex justify-between gap-2"><div><p className="font-semibold">{t.name}</p><p className="text-xs text-muted-foreground">{t.department}{t.active ? '' : ' · hidden from managers'}</p></div>
              {canEdit && <div className="flex gap-1"><Button size="sm" variant="outline" onClick={() => setForm({ ...t, items: t.items })}>Edit</Button><Button size="icon" variant="ghost" aria-label="Delete template" onClick={async () => { if (!window.confirm('Delete this template? KRAs already created from it are not affected.')) return; await kra('kr_template_delete', { template_id: t.id }); load(); }}><Trash2 className="w-4 h-4" /></Button></div>}</div>
            <ul className="list-disc pl-5">{t.items.map((i, n) => <li key={n}>{i.title}{i.weightage ? ` · ${i.weightage}%` : ''}</li>)}</ul>
          </CardContent></Card>
        ))}
      </div>
    </div>
  );
}

export function AuditLog({ cycleId }) {
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  useEffect(() => { const t = setTimeout(() => kra('kr_audit', { cycle_id: cycleId, q, offset }).then((d) => setRows(d.log)).catch((e) => toast.error(e.message)), 250); return () => clearTimeout(t); }, [cycleId, q, offset]);
  if (!rows) return <Loader2 className="w-5 h-5 animate-spin" />;
  const show = (v) => (v?.value === undefined || v === null ? '' : typeof v.value === 'object' ? JSON.stringify(v.value, null, 1) : String(v.value));
  return (
    <div className="space-y-2">
      <input aria-label="Search the audit log" className={`${inputCls} max-w-xs`} placeholder="Search action or user" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
      <DataTable search={[]} pageSize={50} rows={rows} empty="No audit entries." columns={[
        { key: 'at', label: 'When', render: (r) => new Date(r.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) }, { key: 'actor_name', label: 'User' }, { key: 'action', label: 'Action' }, { key: 'employee_name', label: 'Employee' }, { key: 'reason', label: 'Reason' },
        { key: 'values', label: 'Previous → updated', render: (r) => (r.previous || r.updated ? <details><summary className="cursor-pointer">View</summary><div className="grid gap-2 sm:grid-cols-2 max-w-xl"><pre className="text-[11px] whitespace-pre-wrap max-h-60 overflow-auto bg-muted p-1">{show(r.previous) || '—'}</pre><pre className="text-[11px] whitespace-pre-wrap max-h-60 overflow-auto bg-muted p-1">{show(r.updated) || '—'}</pre></div></details> : '—') },
      ]} />
      <div className="flex justify-end gap-2"><Button size="sm" variant="outline" disabled={!offset} onClick={() => setOffset(offset - 50)}>Newer</Button><Button size="sm" variant="outline" disabled={rows.length < 50} onClick={() => setOffset(offset + 50)}>Older</Button></div>
    </div>
  );
}

const REPORTS = [['employee_kra', 'Employee-wise KRA'], ['department_kra', 'Department-wise KRA', true], ['manager_completion', 'Reporting Manager-wise completion', true], ['monthly_progress', 'Monthly progress'], ['quarterly_review', 'Quarterly performance review'], ['half_yearly', 'Half-yearly assessment'], ['annual', 'Annual performance assessment'], ['self_assessment', 'Employee self-assessment'], ['manager_assessment', 'Manager assessment'], ['rating_distribution', 'Performance rating distribution', true], ['revision_history', 'KRA revision history'], ['pip', 'Performance improvement plans']];
export function Reports({ cycleId, rows, leader }) {
  const [filters, setFilters] = useState({});
  const [busy, setBusy] = useState('');
  const options = (k) => [...new Set(rows.map((r) => r[k]).filter(Boolean))].sort();
  const get = async (report, format) => {
    setBusy(report + format);
    try { const r = await kra('kr_export', { cycle_id: cycleId, report, format, filters }); download(r); toast.success(`${r.count} row(s) downloaded`); } catch (e) { toast.error(e.message); }
    setBusy('');
  };
  return (
    <div className="space-y-3">
      <Card><CardContent className="p-3 grid grid-cols-2 md:grid-cols-5 gap-2">
        {[['department', 'Department'], ['location', 'Location'], ['designation', 'Designation'], ['stage', 'KRA status'], ['category', 'Performance rating']].map(([k, l]) => <Field key={k} label={l}><select className={inputCls} value={filters[k] || ''} onChange={(e) => setFilters({ ...filters, [k]: e.target.value })}><option value="">All</option>{options(k).map((o) => <option key={o} value={o}>{k === 'stage' ? words(o) : o}</option>)}</select></Field>)}
        <Field label="Reporting manager"><select className={inputCls} value={filters.manager_id || ''} onChange={(e) => setFilters({ ...filters, manager_id: e.target.value })}><option value="">All</option>{[...new Map(rows.filter((r) => r.manager_id).map((r) => [r.manager_id, r.manager_name])).entries()].map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></Field>
        <Field label="Employee" className="col-span-2"><select className={inputCls} value={filters.user_id || ''} onChange={(e) => setFilters({ ...filters, user_id: e.target.value })}><option value="">All</option>{rows.map((r) => <option key={r.user_id} value={r.user_id}>{r.name} ({r.code})</option>)}</select></Field>
      </CardContent></Card>
      <div className="grid md:grid-cols-2 gap-2">
        {REPORTS.filter(([, , orgOnly]) => !orgOnly || leader).map(([key, label]) => (
          <Card key={key}><CardContent className="p-3 flex items-center justify-between gap-2"><span className="text-sm font-medium">{label}</span>
            <span className="flex gap-2">{['xlsx', 'pdf'].map((f) => <Button key={f} size="sm" variant="outline" disabled={!!busy} onClick={() => get(key, f)}>{busy === key + f ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 mr-1" />}{f === 'xlsx' ? 'Excel' : 'PDF'}</Button>)}</span>
          </CardContent></Card>
        ))}
      </div>
    </div>
  );
}
