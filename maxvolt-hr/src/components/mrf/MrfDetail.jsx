import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Loader2, Check, X, Undo2, Send, Pause, Play, CheckCircle2, Ban, CalendarClock, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { mrf, statusOf, PRIORITY_CLS, STAGES, stageIndex, fmt, labelOf } from '@/lib/mrf';
import JdPanel, { JdText } from './JdPanel';
import { printJd } from '@/lib/jdPrint';
import { SearchSelect, selectCls } from './Pickers';
import ValidationFlags from './ValidationFlags';

const CHANNELS = ['Careers page', 'LinkedIn', 'Naukri', 'Indeed', 'Employee referral', 'Campus / placement cell'];

function Progress({ status }) {
  const at = stageIndex(status);
  return (
    <ol className="flex items-center gap-1 text-[11px] overflow-x-auto pb-1" aria-label="Workflow progress">
      {STAGES.map(([k, l], i) => (
        <li key={k} className="flex items-center gap-1 shrink-0">
          <span className={`px-2.5 py-1 rounded-full border ${i < at ? 'bg-green-100 border-green-300 text-green-800' : i === at ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground'}`}>{i < at ? '✓ ' : ''}{l}</span>
          {i < STAGES.length - 1 && <span className="text-muted-foreground">›</span>}
        </li>
      ))}
    </ol>
  );
}
const Row = ({ k, v }) => (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) ? null : (
  <div className="text-sm"><span className="text-muted-foreground">{k}: </span><span className="font-medium">{Array.isArray(v) ? v.join(', ') : String(v)}</span></div>
));

/** Everything about one requisition and the actions the signed-in person may take on it (the server re-checks every one). */
export default function MrfDetail({ id, onClose, masters, onChanged, onEdit }) {
  const [rec, setRec] = useState(null);
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState(null);          // { title, needsReason, run(reason) }
  const [reason, setReason] = useState('');
  const [pub, setPub] = useState(null);          // publish dialog state
  const [extend, setExtend] = useState(null);
  const [reassign, setReassign] = useState(null);   // { hms, to, reason }
  const [pipeline, setPipeline] = useState(null);
  const [note, setNote] = useState('');
  const [count, setCount] = useState(null);       // { kind: 'reopen' | 'withdraw', n, reason, needsCount }
  const [apprDlg, setApprDlg] = useState(null);   // { list, to } — choosing who approves the JD

  const load = async () => { try { const d = await mrf('mrf_get', { id }); setRec(d.requisition); } catch (e) { toast.error(e.message); onClose(); } };
  useEffect(() => { if (id) { setRec(null); setPipeline(null); load(); mrf('mrf_pipeline', { id }).then(setPipeline).catch(() => {}); } }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Silent refresh: someone else may approve, send back or publish while this is open. Never while a dialog or action is in progress,
  // and only when something that matters changed, so the Job Description being edited is never replaced under the reader.
  const busyRef = React.useRef(false); busyRef.current = !!(busy || ask || pub || extend || reassign || count || apprDlg);
  useEffect(() => {
    if (!id) return undefined;
    const tick = async () => {
      if (document.visibilityState !== 'visible' || busyRef.current) return;
      try {
        const d = await mrf('mrf_get', { id });
        setRec((cur) => {
          if (!cur || !d.requisition) return cur;
          const k = (r) => JSON.stringify([r.status, r.jd_status, r.jd_approver_id, r.hiring_manager_id, r.approved_jd?.version, r.dh_approval?.status, r.is_published, r.positions_filled, r.number_of_positions, (r.audit || []).length, (r.jd_versions || []).length, r.recruiter_id]);
          return k(cur) === k(d.requisition) ? cur : d.requisition;
        });
      } catch { /* a missed refresh is harmless */ }
    };
    const t = setInterval(tick, 20000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [id]);

  const act = async (key, fn, okMsg) => {
    setBusy(key);
    try { const d = await fn(); if (d?.requisition) setRec((p) => ({ ...p, ...d.requisition, permissions: p?.permissions })); await load(); onChanged?.(); if (okMsg) toast.success(okMsg); }
    catch (e) { toast.error(e.message); }
    setBusy('');
  };
  if (!id) return null;
  const p = rec?.permissions || {};
  const st = rec ? statusOf(rec) : null;
  const L = (kind, v) => labelOf(masters, kind, v);
  const status = rec?.status;
  const jdPerms = { can_generate: !!p.can_generate_jd, can_edit: !!p.can_edit_jd };
  const needAsk = (title, needsReason, run, label = 'Confirm', placeholder) => { setReason(''); setAsk({ title, needsReason, run, label, placeholder }); };
  const openApprover = async () => { try { const d = await mrf('mrf_jd_approvers', {}); setApprDlg({ list: d.approvers || [], to: rec.jd_approver_id && rec.jd_approver_id !== rec.hiring_manager_id ? rec.jd_approver_id : '' }); } catch (e) { toast.error(e.message); } };
  const openReassign = async () => { try { const d = await mrf('mrf_hiring_managers', { department: rec.department }); setReassign({ hms: d.managers || [], to: '', reason: '' }); } catch (e) { toast.error(e.message); } };
  const openVacancies = Math.max(0, (Number(rec?.number_of_positions) || 1) - (Number(rec?.positions_filled) || 0));
  const flags = rec?.live_flags || rec?.validation?.flags || [];
  const allFilled = (Number(rec?.positions_filled) || 0) >= (Number(rec?.number_of_positions) || 1);
  const withdrawable = (Number(rec?.number_of_positions) || 1) - Math.max(1, Number(rec?.positions_filled) || 0);
  const override = (flag, justification) => act('override', () => mrf('mrf_override', { id, key: flag.key, justification }), 'Override recorded');

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-5xl w-[96vw] max-h-[94vh] overflow-y-auto">
        {!rec ? <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div> : (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                {rec.designation} <span className="font-mono text-sm font-normal text-muted-foreground">{rec.requisition_id}</span>
                <Badge className={st.cls}>{st.label}</Badge><Badge className={PRIORITY_CLS[rec.priority] || ''}>{L('priority', rec.priority)}</Badge>
              </DialogTitle>
            </DialogHeader>
            <Progress status={status} />

            {rec.changes_request && status === 'changes_requested' && (
              <div className="rounded-md border border-orange-300 bg-orange-50 p-3 text-sm"><b>{rec.changes_request.by_name}</b> ({rec.changes_request.from === 'hr' ? 'HR' : 'Hiring Manager'}) asked for changes: “{rec.changes_request.comment}”</div>
            )}
            {rec.rejection_reason && status === 'rejected' && <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm">Rejected: {rec.rejection_reason}</div>}
            {rec.unpublished_reason && status === 'pending_hm_approval' && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">{rec.unpublished_reason}</div>}

            {rec.exception_requested && ['draft', 'changes_requested'].includes(status) && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm"><b>{rec.exception_requested.by_name}</b> asked for an exception: “{rec.exception_requested.reason}”</div>
            )}
            {rec.dh_approval?.required && status === 'pending_hr_publication' && (
              <div className={`rounded-md border p-3 text-sm ${rec.dh_approval.status === 'approved' ? 'border-green-300 bg-green-50' : 'border-amber-300 bg-amber-50'}`}>
                {rec.dh_approval.status === 'approved' ? <>Department Head approval recorded{rec.dh_approval.by_name ? ` by ${rec.dh_approval.by_name}` : ''}.</> : <>Waiting for the Department Head{rec.department_head_name ? ` (${rec.department_head_name})` : ' — none is set, so an admin can record it'} before HR can publish.</>}
              </div>
            )}
            {flags.length > 0 && (
              <div><p className="text-sm font-semibold mb-1.5">Validation checks</p><ValidationFlags flags={flags} canOverride={!!p.can_override && !['closed', 'cancelled', 'rejected', 'published', 'on_hold'].includes(status)} onOverride={override} /></div>
            )}

            <div className="grid md:grid-cols-3 gap-4">
              <div className="rounded-lg border p-3 space-y-1">
                <p className="text-xs font-bold uppercase text-muted-foreground mb-1">Requisition</p>
                <Row k="Budget status" v={L('budget_status', rec.budget_status) || 'Not recorded'} /><Row k="Department" v={rec.department} /><Row k="Type" v={L('requisition_type', rec.requisition_type)} /><Row k="Tier" v={rec.position_tier === 'other_custom' ? rec.position_tier_custom : L('position_tier', rec.position_tier)} />
                <Row k="Vacancies" v={`${rec.number_of_positions}${rec.positions_filled ? ` (${rec.positions_filled} filled)` : ''}`} /><Row k="Applications received" v={rec.applications || ''} /><Row k="Employment" v={L('employment_type', rec.employment_type)} /><Row k="Raised by" v={rec.requested_by_name} />
                <Row k="Hiring Manager" v={rec.hiring_manager_name} /><Row k="JD approver" v={rec.jd_approver_effective_id && rec.jd_approver_effective_id !== rec.hiring_manager_id ? rec.jd_approver_name : ''} /><Row k="Reports to" v={rec.reports_to_name} /><Row k="Date" v={fmt(rec.requisition_date)} />
                <Row k="Replacing" v={rec.replaced_employee_name ? `${rec.replaced_employee_name}${rec.replaced_employee_code ? ` (${rec.replaced_employee_code})` : ''} — ${rec.replacement_reason || ''}` : ''} />
              </div>
              <div className="rounded-lg border p-3 space-y-1">
                <p className="text-xs font-bold uppercase text-muted-foreground mb-1">Requirements</p>
                <Row k="Experience" v={rec.experience_required} /><Row k="Education" v={rec.qualification} /><Row k="Specialisation" v={rec.specialisation} />
                <Row k="Required skills" v={rec.required_skills} /><Row k="Technical" v={rec.technical_skills} /><Row k="Preferred" v={rec.preferred_skills} /><Row k="Industry" v={rec.industry_experience} /><Row k="Certifications" v={rec.certifications} />
              </div>
              <div className="rounded-lg border p-3 space-y-1">
                <p className="text-xs font-bold uppercase text-muted-foreground mb-1">Compensation, location & timeline</p>
                <Row k="CTC" v={rec.ctc_min != null || rec.ctc_max != null ? `₹${Number(rec.ctc_min || 0).toLocaleString('en-IN')} – ₹${Number(rec.ctc_max || 0).toLocaleString('en-IN')} ${rec.ctc_frequency === 'monthly' ? '/ month' : 'p.a.'}${rec.disclose_ctc ? ' (public)' : ' (internal)'}` : ''} />
                <Row k="Budget reference" v={rec.budget_reference} /><Row k="Recruiter" v={rec.recruiter_name} /><Row k="Positions withdrawn" v={rec.positions_withdrawn || ''} />
                {p.hr && rec.recruiter_options && (
                  <label className="text-sm flex items-center gap-2"><span className="text-muted-foreground shrink-0">Assign recruiter</span>
                    <select className={selectCls} value={rec.recruiter_id || ''} disabled={!!busy} onChange={(ev) => act('recruiter', () => mrf('mrf_assign_recruiter', { id, recruiter_id: ev.target.value }), 'Recruiter updated')}>
                      <option value="">Not assigned</option>{rec.recruiter_options.map((o) => <option key={o.user_id} value={o.user_id}>{o.name}</option>)}
                    </select></label>
                )}
                <Row k="Location" v={rec.location} /><Row k="Arrangement" v={L('work_arrangement', rec.work_arrangement)} /><Row k="Target hiring date" v={rec.target_hire_date ? fmt(rec.target_hire_date) : ''} /><Row k="Timeline note" v={rec.timeline_justification} />
                <Row k="Channels" v={rec.publish_channels} /><Row k="Published" v={rec.published_date ? fmt(rec.published_date) : ''} />
              </div>
            </div>
            {(rec.position_overview || rec.purpose_of_hiring || (rec.key_responsibilities || []).length > 0) && (
              <div className="rounded-lg border p-3 text-sm space-y-1">
                <p className="text-xs font-bold uppercase text-muted-foreground">Job brief</p>
                {rec.position_overview && <p>{rec.position_overview}</p>}{rec.purpose_of_hiring && <p><b>Purpose:</b> {rec.purpose_of_hiring}</p>}
                {(rec.key_responsibilities || []).length > 0 && <ul className="list-disc pl-5">{rec.key_responsibilities.map((x) => <li key={x}>{x}</li>)}</ul>}
                {rec.additional_notes && <p><b>Notes:</b> {rec.additional_notes}</p>}
              </div>
            )}

            {['published', 'on_hold', 'closed'].includes(status) && pipeline && (
              <div className="rounded-lg border p-3 text-sm flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-semibold">Hiring pipeline</span>
                <span>{pipeline.total} candidate{pipeline.total === 1 ? '' : 's'}</span>
                {pipeline.by_stage.map((x) => <span key={x.stage} className="text-xs rounded-full bg-muted px-2 py-0.5">{x.stage.replace(/_/g, ' ')} {x.count}</span>)}
                <span className="text-xs text-muted-foreground">{pipeline.filled} of {pipeline.positions} positions filled</span>
                {p.sees_candidates && <a className="ml-auto text-primary underline text-xs" href={`/Recruitment?requisition=${rec.id}`}>View candidates →</a>}
              </div>
            )}

            <div>
              <p className="text-sm font-semibold mb-2">Job Description</p>
              {status === 'pending_hr_publication' || status === 'published' || status === 'on_hold'
                ? <div className="rounded-lg border bg-white p-5 max-h-[420px] overflow-y-auto"><JdText text={rec.approved_jd?.text || rec.jd_current_text} /><div className="flex gap-2 mt-3"><Button size="sm" variant="outline" onClick={() => printJd(rec, rec.approved_jd?.text || rec.jd_current_text, { letterhead: true })}>Print on letterhead</Button><Button size="sm" variant="ghost" onClick={() => printJd(rec, rec.approved_jd?.text || rec.jd_current_text, { letterhead: false })}>Print without letterhead</Button></div><p className="text-xs text-green-700 mt-3">🔒 Approved version {rec.approved_jd?.version} — locked. Only the Hiring Manager can change it (which voids the approval).</p></div>
                : null}
              {(p.can_edit_jd || ['draft', 'changes_requested', 'pending_hm_approval'].includes(status)) && (
                <JdPanel rec={rec} ensureSaved={async () => rec.id} perms={jdPerms} onUpdated={(r) => { setRec((x) => ({ ...x, ...r, permissions: x.permissions })); load(); onChanged?.(); }} />
              )}
              {!p.can_edit_jd && ['closed', 'cancelled', 'rejected'].includes(status) && <div className="rounded-lg border bg-white p-5 max-h-[420px] overflow-y-auto"><JdText text={rec.approved_jd?.text || rec.jd_current_text} /></div>}
            </div>

            {/* actions */}
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {p.can_set_jd_approver && <Button variant="outline" onClick={openApprover}>{rec.jd_approver_id && rec.jd_approver_id !== rec.hiring_manager_id ? 'Change JD approver' : 'Choose JD approver'}</Button>}
              {p.can_reassign_hm && <Button variant="outline" onClick={openReassign}>Change Hiring Manager</Button>}
              {p.can_dh_decide && (
                <>
                  <Button className="bg-green-600 hover:bg-green-600 hover:brightness-95" disabled={!!busy} onClick={() => act('dh', () => mrf('mrf_dh_decide', { id, action: 'approve' }), 'Approved')}><Check className="w-4 h-4 mr-1.5" />Approve as Department Head</Button>
                  <Button variant="outline" onClick={() => needAsk('Send this requisition back (the JD approval is voided)', true, (r) => mrf('mrf_dh_decide', { id, action: 'send_back', comment: r }), 'Send back')}><Undo2 className="w-4 h-4 mr-1.5" />Send back</Button>
                </>
              )}
              {p.publisher && ['closed', 'cancelled', 'rejected'].includes(status) && <Button variant="outline" onClick={() => setCount({ kind: 'reopen', n: allFilled ? '1' : '', reason: '', needsCount: allFilled })}><Play className="w-4 h-4 mr-1.5" />Reopen</Button>}
              {p.publisher && ['published', 'on_hold', 'pending_hr_publication'].includes(status) && withdrawable > 0 && <Button variant="outline" onClick={() => setCount({ kind: 'withdraw', n: '1', reason: '', needsCount: true })}>Withdraw positions</Button>}
              {p.can_edit_details && <Button variant="outline" onClick={() => onEdit?.(rec)}><Pencil className="w-4 h-4 mr-1.5" />Edit details{status === 'changes_requested' ? ' & resubmit' : ''}</Button>}
              {p.can_decide && (
                <>
                  <Button className="bg-green-600 hover:bg-green-600 hover:brightness-95" disabled={!!busy} onClick={() => act('approve', () => mrf('mrf_hm_decide', { id, action: 'approve', version: (rec.jd_versions || []).length }), 'Job Description approved — sent to HR for publication')}>
                    {busy === 'approve' ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Check className="w-4 h-4 mr-1.5" />}Approve JD
                  </Button>
                  <Button variant="outline" onClick={() => needAsk('Request changes to the requisition details', true, (r) => mrf('mrf_hm_decide', { id, action: 'request_changes', comment: r }), 'Send back')}><Undo2 className="w-4 h-4 mr-1.5" />Request changes</Button>
                  <Button variant="destructive" onClick={() => needAsk('Reject this requisition', true, (r) => mrf('mrf_hm_decide', { id, action: 'reject', comment: r }), 'Reject')}><X className="w-4 h-4 mr-1.5" />Reject</Button>
                </>
              )}
              {p.publisher && status === 'pending_hr_publication' && (
                <>
                  <Button disabled={!!busy} onClick={() => setPub({ channels: ['Careers page'], deadline: '', notes: rec.hr_notes || '' })}><Send className="w-4 h-4 mr-1.5" />Publish</Button>
                  <Button variant="outline" onClick={() => needAsk('Return for corrections (to the creator)', true, (r) => mrf('mrf_hr_action', { id, action: 'return', to: 'creator', comment: r }), 'Return')}><Undo2 className="w-4 h-4 mr-1.5" />Return to creator</Button>
                  <Button variant="outline" onClick={() => needAsk('Send a JD change request to the Hiring Manager (the approval is voided)', true, (r) => mrf('mrf_hr_action', { id, action: 'return', to: 'hiring_manager', comment: r }), 'Send')}>Propose JD change</Button>
                </>
              )}
              {p.publisher && ['published', 'pending_hr_publication'].includes(status) && <Button variant="outline" onClick={() => needAsk('Put this requisition on hold', false, (r) => mrf('mrf_status', { id, to: 'on_hold', reason: r }), 'Put on hold')}><Pause className="w-4 h-4 mr-1.5" />Hold</Button>}
              {p.publisher && status === 'on_hold' && <Button variant="outline" onClick={() => act('resume', () => mrf('mrf_status', { id, to: 'resume' }), 'Resumed')}><Play className="w-4 h-4 mr-1.5" />Resume</Button>}
              {p.publisher && ['published', 'on_hold', 'pending_hr_publication'].includes(status) && (
                <>
                  <Button variant="outline" className="text-emerald-700" onClick={() => (rec.number_of_positions > 1
                    ? needAsk(`How many of the ${openVacancies} open positions were filled?`, true, (r) => mrf('mrf_status', { id, to: 'filled', count: Number(r) || 0 }), 'Save', 'Number filled (e.g. 1)')
                    : needAsk('Mark this requisition as filled', false, (r) => mrf('mrf_status', { id, to: 'filled', reason: r }), 'Mark filled'))}><CheckCircle2 className="w-4 h-4 mr-1.5" />Filled</Button>
                  <Button variant="outline" onClick={() => needAsk('Close this requisition without filling', false, (r) => mrf('mrf_status', { id, to: 'closed', reason: r }), 'Close')}>Close</Button>
                  <Button variant="outline" onClick={() => setExtend({ date: rec.target_hire_date || '', note: '' })}><CalendarClock className="w-4 h-4 mr-1.5" />Target date</Button>
                </>
              )}
              {(p.publisher || (p.creator && ['draft', 'pending_hm_approval', 'changes_requested'].includes(status))) && !['closed', 'cancelled', 'rejected'].includes(status) && (
                <Button variant="ghost" className="text-red-600" onClick={() => needAsk('Cancel this requisition', true, (r) => mrf('mrf_status', { id, to: 'cancelled', reason: r }), 'Cancel requisition')}><Ban className="w-4 h-4 mr-1.5" />Cancel</Button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <Input className="flex-1 min-w-[220px]" value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Add a comment (kept in the audit trail)" aria-label="Comment" />
              <Button variant="outline" disabled={!!busy || note.trim().length < 2} onClick={() => act('comment', () => mrf('mrf_comment', { id, text: note.trim() }), 'Comment added').then(() => setNote(''))}>Comment</Button>
            </div>

            <details className="text-xs">
              <summary className="cursor-pointer font-medium">Audit trail ({(rec.audit || []).length})</summary>
              <ul className="mt-2 space-y-1 max-h-64 overflow-y-auto">
                {[...(rec.audit || [])].reverse().map((a, i) => (
                  <li key={i} className="border-l-2 pl-2"><span className="text-muted-foreground">{fmt(a.at, true)}</span> · <b>{a.by_name}</b> · {a.action.replace(/_/g, ' ')}{a.detail ? ` — ${a.detail}` : ''}
                    {(a.changes || []).slice(0, 12).map((c, j) => <div key={j} className="pl-3 text-muted-foreground">{c.field}: {JSON.stringify(c.from)} → {JSON.stringify(c.to)}</div>)}</li>
                ))}
              </ul>
            </details>
          </>
        )}

        {/* reason / confirm dialog */}
        <Dialog open={!!ask} onOpenChange={(o) => !o && setAsk(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>{ask?.title}</DialogTitle></DialogHeader>
            <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={ask?.placeholder || (ask?.needsReason ? 'Reason / comment (required)' : 'Note (optional)')} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setAsk(null)}>Back</Button>
              <Button disabled={!!busy || (ask?.needsReason && reason.trim().length < 3)} onClick={async () => { const a = ask; setAsk(null); await act('ask', () => a.run(reason.trim()), 'Done'); }}>{ask?.label}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!count} onOpenChange={(o) => !o && setCount(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>{count?.kind === 'reopen' ? 'Reopen requisition' : 'Withdraw positions'}</DialogTitle></DialogHeader>
            {count && (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">{count.kind === 'reopen' ? (rec?.approved_jd ? 'It goes back to HR publication.' : 'It goes back to the creator to be checked and submitted again.') : `Up to ${withdrawable} position(s) can be withdrawn.`}</p>
                {(count.needsCount || count.kind === 'reopen') && <div><label className="text-xs font-medium">{count.kind === 'reopen' ? `Positions to add${count.needsCount ? ' (required: all are filled)' : ' (optional)'}` : 'Positions to withdraw'}</label><Input type="number" min={count.needsCount ? 1 : 0} value={count.n} onChange={(ev) => setCount({ ...count, n: ev.target.value })} /></div>}
                <Input placeholder="Reason (required)" value={count.reason} onChange={(ev) => setCount({ ...count, reason: ev.target.value })} />
              </div>
            )}
            <DialogFooter><Button disabled={!!busy || (count?.reason || '').trim().length < 3 || (count?.needsCount && !(Number(count?.n) >= 1))} onClick={async () => { const x = count; setCount(null); await act('count', () => mrf('mrf_status', { id, to: x.kind === 'reopen' ? 'reopen' : 'withdraw_positions', count: Number(x.n) || 0, reason: x.reason.trim() }), x.kind === 'reopen' ? 'Reopened' : 'Positions withdrawn'); }}>Confirm</Button></DialogFooter>
          </DialogContent>
        </Dialog>

        {/* publish dialog */}
        <Dialog open={!!pub} onOpenChange={(o) => !o && setPub(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>Publish requisition</DialogTitle></DialogHeader>
            {pub && (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">The approved Job Description is published exactly as approved. HR cannot change it here.</p>
                <div className="grid grid-cols-2 gap-1.5">{CHANNELS.map((c) => (
                  <label key={c} className="flex items-center gap-2"><input type="checkbox" checked={pub.channels.includes(c)} onChange={(e) => setPub({ ...pub, channels: e.target.checked ? [...pub.channels, c] : pub.channels.filter((x) => x !== c) })} />{c}</label>
                ))}</div>
                <div><label className="text-xs font-medium">Application deadline (optional)</label><Input type="date" value={pub.deadline} onChange={(e) => setPub({ ...pub, deadline: e.target.value })} /></div>
                <div><label className="text-xs font-medium">Publication notes</label><Input value={pub.notes} onChange={(e) => setPub({ ...pub, notes: e.target.value })} /></div>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => act('save_unpub', () => mrf('mrf_hr_action', { id, action: 'save_unpublished', channels: pub.channels, notes: pub.notes }), 'Saved without publishing').then(() => setPub(null))}>Save unpublished</Button>
              <Button disabled={!!busy || !pub?.channels.length} onClick={async () => { const x = pub; setPub(null); await act('publish', () => mrf('mrf_hr_action', { id, action: 'publish', channels: x.channels, application_deadline: x.deadline, notes: x.notes }), 'Published'); }}>Publish</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!apprDlg} onOpenChange={(o) => !o && setApprDlg(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>Who approves the Job Description?</DialogTitle></DialogHeader>
            {apprDlg && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">By default you approve it yourself. Choose someone else and only they can approve, reject or send it back. You still own and edit the JD. Possible until it is approved.</p>
                <SearchSelect value={apprDlg.to} onChange={(v) => setApprDlg({ ...apprDlg, to: v })} placeholder="Select the approver"
                  options={apprDlg.list.map((m) => ({ value: m.user_id, label: m.name, sub: [m.designation, m.department].filter(Boolean).join(' · '), badge: m.direct_reports > 0 ? 'Manager' : '' }))} />
              </div>
            )}
            <DialogFooter>
              {apprDlg && <Button variant="outline" onClick={async () => { setApprDlg(null); await act('approver', () => mrf('mrf_set_jd_approver', { id, approver_id: '' }), 'You will approve the JD yourself'); }}>I will approve it</Button>}
              <Button disabled={!apprDlg?.to} onClick={async () => { const x = apprDlg; setApprDlg(null); await act('approver', () => mrf('mrf_set_jd_approver', { id, approver_id: x.to }), 'JD approver set'); }}>Set approver</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!reassign} onOpenChange={(o) => !o && setReassign(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>Change Hiring Manager</DialogTitle></DialogHeader>
            {reassign && (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">Only possible before the Job Description is approved. The new Hiring Manager must belong to {rec?.department}.</p>
                <SearchSelect value={reassign.to} onChange={(v) => setReassign({ ...reassign, to: v })} placeholder="Select the new Hiring Manager"
                  options={reassign.hms.filter((m) => m.user_id !== rec?.hiring_manager_id).map((m) => ({ value: m.user_id, label: m.name, sub: m.designation, badge: m.is_head ? 'Dept head' : m.direct_reports > 0 ? 'Manager' : '' }))} />
                <Input placeholder="Reason (required)" value={reassign.reason} onChange={(e) => setReassign({ ...reassign, reason: e.target.value })} />
              </div>
            )}
            <DialogFooter><Button disabled={!reassign?.to || (reassign?.reason || '').trim().length < 3} onClick={async () => { const x = reassign; setReassign(null); await act('reassign', () => mrf('mrf_reassign_hm', { id, hiring_manager_id: x.to, reason: x.reason }), 'Hiring Manager changed'); }}>Change</Button></DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!extend} onOpenChange={(o) => !o && setExtend(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader><DialogTitle>Change target hiring date</DialogTitle></DialogHeader>
            {extend && <div className="space-y-2"><Input type="date" value={extend.date} onChange={(e) => setExtend({ ...extend, date: e.target.value })} /><Input placeholder="Note (optional)" value={extend.note} onChange={(e) => setExtend({ ...extend, note: e.target.value })} /></div>}
            <DialogFooter><Button disabled={!extend?.date} onClick={async () => { const x = extend; setExtend(null); await act('extend', () => mrf('mrf_extend_target', { id, date: x.date, note: x.note }), 'Target date updated'); }}>Save</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
