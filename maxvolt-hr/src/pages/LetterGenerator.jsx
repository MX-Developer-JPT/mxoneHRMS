import React, { useState, useEffect, useMemo, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  FileSignature, Search, Sparkles, Printer, Copy, RefreshCw, FileText, Save, CheckCircle2, Send, Users, ChevronDown, ChevronUp, History, ExternalLink, Link2, TrendingUp
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { toast } from 'sonner';
import { openLetterheadPrintWindow, fitOnOnePage, fitLetterAndAnnexure, fitLetter, openPdfBlob } from '../utils/letterhead';
import MobileSelect from '@/components/MobileSelect';
import { safeDate } from '@/lib/dateUtils';
import { Link } from 'react-router-dom';
import SignatoryManager from '@/components/letters/SignatoryManager';
import SendLetterDialog from '@/components/letters/SendLetterDialog';
import ApprovalSection from '@/components/offers/ApprovalSection';

// Letter types and the extra fields each one needs
const LETTER_TYPES = [
  { key: 'appointment',     label: 'Appointment Letter',      fields: [{ k: 'joining_date', label: 'Joining Date', type: 'date' }, { k: 'salutation', label: 'Title (Mr. / Ms. / Mrs.)' }, { k: 'posting_place', label: 'Place of posting (blank = work location)' }] },
  { key: 'confirmation',    label: 'Confirmation Letter',     fields: [{ k: 'effective_date', label: 'Confirmation Effective Date', type: 'date' }] },
  { key: 'increment',       label: 'Increment Letter',        fields: [{ k: 'old_annual_ctc', label: 'Previous Annual CTC (₹, blank = from salary structure)', type: 'number' }, { k: 'revised_annual_ctc', label: 'Revised Annual CTC (₹)', type: 'number' }, { k: 'effective_date', label: 'Effective Date', type: 'date' }] },
  { key: 'promotion',       label: 'Promotion Letter',        fields: [{ k: 'new_designation', label: 'New Designation' }, { k: 'effective_date', label: 'Effective Date', type: 'date' }] },
  { key: 'salary_revision', label: 'Salary Revision Letter',  fields: [{ k: 'revised_annual_ctc', label: 'Revised Annual CTC (₹)', type: 'number' }, { k: 'effective_date', label: 'Effective Date', type: 'date' }] },
  { key: 'experience',      label: 'Experience Certificate',  fields: [{ k: 'last_working_day', label: 'Last Working Day (if separated)', type: 'date' }] },
  { key: 'internship_offer',      label: 'Internship Offer Letter',      fields: [{ k: 'start_date', label: 'Training Start Date', type: 'date' }, { k: 'end_date', label: 'Training End Date', type: 'date' }, { k: 'tenure_months', label: 'Training Tenure (months)', type: 'number' }, { k: 'stipend', label: 'Monthly Stipend (₹)', type: 'number' }, { k: 'benefit', label: 'Benefit (optional)' }] },
  { key: 'internship_experience', label: 'Internship Experience Certificate', fields: [{ k: 'start_date', label: 'Internship Start Date', type: 'date' }, { k: 'end_date', label: 'Internship End Date', type: 'date' }, { k: 'work_summary', label: 'Work Summary (optional)', type: 'textarea' }] },
  { key: 'relieving',       label: 'Relieving Cum Experience Letter', fields: [{ k: 'last_working_day', label: 'Last Working Day', type: 'date' }, { k: 'resignation_date', label: 'Resignation Date', type: 'date' }] },
  { key: 'address_proof',   label: 'Employment / Address Proof', fields: [{ k: 'addressed_to', label: 'Addressed To (e.g., Bank/Embassy)' }, { k: 'purpose', label: 'Purpose' }] },
  { key: 'warning',         label: 'Warning Letter',          fields: [{ k: 'subject', label: 'Subject' }, { k: 'stage', label: 'Stage (optional, e.g. First / Second / Final warning)' }, { k: 'details', label: 'Issue Details', type: 'textarea' }] },
];
const typeMeta = (k) => LETTER_TYPES.find(t => t.key === k);

function OfferLetterPanel() {
  return (
    <Card>
      <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-orange-500" />
          <div><p className="font-semibold text-gray-800">Candidate offer letters</p><p className="text-xs text-gray-500">Salary break-up, preview, dispatch and history are on the Offer Letters page.</p></div>
        </div>
        <Button asChild className="bg-primary hover:bg-primary/90 text-primary-foreground"><Link to="/OfferLetters">Create offer letter</Link></Button>
      </CardContent>
    </Card>
  );
}

const LETTER_TYPE_LABELS = LETTER_TYPES.reduce((acc, t) => ({ ...acc, [t.key]: t.label }), {});

function LetterHistoryPanel() {
  const [letters, setLetters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const res = await base44.functions.invoke('listHrLetters', {
        ...(typeFilter ? { letter_type: typeFilter } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      });
      const d = res.data || res;
      setLetters(d.success ? d.letters : []);
    } catch (e) { toast.error('Failed to load letter history: ' + e.message); }
    setLoading(false);
  };

  useEffect(() => { load(); }, [typeFilter]);

  return (
    <Card>
      <CardContent className="p-5 space-y-4">
        <div className="flex items-center gap-2 flex-wrap justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-primary" />
            <span className="font-semibold text-gray-800">Generated Letters Record</span>
            <span className="text-xs text-gray-400">({letters.length})</span>
          </div>
          <div className="flex gap-2 flex-wrap">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <Input className="pl-8 h-8 text-sm w-48" placeholder="Search employee/ref…" value={search}
                onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && load()} />
            </div>
            <select className="h-8 text-sm border rounded-md px-2 bg-white" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
              <option value="">All types</option>
              {LETTER_TYPES.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
            <Button size="sm" variant="outline" onClick={load}><RefreshCw className="w-3.5 h-3.5" /></Button>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-gray-400 py-6 text-center">Loading…</p>
        ) : letters.length === 0 ? (
          <p className="text-sm text-gray-400 py-6 text-center">No letters generated yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-left">
                  <th className="px-3 py-2 font-medium">Employee</th>
                  <th className="px-3 py-2 font-medium">Letter Type</th>
                  <th className="px-3 py-2 font-medium">Ref</th>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Sent to</th>
                  <th className="px-3 py-2 font-medium">Delivery</th>
                  <th className="px-3 py-2 font-medium">Linked PMS Review</th>
                  <th className="px-3 py-2 font-medium text-right">Document</th>
                </tr>
              </thead>
              <tbody>
                {letters.map(l => (
                  <tr key={l.id} className="border-t hover:bg-gray-50">
                    <td className="px-3 py-2 font-medium text-gray-800">{l.employee_name || l.user_id}</td>
                    <td className="px-3 py-2 text-gray-600">{LETTER_TYPE_LABELS[l.letter_type] || l.letter_type}</td>
                    <td className="px-3 py-2 text-gray-500">{l.ref || '—'}</td>
                    <td className="px-3 py-2 text-gray-500">{safeDate(l.created_at, 'dd MMM yyyy')}</td>
                    <td className="px-3 py-2 text-gray-500 break-all">{l.recipient_email || '—'}</td>
                    <td className="px-3 py-2">
                      {l.delivery_status
                        ? <span className={`px-2 py-0.5 rounded-full capitalize ${l.delivery_status === 'sent' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`} title={l.sent_at ? safeDate(l.sent_at, 'dd MMM yyyy, h:mm a') : ''}>{l.delivery_status}</span>
                        : <span className="text-gray-400">Not sent</span>}
                    </td>
                    <td className="px-3 py-2">
                      {l.performance_review_id
                        ? <span className="inline-flex items-center gap-1 text-primary"><Link2 className="w-3 h-3" /> Linked</span>
                        : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {l.document_url
                        ? <a href={l.document_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline"><ExternalLink className="w-3 h-3" /> View</a>
                        : <span className="text-gray-300">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function initials(name) {
  return (name || '?').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
}

// what HR may fix by hand; everything else follows the Salary Structure rules
const CTC_FIELDS = [
  { k: 'basic', label: 'Basic' },
  { k: 'hra', label: 'HRA' },
  { k: 'conveyance', label: 'Conveyance' },
  { k: 'bonus', label: 'Bonus / VPP' },
  { k: 'medical', label: 'Medical' },
];
const money = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// The break-up is worked out by the server — the same calculation the letter prints and "Update Salary Structure" saves.
function CTCBreakdownPanel({ value, onChange, employee, revision, annualCtc, effectiveDate, savedVersion }) {
  const [open, setOpen] = useState(revision);
  const [data, setData] = useState(null);
  const ctc = revision ? Number(annualCtc) || 0 : Number(value.annual_ctc) || 0;
  const key = JSON.stringify([employee?.user_id, ctc, effectiveDate, value, savedVersion]);

  useEffect(() => {
    if (!employee) { setData(null); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const res = await base44.functions.invoke('letterSalaryPreview', { user_id: employee.user_id, annual_ctc: ctc, effective_date: effectiveDate, overrides: value });
        if (live) setData(res.data || res);
      } catch (e) { if (live) setData({ errors: [e.message] }); }
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const next = data?.revised;
  const auto = { basic: next?.values.basic_salary, hra: next?.values.hra, conveyance: next?.values.conveyance, bonus: next?.values.performance_bonus, medical: next?.values.medical_contribution };
  const lines = (title, list, totalLabel, total) => (
    <>
      <tr><td colSpan={3} className="pt-1.5 font-semibold underline">{title}</td></tr>
      {list.map(([label, monthly]) => <tr key={label}><td className="pr-2">{label}</td><td className="text-right tabular-nums">{money(monthly * 12)}</td><td className="text-right tabular-nums pl-2">{money(monthly)}</td></tr>)}
      <tr className="font-semibold border-t"><td>{totalLabel}</td><td className="text-right tabular-nums">{money(total * 12)}</td><td className="text-right tabular-nums pl-2">{money(total)}</td></tr>
    </>
  );

  return (
    <div className="border rounded-lg overflow-hidden">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2 bg-amber-50 hover:bg-amber-100 text-sm font-medium text-amber-800">
        <span>CTC Breakdown (Salary Structure rules)</span>
        {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
      </button>
      {open && (
        <div className="p-3 space-y-2 bg-white">
          {data?.current && <p className="text-xs text-gray-600">On file: annual CTC <b>₹{Number(data.current.ctc).toLocaleString('en-IN')}</b>, net ₹{money(data.current.net)} a month.</p>}
          {data && !data.current && <p className="text-xs text-amber-700">No salary structure is on file for this employee.</p>}
          {!revision && (
            <div>
              <Label className="text-xs">Annual CTC (₹)</Label>
              <Input type="number" min="0" className="mt-1 h-8 text-sm" placeholder="e.g. 600000" value={value.annual_ctc || ''} onChange={e => onChange({ ...value, annual_ctc: e.target.value })} />
            </div>
          )}
          {!ctc ? <p className="text-xs text-gray-500">Enter the {revision ? 'revised annual CTC above' : 'annual CTC'} to see the break-up.</p> : (
            <>
              <p className="text-xs text-gray-500">Monthly amounts. Leave a box blank to follow the rules; change one only if this employee differs.</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {CTC_FIELDS.map(f => (
                  <div key={f.k}>
                    <Label className="text-xs">{f.label}</Label>
                    <Input type="number" min="0" aria-label={`${f.label} per month`} className="mt-1 h-8 text-sm" placeholder={auto[f.k] !== undefined ? String(Math.round(auto[f.k] * 100) / 100) : ''}
                      value={value[f.k] ?? ''} onChange={e => onChange({ ...value, [f.k]: e.target.value })} />
                  </div>
                ))}
              </div>
              {data?.errors?.length > 0 && <p role="alert" className="text-xs text-red-600">{data.errors.join('. ')}</p>}
              {next && (
                <div className="overflow-x-auto bg-gray-50 rounded p-2">
                  <table className="w-full text-[11px] text-gray-700">
                    <thead><tr className="text-gray-500"><th className="text-left">Salary head</th><th className="text-right">Annually</th><th className="text-right pl-2">Monthly</th></tr></thead>
                    <tbody>
                      {lines('Earnings', next.earnings, 'Gross salary (A)', next.gross)}
                      {lines('Deduction', next.deductions, 'Total deduction (B)', next.deduction)}
                      <tr className="font-semibold"><td>Net salary (A − B)</td><td className="text-right tabular-nums">{money(next.net * 12)}</td><td className="text-right tabular-nums pl-2">{money(next.net)}</td></tr>
                      {lines('Contribution', next.contributions, 'Total contribution (C)', next.contribution)}
                      <tr className="font-bold border-t-2"><td>CTC (A + C)</td><td className="text-right tabular-nums">{money(next.ctc_annual)}</td><td className="text-right tabular-nums pl-2">{money(next.ctc_annual / 12)}</td></tr>
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
          {Object.keys(value).length > 0 && <Button type="button" size="sm" variant="ghost" className="text-xs text-red-500 h-7" onClick={() => onChange({})}>Clear changes</Button>}
        </div>
      )}
    </div>
  );
}

export default function LetterGenerator() {
  const urlParams = new URLSearchParams(window.location.search);
  const presetUserId = urlParams.get('user_id') || '';
  const presetLetterType = urlParams.get('letter_type') || '';
  const presetReviewId = urlParams.get('review_id') || '';

  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedEmp, setSelectedEmp] = useState(null);
  const [letterType, setLetterType] = useState(presetLetterType);
  const [extra, setExtra] = useState({});
  const [signatory, setSignatory] = useState('');
  const [customSignatoryName, setCustomSignatoryName] = useState('');
  const [cc, setCc] = useState('');
  const [ctcOverride, setCtcOverride] = useState({});
  const [generating, setGenerating] = useState(false);
  const [letter, setLetter] = useState('');
  const [isHtml, setIsHtml] = useState(false);
  const [ref, setRef] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [editText, setEditText] = useState('');
  const [performanceReviewId] = useState(presetReviewId);
  const [activeTab, setActiveTab] = useState('generate');

  // HTML letters are edited in-place via a contentEditable div (letterEditRef)
  // instead of round-tripping through plain text — stripping to innerText and
  // saving that back as the new letter was throwing away every bit of
  // formatting (bold, headings, letterhead layout) the moment you edited
  // anything. Only non-HTML (markdown/plain) letters still use the plain
  // Textarea below, since there's no formatting to lose there.
  const letterEditRef = useRef(null);

  const enterEditMode = () => {
    if (!isHtml) setEditText(letter);
    setEditMode(true);
  };

  const exitEditMode = () => {
    if (isHtml) {
      if (letterEditRef.current) setLetter(letterEditRef.current.innerHTML);
    } else {
      setLetter(editText);
    }
    setEditMode(false);
  };
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [approveSending, setApproveSending] = useState(false);
  const [approveSent, setApproveSent] = useState(false);
  const [documentId, setDocumentId] = useState('');
  const [sendOpen, setSendOpen] = useState(false);
  const [signatories, setSignatories] = useState([]);
  const [canEditSignatories, setCanEditSignatories] = useState(false);
  const [manageSignatories, setManageSignatories] = useState(false);
  const [customSignatoryTitle, setCustomSignatoryTitle] = useState('');
  useEffect(() => {
    base44.functions.invoke('sg_list', {}).then(r => { const d = r?.data || r; setSignatories(d.signatories || []); setCanEditSignatories(!!d.can_edit); }).catch(() => {});
  }, []);

  // HR/Manager employees for signatory selection
  const managers = useMemo(() =>
    employees.filter(e => ['hr', 'manager', 'admin', 'director', 'head'].some(k => (e.designation || '').toLowerCase().includes(k) || (e.department || '').toLowerCase().includes('hr'))).slice(0, 30),
    [employees]
  );

  useEffect(() => { load(); }, []);
  const load = async () => {
    setLoading(true);
    try {
      const emps = await base44.entities.Employee.list('-display_name', 1000);
      const filtered = emps.filter(e => e.user_id && e.display_name);
      setEmployees(filtered);
      // Deep-linked from a PMS review ("Generate Letter") — pre-select the employee.
      if (presetUserId) {
        const match = filtered.find(e => e.user_id === presetUserId);
        if (match) setSelectedEmp(match);
      }
    } catch (e) { toast.error('Failed to load employees'); }
    setLoading(false);
  };

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return employees
      .filter(e => !q || e.display_name?.toLowerCase().includes(q) || e.employee_code?.toLowerCase().includes(q) || e.department?.toLowerCase().includes(q))
      .slice(0, 40);
  }, [employees, search]);

  const meta = typeMeta(letterType);

  // a fixed company template (the appointment letter): shown as its PDF, never edited as text
  const [fixedPdf, setFixedPdf] = useState('');
  // internship offer letters can be sent for approval by email; once asked, saving and sending wait for it
  const internship = letterType === 'internship_offer' && !!selectedEmp;
  const [approval, setApproval] = useState(null);
  const [approvalBusy, setApprovalBusy] = useState('');
  const loadApproval = async () => {
    if (!internship) { setApproval(null); return; }
    try { const r = await base44.functions.invoke('internshipApprovalState', { user_id: selectedEmp.user_id }); setApproval((r?.data || r).current || null); }
    catch { setApproval(null); }
  };
  useEffect(() => { loadApproval(); }, [letterType, selectedEmp?.user_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const awaiting = internship && ['pending', 'rejected'].includes(approval?.status);
  const requestApproval = async (approverId, note, ccIds = []) => {
    setApprovalBusy('approval');
    let done = false;
    try {
      const r = await base44.functions.invoke('requestInternshipApproval', { user_id: selectedEmp.user_id, letter_content: letter, ref, extra: generatedWith.extra, approver_user_id: approverId, approval_note: note, approval_cc_user_ids: ccIds });
      const d = r?.data || r;
      if (!d.success) toast.error(d.error || 'Could not request the approval');
      else {
        done = true; setApproval(d.approval);
        toast.success(`Approval requested from ${d.approval.approver_name}`);
        if (d.cc_error) toast.error(`The copy to the employees in CC could not be sent: ${d.cc_error}`);
      }
    } catch (e) { toast.error(e.message); }
    setApprovalBusy('');
    return done;
  };
  const cancelApproval = async () => {
    const reason = window.prompt('Why is the approval request being withdrawn? (at least 10 characters)');
    if (reason === null) return;
    try {
      const r = await base44.functions.invoke('cancelInternshipApproval', { user_id: selectedEmp.user_id, reason });
      const d = r?.data || r;
      if (d.success) { toast.success('Approval request withdrawn'); loadApproval(); } else toast.error(d.error);
    } catch (e) { toast.error(e.message); }
  };
  // exactly the letter that was approved, so that it can be sent even after a day has passed
  const loadApproved = () => {
    setLetter(approval.letter_content); setIsHtml(true); setEditMode(false); setSaved(false); setApproveSent(false); setDocumentId(''); setFixedPdf('');
    toast.success('The approved letter is loaded');
  };

  const generate = async () => {
    if (!selectedEmp || !letterType) { toast.error('Select an employee and a letter type'); return; }
    setGenerating(true);
    setLetter('');
    // "Update Salary Structure" saves the figures of the letter on screen, even if the boxes are changed afterwards
    const inputs = { extra: { ...extra }, ctcOverride: { ...ctcOverride } };
    try {
      const res = await base44.functions.invoke('generateEmployeeLetter', {
        user_id: selectedEmp.user_id, letter_type: letterType,
        extra: {
          ...extra,
          ...(signatory.startsWith('id:') ? { signatory_id: signatory.slice(3) }
            : signatory === '__custom' ? { signatory: customSignatoryName, signatory_designation: customSignatoryTitle }
              : { signatory, signatory_designation: managers.find(m => m.display_name === signatory)?.designation || '' }),
          ...(Object.keys(ctcOverride).some(k => ctcOverride[k]) ? { ctc_override: ctcOverride } : {}),
        },
      });
      const d = res.data || res;
      if (d.success) {
        setLetter(d.letter);
        setIsHtml(!!d.isHtml);
        setFixedPdf(d.fixed ? d.pdf_base64 : '');
        setRef(d.ref || '');
        setEditMode(false);
        setSaved(false);
        setApproveSent(false);
        setDocumentId('');
        setStructureUpdated(false);
        setGeneratedWith(inputs);
      } else toast.error(d.error || 'Generation failed');
    } catch (e) { toast.error('Error: ' + e.message); }
    setGenerating(false);
  };

  // Every unfilled amount/date the backend couldn't compute (e.g. no salary
  // structure on file) is emitted as a literal "[____]" placeholder in the
  // generated letter. Detect each occurrence with a bit of surrounding
  // context so HR can see what it's for, and fill them in one place instead
  // of hunting through the full-text Edit mode for four underscores.
  const PLACEHOLDER_RE = /\[____\]/g;
  const placeholders = useMemo(() => {
    if (!letter) return [];
    const stripTags = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return [...letter.matchAll(PLACEHOLDER_RE)].map((m, i) => {
      const idx = m.index;
      const before = stripTags(letter.slice(Math.max(0, idx - 60), idx));
      const after = stripTags(letter.slice(idx + m[0].length, idx + m[0].length + 60));
      return { index: i, before, after };
    });
  }, [letter]);
  const [placeholderInputs, setPlaceholderInputs] = useState({});

  const applyPlaceholders = () => {
    let i = 0;
    const filled = letter.replace(PLACEHOLDER_RE, () => {
      const val = (placeholderInputs[i] || '').trim();
      i++;
      return val || '[____]';
    });
    setLetter(filled);
    setPlaceholderInputs({});
    toast.success('Placeholders filled');
  };

  const printLetter = () => {
    if (!letter) return;
    if (fixedPdf) { openPdfBlob(fixedPdf, `Appointment_Letter_${(selectedEmp?.display_name || '').replace(/\s+/g, '_')}.pdf`); return; }
    const html = isHtml ? letter : `<div style="font-size:11px;line-height:1.8;color:#1a1a1a;white-space:pre-wrap;">${
      letter.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br/>')
    }</div>`;
    // no letter prints more pages than it needs; relieving is always one, increment and revision two (letter + annexure)
    const fitted = letterType === 'relieving' ? fitOnOnePage(html) : ['increment', 'salary_revision'].includes(letterType) ? fitLetterAndAnnexure(html) : fitLetter(html);
    openLetterheadPrintWindow(`${meta?.label || 'Letter'} - ${selectedEmp?.display_name || ''}`, fitted, '', false);
  };

  const copyLetter = () => { navigator.clipboard.writeText(letter); toast.success('Letter copied'); };

  const saveToDocuments = async () => {
    if (!letter || !selectedEmp) return;
    setSaving(true);
    try {
      const saveRes = await base44.functions.invoke('saveLetterAsDocument', {
        user_id: selectedEmp.user_id,
        letter_type: letterType,
        letter_content: letter,
        ref,
        employee_name: selectedEmp.display_name,
        ...(performanceReviewId ? { performance_review_id: performanceReviewId } : {}),
      });
      setDocumentId((saveRes?.data || saveRes)?.document_id || '');
      setSaved(true);
      toast.success('Letter saved to employee Documents');
    } catch (e) {
      toast.error('Failed to save: ' + e.message);
    }
    setSaving(false);
  };

  const approveAndSend = async (recipient) => {
    if (!letter || !selectedEmp) return;
    setApproveSending(true);
    try {
      const res = await base44.functions.invoke('approveAndSendLetter', {
        user_id: selectedEmp.user_id,
        letter_type: letterType,
        letter_content: letter,
        ref,
        employee_name: selectedEmp.display_name,
        ...recipient,
        ...(documentId ? { document_id: documentId } : {}),
        ...(cc.trim() ? { cc: cc.trim() } : {}),
        ...(performanceReviewId ? { performance_review_id: performanceReviewId } : {}),
      });
      if (res.data?.success) {
        setSaved(true);
        setDocumentId(res.data.document_id || '');
        if (res.data.email_error) {
          toast.error(`Saved to Documents, but the email to ${res.data.recipient_email} failed: ${res.data.email_error}`);
        } else {
          setApproveSent(true);
          setSendOpen(false);
          toast.success(`Letter saved to Documents and emailed to ${res.data.recipient_email}`);
        }
      } else {
        toast.error(res.data?.error || 'Failed');
      }
    } catch (e) { toast.error(e.message); }
    setApproveSending(false);
  };

  // Explicit, HR-confirmed action — does NOT run automatically when the
  // letter is generated or edited, so previewing/regenerating a letter
  // never silently rewrites the employee's official salary history. Only
  // available for the letter types that actually carry a new CTC.
  const SALARY_UPDATING_TYPES = ['increment', 'promotion', 'salary_revision'];
  const [generatedWith, setGeneratedWith] = useState({ extra: {}, ctcOverride: {} });
  const [updatingStructure, setUpdatingStructure] = useState(false);
  const [structureUpdated, setStructureUpdated] = useState(false);

  const updateSalaryStructure = async () => {
    if (!selectedEmp) return;
    const { extra: used, ctcOverride: changes } = generatedWith;
    const annualCtc = Number(used.revised_annual_ctc || changes.annual_ctc);
    if (!annualCtc || annualCtc <= 0) {
      toast.error('Enter the revised Annual CTC (in the letter fields or CTC Breakdown panel) first');
      return;
    }
    setUpdatingStructure(true);
    try {
      const res = await base44.functions.invoke('updateSalaryStructureFromLetter', {
        user_id: selectedEmp.user_id,
        annual_ctc: annualCtc,
        effective_date: used.effective_date || new Date().toISOString().slice(0, 10),
        letter_type: letterType,
        reason: `${meta?.label || 'Letter'} — Ref ${ref}`,
        ...(Object.keys(changes).some(k => changes[k]) ? { component_override: changes } : {}),
      });
      const d = res.data || res;
      if (d.success) {
        setStructureUpdated(true);
        toast.success(`Salary Structure updated for ${selectedEmp.display_name}`);
      } else toast.error(d.error || 'Failed to update Salary Structure');
    } catch (e) { toast.error('Error: ' + e.message); }
    setUpdatingStructure(false);
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <FileSignature className="w-6 h-6 text-primary" /> AI Letter Generator
        </h1>
        <p className="text-gray-500 text-sm mt-1">Draft HR letters in seconds — pre-filled from employee data, editable, and print-ready on company letterhead.</p>
      </div>

      {performanceReviewId && (
        <div className="flex items-center gap-2 text-sm bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-lg px-3 py-2">
          <Link2 className="w-4 h-4 flex-shrink-0" />
          This letter will be linked to the employee's PMS performance review it was generated from.
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="bg-white border">
          <TabsTrigger value="generate">Generate Letter</TabsTrigger>
          <TabsTrigger value="history"><History className="w-3.5 h-3.5 mr-1" /> Letter History</TabsTrigger>
        </TabsList>

        <TabsContent value="generate" className="mt-4 space-y-6">
      <OfferLetterPanel />

      <div className="grid lg:grid-cols-5 gap-6">
        {/* Config panel */}
        <div className="lg:col-span-2 space-y-4">
          <Card>
            <CardContent className="p-5 space-y-4">
              {/* Employee picker */}
              <div>
                <Label>Employee</Label>
                {selectedEmp ? (
                  <div className="mt-1 flex items-center gap-3 border rounded-lg p-2.5 bg-gray-50">
                    <div className="w-9 h-9 rounded-full gold-fill flex items-center justify-center  text-xs font-bold">
                      {initials(selectedEmp.display_name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{selectedEmp.display_name}</p>
                      <p className="text-xs text-gray-400 truncate">{selectedEmp.designation} · {selectedEmp.department}</p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setSelectedEmp(null)}>Change</Button>
                  </div>
                ) : (
                  <>
                    <div className="relative mt-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                      <Input className="pl-9" placeholder="Search employee…" value={search} onChange={e => setSearch(e.target.value)} />
                    </div>
                    <div className="mt-2 max-h-52 overflow-y-auto border rounded-lg divide-y">
                      {loading ? <p className="p-3 text-sm text-gray-400">Loading…</p>
                        : filtered.length === 0 ? <p className="p-3 text-sm text-gray-400">No employees found</p>
                        : filtered.map(e => (
                          <button key={e.user_id} onClick={() => setSelectedEmp(e)}
                            className="w-full flex items-center gap-3 p-2.5 hover:bg-indigo-50 text-left transition-colors">
                            <div className="w-8 h-8 rounded-full gold-fill flex items-center justify-center  text-xs font-bold flex-shrink-0">
                              {initials(e.display_name)}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{e.display_name}</p>
                              <p className="text-xs text-gray-400 truncate">{e.employee_code} · {e.department}</p>
                            </div>
                          </button>
                        ))}
                    </div>
                  </>
                )}
              </div>

              {/* Letter type */}
              <div>
                <Label>Letter Type</Label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {LETTER_TYPES.map(t => (
                    <button key={t.key} onClick={() => { setLetterType(t.key); setExtra({}); setCtcOverride({}); }}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs text-left transition-all ${letterType === t.key ? 'bg-primary text-primary-foreground border-transparent shadow' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>
                      <FileText className="w-3.5 h-3.5 flex-shrink-0" /> {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Extra fields */}
              {meta?.fields?.length > 0 && (
                <div className="space-y-3 pt-1">
                  {meta.fields.map(f => (
                    <div key={f.k}>
                      <Label className="text-xs">{f.label}</Label>
                      {f.type === 'textarea' ? (
                        <Textarea rows={3} className="mt-1" value={extra[f.k] || ''} onChange={e => setExtra(p => ({ ...p, [f.k]: e.target.value }))} />
                      ) : (
                        <Input type={f.type || 'text'} className="mt-1" value={extra[f.k] || ''} onChange={e => setExtra(p => ({ ...p, [f.k]: e.target.value }))} />
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Signatory selector */}
              <div>
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Authorised Signatory</Label>
                  {canEditSignatories && <button type="button" className="text-xs text-primary" onClick={() => setManageSignatories(true)}>Signatories…</button>}
                </div>
                <div className="mt-1">
                  <MobileSelect
                    label="Authorised Signatory"
                    placeholder="— Default (Authorised Signatory) —"
                    value={signatory}
                    onValueChange={setSignatory}
                    options={[
                      { value: '', label: '— Default (Authorised Signatory) —' },
                      ...signatories.map(x => ({ value: `id:${x.id}`, label: `${x.name} · ${x.designation}${x.signature ? ' · signature on file' : ''}` })),
                      ...managers.map(m => ({ value: m.display_name, label: `${m.display_name} · ${m.designation || m.department}` })),
                      { value: '__custom', label: 'Enter custom name…' },
                    ]}
                  />
                </div>
                {signatory === '__custom' && (
                  <Input
                    className="mt-1 text-sm"
                    placeholder="Full name of signatory"
                    value={customSignatoryName}
                    onChange={e => setCustomSignatoryName(e.target.value)}
                    autoFocus
                  />
                )}
                {signatory === '__custom' && (
                  <Input className="mt-1 text-sm" placeholder="Designation of signatory" value={customSignatoryTitle} onChange={e => setCustomSignatoryTitle(e.target.value)} />
                )}
                {!signatories.length && <p className="text-[10px] text-amber-700 mt-1">Add signatories with their signature image so every letter carries name, designation and signature.</p>}
              </div>

              {/* CTC Breakdown for relevant letter types */}
              {['appointment', 'promotion', 'salary_revision', 'increment'].includes(letterType) && (
                <CTCBreakdownPanel key={`${letterType}-${selectedEmp?.user_id || ''}`} value={ctcOverride} onChange={setCtcOverride} employee={selectedEmp}
                  revision={['increment', 'salary_revision'].includes(letterType)} annualCtc={extra.revised_annual_ctc} effectiveDate={extra.effective_date} savedVersion={structureUpdated} />
              )}

              {/* CC recipients */}
              <div>
                <Label className="text-xs">CC (comma-separated emails)</Label>
                <Input
                  className="mt-1 text-sm"
                  placeholder="hr@company.com, manager@company.com"
                  value={cc}
                  onChange={e => setCc(e.target.value)}
                />
                <p className="text-[10px] text-gray-400 mt-0.5">Added to email CC when sending the letter</p>
              </div>

              <Button onClick={generate} disabled={generating || !selectedEmp || !letterType}
                className="w-full bg-primary hover:bg-primary/90 text-primary-foreground">
                {generating ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Generating…</> : <><Sparkles className="w-4 h-4 mr-2" /> Generate Letter</>}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Preview panel */}
        <div className="lg:col-span-3">
          <Card className="min-h-[60vh]">
            <CardContent className="p-5">
              {!letter ? (
                <div className="h-[55vh] flex flex-col items-center justify-center text-gray-300">
                  <FileSignature className="w-14 h-14 mb-3" />
                  <p className="text-sm text-gray-400">Your generated letter will appear here.</p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                    <div className="text-xs text-gray-400">{ref && `Ref: ${ref}`}</div>
                    <div className="flex gap-2 flex-wrap">
                      {!fixedPdf && <>
                        <Button size="sm" variant="outline" onClick={() => editMode ? exitEditMode() : enterEditMode()}>
                          {editMode ? 'Done Editing' : 'Edit'}
                        </Button>
                        <Button size="sm" variant="outline" onClick={copyLetter}><Copy className="w-3.5 h-3.5 mr-1" /> Copy</Button>
                      </>}
                      <Button size="sm" onClick={saveToDocuments} disabled={saving || saved || awaiting}
                        className={saved ? 'bg-green-600 hover:bg-green-600 text-white' : 'bg-emerald-600 hover:bg-emerald-600 hover:brightness-95 text-white'}>
                        {saving ? <RefreshCw className="w-3.5 h-3.5 mr-1 animate-spin" /> : saved ? <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> : <Save className="w-3.5 h-3.5 mr-1" />}
                        {saved ? 'Saved' : 'Save to Docs'}
                      </Button>
                      <Button size="sm" onClick={() => setSendOpen(true)} disabled={approveSending || approveSent || awaiting}
                        className={approveSent ? 'bg-green-600 hover:bg-green-600 hover:brightness-95 text-white' : 'bg-primary hover:bg-primary/90 text-primary-foreground'}>
                        {approveSending ? <RefreshCw className="w-3.5 h-3.5 mr-1 animate-spin" /> : approveSent ? <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> : <Send className="w-3.5 h-3.5 mr-1" />}
                        {approveSent ? 'Sent' : 'Approve & Send'}
                      </Button>
                      <Button size="sm" onClick={printLetter} className="bg-primary hover:bg-primary/90 text-primary-foreground">
                        <Printer className="w-3.5 h-3.5 mr-1" /> Print / PDF
                      </Button>
                      {SALARY_UPDATING_TYPES.includes(letterType) && (
                        <Button size="sm" onClick={updateSalaryStructure} disabled={updatingStructure || structureUpdated}
                          className={structureUpdated ? 'bg-green-600 hover:bg-green-600 hover:brightness-95 text-white' : 'bg-amber-600 hover:bg-amber-600 hover:brightness-95 text-white'}
                          title="Creates a new active Salary Structure version for this employee using the revised CTC — review the numbers before confirming.">
                          {updatingStructure ? <RefreshCw className="w-3.5 h-3.5 mr-1 animate-spin" /> : structureUpdated ? <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> : <TrendingUp className="w-3.5 h-3.5 mr-1" />}
                          {structureUpdated ? 'Salary Structure Updated' : 'Update Salary Structure'}
                        </Button>
                      )}
                    </div>
                  </div>
                  {editMode ? (
                    isHtml ? (
                      <div
                        key="letter-edit-html"
                        ref={letterEditRef}
                        contentEditable
                        suppressContentEditableWarning
                        dangerouslySetInnerHTML={{ __html: letter }}
                        className="border rounded-lg p-6 bg-white h-[55vh] overflow-y-auto focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                    ) : (
                      <Textarea value={editText} onChange={e => setEditText(e.target.value)} className="font-mono text-xs h-[55vh]" placeholder="Edit letter content as plain text..." />
                    )
                  ) : (
                    <div className="border rounded-lg p-6 bg-white max-h-[60vh] overflow-y-auto">
                      {isHtml
                        ? <div dangerouslySetInnerHTML={{ __html: letter }} />
                        : <div className="prose prose-sm max-w-none"><ReactMarkdown>{letter}</ReactMarkdown></div>
                      }
                    </div>
                  )}

                  {/* Fill placeholders — one input per [____] found, each with
                      surrounding text so it's clear what value belongs there,
                      instead of hunting through full-text Edit mode. */}
                  {!editMode && placeholders.length > 0 && (
                    <div className="mt-3 border border-amber-300 bg-amber-50 rounded-lg p-4 space-y-3">
                      <p className="text-sm font-semibold text-amber-800 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" /> Fill Placeholders ({placeholders.length} found)
                      </p>
                      <div className="space-y-2.5">
                        {placeholders.map(ph => (
                          <div key={ph.index}>
                            <Label className="text-[11px] text-amber-700 font-normal leading-snug block mb-1">
                              …{ph.before} <strong className="text-amber-900">[____]</strong> {ph.after}…
                            </Label>
                            <Input
                              className="h-8 text-sm bg-white"
                              placeholder="Value to insert"
                              value={placeholderInputs[ph.index] || ''}
                              onChange={e => setPlaceholderInputs(p => ({ ...p, [ph.index]: e.target.value }))}
                            />
                          </div>
                        ))}
                      </div>
                      <Button size="sm" onClick={applyPlaceholders} className="bg-amber-600 hover:bg-amber-600 hover:brightness-95 text-white">
                        Apply
                      </Button>
                    </div>
                  )}

                  <p className="text-xs text-amber-600 mt-3 flex items-center gap-1">
                    <Sparkles className="w-3 h-3" /> Review all details and fill any [____] placeholders before issuing.
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
        </TabsContent>

        <TabsContent value="history" className="mt-4">
          <LetterHistoryPanel />
        </TabsContent>
      </Tabs>

      <SignatoryManager open={manageSignatories} onClose={() => setManageSignatories(false)} signatories={signatories} onChange={setSignatories} />
      {internship && (letter || approval) && (
        <Card>
          <CardContent className="p-5 space-y-3">
            <p className="text-sm font-semibold text-gray-800">Approval of this internship offer letter</p>
            <ApprovalSection current={approval} canCancel busy={approvalBusy} disabled={!letter || editMode} onRequest={requestApproval} onCancel={cancelApproval} onRefresh={loadApproval} />
            {!letter && <p className="text-xs text-gray-500">Generate the letter to ask for approval.</p>}
            {approval?.status === 'approved' && approval.letter_content !== letter && <Button size="sm" variant="outline" onClick={loadApproved}>Load the approved letter</Button>}
          </CardContent>
        </Card>
      )}

      <SendLetterDialog open={sendOpen} userId={selectedEmp?.user_id} employeeName={selectedEmp?.display_name} letterLabel={meta?.label || 'letter'}
        sending={approveSending} onClose={() => setSendOpen(false)} onSend={approveAndSend} />
    </div>
  );
}
