import { useEffect, useState, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Loader2, Send, FileText, UserPlus, Laptop, Hotel, ClipboardList, RefreshCw, Download, FileSpreadsheet } from 'lucide-react';
import { openPdfBlob } from '@/utils/letterhead';
import { toast } from 'sonner';

const call = async (name, params = {}) => {
  const res = await base44.functions.invoke(name, params);
  const d = res?.data || res;
  if (d && d.success === false) throw new Error(d.error || 'Request failed');
  return d;
};
const fmt = (s) => { const d = new Date(String(s || '').slice(0, 10) + 'T00:00:00'); return isNaN(d) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
const STATUS = { sent: ['Waiting to be filled', 'bg-amber-100 text-amber-800'], submitted: ['Submitted', 'bg-green-100 text-green-800'] };
const TITLES = { hr: 'Joining Forms', recruiter: 'Joining Forms', it: 'Joining Arrangements — IT', front_desk: 'Joining Arrangements — Front Desk' };

function Answer({ f, v }) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return null;
  const link = (x) => <a key={x.url} href={x.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-amber-800 underline mr-3"><FileText className="w-3.5 h-3.5" />{x.name}</a>;
  return (
    <div className="grid grid-cols-5 gap-2 py-1.5 border-b border-gray-100 text-sm">
      <div className="col-span-2 text-gray-500">{f.label}</div>
      <div className="col-span-3 font-medium break-words">{f.type === 'file' ? link(v) : f.type === 'files' ? v.map(link) : String(v)}</div>
    </div>
  );
}

function CcLoader({ people, setPeople, cc, setCc, label }) {
  useEffect(() => { if (!people.length) call('jf_people').then((d) => setPeople(d.people)).catch(() => {}); }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  return <CcPicker people={people} value={cc} onChange={setCc} label={label} />;
}

function Detail({ id, onClose, canManage, canSend, reload }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [people, setPeople] = useState([]);
  const [cc, setCc] = useState(emptyCc());
  useEffect(() => { call('jf_get', { id }).then((d) => { setForm(d.form); setEmail(d.form.recipient_email || ''); setCc({ user_ids: d.form.cc_user_ids || [], emails: d.form.cc_extra || [] }); }).catch((e) => { toast.error(e.message); onClose(); }); }, [id]);  // eslint-disable-line react-hooks/exhaustive-deps
  const [pdfBusy, setPdfBusy] = useState(false);
  const pdf = async () => {
    setPdfBusy(true);
    try { const d = await call('jf_pdf', { id }); openPdfBlob(d.base64, d.filename, { download: true }); } catch (e) { toast.error(e.message); }
    setPdfBusy(false);
  };
  const resend = async () => {
    const reopen = form.status === 'submitted';
    if (reopen && !window.confirm('This form is already submitted. Send it again so it can be filled again?')) return;
    setBusy(true);
    try { await call('jf_resend', { id, reopen, recipient_email: email, cc: canSend ? { [form.kind]: cc } : undefined }); toast.success(`Sent to ${email}`); reload(); onClose(); }
    catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{form ? `${form.label} — ${form.candidate_name}` : 'Loading…'}</DialogTitle></DialogHeader>
        {!form ? <div className="py-8 flex justify-center"><Loader2 className="animate-spin" /></div> : (
          <div className="space-y-3">
            {canSend && form.status === 'submitted' && <Button variant="outline" size="sm" onClick={pdf} disabled={pdfBusy}>{pdfBusy ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Download className="w-4 h-4 mr-1" />}Download PDF</Button>}
            <div className="text-sm text-gray-600">{[form.designation, form.department].filter(Boolean).join(' · ')}{form.joining_date ? ` · joins ${fmt(form.joining_date)}` : ''}</div>
            <div className="text-xs text-gray-500">Sent to {form.recipient_name ? `${form.recipient_name} · ` : ''}{form.recipient_email} · {form.status === 'submitted' ? `submitted ${fmt(form.submitted_at)}` : 'not filled yet'}{form.it_mail ? ` · IT mail: ${form.it_mail}` : ''}{form.front_desk_mail ? ` · Front Desk mail: ${form.front_desk_mail}` : ''}</div>
            {form.answers && Object.keys(form.answers).length > 0 && (form.definition || []).map((s) => {
              const rows = s.fields.filter((f) => form.answers[f.key] != null && form.answers[f.key] !== '');
              return rows.length ? <div key={s.section}><div className="text-xs font-semibold uppercase tracking-wide text-amber-800 mt-3 mb-1">{s.section}</div>{rows.map((f) => <Answer key={f.key} f={f} v={form.answers[f.key]} />)}</div> : null;
            })}
            {form.status !== 'submitted' && <p className="text-sm text-gray-500">Nothing has been filled in yet.</p>}
            {canManage && (
              <div className="space-y-2 pt-3 border-t">
                {canSend && <CcLoader people={people} setPeople={setPeople} cc={cc} setCc={setCc} label={`CC for the ${form.label || 'form'}`} />}
              <div className="flex gap-2">
                <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Send to e-mail" />
                <Button onClick={resend} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 mr-1" />}{form.status === 'submitted' ? 'Send again' : 'Resend'}</Button>
              </div></div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// choose employees to be copied (they get an information-only mail without the private link)
// value = { user_ids: [...], emails: [...] }: employees from the list plus any other e-mail addresses.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const emptyCc = () => ({ user_ids: [], emails: [] });
function CcPicker({ people, value, onChange, label = 'CC (optional)' }) {
  const [q, setQ] = useState('');
  const [other, setOther] = useState('');
  const ids = value.user_ids || [], emails = value.emails || [];
  const chosen = people.filter((p) => ids.includes(p.user_id));
  const hits = q.trim().length < 2 ? [] : people.filter((p) => !ids.includes(p.user_id) && `${p.name} ${p.department} ${p.email}`.toLowerCase().includes(q.toLowerCase())).slice(0, 6);
  const addOther = () => {
    const list = other.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const bad = list.filter((x) => !EMAIL.test(x));
    if (bad.length) { toast.error(`Not a valid e-mail address: ${bad[0]}`); return; }
    onChange({ ...value, emails: [...new Set([...emails, ...list])] }); setOther('');
  };
  const chip = (key, text, remove) => <span key={key} className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-900 text-xs px-2 py-1">{text}<button type="button" aria-label={`Remove ${text}`} onClick={remove}>×</button></span>;
  return (
    <div className="space-y-1.5 rounded-lg border bg-gray-50/60 p-2.5">
      <div className="text-xs font-medium text-gray-600">{label} — people who should be copied</div>
      {(chosen.length > 0 || emails.length > 0) && <div className="flex flex-wrap gap-1.5">{chosen.map((p) => chip(p.user_id, p.name, () => onChange({ ...value, user_ids: ids.filter((x) => x !== p.user_id) })))}{emails.map((e) => chip(e, e, () => onChange({ ...value, emails: emails.filter((x) => x !== e) })))}</div>}
      <Input placeholder="Employee: type a name or department…" value={q} onChange={(e) => setQ(e.target.value)} />
      {hits.length > 0 && <div className="rounded-lg border bg-white shadow-sm">{hits.map((p) => <button key={p.user_id} type="button" className="block w-full text-left px-3 py-1.5 text-sm hover:bg-amber-50" onClick={() => { onChange({ ...value, user_ids: [...ids, p.user_id] }); setQ(''); }}>{p.name}<span className="text-xs text-gray-500"> · {[p.designation, p.department].filter(Boolean).join(' · ')}</span></button>)}</div>}
      <div className="flex gap-2"><Input placeholder="Anyone else: type an e-mail address…" value={other} onChange={(e) => setOther(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addOther(); } }} /><Button type="button" variant="outline" onClick={addOther} disabled={!other.trim()}>Add</Button></div>
    </div>
  );
}

function SendDialog({ onClose, reload }) {
  const [list, setList] = useState(null);
  const [sel, setSel] = useState('');
  const [kinds, setKinds] = useState(['enrollment', 'prejoining']);
  const [candEmail, setCandEmail] = useState('');
  const [mgrEmail, setMgrEmail] = useState('');
  const [again, setAgain] = useState(false);
  const [people, setPeople] = useState([]);
  const [cc, setCc] = useState({ enrollment: emptyCc(), prejoining: emptyCc() });   // each form has its own audience
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => { call('jf_people').then((d) => setPeople(d.people)).catch(() => {}); }, []);
  useEffect(() => { call('jf_candidates').then((d) => setList(d.candidates)).catch((e) => { toast.error(e.message); onClose(); }); }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  const c = list?.find((x) => x.id === sel);
  const pick = (x) => { setSel(x.id); setCandEmail(x.email || ''); setMgrEmail(x.manager_email || ''); setResult(null); };
  const send = async () => {
    setBusy(true);
    try { const d = await call('jf_send', { candidate_id: sel, kinds, candidate_email: candEmail, manager_email: mgrEmail, reopen: again, cc }); setResult(d.results); reload(); const l = await call('jf_candidates'); setList(l.candidates); }
    catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  const state = (s) => (s ? (s === 'submitted' ? 'filled' : 'sent') : 'not sent');
  const shown = (list || []).filter((x) => !q || `${x.name} ${x.department} ${x.designation}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Send joining forms</DialogTitle></DialogHeader>
        {!list ? <div className="py-8 flex justify-center"><Loader2 className="animate-spin" /></div> : (
          <div className="space-y-3">
            <p className="text-sm text-gray-500">Candidates who have accepted their offer letter and have not joined. The Enrollment Form goes to the candidate and the Pre-Joining Arrangements form to the reporting manager.</p>
            <Input placeholder="Search candidate, department…" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="max-h-56 overflow-y-auto grid gap-1.5">
              {shown.length === 0 && <div className="text-sm text-gray-500 p-3">No candidate found.</div>}
              {shown.map((x) => (
                <button key={x.id} onClick={() => pick(x)} className={`text-left rounded-lg border px-3 py-2 text-sm ${sel === x.id ? 'border-amber-500 bg-amber-50' : 'hover:bg-gray-50'}`}>
                  <div className="font-medium">{x.name}</div>
                  <div className="text-xs text-gray-500">{[x.designation, x.department].filter(Boolean).join(' · ')}{x.joining_date ? ` · joins ${fmt(x.joining_date)}` : ''}</div>
                  <div className="text-xs text-gray-500">Enrollment: {state(x.enrollment)} · Pre-joining: {state(x.prejoining)}</div>
                </button>
              ))}
            </div>
            {c && (
              <div className="space-y-3 border-t pt-3">
                <div className="flex gap-4 text-sm">
                  {[['enrollment', 'Employee Enrollment Form'], ['prejoining', 'Pre-Joining Arrangements']].map(([k, l]) => (
                    <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={kinds.includes(k)} onChange={() => setKinds((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]))} />{l}</label>
                  ))}
                </div>
                {kinds.includes('enrollment') && <label className="block text-xs text-gray-500">Candidate e-mail<Input value={candEmail} onChange={(e) => setCandEmail(e.target.value)} /></label>}
                {kinds.includes('prejoining') && <label className="block text-xs text-gray-500">Reporting manager e-mail{c.manager_name ? ` (${c.manager_name})` : ''}<Input value={mgrEmail} onChange={(e) => setMgrEmail(e.target.value)} placeholder="manager@maxvoltenergy.com" /></label>}
                {kinds.includes('enrollment') && <CcPicker people={people} value={cc.enrollment} onChange={(v) => setCc((x) => ({ ...x, enrollment: v }))} label="CC for the Enrollment Form (candidate)" />}
                {kinds.includes('prejoining') && <CcPicker people={people} value={cc.prejoining} onChange={(v) => setCc((x) => ({ ...x, prejoining: v }))} label="CC for the Pre-Joining Arrangements (reporting manager)" />}
                {(c.enrollment === 'submitted' || c.prejoining === 'submitted') && <label className="flex items-center gap-2 text-xs text-gray-600"><input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} />A form is already filled — send it again so it can be filled once more</label>}
                <Button onClick={send} disabled={busy || !kinds.length}>{busy ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Send className="w-4 h-4 mr-1" />}Send by e-mail</Button>
                {result && <div className="rounded-lg border bg-gray-50 p-3 text-sm space-y-1">{Object.entries(result).map(([k, v]) => <div key={k}><b>{k === 'enrollment' ? 'Enrollment' : 'Pre-Joining'}:</b> {v}</div>)}</div>}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function JoiningArrangements() {
  const [forms, setForms] = useState(null);
  const [meta, setMeta] = useState({});
  const [tab, setTab] = useState('prejoining');
  const [open, setOpen] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [itPeople, setItPeople] = useState([]);
  const [emails, setEmails] = useState('');
  const [deskPeople, setDeskPeople] = useState([]);
  const [deskEmails, setDeskEmails] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await call('jf_list'); setForms(d.forms); setMeta(d);
      if (d.can_configure) { const c = await call('jf_config_get'); setCfg(c.config); setItPeople(c.it_people || []); setEmails((c.config.it_emails || []).join(', ')); setDeskPeople(c.front_desk_people || []); setDeskEmails((c.config.front_desk_emails || []).join(', ')); }
    } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const exportXlsx = async () => {
    setExporting(true);
    try { const d = await call('jf_export'); openPdfBlob(d.base64, d.filename, { download: true, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); toast.success(`Exported ${d.count} candidate(s)`); }
    catch (e) { toast.error(e.message); }
    setExporting(false);
  };
  const saveCfg = async () => {
    try { const d = await call('jf_config_save', { it_emails: emails, front_desk_emails: deskEmails }); setCfg(d.config); toast.success('Saved'); } catch (e) { toast.error(e.message); }
  };

  if (error) return <div className="p-6 text-red-700">{error}</div>;
  if (!forms) return <div className="p-10 flex justify-center"><Loader2 className="animate-spin" /></div>;
  const audience = meta.audience;
  const showTabs = audience === 'hr' || audience === 'recruiter';
  const rows = forms.filter((f) => (showTabs ? f.kind === tab : true));
  const pendingCount = (k) => forms.filter((f) => f.kind === k && f.status !== 'submitted').length;

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><ClipboardList className="w-6 h-6 text-amber-700" />{TITLES[audience] || 'Joining Forms'}</h1>
          <p className="text-sm text-gray-500">
            {audience === 'it' ? 'What new joiners need from IT: system, e-mail ID — and everything else their manager filled in.'
              : audience === 'front_desk' ? 'New joiners who need visiting cards, an official phone or number, or a hotel booking.'
              : 'The Employee Enrollment Form goes to the candidate and Pre-Joining Arrangements to the reporting manager. HR, admin or a recruiter sends them by hand, only after the candidate accepts the offer.'}
          </p>
        </div>
        <div className="flex gap-2 flex-wrap justify-end">
          {meta.can_send && <Button size="sm" onClick={() => setSending(true)}><Send className="w-4 h-4 mr-1" />Send forms</Button>}
          {meta.can_send && <Button variant="outline" size="sm" onClick={exportXlsx} disabled={exporting}>{exporting ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <FileSpreadsheet className="w-4 h-4 mr-1" />}Export to Excel</Button>}
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1" />Refresh</Button>
        </div>
      </div>

      {showTabs && (
        <div className="flex gap-2">
          {[['prejoining', 'Pre-Joining Arrangements', Laptop], ['enrollment', 'Enrollment Forms', UserPlus]].map(([k, label, Icon]) => (
            <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 rounded-lg border text-sm font-medium flex items-center gap-2 ${tab === k ? 'bg-amber-600 text-white border-amber-600' : 'bg-white'}`}>
              <Icon className="w-4 h-4" />{label}{pendingCount(k) > 0 && <span className={`text-xs rounded-full px-1.5 ${tab === k ? 'bg-white/25' : 'bg-amber-100 text-amber-800'}`}>{pendingCount(k)} pending</span>}
            </button>
          ))}
        </div>
      )}

      {rows.length === 0 && <div className="rounded-xl border bg-white p-10 text-center text-gray-500 text-sm">{audience === 'front_desk' ? 'No joiner needs anything from the Front Desk right now.' : 'Nothing here yet. Forms appear once HR or a recruiter sends them to a candidate who has accepted the offer.'}</div>}

      <div className="grid gap-2">
        {rows.map((f) => (
          <button key={f.id} onClick={() => setOpen(f.id)} className="text-left rounded-xl border bg-white p-3.5 hover:border-amber-400 transition flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="font-semibold truncate">{f.candidate_name}{f.test && <Badge className="ml-2 bg-amber-200 text-amber-900">TEST</Badge>}</div>
              <div className="text-xs text-gray-500 truncate">{[f.designation, f.department].filter(Boolean).join(' · ')}{f.joining_date ? ` · joins ${fmt(f.joining_date)}` : ''}</div>
              {showTabs && <div className="text-xs text-gray-400 truncate">Sent to {f.recipient_name || f.recipient_email}</div>}
            </div>
            {audience === 'front_desk' && <Hotel className="w-4 h-4 text-gray-400" />}
            <Badge className={STATUS[f.status]?.[1]}>{STATUS[f.status]?.[0] || f.status}</Badge>
          </button>
        ))}
      </div>

      {meta.can_configure && cfg && (
        <div className="rounded-xl border bg-white p-4 space-y-2">
          <div className="font-semibold">Who in IT receives the arrangements e-mail</div>
          <p className="text-xs text-gray-500">Everyone in the IT department{itPeople.length ? ` (${itPeople.map((u) => u.name).filter(Boolean).join(', ')})` : ' (none found — add an address below)'} gets it, in the app and by e-mail. Add any other mailbox here, separated by commas.</p>
          <div className="flex gap-2"><Input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="it-team@maxvoltenergy.com" /><Button onClick={saveCfg}>Save</Button></div>
          <div className="font-semibold pt-3">Who at the Front Desk receives the arrangements e-mail</div>
          <p className="text-xs text-gray-500">Everyone with the Front Desk Admin role{deskPeople.length ? ` (${deskPeople.map((u) => u.name || u.email).join(', ')})` : ' (none found — add an address below)'} gets it by e-mail, with the visiting card, phone, number and hotel answers only. Add any other mailbox here, separated by commas.</p>
          <div className="flex gap-2"><Input value={deskEmails} onChange={(e) => setDeskEmails(e.target.value)} placeholder="frontdesk@maxvoltenergy.com" /><Button onClick={saveCfg}>Save</Button></div>
        </div>
      )}

      {sending && <SendDialog onClose={() => setSending(false)} reload={load} />}
      {open && <Detail id={open} onClose={() => setOpen(null)} canManage={meta.can_manage} canSend={meta.can_send} reload={load} />}
    </div>
  );
}
