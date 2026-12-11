import React, { useCallback, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Loader2, Pencil, Download, CheckCircle2, Circle, Clock, XCircle, AlertTriangle } from 'lucide-react';
import { openPdfBlob } from '@/utils/letterhead';
import { safeDate, serverDate } from '@/lib/dateUtils';
import { offerTerms } from '@/lib/offerSummary';

const call = async (name, args) => { const r = await base44.functions.invoke(name, args); return r?.data || r; };
const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const day = (d) => (d ? safeDate(d, 'dd MMM yyyy') : '');
const ICON = { done: [CheckCircle2, 'text-green-600'], waiting: [Clock, 'text-amber-600'], bad: [XCircle, 'text-red-600'], none: [Circle, 'text-gray-300'] };

/** Where the offer stands, step by step. */
function steps(c, approval) {
  const sent = ['offered', 'offer_accepted', 'offer_declined', 'joined'].includes(c.status);
  const docs = c.doc_collection_status === 'verified' ? ['done', 'Verified']
    : c.doc_collection_sent_at ? [c.doc_collection_status === 'rejected' ? 'bad' : 'waiting', `Requested · ${String(c.doc_collection_status || 'pending').replace(/_/g, ' ')}`] : ['none', 'Not requested'];
  const ok = !approval ? ['none', 'Not requested']
    : approval.status === 'approved' ? ['done', `Approved by ${approval.approver_name}`]
    : approval.status === 'rejected' ? ['bad', `Rejected by ${approval.approver_name}${approval.remarks ? `: ${approval.remarks}` : ''}`]
    : ['waiting', `Waiting for ${approval.approver_name} since ${serverDate(approval.requested_at)}`];
  const expired = c.status === 'offered' && c.offer_valid_till && new Date(c.offer_valid_till) < new Date();
  const letter = sent ? ['done', `Sent${c.offer_letter_date ? ` on ${serverDate(c.offer_letter_date)}` : ''}${c.offer_recipient_email ? ` to ${c.offer_recipient_email}` : ''}`] : ['none', 'Not sent yet'];
  const reply = c.status === 'offer_declined' ? ['bad', 'Declined']
    : ['offer_accepted', 'joined'].includes(c.status) ? ['done', `Accepted${c.offer_accepted_at ? ` on ${serverDate(c.offer_accepted_at)}` : ''}`]
    : expired ? ['bad', `No reply; the offer expired on ${serverDate(c.offer_valid_till)}`]
    : c.status === 'offered' ? ['waiting', `Waiting${c.offer_valid_till ? ` · valid till ${serverDate(c.offer_valid_till)}` : ''}`] : ['none', '—'];
  const joined = c.status === 'joined' ? ['done', `Joined${c.employee_code ? ` · ${c.employee_code}` : ''}`] : ['none', c.employee_user_id ? 'Onboarding in progress' : '—'];
  return [['Documents', docs], ['Approval', ok], ['Offer letter', letter], ['Candidate’s reply', reply], ['Joining', joined]];
}

/** The terms of the saved form that differ from the letter the candidate received. */
function changedSinceSent(terms, history) {
  const last = history.find((h) => h.status === 'sent')?.terms;
  if (!last || !terms) return [];
  const names = { salutation: 'title', designation: 'designation', department: 'department', location: 'location', joining_date: 'joining date', annual_ctc: 'CTC', medical_contribution: 'medical', offer_valid_days: 'validity', offer_note: 'note' };
  return Object.entries(names).filter(([k]) => terms[k] !== undefined && String(terms[k] ?? '') !== String(last[k] ?? '')).map(([, v]) => v);
}

// Read-only view of one offer: its status, its details, every version of the letter and what was done to it.
export default function OfferDetails({ candidate, canEdit, onEdit, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const id = candidate.id;

  const load = useCallback(async () => {
    setError('');
    try {
      const [context, options, history, audit, approval] = await Promise.all([
        call('of_context', { candidate_id: id }), call('of_options', {}), call('of_history', { candidate_id: id }),
        call('of_audit', { candidate_id: id }), call('of_approval_status', { candidate_id: id }),
      ]);
      const c = context.candidate;
      const t = offerTerms(c);
      const salary = t.annual_ctc > 0 && !t.internship
        ? (c.status !== 'selected' && c.status !== 'interview_done' && c.salary) || (await call('of_calculate', { annual_ctc: t.annual_ctc, medical_contribution: c.offer_draft?.medical_contribution || 0, salary_overrides: c.offer_draft?.salary_overrides || {} })).salary
        : null;
      setData({ c, options, history: history.history || [], audit: audit.audit || [], approval: approval.current || null, salary, terms: t });
    } catch (e) { setError(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const download = async (dispatchId) => {
    try { const d = await call('of_download', { id: dispatchId }); openPdfBlob(d.base64, d.filename, { download: true }); }
    catch (e) { toast.error(e.message); }
  };

  if (error) return <div className="space-y-3 py-4"><p className="text-sm text-red-600">{error}</p><Button variant="outline" size="sm" onClick={load}>Try again</Button></div>;
  if (!data) return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-green-600" /></div>;

  const { c, options, history, audit, approval, salary, terms } = data;
  const draft = c.offer_draft || {};
  const managerId = draft.reporting_manager_id || c.reporting_manager_id;
  const manager = managerId === 'none' ? 'No reporting manager' : options.managers.find((m) => m.id === managerId)?.name || c.reporting_to;
  const copies = [...new Set([...(options.hr_cc || []), ...(draft.cc_emails || [])])];
  const changed = ['offered', 'offer_declined'].includes(c.status) ? changedSinceSent(c.offer_draft, history) : [];
  const details = [
    ['Title and name', [draft.salutation || c.salutation, c.full_name].filter(Boolean).join(' ')], ['Email', c.email], ['Contact number', c.phone],
    ['Designation', terms.designation], ['Department', terms.department], ['Office / location', terms.location && `${terms.location}${draft.is_remote ?? c.is_remote ? ' (remote)' : ''}`],
    ['Employment type', draft.employment_type || c.employment_type], ['Reporting manager', manager],
    ...(terms.internship ? [['Letter', 'Internship offer letter'], ['Internship', `${day(terms.joining_date)} to ${day(terms.end_date)}`], ['Monthly stipend', terms.stipend ? `₹${fmt(terms.stipend)}` : '']] : [['Date of joining', day(terms.joining_date)]]),
    ...(terms.internship || !(draft.offer_note || c.offer_note) ? [] : [['Note on the letter', draft.offer_note ?? c.offer_note]]),
    ['Offer issue date', day(c.offer_issue_date || draft.issue_date)], ['Valid for', draft.offer_valid_days ? `${draft.offer_valid_days} days` : ''], ['Reference', c.offer_ref],
    ...(terms.internship ? [] : [['Annual CTC', terms.annual_ctc ? `₹${fmt(terms.annual_ctc)}` : '']]), ['Expected by candidate', terms.expected_ctc ? `₹${fmt(terms.expected_ctc)}` : ''], ['CC on the offer email', copies.join(', ')],
  ].filter(([k, v]) => v || !['Reference', 'Expected by candidate'].includes(k));

  return (
    <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
      <div className="border rounded-lg divide-y">
        {steps(c, approval).map(([name, [state, text]]) => {
          const [Icon, tone] = ICON[state];
          return <div key={name} className="flex items-start gap-2 px-3 py-2 text-xs"><Icon className={`w-4 h-4 flex-shrink-0 ${tone}`} /><span className="w-28 flex-shrink-0 font-semibold text-gray-700">{name}</span><span className="text-gray-600 min-w-0 break-words">{text}</span></div>;
        })}
      </div>
      {changed.length > 0 && <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900"><AlertTriangle className="w-4 h-4 flex-shrink-0" />The saved details differ from the letter last sent ({changed.join(', ')}). Send the offer again for the candidate to receive them.</p>}

      <dl className="grid sm:grid-cols-2 gap-x-4 gap-y-2 border rounded-lg p-3">
        {details.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-gray-500">{label}</dt><dd className={`text-sm break-words ${value ? 'text-gray-900' : 'text-amber-700'}`}>{value || 'Not entered'}</dd></div>)}
      </dl>

      {salary?.rows && (
        <div className="border rounded-lg overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="bg-gray-100"><th className="text-left px-3 py-1.5">Salary</th><th className="text-right px-3 py-1.5">Annual (₹)</th><th className="text-right px-3 py-1.5">Monthly (₹)</th></tr></thead>
            <tbody>
              {[...salary.rows.earnings, ['Gross salary', salary.gross_annual, salary.gross_monthly], ...salary.rows.deductions, ['Net salary', salary.net_annual, salary.net_monthly], ...salary.rows.contributions, ['CTC', salary.gross_annual + salary.contribution_annual, salary.monthly_ctc]].map(([l, a, m]) => (
                <tr key={l} className={`border-t ${['Gross salary', 'Net salary', 'CTC'].includes(l) ? 'font-semibold bg-gray-50' : ''}`}><td className="px-3 py-1">{l}</td><td className="px-3 py-1 text-right">{fmt(a)}</td><td className="px-3 py-1 text-right">{fmt(m)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="border rounded-lg">
        <p className="px-3 py-2 text-xs font-semibold text-gray-600 bg-gray-50">Letters generated and sent</p>
        {history.length === 0 ? <p className="p-3 text-xs text-gray-400">Nothing generated or sent yet.</p> : history.map((h) => (
          <div key={h.id} className="px-3 py-2 border-t flex items-center gap-3 text-xs">
            <span className={`px-2 py-0.5 rounded-full capitalize ${h.status === 'sent' ? 'bg-green-100 text-green-700' : h.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'}`}>{h.status.replace(/_/g, ' ')}</span>
            <span className="flex-1 min-w-0 break-words">v{h.version} · {serverDate(h.created_at, true)} · {h.annual_ctc ? `₹${fmt(h.annual_ctc)}` : `₹${fmt(h.monthly_gross)} a month`} · {h.by_name}{h.recipient_email ? ` · to ${h.recipient_email}` : ''}{h.cc?.length ? ` · CC ${h.cc.join(', ')}` : ''}{h.error ? ` · ${h.error}` : ''}</span>
            {h.has_pdf && <button type="button" onClick={() => download(h.id)} className="text-primary flex items-center gap-1"><Download className="w-3 h-3" />PDF</button>}
          </div>
        ))}
      </div>
      {audit.length > 0 && (
        <details className="border rounded-lg">
          <summary className="px-3 py-2 text-xs font-semibold text-gray-600 bg-gray-50 cursor-pointer">Activity ({audit.length})</summary>
          {audit.map((a) => <p key={a.id} className="px-3 py-1.5 border-t text-xs text-gray-600"><b className="capitalize">{String(a.action).replace(/_/g, ' ')}</b> · {a.by_name || '—'} · {serverDate(a.at, true)}{a.fields?.length ? ` · changed: ${a.fields.map((f) => f.replace(/_/g, ' ')).join(', ')}` : ''}{a.reason ? ` · ${a.reason}` : ''}{a.remarks ? ` · ${a.remarks}` : ''}</p>)}
        </details>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Close</Button>
        {canEdit && c.status !== 'joined' && <Button onClick={() => onEdit(c)} className="bg-green-600 hover:bg-green-600 hover:brightness-95 text-white"><Pencil className="w-4 h-4 mr-2" />Edit offer</Button>}
      </div>
      {c.status === 'joined' && <p className="text-xs text-gray-500">This candidate has joined, so the offer can no longer be changed.</p>}
      {c.status === 'offer_accepted' && canEdit && <p className="text-xs text-amber-700">The candidate has accepted. Sending a changed offer asks them to accept again.</p>}
    </div>
  );
}
