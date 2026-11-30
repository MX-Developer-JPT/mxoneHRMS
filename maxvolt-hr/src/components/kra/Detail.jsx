// One person's KRA record. The same view serves the employee, manager, department head and HR; the server says which
// actions each may take.
import React, { useEffect, useState, useCallback } from 'react';
import { toast } from 'sonner';
import { Loader2, ChevronDown, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { kra, Ask, Bar, Empty, Field, Health, Stage, Rating, FileButton, fmt, words, inputCls } from './shared';
import Editor from './Editor';
import { ProgressForm, ReviewForm, SelfForm, ManagerForm, PipForm } from './Forms';
import Pips from './Pips';

function KraCard({ item, evidence, open: startOpen }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <Card>
      <button type="button" className="w-full text-left p-4" aria-expanded={open} onClick={() => setOpen(!open)}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><p className="font-semibold">{item.title}</p><p className="text-xs text-muted-foreground">Weightage {item.weightage}% · {words(item.frequency)} · due {fmt(item.end_date)}</p></div>
          <div className="flex items-center gap-2"><Health value={item.health} /><ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} /></div>
        </div>
        <Bar value={item.progress_pct} className="mt-2" />
      </button>
      {open && (
        <CardContent className="pt-0 pb-4 px-4 text-sm">
          <dl className="grid sm:grid-cols-2 gap-x-4 gap-y-2">
            {[['Description', item.description], ['KPI', item.kpi], ['Target', `${item.target}${item.target_value ? ` (${item.target_value} ${item.unit})` : ` · ${item.unit}`}`], ['Evaluation method', words(item.method)], ['Measurement criterion', item.criterion], ['Priority', words(item.priority)], ['Period', `${fmt(item.start_date)} – ${fmt(item.end_date)}`], ['Achievement so far', item.achievement || 'Not reported yet']]
              .map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="whitespace-pre-wrap">{v}</dd></div>)}
          </dl>
          {[...(item.documents || []), ...(evidence || [])].length > 0 && <p className="mt-2">Documents: {[...(item.documents || []), ...(evidence || [])].map((d, i) => <a key={i} href={d.url} target="_blank" rel="noreferrer" className="underline mr-3">{d.name}</a>)}</p>}
        </CardContent>
      )}
    </Card>
  );
}

export default function Detail({ assignmentId, tab: wanted, people, userId, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(wanted || 'kras');
  const [ask, setAsk] = useState(null);
  const [editing, setEditing] = useState(null);          // 'allocate' | 'revise'
  const [period, setPeriod] = useState(null);
  const [pipEdit, setPipEdit] = useState(null);
  const [mod, setMod] = useState({});

  const load = useCallback(async () => {
    try { setData(await kra('kr_get', { assignment_id: assignmentId })); setError(''); }
    catch (e) { setError(e.message); }
  }, [assignmentId]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { setTab(wanted || 'kras'); setEditing(null); setPeriod(null); }, [wanted, assignmentId]);

  const reload = async () => { await load(); await onChanged?.(); };
  const run = async (name, params, message) => { try { await kra(name, params); toast.success(message); await reload(); return true; } catch (e) { toast.error(e.message); return false; } };
  const asking = (title, name, params, message, extra = {}, key = 'remarks') => setAsk({ title, ...extra, run: (value) => run(name, { ...params, [key]: value }, message) });

  if (error) return <Empty>{error}</Empty>;
  if (!data) return <div className="py-10 text-center"><Loader2 className="w-6 h-6 animate-spin inline text-muted-foreground" /></div>;
  const { assignment: a, can, employee: e, cycle, items, relation } = data;
  const id = a.id;
  if (editing) return <Editor cycleId={cycle.id} userId={a.user_id} mode={editing} assignmentId={id} onCancel={() => setEditing(null)} onDone={async () => { setEditing(null); await reload(); }} />;

  const evidenceFor = (k) => data.evidence.filter((x) => x.item_key === k);
  const reviewPeriods = data.periods.filter((p) => p.type !== 'monthly' && p.type !== 'annual');
  const months = data.periods.filter((p) => p.type === 'monthly');
  const monthsWithData = months.filter((p) => data.progress.some((x) => x.period_key === p.key));
  const openConcerns = data.acks.filter((x) => !['acknowledged', 'hr_approved', 'hr_returned'].includes(x.action) && !x.response);
  const maxRating = Math.max(...cycle.scale.map((s) => s.value));

  return (
    <div className="space-y-4" data-testid="kra-detail">
      <Card><CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h2 className="text-lg font-bold">{e.name} <span className="text-sm font-normal text-muted-foreground">{e.code}</span></h2><p className="text-sm text-muted-foreground">{[e.designation, e.department, e.location].filter(Boolean).join(' · ')} · Joined {fmt(e.joined)}</p><p className="text-sm text-muted-foreground">Reporting manager: {e.manager_name || 'not set'}{a.assessor_id ? ` · Assessor: ${e.assessor_name}` : ''}{e.secondary_name ? ` · Secondary reviewer: ${e.secondary_name}` : ''}</p></div>
          <div className="text-right space-y-1"><Stage stage={a.stage} label={a.stage_label} /><p className="text-xs text-muted-foreground">{cycle.name} · version {a.version}</p></div>
        </div>
        {items.length > 0 && <div><p className="text-xs text-muted-foreground mb-1">Overall completion (weighted) · {items.length} KRA(s)</p><Bar value={data.progress_overall} /></div>}
        {a.flags.department_changed && <p className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-2.5 text-sm">Transferred from {a.flags.department_changed.from} to {a.flags.department_changed.to}. Confirm that these KRAs still apply, or revise them.</p>}
        {can.acknowledge && (
          <div data-testid="ack-box" className="rounded-lg border-2 border-amber-400 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2">
            <p className="text-sm">{a.ack_version ? 'Your KRAs were revised.' : 'Your KRAs are ready.'} Acknowledging confirms you have <strong>received and understood</strong> them. It does not waive your right to raise a concern at any time.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => run('kr_ack', { assignment_id: id, action: 'acknowledged' }, 'Acknowledged')}><CheckCircle2 className="w-4 h-4 mr-1.5" />Acknowledge</Button>
              <Button size="sm" variant="outline" onClick={() => asking('Ask for clarification', 'kr_ack', { assignment_id: id, action: 'clarification' }, 'Sent to your manager')}>Ask for clarification</Button>
              <Button size="sm" variant="outline" onClick={() => asking('Request a revision', 'kr_ack', { assignment_id: id, action: 'revision' }, 'Revision requested')}>Request a revision</Button>
            </div>
          </div>
        )}
        {openConcerns.map((c) => (
          <div key={c.id} className="rounded-lg border p-2.5 text-sm flex flex-wrap items-center justify-between gap-2">
            <span><strong>{words(c.action)}</strong> from {c.name} ({fmt(c.at)}): {c.remarks}</span>
            {can.respond || (c.action !== 'disagreement' && (relation.evaluator || relation.manager)) ? !relation.own && <Button size="sm" variant="outline" onClick={() => asking('Respond', 'kr_respond', { ack_id: c.id }, 'Response sent', {}, 'response')}>Respond</Button> : <span className="text-muted-foreground">Awaiting a response</span>}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {can.edit && <Button size="sm" onClick={() => setEditing('allocate')}>Edit KRAs</Button>}
          {can.approve && <><Button size="sm" onClick={() => run('kr_approve', { assignment_id: id, approve: true }, 'Approved')}>Approve KRAs</Button><Button size="sm" variant="outline" onClick={() => asking('Return to the manager', 'kr_approve', { assignment_id: id, approve: false }, 'Returned')}>Return</Button></>}
          {can.revise && <Button size="sm" variant="outline" onClick={() => setEditing('revise')}>Revise KRAs</Button>}
          {can.confirm_applicability && <Button size="sm" variant="outline" onClick={() => asking('Confirm the KRAs still apply', 'kr_confirm_applicability', { assignment_id: id }, 'Confirmed')}>Confirm KRAs still apply</Button>}
          {can.open_self && <Button size="sm" variant="outline" onClick={() => run('kr_open_self', { assignment_id: id }, 'Self-assessment opened')}>Open self-assessment</Button>}
          {can.waive_self && <Button size="sm" variant="outline" onClick={() => asking('Waive the self-assessment', 'kr_waive_self', { assignment_id: id }, 'Waived', {}, 'reason')}>Waive self-assessment</Button>}
          {can.reopen_self && <Button size="sm" variant="outline" onClick={() => asking('Reopen the self-assessment', 'kr_reopen', { assignment_id: id, which: 'self' }, 'Reopened', {}, 'reason')}>Reopen self-assessment</Button>}
          {can.reopen_manager && <Button size="sm" variant="outline" onClick={() => asking('Reopen the manager assessment', 'kr_reopen', { assignment_id: id, which: 'manager' }, 'Reopened', {}, 'reason')}>Reopen manager assessment</Button>}
        </div>
        {can.reassign && (
          <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Reassign assessment responsibility</summary>
            <div className="grid sm:grid-cols-2 gap-3 mt-2">
              {[['assessor_id', 'Assessor (instead of the reporting manager)'], ['secondary_reviewer_id', 'Secondary reviewer']].map(([key, label]) => (
                <Field key={key} label={label}><select className={inputCls} value={a[key] || ''} onChange={(ev) => asking(`Change: ${label}`, 'kr_reassign', { assignment_id: id, [key]: ev.target.value }, 'Reassigned', { label: 'Reason' }, 'reason')}><option value="">None</option>{people.filter((p) => p.user_id !== a.user_id).map((p) => <option key={p.user_id} value={p.user_id}>{p.name} ({p.code})</option>)}</select></Field>
              ))}
            </div>
          </details>
        )}
      </CardContent></Card>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex h-auto w-full justify-start overflow-x-auto">
          <TabsTrigger value="kras">KRAs</TabsTrigger>
          <TabsTrigger value="progress">Progress</TabsTrigger>
          <TabsTrigger value="reviews">Reviews &amp; feedback</TabsTrigger>
          <TabsTrigger value="self">Self-assessment</TabsTrigger>
          <TabsTrigger value="assessment">Assessment &amp; result</TabsTrigger>
          {(can.pip || data.pips.length > 0) && <TabsTrigger value="pip">Improvement plan</TabsTrigger>}
          {can.history && <TabsTrigger value="history">History</TabsTrigger>}
        </TabsList>

        <TabsContent value="kras" className="space-y-3">
          {items.length === 0 ? <Empty>{a.status === 'draft' || a.status === 'pending_approval' ? 'Your KRAs are being prepared.' : 'No KRAs yet.'}</Empty> : items.map((i) => <KraCard key={i.item_key} item={i} evidence={evidenceFor(i.item_key)} />)}
          {can.evidence && items.length > 0 && <FileButton label="Attach general evidence" onUploaded={(f) => run('kr_evidence_add', { assignment_id: id, ...f }, 'Attached')} />}
          {data.evidence.filter((x) => !x.item_key).map((x) => <a key={x.id} href={x.url} target="_blank" rel="noreferrer" className="underline text-sm mr-3">{x.name}</a>)}
        </TabsContent>

        <TabsContent value="progress" className="space-y-4">
          {can.progress && <ProgressForm data={data} onDone={reload} />}
          <div className="space-y-2">
            <p className="font-semibold text-sm">Monthly updates</p>
            {months.filter((p) => p.state === 'overdue').length > 0 && <p className="text-sm text-red-600">Overdue: {months.filter((p) => p.state === 'overdue').map((p) => p.label).join(', ')}</p>}
            {monthsWithData.length === 0 && <Empty>No progress has been reported yet.</Empty>}
            {[...monthsWithData].reverse().map((p) => {
              const rows = data.progress.filter((x) => x.period_key === p.key);
              return (
                <Card key={p.key}><CardContent className="p-4 text-sm space-y-2">
                  <div className="flex justify-between gap-2"><p className="font-semibold">{p.label}</p><p className="text-xs text-muted-foreground">Submitted {fmt(rows[rows.length - 1].submitted_at)}</p></div>
                  {rows.map((r) => <div key={r.id} className="border-t pt-2"><p className="font-medium">{data.versions.flatMap((v) => v.items).find((i) => i.item_key === r.item_key)?.title} — {r.achievement || `${r.progress_pct}%`} ({r.progress_pct}%)</p>{[['Done', r.work_done], ['Pending', r.pending_work], ['Challenges', r.challenges], ['Remarks', r.remarks]].map(([k, v]) => (v ? <p key={k}><span className="text-muted-foreground">{k}:</span> {v}</p> : null))}</div>)}
                  {rows.find((r) => r.manager_feedback) ? <p className="rounded bg-blue-50 dark:bg-blue-950/40 p-2">Feedback from {rows.find((r) => r.manager_feedback).reviewed_by_name}: {rows.find((r) => r.manager_feedback).manager_feedback}</p> : null}
                  {can.feedback && <Button size="sm" variant="outline" onClick={() => asking(`Feedback on the ${p.label}`, 'kr_progress_feedback', { assignment_id: id, period_key: p.key }, 'Feedback saved', { label: 'Feedback' }, 'feedback')}>{rows.some((r) => r.reviewed_at) ? 'Change feedback' : 'Review and give feedback'}</Button>}
                </CardContent></Card>
              );
            })}
          </div>
        </TabsContent>

        <TabsContent value="reviews" className="space-y-3">
          {period ? (<><Button variant="ghost" size="sm" onClick={() => setPeriod(null)}>← All reviews</Button><ReviewForm data={data} period={period} onDone={async () => { setPeriod(null); await reload(); }} /></>) : (
            <>
              {reviewPeriods.length === 0 && <Empty>No periodic reviews are scheduled for this record yet.</Empty>}
              {reviewPeriods.map((p) => {
                const r = data.reviews.find((x) => x.period_key === p.key);
                return (
                  <Card key={p.key}><CardContent className="p-4 text-sm space-y-2">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <div><p className="font-semibold">{p.label}</p><p className="text-xs text-muted-foreground">{fmt(p.from)} – {fmt(p.to)} · due {fmt(p.due)}</p></div>
                      <div className="flex items-center gap-2"><Stage stage={r?.status === 'submitted' ? 'completed' : p.state === 'overdue' ? 'not_allocated' : 'draft'} label={r?.status === 'submitted' ? 'Done' : words(r ? 'draft' : p.state)} />{can.review && p.open && r?.status !== 'submitted' && <Button size="sm" onClick={() => setPeriod(p)}>{r ? 'Continue' : 'Review now'}</Button>}</div>
                    </div>
                    {r?.status === 'submitted' && (
                      <>
                        <p>By {r.reviewer_name} on {fmt(r.submitted_at)}{r.interim_score !== null ? ` · interim score ${r.interim_score} / ${maxRating}` : ''} · KRA version {r.version}</p>
                        <ul className="divide-y border rounded-lg">{r.items.map((x) => <li key={x.item_key} className="p-2"><strong>{x.title}</strong> ({x.weightage}%) — {x.achievement}{x.rating ? ` · rating ${x.rating}` : ''}<br />{x.comment}</li>)}</ul>
                        {[['Summary', r.summary], ['Gaps', r.gaps], ['Corrective actions', r.corrective_actions], ['Secondary reviewer', r.secondary_comment]].map(([k, v]) => (v ? <p key={k}><span className="text-muted-foreground">{k}:</span> {v}</p> : null))}
                        {can.comment && <Button size="sm" variant="outline" onClick={() => asking('Secondary reviewer comment', 'kr_review_comment', { assignment_id: id, period_key: p.key }, 'Comment saved', { label: 'Comment' }, 'comment')}>Add comment</Button>}
                      </>
                    )}
                  </CardContent></Card>
                );
              })}
              {data.attendance && <p className="text-xs text-muted-foreground">Attendance in this cycle (context only; it never reduces a KRA score): {data.attendance.present} present · {data.attendance.half_day} half or short · {data.attendance.leave} on approved leave · {data.attendance.absent} absent.</p>}
            </>
          )}
        </TabsContent>

        <TabsContent value="self" className="space-y-3">
          {can.self ? <SelfForm data={data} onDone={reload} /> : !data.self || !data.self.submitted_at ? <Empty>{a.self_status === 'waived' ? 'HR waived the self-assessment.' : a.self_status === 'pending' ? 'The self-assessment has not been submitted yet. It opens on the date HR sets.' : 'Not available.'}</Empty> : (
            <Card><CardContent className="p-4 text-sm space-y-3">
              <p className="font-semibold">Submitted {fmt(data.self.submitted_at)} (locked)</p>
              <ul className="divide-y border rounded-lg">{data.self.items.map((x) => <li key={x.item_key} className="p-2.5"><strong>{x.title}</strong> — target {x.target}; actual {x.actual || x.actual_value} ({x.achievement_pct}%) · self-rating {x.rating}<br />{x.accomplishments}{[['Challenges', x.challenges], ['Shortfall', x.shortfall_reason], ['Additional', x.additional]].map(([k, v]) => (v ? <span key={k} className="block text-muted-foreground">{k}: {v}</span> : null))}</li>)}</ul>
              {Object.entries(data.self.overall).filter(([, v]) => v).map(([k, v]) => <p key={k}><span className="text-muted-foreground">{words(k)}:</span> {v}</p>)}
            </CardContent></Card>
          )}
          {data.self?.supplements?.length > 0 && <Card><CardContent className="p-4 text-sm space-y-1"><p className="font-semibold">Clarifications and supplementary comments</p>{data.self.supplements.map((s, i) => <p key={i}>{fmt(s.at)} · {s.name}: {s.question ? <em>{s.question}</em> : s.comment}</p>)}</CardContent></Card>}
          <div className="flex gap-2">
            {can.supplement && <Button size="sm" variant="outline" onClick={() => asking('Supplementary comment', 'kr_self_supplement', { assignment_id: id }, 'Comment added', { label: 'Comment' }, 'comment')}>Add supplementary comment</Button>}
            {can.clarify && <Button size="sm" variant="outline" onClick={() => asking('Ask for clarification', 'kr_clarify', { assignment_id: id }, 'Question sent', { label: 'Question' }, 'question')}>Ask for clarification</Button>}
          </div>
        </TabsContent>

        <TabsContent value="assessment" className="space-y-3">
          {data.score && data.score.final_score !== null && (
            <Card className="border-2 border-primary/40"><CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div><p className="text-xs text-muted-foreground">{data.score.finalized_at ? `Final score · ${data.score.finalized_by_name || 'published'} on ${fmt(data.score.finalized_at)}` : 'Provisional score (not yet final)'}</p><p data-testid="final-score" className="text-3xl font-bold">{data.score.final_score} <span className="text-base font-normal text-muted-foreground">/ {maxRating}</span></p><p className="font-semibold">{data.score.category}</p></div>
                <p className="text-sm text-muted-foreground">KRA score {data.score.kra_score}{data.score.competency_score !== null ? ` · Competency ${data.score.competency_score}` : ''}</p>
              </div>
              <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-muted-foreground"><th className="py-1">KRA</th><th>Weightage</th><th>Rating</th><th>Contribution</th></tr></thead><tbody>{data.score.breakdown.map((b) => <tr key={b.item_key} className="border-t"><td className="py-1">{b.title}</td><td>{b.weightage}%</td><td>{b.rating}</td><td>{b.contribution}</td></tr>)}</tbody></table></div>
              {data.score.moderation?.length > 0 && <div className="text-sm"><p className="font-semibold">Moderation</p>{data.score.moderation.map((m, i) => <p key={i}>{m.title}: {m.from} → {m.to} by {m.by_name} — {m.reason}</p>)}</div>}
              <div className="flex flex-wrap gap-2">
                {can.finalize && <Button size="sm" onClick={() => { if (window.confirm('Finalise and publish this result to the employee?')) run('kr_finalize', { assignment_id: id }, 'Result published'); }}>Finalise &amp; publish</Button>}
                {can.dispute && <Button size="sm" variant="outline" onClick={() => asking('Disagree with this assessment', 'kr_dispute', { assignment_id: id }, 'Sent to HR', { label: 'What you disagree with, and why' })}>Raise a disagreement</Button>}
              </div>
            </CardContent></Card>
          )}
          {can.moderate && data.manager && (
            <Card><CardContent className="p-4 space-y-3">
              <p className="font-semibold">Moderation — every change needs a reason</p>
              {data.manager.items.map((x) => (
                <div key={x.item_key} className="grid sm:grid-cols-3 gap-2 items-end">
                  <p className="text-sm">{x.title} <span className="text-muted-foreground">(manager: {x.rating})</span></p>
                  <Rating label={`New rating for ${x.title}`} scale={cycle.scale} value={mod[x.item_key]?.rating ?? x.rating} onChange={(v) => setMod({ ...mod, [x.item_key]: { ...mod[x.item_key], rating: v } })} />
                  <input aria-label={`Reason for ${x.title}`} className={inputCls} placeholder="Reason for change" value={mod[x.item_key]?.reason || ''} onChange={(ev) => setMod({ ...mod, [x.item_key]: { rating: x.rating, ...mod[x.item_key], reason: ev.target.value } })} />
                </div>
              ))}
              <div className="flex justify-end"><Button size="sm" onClick={async () => { const changes = Object.entries(mod).map(([item_key, v]) => ({ item_key, ...v })); if (await run('kr_moderate', { assignment_id: id, changes }, 'Ratings moderated')) setMod({}); }}>Save moderation</Button></div>
            </CardContent></Card>
          )}
          {can.assess ? <ManagerForm data={data} onDone={reload} /> : data.manager?.submitted_at ? (
            <Card><CardContent className="p-4 text-sm space-y-3">
              <p className="font-semibold">Assessment by {data.manager.assessor_name} · {fmt(data.manager.submitted_at)}</p>
              <ul className="divide-y border rounded-lg">{data.manager.items.map((x) => <li key={x.item_key} className="p-2.5"><strong>{x.title}</strong> ({x.weightage}%) — verified {x.verified || x.verified_value} ({x.achievement_pct}%) · rating <strong>{x.rating}</strong><br />{x.remarks}{[['Strengths', x.strengths], ['To improve', x.improvements], ['Development', x.development], ['Justification', x.justification]].map(([k, v]) => (v ? <span key={k} className="block text-muted-foreground">{k}: {v}</span> : null))}</li>)}</ul>
              {Object.entries(data.manager.overall).filter(([, v]) => v).map(([k, v]) => <p key={k}><span className="text-muted-foreground">{words(k)}:</span> {v}</p>)}
              {data.manager.confidential_note && <p className="rounded bg-amber-50 dark:bg-amber-950/40 p-2">Confidential note: {data.manager.confidential_note}</p>}
              {data.manager.history?.length > 0 && <details><summary className="cursor-pointer text-muted-foreground">Earlier submitted versions ({data.manager.history.length})</summary>{data.manager.history.map((h, i) => <p key={i}>{fmt(h.submitted_at)} · score {h.final_score ?? '—'} · reopened: {h.reason}</p>)}</details>}
            </CardContent></Card>
          ) : !data.score && <Empty>{a.status === 'completed' ? 'No result.' : relation.own ? 'Your result appears here once the assessment is final.' : 'The manager assessment has not been submitted.'}</Empty>}
        </TabsContent>

        {(can.pip || data.pips.length > 0) && (
          <TabsContent value="pip" className="space-y-3">
            <Pips plans={data.pips} userId={userId} isHr={relation.hr} onChanged={reload} onEdit={setPipEdit} />
            {can.pip && items.length > 0 && (pipEdit !== null || !data.pips.some((p) => p.status !== 'closed')) && (pipEdit !== null
              ? <PipForm key={pipEdit?.id || 'new'} data={data} plan={pipEdit || null} onDone={async () => { setPipEdit(null); await reload(); }} />
              : <Button variant="outline" onClick={() => setPipEdit(false)}>Recommend an improvement plan</Button>)}
          </TabsContent>
        )}

        {can.history && (
          <TabsContent value="history" className="space-y-3">
            <Card><CardContent className="p-4 text-sm space-y-1"><p className="font-semibold">Acknowledgements and requests</p>{data.acks.length === 0 && <p className="text-muted-foreground">None yet.</p>}{data.acks.map((x) => <p key={x.id}>{fmt(x.at)} · v{x.version} · {x.name} · {words(x.action)}{x.remarks ? ` — ${x.remarks}` : ''}{x.response ? <span className="block pl-4 text-muted-foreground">{x.responded_by_name || 'Response'}: {x.response}</span> : null}</p>)}</CardContent></Card>
            {data.revisions.map((r) => (
              <Card key={r.id}><CardContent className="p-4 text-sm space-y-2">
                <div className="flex flex-wrap justify-between gap-2"><p className="font-semibold">Revision of {fmt(r.initiated_at)} (version {r.from_version} → {r.to_version || '—'})</p><Stage stage={r.status === 'applied' ? 'completed' : r.status === 'rejected' ? 'not_allocated' : 'pending_approval'} label={words(r.status)} /></div>
                <p>Reason: {r.reason} · by {r.initiator_name}{r.approver_name ? ` · decided by ${r.approver_name}` : ''} · effective {fmt(r.effective_from)}{r.remarks ? ` · ${r.remarks}` : ''}</p>
                <div className="grid sm:grid-cols-2 gap-2">{[['Previous', r.previous], ['Revised', r.proposed]].map(([k, list]) => <div key={k} className="rounded border p-2"><p className="text-xs text-muted-foreground">{k}</p>{list.map((i) => <p key={i.item_key}>{i.title}: {i.target} ({i.weightage}%)</p>)}</div>)}</div>
                {r.status === 'pending_hr' && can.decide_revision && <div className="flex gap-2"><Button size="sm" onClick={() => run('kr_revision_decide', { revision_id: r.id, approve: true }, 'Revision approved')}>Approve revision</Button><Button size="sm" variant="outline" onClick={() => asking('Reject the revision', 'kr_revision_decide', { revision_id: r.id, approve: false }, 'Rejected')}>Reject</Button></div>}
              </CardContent></Card>
            ))}
            <Card><CardContent className="p-4 text-sm space-y-2"><p className="font-semibold">Versions</p>{[...data.versions].reverse().map((v) => <details key={v.version}><summary className="cursor-pointer">Version {v.version}</summary><ul className="list-disc pl-5">{v.items.map((i) => <li key={i.item_key}>{i.title} — {i.target} · {i.weightage}%</li>)}</ul></details>)}</CardContent></Card>
          </TabsContent>
        )}
      </Tabs>
      <Ask open={ask} onClose={() => setAsk(null)} />
    </div>
  );
}
