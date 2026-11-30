// The four writing forms: monthly progress, periodic review, self-assessment and the manager's assessment.
import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { kra, Field, Area, Errors, Rating, FileButton, Health, inputCls, fmt } from './shared';

const useSubmit = (onDone) => {
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState([]);
  const send = async (kind, name, params, message) => {
    setBusy(kind); setErrors([]);
    try { await kra(name, params); toast.success(message); await onDone(); }
    catch (e) { setErrors(e.data?.errors || [e.message]); toast.error(e.message); }
    setBusy('');
  };
  return { busy, errors, send };
};
const Buttons = ({ busy, onDraft, onSubmit, submit = 'Submit', draft = 'Save draft' }) => (
  <div className="flex flex-wrap justify-end gap-2">
    {onDraft && <Button variant="outline" disabled={!!busy} onClick={onDraft}>{busy === 'draft' && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}{draft}</Button>}
    <Button disabled={!!busy} onClick={onSubmit}>{busy === 'submit' && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}{submit}</Button>
  </div>
);
const Head = ({ item, extra }) => (
  <div className="flex flex-wrap items-start justify-between gap-2">
    <div className="min-w-0"><p className="font-semibold text-sm">{item.title} <span className="font-normal text-muted-foreground">· {item.weightage}%</span></p><p className="text-xs text-muted-foreground">Target: {item.target} {item.target_value ? `(${item.target_value} ${item.unit})` : `· ${item.unit}`} · KPI: {item.kpi}</p></div>
    {extra}
  </div>
);
const Num = ({ label, value, onChange, hint, disabled }) => <Field label={label} hint={hint}><input type="number" min="0" className={inputCls} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)} /></Field>;
const autoPct = (item, v) => {
  const t = Number(item.target_value), n = Number(v);
  if (item.method !== 'quantitative' || !(t > 0) || v === '' || v === null || v === undefined || !Number.isFinite(n)) return null;
  return Math.min(200, Math.round((item.direction === 'lower' ? (n === 0 ? 200 : (t / n) * 100) : (n / t) * 100) * 10) / 10);
};

export function ProgressForm({ data, onDone }) {
  const months = data.periods.filter((p) => p.type === 'monthly' && p.open);
  const firstDue = months.find((p) => !p.done) || months[months.length - 1];
  const [period, setPeriod] = useState(firstDue?.key || '');
  const saved = useMemo(() => Object.fromEntries(data.progress.filter((p) => p.period_key === period).map((p) => [p.item_key, p])), [data, period]);
  const [edit, setEdit] = useState({});
  const { busy, errors, send } = useSubmit(onDone);
  if (!months.length) return <p className="text-sm text-muted-foreground">No month is open for updates yet.</p>;
  const val = (key, field) => edit[`${period}|${key}`]?.[field] ?? saved[key]?.[field] ?? '';
  const set = (key, field, v) => setEdit((s) => ({ ...s, [`${period}|${key}`]: { ...s[`${period}|${key}`], [field]: v } }));
  const p = months.find((x) => x.key === period);
  const rows = () => data.items.filter((i) => edit[`${period}|${i.item_key}`] && !saved[i.item_key]?.reviewed_at)
    .map((i) => Object.fromEntries([['item_key', i.item_key], ...['achievement', 'achievement_value', 'progress_pct', 'work_done', 'pending_work', 'challenges', 'remarks'].map((f) => [f, val(i.item_key, f)])]));
  return (
    <div className="space-y-3">
      <Field label="Month being reported" className="max-w-sm">
        <select className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)}>
          {months.map((m) => <option key={m.key} value={m.key}>{m.label} — due {fmt(m.due)}{m.done ? ' (submitted)' : m.state === 'overdue' ? ' (overdue)' : ''}</option>)}
        </select>
      </Field>
      {p?.state === 'overdue' && <p className="text-sm text-red-600">This update is overdue.</p>}
      {data.items.map((i) => {
        const locked = !!saved[i.item_key]?.reviewed_at;
        const auto = autoPct(i, val(i.item_key, 'achievement_value'));
        return (
          <Card key={i.item_key}><CardContent className="p-3 sm:p-4 space-y-3">
            <Head item={i} extra={<Health value={i.health} />} />
            {saved[i.item_key]?.manager_feedback && <p className="text-sm rounded bg-blue-50 dark:bg-blue-950/40 p-2">Manager feedback: {saved[i.item_key].manager_feedback}</p>}
            <div className="grid sm:grid-cols-3 gap-3">
              {i.method === 'quantitative'
                ? <Num label={`Current achievement (${i.unit})`} value={val(i.item_key, 'achievement_value')} disabled={locked} onChange={(v) => set(i.item_key, 'achievement_value', v)} hint={auto !== null ? `${auto}% of target (calculated)` : ''} />
                : <Field label="Current achievement"><input className={inputCls} value={val(i.item_key, 'achievement')} disabled={locked} onChange={(e) => set(i.item_key, 'achievement', e.target.value)} /></Field>}
              {i.method !== 'quantitative' && <Num label="Progress %" value={val(i.item_key, 'progress_pct')} disabled={locked} onChange={(v) => set(i.item_key, 'progress_pct', v)} />}
              <Area className="sm:col-span-3" label="Work completed in the period" disabled={locked} value={val(i.item_key, 'work_done')} onChange={(v) => set(i.item_key, 'work_done', v)} />
              <Area label="Pending activities" disabled={locked} value={val(i.item_key, 'pending_work')} onChange={(v) => set(i.item_key, 'pending_work', v)} />
              <Area label="Challenges or dependencies" disabled={locked} value={val(i.item_key, 'challenges')} onChange={(v) => set(i.item_key, 'challenges', v)} />
              <Area label="Remarks" disabled={locked} value={val(i.item_key, 'remarks')} onChange={(v) => set(i.item_key, 'remarks', v)} />
            </div>
            <FileButton label="Attach evidence" onUploaded={async (f) => { await kra('kr_evidence_add', { assignment_id: data.assignment.id, item_key: i.item_key, ...f, context: period }); toast.success('Evidence attached'); await onDone(); }} />
          </CardContent></Card>
        );
      })}
      <Errors list={errors} />
      <Buttons busy={busy} submit="Submit progress update" onSubmit={() => send('submit', 'kr_progress_save', { assignment_id: data.assignment.id, period_key: period, items: rows() }, 'Progress submitted')} />
    </div>
  );
}

export function ReviewForm({ data, period, onDone }) {
  const old = data.reviews.find((r) => r.period_key === period.key);
  const [items, setItems] = useState(() => Object.fromEntries(data.items.map((i) => [i.item_key, old?.items.find((x) => x.item_key === i.item_key) || { achievement: i.achievement || '', achievement_pct: i.progress_pct || '', comment: '', rating: '' }])));
  const [head, setHead] = useState({ gaps: old?.gaps || '', corrective_actions: old?.corrective_actions || '', summary: old?.summary || '' });
  const { busy, errors, send } = useSubmit(onDone);
  const set = (k, f, v) => setItems((s) => ({ ...s, [k]: { ...s[k], [f]: v } }));
  const params = (submit) => ({ assignment_id: data.assignment.id, period_key: period.key, ...head, submit, items: data.items.map((i) => ({ item_key: i.item_key, ...items[i.item_key] })) });
  return (
    <div className="space-y-3">
      <p className="font-semibold">{period.label} ({fmt(period.from)} – {fmt(period.to)})</p>
      {data.items.map((i) => (
        <Card key={i.item_key}><CardContent className="p-3 sm:p-4 space-y-3">
          <Head item={i} extra={<Health value={i.health} />} />
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Achievement against target"><input className={inputCls} value={items[i.item_key].achievement} onChange={(e) => set(i.item_key, 'achievement', e.target.value)} /></Field>
            <Num label="Achievement %" value={items[i.item_key].achievement_pct} onChange={(v) => set(i.item_key, 'achievement_pct', v)} />
            <Field label={period.type === 'half_yearly' ? 'Rating *' : 'Rating (optional)'}><Rating scale={data.cycle.scale} value={items[i.item_key].rating} onChange={(v) => set(i.item_key, 'rating', v)} /></Field>
            <Area className="sm:col-span-3" label="Evaluation comment" value={items[i.item_key].comment} onChange={(v) => set(i.item_key, 'comment', v)} />
          </div>
        </CardContent></Card>
      ))}
      <div className="grid sm:grid-cols-3 gap-3">
        <Area label="Gaps identified" value={head.gaps} onChange={(v) => setHead({ ...head, gaps: v })} />
        <Area label="Corrective actions" value={head.corrective_actions} onChange={(v) => setHead({ ...head, corrective_actions: v })} />
        <Area label="Overall summary" value={head.summary} onChange={(v) => setHead({ ...head, summary: v })} />
      </div>
      <Errors list={errors} />
      <Buttons busy={busy} onDraft={() => send('draft', 'kr_review_save', params(false), 'Review saved')} onSubmit={() => send('submit', 'kr_review_save', params(true), 'Review submitted')} submit="Submit review" />
    </div>
  );
}

const Competencies = ({ data, value, onChange }) => (data.competencies.length ? (
  <Card><CardContent className="p-4 space-y-2">
    <p className="font-semibold text-sm">Competencies <span className="font-normal text-muted-foreground">· {data.cycle.competency.weight > 0 ? `${data.cycle.competency.weight}% of the final score` : 'recorded separately from the KRA score'}</span></p>
    <div className="grid sm:grid-cols-2 gap-3">{data.competencies.map((c) => <Field key={c.id} label={c.name}><Rating label={c.name} scale={data.cycle.scale} value={value[c.id]} onChange={(v) => onChange({ ...value, [c.id]: v })} /></Field>)}</div>
  </CardContent></Card>
) : null);

const SELF_OVERALL = [['achievements', 'Major achievements during the year *'], ['improvements', 'Areas requiring improvement'], ['skills', 'Skills acquired'], ['responsibilities', 'Additional responsibilities handled'], ['training', 'Training requirements'], ['goals', 'Goals for the upcoming year']];
export function SelfForm({ data, onDone }) {
  const old = data.self;
  const [items, setItems] = useState(() => Object.fromEntries(data.items.map((i) => [i.item_key, old?.items.find((x) => x.item_key === i.item_key) || { actual: '', actual_value: i.achievement_value ?? '', achievement_pct: i.method === 'quantitative' ? '' : i.progress_pct || '', accomplishments: '', challenges: '', shortfall_reason: '', additional: '', rating: '' }])));
  const [overall, setOverall] = useState(old?.overall || {});
  const [comp, setComp] = useState(old?.competencies || {});
  const { busy, errors, send } = useSubmit(onDone);
  const set = (k, f, v) => setItems((s) => ({ ...s, [k]: { ...s[k], [f]: v } }));
  const params = (submit) => ({ assignment_id: data.assignment.id, overall, competencies: comp, submit, items: data.items.map((i) => ({ item_key: i.item_key, ...items[i.item_key] })) });
  return (
    <div className="space-y-3">
      {data.cycle.self_due && <p className="text-sm text-muted-foreground">Due {fmt(data.cycle.self_due)}. Once submitted it is locked; you can still add supplementary comments.</p>}
      {data.items.map((i) => {
        const x = items[i.item_key];
        const auto = autoPct(i, x.actual_value);
        const pct = auto ?? (x.achievement_pct === '' || x.achievement_pct === null ? null : Number(x.achievement_pct));
        return (
          <Card key={i.item_key}><CardContent className="p-3 sm:p-4 space-y-3">
            <Head item={i} />
            <div className="grid sm:grid-cols-3 gap-3">
              {i.method === 'quantitative'
                ? <Num label={`Actual achievement (${i.unit}) *`} value={x.actual_value} onChange={(v) => set(i.item_key, 'actual_value', v)} hint={auto !== null ? `${auto}% of target` : ''} />
                : <><Field label="Actual achievement *"><input className={inputCls} value={x.actual} onChange={(e) => set(i.item_key, 'actual', e.target.value)} /></Field><Num label="% of target achieved *" value={x.achievement_pct} onChange={(v) => set(i.item_key, 'achievement_pct', v)} /></>}
              <Field label="Your rating *" hint="Reaching the target does not by itself mean the top rating."><Rating scale={data.cycle.scale} value={x.rating} onChange={(v) => set(i.item_key, 'rating', v)} /></Field>
              <Area className="sm:col-span-3" label="Key accomplishments *" value={x.accomplishments} onChange={(v) => set(i.item_key, 'accomplishments', v)} />
              <Area label="Challenges faced" value={x.challenges} onChange={(v) => set(i.item_key, 'challenges', v)} />
              <Area label={pct !== null && pct < 100 ? 'Reason for the shortfall *' : 'Reason for any shortfall'} value={x.shortfall_reason} onChange={(v) => set(i.item_key, 'shortfall_reason', v)} />
              <Area label="Additional contribution beyond this KRA" value={x.additional} onChange={(v) => set(i.item_key, 'additional', v)} />
            </div>
            <FileButton label="Supporting evidence" onUploaded={async (f) => { await kra('kr_evidence_add', { assignment_id: data.assignment.id, item_key: i.item_key, ...f, context: 'self' }); toast.success('Evidence attached'); }} />
          </CardContent></Card>
        );
      })}
      <Card><CardContent className="p-4 grid sm:grid-cols-2 gap-3">
        <p className="sm:col-span-2 font-semibold text-sm">Overall self-assessment</p>
        {SELF_OVERALL.map(([k, l]) => <Area key={k} label={l} rows={3} value={overall[k]} onChange={(v) => setOverall({ ...overall, [k]: v })} />)}
      </CardContent></Card>
      <Competencies data={data} value={comp} onChange={setComp} />
      <Errors list={errors} />
      <Buttons busy={busy} onDraft={() => send('draft', 'kr_self_save', params(false), 'Draft saved')} onSubmit={() => { if (window.confirm('Submit your self-assessment? It cannot be edited afterwards.')) send('submit', 'kr_self_save', params(true), 'Self-assessment submitted'); }} submit="Submit self-assessment" />
    </div>
  );
}

export function ManagerForm({ data, onDone }) {
  const old = data.manager;
  const previous = old?.history?.length ? old.history[old.history.length - 1].items : [];
  const [items, setItems] = useState(() => Object.fromEntries(data.items.map((i) => [i.item_key, old?.items?.find((x) => x.item_key === i.item_key) || { verified: '', verified_value: data.self?.items.find((x) => x.item_key === i.item_key)?.actual_value ?? '', achievement_pct: '', rating: '', remarks: '', strengths: '', improvements: '', development: '', justification: '', change_reason: '' }])));
  const [overall, setOverall] = useState(old?.overall || {});
  const [note, setNote] = useState(old?.confidential_note || '');
  const [comp, setComp] = useState(old?.competencies || {});
  const { busy, errors, send } = useSubmit(onDone);
  const set = (k, f, v) => setItems((s) => ({ ...s, [k]: { ...s[k], [f]: v } }));
  const preview = data.items.every((i) => items[i.item_key].rating !== '' && items[i.item_key].rating !== null) ? Math.round(data.items.reduce((a, i) => a + (Number(items[i.item_key].rating) * i.weightage) / 100, 0) * 100) / 100 : null;
  const params = (submit) => ({ assignment_id: data.assignment.id, overall, confidential_note: note, competencies: comp, submit, items: data.items.map((i) => ({ item_key: i.item_key, ...items[i.item_key] })) });
  return (
    <div className="space-y-3">
      {data.attendance && <p className="text-sm rounded-lg bg-muted/60 p-2.5">Attendance context (information only, it does not change any score): {data.attendance.present} present, {data.attendance.half_day} half/short days, {data.attendance.leave} approved leave, {data.attendance.absent} absent.</p>}
      {data.items.map((i) => {
        const x = items[i.item_key];
        const s = data.self?.items.find((y) => y.item_key === i.item_key);
        const auto = autoPct(i, x.verified_value);
        const pct = auto ?? (x.achievement_pct === '' || x.achievement_pct === null ? null : Number(x.achievement_pct));
        const differs = s && pct !== null && s.achievement_pct !== null && Math.abs(pct - s.achievement_pct) > 0.05;
        const before = previous.find((y) => y.item_key === i.item_key);
        const evidence = data.evidence.filter((e) => e.item_key === i.item_key);
        const history = data.progress.filter((p) => p.item_key === i.item_key);
        return (
          <Card key={i.item_key}><CardContent className="p-3 sm:p-4 space-y-3">
            <Head item={i} />
            <div className="rounded-lg bg-muted/50 p-3 text-sm space-y-1">
              {s ? <><p><strong>Employee reports:</strong> {s.actual || s.actual_value} ({s.achievement_pct ?? '—'}%) · self-rating {s.rating ?? '—'}</p><p>{s.accomplishments}</p>{s.challenges && <p>Challenges: {s.challenges}</p>}{s.shortfall_reason && <p>Shortfall: {s.shortfall_reason}</p>}{s.additional && <p>Additional: {s.additional}</p>}</> : <p>No self-assessment (waived).</p>}
              {history.length > 0 && <details><summary className="cursor-pointer">Progress history ({history.length})</summary><ul className="list-disc pl-5">{history.map((p) => <li key={p.id}>{p.period_key.replace('M-', '')}: {p.achievement || `${p.progress_pct}%`} — {p.work_done}{p.manager_feedback ? ` (your feedback: ${p.manager_feedback})` : ''}</li>)}</ul></details>}
              {data.reviews.length > 0 && <details><summary className="cursor-pointer">Earlier review comments</summary><ul className="list-disc pl-5">{data.reviews.map((r) => { const c = r.items.find((y) => y.item_key === i.item_key); return c ? <li key={r.id}>{r.period_key}: {c.comment}{c.rating ? ` (rating ${c.rating})` : ''}</li> : null; })}</ul></details>}
              {evidence.length > 0 && <p>Evidence: {evidence.map((e) => <a key={e.id} href={e.url} target="_blank" rel="noreferrer" className="underline mr-2">{e.name}</a>)}</p>}
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              {i.method === 'quantitative'
                ? <Num label={`Verified achievement (${i.unit}) *`} value={x.verified_value} onChange={(v) => set(i.item_key, 'verified_value', v)} hint={auto !== null ? `${auto}% of target` : ''} />
                : <><Field label="Verified achievement *"><input className={inputCls} value={x.verified} onChange={(e) => set(i.item_key, 'verified', e.target.value)} /></Field><Num label="Achievement % *" value={x.achievement_pct} onChange={(v) => set(i.item_key, 'achievement_pct', v)} /></>}
              <Field label="Performance rating *"><Rating scale={data.cycle.scale} value={x.rating} onChange={(v) => set(i.item_key, 'rating', v)} /></Field>
              {differs && <Area className="sm:col-span-3" label="Justification for changing the employee's reported achievement *" value={x.justification} onChange={(v) => set(i.item_key, 'justification', v)} />}
              {before && x.rating !== '' && Number(before.rating) !== Number(x.rating) && <Area className="sm:col-span-3" label={`Reason for changing the rating from ${before.rating} *`} value={x.change_reason} onChange={(v) => set(i.item_key, 'change_reason', v)} />}
              <Area className="sm:col-span-3" label="Detailed remarks *" value={x.remarks} onChange={(v) => set(i.item_key, 'remarks', v)} />
              <Area label="Strengths demonstrated" value={x.strengths} onChange={(v) => set(i.item_key, 'strengths', v)} />
              <Area label="Areas requiring improvement" value={x.improvements} onChange={(v) => set(i.item_key, 'improvements', v)} />
              <Area label="Development actions" value={x.development} onChange={(v) => set(i.item_key, 'development', v)} />
            </div>
          </CardContent></Card>
        );
      })}
      {data.self && <Card><CardContent className="p-4 text-sm space-y-1"><p className="font-semibold">Employee's overall assessment</p>{SELF_OVERALL.map(([k, l]) => (data.self.overall[k] ? <p key={k}><span className="text-muted-foreground">{l.replace(' *', '')}:</span> {data.self.overall[k]}</p> : null))}</CardContent></Card>}
      <Competencies data={data} value={comp} onChange={setComp} />
      <Card><CardContent className="p-4 grid sm:grid-cols-2 gap-3">
        <Area label="Overall remarks *" rows={3} value={overall.summary} onChange={(v) => setOverall({ ...overall, summary: v })} />
        <Area label="Overall strengths" rows={3} value={overall.strengths} onChange={(v) => setOverall({ ...overall, strengths: v })} />
        <Area label="Overall areas of improvement" value={overall.improvements} onChange={(v) => setOverall({ ...overall, improvements: v })} />
        <Area label="Development plan" value={overall.development} onChange={(v) => setOverall({ ...overall, development: v })} />
        <Area label="Training requirement (added to Training Needs when final)" value={overall.training_requirement} onChange={(v) => setOverall({ ...overall, training_requirement: v })} />
        <Area label="Confidential note (assessor and HR only)" value={note} onChange={setNote} />
      </CardContent></Card>
      <p className="text-right text-sm font-semibold">Weighted KRA score: {preview === null ? 'rate every KRA' : `${preview} / ${Math.max(...data.cycle.scale.map((s) => s.value))}`}</p>
      <Errors list={errors} />
      <Buttons busy={busy} onDraft={() => send('draft', 'kr_manager_save', params(false), 'Draft saved')} onSubmit={() => { if (window.confirm('Submit this assessment?')) send('submit', 'kr_manager_save', params(true), 'Assessment submitted'); }} submit="Submit assessment" />
    </div>
  );
}

export function PipForm({ data, plan, onDone }) {
  const [f, setF] = useState(() => ({ item_keys: plan?.kra_item_keys || [], performance_gaps: '', reason: '', expected_improvement: '', improvement_targets: '', start_date: '', end_date: '', review_frequency: 'Fortnightly', manager_remarks: '', ...(plan || {}) }));
  const { busy, errors, send } = useSubmit(onDone);
  const params = (submit) => ({ ...f, assignment_id: data.assignment.id, pip_id: plan?.id, submit, item_keys: f.item_keys });
  const area = (k, l) => <Area label={l} value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} />;
  return (
    <Card><CardContent className="p-4 space-y-3">
      <p className="font-semibold">Recommend a performance improvement plan</p>
      <p className="text-xs text-muted-foreground">A plan needs documented justification and HR review. A score alone never starts one.</p>
      <fieldset className="space-y-1"><legend className="text-xs font-medium text-muted-foreground">KRAs not being met *</legend>{data.items.map((i) => <label key={i.item_key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.item_keys.includes(i.item_key)} onChange={(e) => setF({ ...f, item_keys: e.target.checked ? [...f.item_keys, i.item_key] : f.item_keys.filter((k) => k !== i.item_key) })} />{i.title}</label>)}</fieldset>
      <div className="grid sm:grid-cols-2 gap-3">
        {area('performance_gaps', 'Performance gaps *')}{area('reason', 'Reason and justification *')}{area('expected_improvement', 'Expected improvement *')}{area('improvement_targets', 'Measurable targets *')}
        <Field label="From *"><input type="date" className={inputCls} value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
        <Field label="To *"><input type="date" className={inputCls} value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
        <Field label="Review frequency *"><input className={inputCls} value={f.review_frequency} onChange={(e) => setF({ ...f, review_frequency: e.target.value })} /></Field>
        {area('manager_remarks', 'Manager remarks *')}
      </div>
      <Errors list={errors} />
      <Buttons busy={busy} onDraft={() => send('draft', 'kr_pip_save', params(false), 'Plan saved')} onSubmit={() => send('submit', 'kr_pip_save', params(true), 'Plan sent to HR')} submit="Send to HR" />
    </CardContent></Card>
  );
}
