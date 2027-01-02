import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { Loader2, Send, Eye, Save, FileDown, Download, Copy, CheckCircle2, Plus, X, History, Paperclip, ClipboardList, Mail } from 'lucide-react';
import { openPdfBlob } from '@/utils/letterhead';
import { serverDate } from '@/lib/dateUtils';
import ApprovalSection from './ApprovalSection';
import WorkLocationSelect from '@/components/common/WorkLocationSelect';

const fmt = (n) => Number(n || 0).toLocaleString('en-IN');
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[A-Za-z]{2,}$/;
const PHONE = /^\+?[\d\s-]{10,15}$/;
const NO_MANAGER = 'No reporting manager';
const SELECT = 'w-full h-9 border rounded-md px-2 text-sm bg-white disabled:bg-gray-100';
const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const blank = () => ({
  salutation: '', full_name: '', email: '', phone: '', department: '', designation: '', employment_type: 'Permanent', location: '', is_remote: false, reporting_manager_id: '',
  joining_date: '', issue_date: today(), offer_valid_days: 7, annual_ctc: '', medical_contribution: 0, recipient_email: '', cc_emails: [], attachments: [],
  letter_kind: 'offer', internship_end_date: '', stipend_monthly: '', internship_benefit: 'Medical Insurance', offer_note: '',
});
/** "6 Months", "1 Month 15 Days": as the internship letter prints it. */
const tenure = (start, end) => {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start || ''), b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(end || '');
  if (!a || !b || end <= start) return '';
  let months = (b[1] - a[1]) * 12 + (b[2] - a[2]), days = b[3] - a[3];
  if (days < 0) { months -= 1; days += new Date(Date.UTC(Number(b[1]), Number(b[2]) - 1, 0)).getUTCDate(); }
  const unit = (n, w) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : '');
  return [unit(months, 'Month'), unit(days, 'Day')].filter(Boolean).join(' ');
};
const COMPONENTS = ['basic', 'hra', 'conveyance', 'bonus', 'pf_emp', 'pf_employer', 'esi_emp', 'esi_employer'];
const blankComp = (o) => ({ ...Object.fromEntries(COMPONENTS.map((k) => [k, o?.[k] ?? ''])), pf: o?.pf !== false });
const ACTIONS = { direct_created: 'Direct offer created', edited: 'Offer details edited', generated: 'Letter generated', sent: 'Offer sent', link_resent: 'Acceptance link resent', send_failed: 'Sending failed', accepted: 'Accepted by the candidate', declined: 'Marked declined', onboarding_started: 'Onboarding started', onboarding_cancelled: 'Onboarding cancelled', joined: 'Joined', employee_linked: 'Linked to an employee profile', documents_requested: 'Documents requested', documents_reminded: 'Document reminder sent', documents_request_failed: 'Document request email failed', approval_requested: 'Approval requested', approval_approved: 'Approved', approval_rejected: 'Approval rejected', approval_cancelled: 'Approval request withdrawn' };
const call = async (name, args) => { const r = await base44.functions.invoke(name, args); return r?.data || r; };

const Section = ({ title, children }) => (
  <div className="border rounded-lg p-3 space-y-3"><p className="text-xs font-semibold text-gray-700 uppercase tracking-wide">{title}</p>{children}</div>
);

// The one offer form, used for direct offers and for candidates from recruitment. The salary break-up is worked out by the
// server, and the letter is built by the same template for both.
export default function OfferBuilder({ candidateId = null, canOverride, onClose, onRefresh }) {
  const [id, setId] = useState(candidateId);
  const [candidate, setCandidate] = useState(null);
  const [source, setSource] = useState(candidateId ? '' : 'direct');
  const [requisition, setRequisition] = useState(null);
  const [options, setOptions] = useState(null);
  const [form, setForm] = useState(blank);
  const [comp, setComp] = useState(blankComp);
  const [manager, setManager] = useState('');
  const [salary, setSalary] = useState(null);
  const [calcError, setCalcError] = useState('');
  const [ccText, setCcText] = useState('');
  const [people, setPeople] = useState([]);
  const [history, setHistory] = useState([]);
  const [audit, setAudit] = useState([]);
  const [approval, setApproval] = useState(null);
  const [busy, setBusy] = useState('');
  const [sent, setSent] = useState(null);
  const [problems, setProblems] = useState([]);
  const [loadError, setLoadError] = useState('');

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setC = (k, v) => setComp((c) => ({ ...c, [k]: v }));
  const direct = source === 'direct';
  const intern = form.letter_kind === 'internship';
  const letterName = intern ? 'Internship offer letter' : 'Offer letter';
  // an internship offer is for an intern; the stipend takes the place of the salary
  const chooseKind = (kind) => setForm((f) => ({
    ...f, letter_kind: kind,
    ...(kind === 'internship' ? { employment_type: 'Intern', designation: f.designation || 'Intern' } : f.employment_type === 'Intern' ? { employment_type: 'Permanent' } : {}),
  }));
  const verified = candidate?.doc_collection_status === 'verified';
  const managerLabel = (m) => `${m.name}${m.code ? ` (${m.code})` : ''}`;

  const loadTrail = (cid) => {
    if (!cid) return;
    call('of_history', { candidate_id: cid }).then((d) => setHistory(d.history || [])).catch(() => {});
    call('of_audit', { candidate_id: cid }).then((d) => setAudit(d.audit || [])).catch(() => {});
    call('of_approval_status', { candidate_id: cid }).then((d) => setApproval(d.current || null)).catch(() => {});
  };

  useEffect(() => {
    (async () => {
      try {
        const opts = await call('of_options', {});
        setOptions(opts);
        // employees who can be picked for CC; typing an address works without this list
        call('of_approvers', {}).then((d) => setPeople(d.approvers || [])).catch(() => {});
        if (!candidateId) return;
        const d = await call('of_context', { candidate_id: candidateId });
        setCandidate(d.candidate); setSource(d.source); setRequisition(d.requisition);
        const next = { ...blank(), ...d.form };
        setForm(next); setComp(blankComp(d.form.salary_overrides));
        const m = opts.managers.find((x) => x.id === next.reporting_manager_id);
        setManager(next.reporting_manager_id === 'none' ? NO_MANAGER : m ? managerLabel(m) : '');
        loadTrail(candidateId);
      } catch (e) { setLoadError(e.message); }
    })();
  }, [candidateId]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickManager = (text) => {
    setManager(text);
    const m = options?.managers.find((x) => managerLabel(x) === text);
    set('reporting_manager_id', text === NO_MANAGER ? 'none' : m?.id || '');
  };

  const num = (v) => (v === '' || v === null || v === undefined ? undefined : Number(v));
  const overrides = { ...Object.fromEntries(COMPONENTS.map((k) => [k, num(comp[k])])), pf: comp.pf };
  const payload = (cid) => ({
    ...form, candidate_id: cid || undefined,
    annual_ctc: Number(form.annual_ctc) || 0, stipend_monthly: Number(form.stipend_monthly) || 0,
    offer_valid_days: Number(form.offer_valid_days), medical_contribution: Number(form.medical_contribution) || 0, salary_overrides: overrides, cc_emails: ccAll(),
  });

  // an address still in the box counts too, so it is not lost when Send is pressed without pressing Add
  const ccAll = (extra = ccText) => [...new Set([...(form.cc_emails || []), ...extra.split(/[,;\s]+/)].map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const badCc = ccAll().filter((x) => !EMAIL.test(x));
  const addCc = (text = ccText) => {
    if (!text.trim()) return;
    const all = ccAll(text);
    const bad = all.filter((x) => !EMAIL.test(x));
    set('cc_emails', all.filter((x) => EMAIL.test(x)));
    setCcText(bad.join(', '));
    if (bad.length) toast.error(`Not a valid email address: ${bad.join(', ')}`);
  };
  const hrCc = options?.hr_cc || [];

  const calcKey = JSON.stringify([form.annual_ctc, form.medical_contribution, overrides]);
  useEffect(() => {
    if (!(Number(form.annual_ctc) > 0)) { setSalary(null); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      call('of_calculate', { annual_ctc: Number(form.annual_ctc), medical_contribution: Number(form.medical_contribution) || 0, salary_overrides: overrides })
        .then((d) => { if (live) { setSalary(d.salary); setCalcError(''); } })
        .catch((e) => { if (live) { setSalary(null); setCalcError(e.message); } });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [calcKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const missing = [
    !form.salutation && 'title (Mr. / Ms. / Mrs.)', !form.full_name.trim() && 'full name', !EMAIL.test(form.email.trim()) && 'a valid personal email', !PHONE.test(String(form.phone).trim()) && 'a valid contact number',
    !form.department && 'department', !form.designation.trim() && 'designation', !form.location.trim() && 'office / location', !form.employment_type && 'employment type',
    !form.reporting_manager_id && 'reporting manager (pick from the list)', !form.joining_date && (intern ? 'internship start date' : 'date of joining'),
    ...(intern
      ? [!(Number(form.stipend_monthly) > 0) && 'monthly stipend', !form.internship_end_date && 'internship end date', !!form.internship_end_date && !!form.joining_date && form.internship_end_date <= form.joining_date && 'an end date after the start date']
      : [!(Number(form.annual_ctc) > 0) && 'annual CTC']),
  ].filter(Boolean);
  const badRecipient = !!form.recipient_email.trim() && !EMAIL.test(form.recipient_email.trim());
  const blocked = !options || missing.length > 0 || badRecipient || badCc.length > 0 || ccAll().length > 10 || (!intern && (!salary || salary.problems.length > 0));
  const joined = candidate?.status === 'joined';

  // ways out when the typed salary components do not fit the CTC: take the excess off HRA or Conveyance, or move the CTC
  const excess = salary ? Math.ceil(((salary.components_annual || 0) - salary.annual_ctc) / 12) : 0;
  const trim = excess > 0 && salary.problems.length > 0 && ['hra', 'conveyance'].find((k) => comp[k] !== '' && Number(comp[k]) >= excess);
  const salaryFixes = !intern && salary?.problems.length > 0 && (trim || salary.suggested_ctc > 0) ? (
    <div className="flex flex-wrap gap-2">
      {trim && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setC(trim, String(Number(comp[trim]) - excess))}>Reduce {trim === 'hra' ? 'HRA' : 'Conveyance'} to ₹{fmt(Number(comp[trim]) - excess)}</Button>}
      {salary.suggested_ctc > 0 && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => set('annual_ctc', String(salary.suggested_ctc))}>Change CTC to ₹{fmt(salary.suggested_ctc)}</Button>}
    </div>
  ) : null;
  // every reason at once, so that fixing one does not just uncover the next
  const whyBlocked = joined ? 'this candidate has already joined.' : [
    missing.length && `still needed: ${missing.join(', ')}.`,
    !intern && salary?.problems.join(' '),
    !intern && !salary && Number(form.annual_ctc) > 0 && 'the salary break-up is not worked out yet.',
    badRecipient && 'the recipient email address is not valid.',
    (badCc.length > 0 || ccAll().length > 10) && 'check the CC addresses under Send.',
  ].filter(Boolean).join(' Also, ');

  // A new direct offer gets its record the first time it is saved, previewed or sent.
  const ensureRecord = async () => {
    if (id) return id;
    const d = await call('of_save', payload());
    if (d.existing) {
      toast.error(`${d.candidate.full_name} already has a record with this ${d.matched_on === 'phone' ? 'mobile number' : 'email'}. Open it from the list to make the offer there — a second profile is not created.`);
      onRefresh?.();
      return null;
    }
    setId(d.candidate.id); setCandidate(d.candidate); onRefresh?.();
    return d.candidate.id;
  };

  const run = async (what, fn) => {
    setBusy(what); setProblems([]);
    try { await fn(); }
    catch (e) { setProblems(e.data?.problems || []); toast.error(e.message); }
    setBusy('');
  };

  const save = () => run('save', async () => {
    let cid = id;
    if (!cid) { cid = await ensureRecord(); if (!cid) return; } else { const d = await call('of_save', payload(cid)); setCandidate(d.candidate); onRefresh?.(); }
    toast.success('Offer details saved'); loadTrail(cid);
  });

  const make = (record) => run(record ? 'generate' : 'preview', async () => {
    const cid = await ensureRecord(); if (!cid) return;
    const d = await call('previewOfferLetterPdf', { ...payload(cid), record });
    if (!d.success) { setProblems(d.problems || []); toast.error(d.error || 'Could not generate the letter'); return; }
    openPdfBlob(d.base64, d.filename, { download: record });
    if (record) { toast.success(`${letterName} generated and saved to the history`); loadTrail(cid); onRefresh?.(); }
  });

  const send = () => {
    const to = form.recipient_email.trim() || form.email.trim();
    const copies = [...new Set([...hrCc, ...ccAll()])].filter((x) => x !== to.toLowerCase());
    if (!window.confirm(`Send this ${letterName.toLowerCase()} to ${to}?${copies.length ? `\n\nIn CC: ${copies.join(', ')}` : ''}`)) return;
    run('send', async () => {
      const cid = await ensureRecord(); if (!cid) return;
      const d = await call('sendOfferLetter', payload(cid));
      if (!d.success) { setProblems(d.problems || []); toast.error(d.error || 'Failed to send'); }
      else {
        if (d.email_error) toast.error(`The email could not be sent: ${d.email_error}`);
        else toast.success(`${letterName} sent to ${d.recipient_email || to}`);
        setSent(d); setCandidate((c) => ({ ...c, status: 'offered' })); onRefresh?.();
      }
      loadTrail(cid);
    });
  };

  const canRequest = !!form.full_name.trim() && EMAIL.test(form.email.trim()) && PHONE.test(String(form.phone).trim());
  const requestDocuments = () => {
    if (!window.confirm(`Email a document request to ${form.email.trim()}? The HR addresses set in the Admin Panel are copied.`)) return;
    run('docs', async () => {
      let cid = id;
      if (!cid) { cid = await ensureRecord(); if (!cid) return; } else await call('of_save', payload(cid));   // a corrected email is used
      const d = await call('sendCandidateDocRequest', { candidate_id: cid, letter_kind: form.letter_kind });
      if (!d.success) { toast.error(d.error || 'Could not request the documents'); return; }
      if (d.email_error) toast.error(`The request was saved, but the email failed: ${d.email_error}`);
      else toast.success(d.cc.length ? `Document request sent, with ${d.cc.length} HR address(es) in CC` : 'Document request sent');
      if (!d.cc.length) toast.warning('No HR email address is set in the Admin Panel, so nobody was copied.');
      setCandidate((c) => ({ ...c, doc_collection_sent_at: d.sent_at, doc_collection_status: d.doc_collection_status }));
      onRefresh?.(); loadTrail(cid);
    });
  };

  // the approver gets the letter exactly as it stands on the form
  const requestApproval = async (approverId, note, ccIds = []) => {
    let done = false;
    await run('approval', async () => {
      const cid = await ensureRecord(); if (!cid) return;
      const d = await call('requestOfferApproval', { ...payload(cid), approver_user_id: approverId, approval_note: note, approval_cc_user_ids: ccIds });
      if (!d.success) { setProblems(d.problems || []); toast.error(d.error || 'Could not request the approval'); return; }
      done = true; setApproval(d.approval);
      toast.success(`Approval requested from ${d.approval.approver_name}`);
      if (d.cc_error) toast.error(`The copy to the employees in CC could not be sent: ${d.cc_error}`);
      loadTrail(cid); onRefresh?.();
    });
    return done;
  };
  const cancelApproval = () => {
    const reason = window.prompt('Why is the approval request being withdrawn? (at least 10 characters)');
    if (reason === null) return;
    run('cancel', async () => {
      await call('of_approval_cancel', { candidate_id: id, reason });
      toast.success('Approval request withdrawn'); loadTrail(id); onRefresh?.();
    });
  };
  const awaiting = approval?.status === 'pending' || approval?.status === 'rejected';

  const download = async (dispatchId) => {
    try { const d = await call('of_download', { id: dispatchId }); openPdfBlob(d.base64, d.filename, { download: true }); }
    catch (e) { toast.error(e.message); }
  };

  const attach = (files) => run('attach', async () => {
    const room = 5 - form.attachments.length;
    if (files.length > room) toast.error('At most 5 attachments');
    for (const file of Array.from(files).slice(0, room)) {
      if (file.size > 7 * 1024 * 1024) { toast.error(`${file.name} is larger than 7 MB`); continue; }
      const { file_url } = await base44.integrations.Core.UploadFile({ file });
      setForm((f) => ({ ...f, attachments: [...f.attachments, { url: file_url, name: file.name }] }));
    }
  });

  const field = (label, key, type = 'text', extra = {}) => (
    <div><Label className="text-xs">{label}</Label><Input type={type} value={form[key] ?? ''} onChange={(e) => set(key, e.target.value)} {...extra} /></div>
  );
  const choose = (label, key, list, empty = 'Select…') => (
    <div><Label className="text-xs">{label}</Label>
      <select className={SELECT} value={form[key]} onChange={(e) => set(key, e.target.value)}>
        <option value="">{empty}</option>
        {list.map((v) => <option key={v} value={v}>{v}</option>)}
      </select>
    </div>
  );
  const rows = (items) => items.map(([l, a, m]) => <tr key={l} className="border-b"><td className="px-3 py-1">{l}</td><td className="px-3 py-1 text-right">{fmt(a)}</td><td className="px-3 py-1 text-right">{fmt(m)}</td></tr>);
  const total = (label, a, m, cls) => <tr className={`font-semibold border-b ${cls}`}><td className="px-3 py-1.5">{label}</td><td className="px-3 py-1.5 text-right">{fmt(a)}</td><td className="px-3 py-1.5 text-right">{fmt(m)}</td></tr>;
  const spin = (what, Icon) => (busy === what ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Icon className="w-4 h-4 mr-2" />);

  if (loadError) return <p className="p-6 text-sm text-red-600">{loadError}</p>;
  if (!options || (candidateId && !candidate)) return <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-green-600" /></div>;

  const over = requisition?.ctc_max != null && Number(form.annual_ctc) > requisition.ctc_max;

  return (
    <div className="space-y-4 max-h-[78vh] overflow-y-auto pr-1">
      <div className="flex items-center gap-2 flex-wrap text-xs">
        <span className={`px-2 py-0.5 rounded-full font-medium ${direct ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'}`}>{direct ? 'Direct offer' : source === 'mrf' ? `MRF ${requisition?.requisition_id || ''}` : 'Recruitment'}</span>
        <span className="text-gray-500">{direct ? 'Not linked to any requisition.' : 'Pre-filled from the recruitment record. Name and email are changed in Recruitment.'}</span>
      </div>
      {sent && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm space-y-1">
          <p className="flex items-center gap-2 text-green-800 font-medium"><CheckCircle2 className="w-4 h-4" />Offer {sent.offer_ref} {sent.email_error ? 'saved, but the email failed' : `sent to ${sent.recipient_email}`}</p>
          {sent.accept_link && <p className="flex items-center gap-2 text-xs"><code className="truncate text-primary">{sent.accept_link}</code><button type="button" aria-label="Copy link" onClick={() => { navigator.clipboard.writeText(sent.accept_link); toast.success('Copied'); }}><Copy className="w-3 h-3" /></button></p>}
        </div>
      )}
      <div role="radiogroup" aria-label="Letter" className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-gray-700">Letter:</span>
        {[['offer', 'Offer letter'], ['internship', 'Internship offer letter']].map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={form.letter_kind === k} disabled={joined || !!busy} onClick={() => chooseKind(k)}
            className={`px-3 py-1 rounded-full border text-xs font-medium ${form.letter_kind === k ? 'bg-amber-100 border-amber-400 text-amber-900' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>{l}</button>
        ))}
        {intern && <span className="text-xs text-gray-500">The company’s one-page internship letter, with a monthly stipend. Approval and documents work as for an offer letter.</span>}
      </div>
      {requisition && !intern && (
        <div className={`rounded-md border p-2.5 text-xs ${over ? 'border-red-300 bg-red-50 text-red-800' : 'border-blue-200 bg-blue-50 text-blue-900'}`}>
          Hiring against <b>{requisition.requisition_id}</b>. {requisition.ctc_min != null || requisition.ctc_max != null ? <>Approved CTC range: <b>₹{fmt(requisition.ctc_min ?? 0)} – ₹{fmt(requisition.ctc_max ?? requisition.ctc_min)}</b> a year.</> : 'No CTC range was set on the requisition.'}
          {over && <b> This offer is above the approved range.</b>}
        </div>
      )}

      <Section title="A. Personal details">
        <div className="grid md:grid-cols-4 gap-3">
          {choose('Title *', 'salutation', ['Mr.', 'Ms.', 'Mrs.'])}
          {field('Candidate’s full name *', 'full_name', 'text', { disabled: !direct })}
          {field('Personal email address *', 'email', 'email', { disabled: !direct })}
          {field('Contact number *', 'phone', 'tel')}
        </div>
      </Section>

      {direct && (
        <Section title="Candidate documents">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-gray-600 flex-1 min-w-[16rem]">
              {candidate?.doc_collection_sent_at
                ? <>Last requested on {serverDate(candidate.doc_collection_sent_at, true)} · <b className="capitalize">{String(candidate.doc_collection_status || 'pending').replace(/_/g, ' ')}</b>. {verified ? 'All documents are verified.' : 'Check them with “Review Documents” on the candidate’s row.'}</>
                : <>Emails the candidate a secure link to send salary slips, bank statements, Aadhaar and a PAN card photo (and, if they have them, their previous offer and appraisal letters). The HR addresses set in the Admin Panel are copied. Only the name, email and contact number are needed.</>}
            </p>
            {!verified && (
              <Button type="button" size="sm" variant="outline" onClick={requestDocuments} disabled={!!busy || joined || !canRequest} className="border-indigo-300 text-indigo-700 hover:bg-indigo-50">
                {spin('docs', Mail)}{candidate?.doc_collection_sent_at ? 'Send reminder' : 'Request documents'}
              </Button>
            )}
          </div>
        </Section>
      )}

      <Section title="B. Employment details">
        <div className="grid md:grid-cols-3 gap-3">
          {choose('Department *', 'department', options.departments)}
          <div><Label className="text-xs">Designation *</Label><Input list="offer-designations" placeholder="Type to search" value={form.designation} onChange={(e) => set('designation', e.target.value)} /><datalist id="offer-designations">{options.designations.map((d) => <option key={d} value={d} />)}</datalist></div>
          {intern ? <div><Label className="text-xs">Employment type</Label><Input readOnly className="bg-gray-100" value="Intern" /></div> : choose('Employment type *', 'employment_type', options.employment_types)}
          <div><Label className="text-xs">Office / location *</Label>
            <WorkLocationSelect value={form.location} remote={form.is_remote} offices={options.offices} onChange={(location, is_remote) => setForm((f) => ({ ...f, location, is_remote }))} /></div>
          <div><Label className="text-xs">Reporting manager *</Label><Input list="offer-managers" placeholder="Type a name or code" value={manager} onChange={(e) => pickManager(e.target.value)} />
            <datalist id="offer-managers"><option value={NO_MANAGER} />{options.managers.map((m) => <option key={m.id} value={managerLabel(m)}>{m.designation}</option>)}</datalist>
            {manager && !form.reporting_manager_id && <p className="text-xs text-amber-700 mt-0.5">Pick a name from the list.</p>}</div>
          {field(intern ? 'Internship starts on *' : 'Date of joining *', 'joining_date', 'date')}
          {intern && field('Internship ends on *', 'internship_end_date', 'date', { min: form.joining_date || undefined })}
          {field('Offer issue date', 'issue_date', 'date')}
          {field('Offer valid for (days)', 'offer_valid_days', 'number', { min: 1, max: 180 })}
        </div>
          <div><Label className="text-xs">Note on the letter (optional)</Label>
            <textarea className="w-full border rounded-md px-2 py-1.5 text-sm bg-white" rows={2} maxLength={400} value={form.offer_note || ''} onChange={(e) => set('offer_note', e.target.value)}
              placeholder="e.g. Additionally, we are offering a one-time retention bonus of ₹1,20,000/- upon completion of one year with MaxVolt Energy Industries Limited." />
            <p className="text-xs text-gray-500">Printed as “Note: …” {intern ? 'below the training details' : 'on page 1, above the validity line'}. Leave blank to leave it out. {(form.offer_note || '').length}/400</p></div>
      </Section>

      {intern ? (
        <Section title="C. Stipend">
          <div className="grid md:grid-cols-3 gap-3">
            {field('Monthly stipend (₹) *', 'stipend_monthly', 'number', { min: 0 })}
            <div><Label className="text-xs">Training tenure (from the dates)</Label><Input readOnly className="bg-gray-100" value={tenure(form.joining_date, form.internship_end_date)} /></div>
            {field('Benefit', 'internship_benefit', 'text', { placeholder: 'Leave blank to leave the line out' })}
          </div>
          <p className="text-xs text-gray-500">The letter states the stipend per month, the training tenure and period, and the benefit. There is no salary break-up for an intern.</p>
        </Section>
      ) : (
      <Section title="C. Compensation">
        <div className="grid md:grid-cols-2 gap-3">
          {field('Annual CTC (₹) *', 'annual_ctc', 'number', { min: 0 })}
          <div><Label className="text-xs">Monthly gross salary (₹, worked out from the break-up)</Label><Input readOnly className="bg-gray-100" value={salary ? fmt(salary.gross_monthly) : ''} /></div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-gray-500">Monthly amounts (₹). Each is worked out automatically; type over any of them to set it yourself, including 0. Clear the box to go back to automatic.</p>
          {COMPONENTS.some((k) => comp[k] !== '') && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setComp(blankComp({ pf: comp.pf }))}>Reset all to automatic</Button>}
        </div>
        {[
          ['Earnings', [['Basic', 'basic'], ['HRA', 'hra'], ['Conveyance', 'conveyance']]],
          ['Employee deductions', [['PF (employee)', 'pf_emp', !comp.pf], ['ESI (employee)', 'esi_emp']]],
          ['Employer contributions', [['PF (employer)', 'pf_employer', !comp.pf], ['ESI (employer)', 'esi_employer'], [Number(form.annual_ctc) > 1000000 ? 'VPP' : 'Bonus', 'bonus']]],
        ].map(([group, fields]) => (
          <div key={group}>
            <p className="text-[11px] font-semibold text-gray-600 mb-1">{group}</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {fields.map(([l, k, off]) => (
                <div key={k}>
                  <Label className="text-xs" htmlFor={`comp-${k}`}>{l}</Label>
                  <Input id={`comp-${k}`} type="number" min="0" className={`h-8 text-xs ${comp[k] !== '' ? 'border-amber-500 bg-amber-50' : ''}`} disabled={off} placeholder={salary?.auto?.[k] != null ? `Auto: ${salary.auto[k]}` : 'Auto'} value={off ? '' : comp[k]} onChange={(e) => setC(k, e.target.value)} />
                  {!off && comp[k] !== '' && <button type="button" className="text-[11px] text-amber-700 underline" onClick={() => setC(k, '')}>Manual · use automatic{salary?.auto?.[k] != null ? ` (${fmt(salary.auto[k])})` : ''}</button>}
                </div>
              ))}
              {group === 'Employer contributions' && <div><Label className="text-xs" htmlFor="comp-medical">Medical</Label><Input id="comp-medical" type="number" min="0" className="h-8 text-xs" value={form.medical_contribution} onChange={(e) => set('medical_contribution', e.target.value)} /></div>}
            </div>
          </div>
        ))}
        <div className="flex gap-4 flex-wrap text-xs">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={comp.pf} onChange={(e) => setC('pf', e.target.checked)} />Provident fund applies</label>
        </div>
        {calcError && <p className="text-sm text-red-600">{calcError}</p>}
        {salary && (
          <div className="border rounded-lg overflow-x-auto">
            {salary.problems.length > 0 && (
              <div className="bg-red-50 text-red-700 text-xs p-2 flex flex-wrap items-center gap-2">
                <span>{salary.problems.join(' ')}</span>
                {salaryFixes}
              </div>
            )}
            <table className="w-full text-xs">
              <thead><tr className="bg-gray-100"><th className="text-left px-3 py-1.5">Component</th><th className="text-right px-3 py-1.5">Annual (₹)</th><th className="text-right px-3 py-1.5">Monthly (₹)</th></tr></thead>
              <tbody>
                {rows(salary.rows.earnings)}{total('Gross salary (A)', salary.gross_annual, salary.gross_monthly, 'bg-blue-50')}
                {rows(salary.rows.deductions)}{total('Total deductions (B)', salary.deduction_annual, salary.deduction_monthly, '')}
                {total('Net salary (A − B)', salary.net_annual, salary.net_monthly, 'bg-green-50')}
                {rows(salary.rows.contributions)}{total('Employer contributions (C)', salary.contribution_annual, salary.contribution_monthly, '')}
                {total('CTC (A + C)', salary.gross_annual + salary.contribution_annual, salary.monthly_ctc, 'bg-orange-50')}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      )}

      <Section title="D. Email attachments">
        <div className="space-y-1">
          <Label className="text-xs">Documents to attach to the email (up to 5, 7 MB together)</Label>
          {form.attachments.map((a, i) => (
            <div key={a.url} className="flex items-center gap-2 text-xs"><Paperclip className="w-3 h-3 text-gray-400" /><a href={a.url} target="_blank" rel="noopener noreferrer" className="text-primary truncate">{a.name}</a>
              <button type="button" aria-label="Remove attachment" onClick={() => set('attachments', form.attachments.filter((_, j) => j !== i))}><X className="w-3.5 h-3.5 text-gray-400" /></button></div>
          ))}
          {form.attachments.length < 5 && <input type="file" multiple className="text-xs" disabled={busy === 'attach'} onChange={(e) => { if (e.target.files?.length) attach(e.target.files); e.target.value = ''; }} />}
          {busy === 'attach' && <Loader2 className="w-4 h-4 animate-spin text-green-600" />}
        </div>
      </Section>

      <Section title="Approval">
        <ApprovalSection current={approval} canCancel={canOverride} busy={busy} disabled={blocked || joined} reason={whyBlocked} fixes={salaryFixes} onRequest={requestApproval} onCancel={cancelApproval} onRefresh={() => loadTrail(id)} />
      </Section>

      <Section title="Send">
        <div><Label className="text-xs">Recipient email address</Label>
          <Input type="email" placeholder={form.email || 'Candidate’s email'} value={form.recipient_email} onChange={(e) => set('recipient_email', e.target.value)} />
          <p className={`text-xs mt-0.5 ${badRecipient ? 'text-red-600' : 'text-gray-500'}`}>{badRecipient ? 'This is not a valid email address.' : 'Leave blank to send to the candidate’s email.'}</p></div>
        <div className="space-y-1.5">
          <Label className="text-xs">CC</Label>
          <p className="text-xs text-gray-500">{hrCc.length ? <>Always copied (HR accounts set in the Admin Panel): <span className="font-medium text-gray-700">{hrCc.join(', ')}</span></> : <span className="text-amber-700">No HR email address is set in the Admin Panel, so no HR account will be copied.</span>}</p>
          {(form.cc_emails || []).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {form.cc_emails.map((x) => (
                <span key={x} className="flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs">{x}
                  <button type="button" aria-label={`Remove ${x} from CC`} onClick={() => set('cc_emails', form.cc_emails.filter((y) => y !== x))}><X className="w-3 h-3 text-gray-500" /></button></span>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <Input aria-label="Add to CC" list="offer-cc-people" placeholder="Type an email address, or pick an employee" value={ccText}
              onChange={(e) => { const v = e.target.value; if (people.some((x) => x.email.toLowerCase() === v.toLowerCase())) addCc(v); else setCcText(v); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCc(); } }} />
            <Button type="button" variant="outline" onClick={() => addCc()} disabled={!ccText.trim()}><Plus className="w-4 h-4 mr-1" />Add</Button>
          </div>
          <datalist id="offer-cc-people">{people.map((x) => <option key={x.id} value={x.email}>{x.name}</option>)}</datalist>
          {badCc.length > 0 && <p className="text-xs text-red-600">Not yet a valid email address: {badCc.join(', ')}. Correct it or clear the box.</p>}
          {ccAll().length > 10 &&<p className="text-xs text-red-600">Add at most 10 addresses in CC.</p>}
          <p className="text-xs text-gray-500">Everyone in CC receives the letter, the {intern ? 'stipend' : 'salary details'} and the candidate’s acceptance link.</p>
        </div>
        {!verified && (
          <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 text-xs text-amber-900 space-y-2">
            <p>The mandatory pre-offer documents are not verified. {canOverride ? 'To send anyway, give a reason; it is recorded with the offer.' : 'Only HR or admin can send before they are verified. You can still preview and generate the letter.'}</p>
            {canOverride && <Input placeholder="Reason for sending without verified documents (at least 10 characters)" value={form.override_reason || ''} onChange={(e) => set('override_reason', e.target.value)} />}
          </div>
        )}
      </Section>

      {joined && <p className="text-xs text-gray-500">This candidate has joined, so the offer can no longer be changed or sent.</p>}
      {missing.length > 0 && <p className="text-xs text-gray-500">Still needed: {missing.join(', ')}.</p>}
      {problems.length > 0 && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{problems.map((x) => <p key={x}>• {x}</p>)}</div>}

      <div className="flex gap-2 flex-wrap">
        <Button variant="outline" onClick={save} disabled={!!busy || joined || (!id && (!form.full_name.trim() || !EMAIL.test(form.email.trim()) || !PHONE.test(String(form.phone).trim())))} className="flex-1">{spin('save', Save)}Save</Button>
        <Button variant="outline" onClick={() => make(false)} disabled={!!busy || blocked} className="flex-1">{spin('preview', Eye)}Preview</Button>
        <Button variant="outline" onClick={() => make(true)} disabled={!!busy || blocked} className="flex-1">{spin('generate', FileDown)}Generate PDF</Button>
        <Button onClick={send} disabled={!!busy || blocked || joined || awaiting || (!verified && (!canOverride || String(form.override_reason || '').trim().length < 10))} className="flex-1 bg-green-600 hover:bg-green-600 hover:brightness-95">{spin('send', Send)}Send to candidate</Button>
      </div>

      {awaiting && <p className="text-xs text-amber-700">{approval.status === 'pending' ? `Sending is on hold until ${approval.approver_name} approves.` : `${approval.approver_name} rejected this offer. Request approval again before sending.`}</p>}
      {/* a greyed-out Send button always says what it is waiting for */}
      {!joined && !verified && (!canOverride || String(form.override_reason || '').trim().length < 10) && (
        <p role="status" className="text-xs font-medium text-amber-700">{canOverride ? '“Send to candidate” is off because the documents are not verified: type a reason (at least 10 characters) in the box above.' : '“Send to candidate” is off because the documents are not verified. HR or admin can send it.'}</p>
      )}
      {!joined && ((!intern && salary?.problems?.length > 0) || badCc.length > 0 || badRecipient) && <p role="status" className="text-xs font-medium text-amber-700">Sending is off until the {badRecipient ? 'recipient address' : badCc.length ? 'CC address' : 'salary break-up'} above is corrected.</p>}

      <div className="border rounded-lg">
        <p className="px-3 py-2 text-xs font-semibold text-gray-600 bg-gray-50 flex items-center gap-1.5"><History className="w-3.5 h-3.5" />Offer letter history</p>
        {history.length === 0 ? <p className="p-3 text-xs text-gray-400">Nothing generated or sent yet.</p> : history.map((h) => (
          <div key={h.id} className="px-3 py-2 border-t flex items-center gap-3 text-xs">
            <span className={`px-2 py-0.5 rounded-full capitalize ${h.status === 'sent' ? 'bg-green-100 text-green-700' : h.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'}`}>{h.status.replace(/_/g, ' ')}</span>
            <span className="flex-1 min-w-0">v{h.version} · {serverDate(h.created_at, true)} · {h.annual_ctc ? `₹${fmt(h.annual_ctc)}` : `₹${fmt(h.monthly_gross)} a month`} · {h.by_name}{h.recipient_email ? ` · to ${h.recipient_email}` : ''}{h.cc?.length ? ` · CC ${h.cc.join(', ')}` : ''}{h.error ? ` · ${h.error}` : ''}</span>
            {h.has_pdf && <button type="button" onClick={() => download(h.id)} className="text-primary flex items-center gap-1"><Download className="w-3 h-3" />PDF</button>}
          </div>
        ))}
      </div>
      {audit.length > 0 && (
        <details className="border rounded-lg">
          <summary className="px-3 py-2 text-xs font-semibold text-gray-600 bg-gray-50 cursor-pointer"><ClipboardList className="w-3.5 h-3.5 inline mr-1.5" />Audit trail ({audit.length})</summary>
          {audit.map((a) => (
            <p key={a.id} className="px-3 py-1.5 border-t text-xs text-gray-600"><b>{ACTIONS[a.action] || a.action}</b> · {a.by_name || '—'} · {serverDate(a.at, true)}
              {a.fields?.length ? ` · changed: ${a.fields.map((f) => f.replace(/_/g, ' ')).join(', ')}` : ''}{a.approver_name ? ` · approver: ${a.approver_name}` : ''}{a.recipient_email ? ` · to ${a.recipient_email}` : ''}{a.remarks ? ` · ${a.remarks}` : ''}{a.employee_code ? ` · ${a.employee_code}` : ''}{a.override_reason ? ` · documents not verified: ${a.override_reason}` : ''}{a.reason ? ` · ${a.reason}` : ''}{a.error ? ` · ${a.error}` : ''}</p>
          ))}
        </details>
      )}
      <div className="text-right"><Button variant="ghost" onClick={onClose}>Close</Button></div>
    </div>
  );
}
