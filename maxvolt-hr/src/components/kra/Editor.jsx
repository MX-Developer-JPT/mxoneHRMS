// Creating, allocating and revising an employee's KRAs (also used to write templates).
import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Plus, Trash2, ArrowUp, ArrowDown, Loader2, Save, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { kra, Field, Area, Errors, FileButton, inputCls, fmt } from './shared';

const blank = (start = '', end = '') => ({ title: '', description: '', kpi: '', target: '', target_value: '', unit: '', direction: 'higher', weightage: '', frequency: 'monthly', start_date: start, end_date: end, priority: 'medium', method: 'quantitative', criterion: '', documents: [] });
export const weightTotal = (items) => Math.round(items.reduce((a, i) => a + (Number(i.weightage) || 0), 0) * 100) / 100;

export function ItemsEditor({ items, setItems, defaults = {}, templateMode = false }) {
  const set = (i, patch) => setItems(items.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  const move = (i, by) => { const next = [...items]; const [x] = next.splice(i, 1); next.splice(i + by, 0, x); setItems(next); };
  const total = weightTotal(items);
  const text = (i, key, label, extra = {}) => <Field label={label} className={extra.className}><input className={inputCls} type={extra.type || 'text'} min={extra.min} value={items[i][key] ?? ''} onChange={(e) => set(i, { [key]: e.target.value })} /></Field>;
  const pick = (i, key, label, options) => <Field label={label}><select className={inputCls} value={items[i][key]} onChange={(e) => set(i, { [key]: e.target.value })}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>;
  return (
    <div className="space-y-3">
      {items.map((it, i) => (
        <Card key={it.item_key || `n${i}`} data-kra-row={i}>
          <CardContent className="p-3 sm:p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-sm">KRA {i + 1}</p>
              <div className="flex gap-1">
                <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="w-4 h-4" /></Button>
                <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown className="w-4 h-4" /></Button>
                <Button size="icon" variant="ghost" aria-label="Delete KRA" className="text-red-600" onClick={() => setItems(items.filter((_, n) => n !== i))}><Trash2 className="w-4 h-4" /></Button>
              </div>
            </div>
            <div className="grid sm:grid-cols-4 gap-3">
              {text(i, 'title', 'KRA title *', { className: 'sm:col-span-3' })}
              {text(i, 'weightage', 'Weightage % *', { type: 'number', min: 0 })}
              <Area className="sm:col-span-4" label="Detailed description *" value={it.description} onChange={(v) => set(i, { description: v })} />
              {text(i, 'kpi', 'Key performance indicator (KPI) *', { className: 'sm:col-span-2' })}
              {text(i, 'target', 'Expected target *', { className: 'sm:col-span-2' })}
              {pick(i, 'method', 'Evaluation method *', [['quantitative', 'Quantitative'], ['qualitative', 'Qualitative'], ['milestone', 'Milestone-based']])}
              {text(i, 'unit', 'Measurement unit *')}
              {it.method === 'quantitative' ? text(i, 'target_value', 'Target number *', { type: 'number', min: 0 }) : <div />}
              {it.method === 'quantitative' ? pick(i, 'direction', 'Better when', [['higher', 'Higher'], ['lower', 'Lower']]) : <div />}
              <Area className="sm:col-span-4" label="Measurement criterion — how achievement will be judged *" value={it.criterion} onChange={(v) => set(i, { criterion: v })} />
              {pick(i, 'frequency', 'Measurement frequency', [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half_yearly', 'Half-yearly'], ['annual', 'Annual']])}
              {pick(i, 'priority', 'Priority', [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']])}
              {!templateMode && text(i, 'start_date', 'Start date *', { type: 'date' })}
              {!templateMode && text(i, 'end_date', 'Target completion *', { type: 'date' })}
            </div>
            {!templateMode && (
              <div className="flex flex-wrap items-center gap-2">
                {(it.documents || []).map((d, n) => <span key={n} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs"><a href={d.url} target="_blank" rel="noreferrer" className="underline">{d.name}</a><button type="button" aria-label={`Remove ${d.name}`} onClick={() => set(i, { documents: it.documents.filter((_, m) => m !== n) })}><X className="w-3 h-3" /></button></span>)}
                <FileButton label="Supporting document" onUploaded={(d) => set(i, { documents: [...(it.documents || []), d] })} />
              </div>
            )}
          </CardContent>
        </Card>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" onClick={() => setItems([...items, blank(defaults.start, defaults.end)])}><Plus className="w-4 h-4 mr-1.5" />Add KRA</Button>
        <p data-testid="weight-total" className={`text-sm font-semibold ${total === 100 ? 'text-emerald-600' : 'text-red-600'}`}>Total weightage: {total}% {total === 100 ? '' : '(must be 100%)'}</p>
      </div>
    </div>
  );
}

/** mode 'allocate' (new or returned KRAs) or 'revise' (KRAs already in force). */
export default function Editor({ cycleId, userId, mode = 'allocate', assignmentId, onDone, onCancel }) {
  const [form, setForm] = useState(null);
  const [items, setItems] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [errors, setErrors] = useState([]);
  const [reason, setReason] = useState('');
  const [effective, setEffective] = useState(new Date().toISOString().slice(0, 10));
  const [allowDup, setAllowDup] = useState(false);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const d = await kra('kr_employee_form', { cycle_id: cycleId, user_id: userId });
        setForm(d);
        setItems(d.items.length ? d.items.map((i) => ({ ...i, target_value: i.target_value ?? '' })) : [blank(d.default_start, d.cycle.end_date)]);
        kra('kr_templates').then((t) => setTemplates(t.templates.filter((x) => x.active))).catch(() => {});
      } catch (e) { toast.error(e.message); onCancel(); }
    })();
  }, [cycleId, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!form) return <div className="py-10 text-center"><Loader2 className="w-6 h-6 animate-spin inline text-muted-foreground" /></div>;
  const e = form.employee;

  const applyTemplate = (id) => {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    const copied = t.items.map(({ item_key, ...i }) => ({ ...blank(form.default_start, form.cycle.end_date), ...i, target_value: i.target_value ?? '', start_date: form.default_start, end_date: form.cycle.end_date, documents: [] }));
    const keep = items.filter((i) => i.title.trim());
    setItems([...keep, ...copied]);
    toast.message('Template copied. Adjust the targets and weightages for this employee.');
  };

  const send = async (submit) => {
    setBusy(submit ? 'submit' : 'draft'); setErrors([]);
    try {
      if (mode === 'revise') {
        const d = await kra('kr_revise', { assignment_id: assignmentId, items, reason, effective_from: effective, allow_duplicate: allowDup });
        toast.success(d.applied ? 'Revision applied and sent to the employee' : 'Revision sent to HR for approval');
      } else {
        const d = await kra('kr_save', { cycle_id: cycleId, user_id: userId, items, submit, allow_duplicate: allowDup });
        toast.success(submit ? (d.status === 'pending_approval' ? 'Sent to HR for approval' : 'Sent to the employee for acknowledgement') : 'Draft saved');
      }
      onDone();
    } catch (err) { setErrors(err.data?.errors || [err.message]); toast.error(err.message); }
    setBusy('');
  };

  return (
    <div className="space-y-4">
      <Card><CardContent className="p-4">
        <h2 className="font-semibold mb-2">{mode === 'revise' ? 'Revise KRAs' : 'Create & allocate KRAs'} — {e.name}</h2>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
          {[['Employee ID', e.code], ['Department', e.department], ['Designation', e.designation], ['Location', e.location], ['Date of joining', fmt(e.joined)], ['Reporting manager', e.manager_name || 'Not set'], ['Assessment year', form.cycle.assessment_year], ['Cycle', form.cycle.name]]
            .map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-medium">{v || '—'}</dd></div>)}
        </dl>
        {form.concerns.filter((c) => !c.response).map((c) => <p key={c.id} className="mt-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 p-2.5 text-sm"><strong>{c.action === 'hr_returned' ? 'Returned by HR' : 'Employee request'}:</strong> {c.remarks}</p>)}
      </CardContent></Card>
      {templates.length > 0 && (
        <Field label="Start from a template (it is copied; you then tailor it for this person)" className="max-w-md">
          <select className={inputCls} value="" onChange={(ev) => applyTemplate(ev.target.value)}>
            <option value="">Choose a template…</option>
            {[...templates].sort((a, b) => (a.department === e.department ? -1 : 0) - (b.department === e.department ? -1 : 0)).map((t) => <option key={t.id} value={t.id}>{t.department} — {t.name}</option>)}
          </select>
        </Field>
      )}
      <ItemsEditor items={items} setItems={setItems} defaults={{ start: form.default_start, end: form.cycle.end_date }} />
      {form.cycle.allow_duplicate && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowDup} onChange={(ev) => setAllowDup(ev.target.checked)} />Allow the same KRA more than once</label>}
      {mode === 'revise' && (
        <div className="grid sm:grid-cols-3 gap-3">
          <Area className="sm:col-span-2" label="Reason for the revision *" value={reason} onChange={setReason} />
          <Field label="Effective from"><input type="date" className={inputCls} value={effective} onChange={(ev) => setEffective(ev.target.value)} /></Field>
        </div>
      )}
      <Errors list={errors} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
        {mode === 'allocate' && <Button variant="outline" disabled={!!busy} onClick={() => send(false)}>{busy === 'draft' ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Save className="w-4 h-4 mr-1.5" />}Save draft</Button>}
        <Button disabled={!!busy || (mode === 'revise' && !reason.trim())} onClick={() => send(true)}>{busy === 'submit' ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Send className="w-4 h-4 mr-1.5" />}{mode === 'revise' ? 'Submit revision' : 'Submit KRAs'}</Button>
      </div>
    </div>
  );
}
