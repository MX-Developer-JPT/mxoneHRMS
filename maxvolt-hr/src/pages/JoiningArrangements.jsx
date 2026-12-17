import { useEffect, useState, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Loader2, Send, FileText, UserPlus, Laptop, Hotel, ClipboardList, RefreshCw } from 'lucide-react';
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

function Detail({ id, onClose, canManage, reload }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  useEffect(() => { call('jf_get', { id }).then((d) => { setForm(d.form); setEmail(d.form.recipient_email || ''); }).catch((e) => { toast.error(e.message); onClose(); }); }, [id]);  // eslint-disable-line react-hooks/exhaustive-deps
  const resend = async () => {
    const reopen = form.status === 'submitted';
    if (reopen && !window.confirm('This form is already submitted. Send it again so it can be filled again?')) return;
    setBusy(true);
    try { await call('jf_resend', { id, reopen, recipient_email: email }); toast.success(`Sent to ${email}`); reload(); onClose(); }
    catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{form ? `${form.label} — ${form.candidate_name}` : 'Loading…'}</DialogTitle></DialogHeader>
        {!form ? <div className="py-8 flex justify-center"><Loader2 className="animate-spin" /></div> : (
          <div className="space-y-3">
            <div className="text-sm text-gray-600">{[form.designation, form.department].filter(Boolean).join(' · ')}{form.joining_date ? ` · joins ${fmt(form.joining_date)}` : ''}</div>
            <div className="text-xs text-gray-500">Sent to {form.recipient_name ? `${form.recipient_name} · ` : ''}{form.recipient_email} · {form.status === 'submitted' ? `submitted ${fmt(form.submitted_at)}` : 'not filled yet'}{form.it_mail ? ` · IT mail: ${form.it_mail}` : ''}</div>
            {form.answers && Object.keys(form.answers).length > 0 && (form.definition || []).map((s) => {
              const rows = s.fields.filter((f) => form.answers[f.key] != null && form.answers[f.key] !== '');
              return rows.length ? <div key={s.section}><div className="text-xs font-semibold uppercase tracking-wide text-amber-800 mt-3 mb-1">{s.section}</div>{rows.map((f) => <Answer key={f.key} f={f} v={form.answers[f.key]} />)}</div> : null;
            })}
            {form.status !== 'submitted' && <p className="text-sm text-gray-500">Nothing has been filled in yet.</p>}
            {canManage && (
              <div className="flex gap-2 pt-3 border-t">
                <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Send to e-mail" />
                <Button onClick={resend} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 mr-1" />}{form.status === 'submitted' ? 'Send again' : 'Resend'}</Button>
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
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await call('jf_list'); setForms(d.forms); setMeta(d);
      if (d.can_configure) { const c = await call('jf_config_get'); setCfg(c.config); setItPeople(c.it_people || []); setEmails((c.config.it_emails || []).join(', ')); }
    } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const saveCfg = async () => {
    try { const d = await call('jf_config_save', { it_emails: emails }); setCfg(d.config); toast.success('Saved'); } catch (e) { toast.error(e.message); }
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
              : 'The Employee Enrollment Form goes to the candidate and Pre-Joining Arrangements to the reporting manager as soon as an offer letter is sent.'}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1" />Refresh</Button>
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

      {rows.length === 0 && <div className="rounded-xl border bg-white p-10 text-center text-gray-500 text-sm">{audience === 'front_desk' ? 'No joiner needs anything from the Front Desk right now.' : 'Nothing here yet. Forms appear when an offer letter is sent.'}</div>}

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
        </div>
      )}

      {open && <Detail id={open} onClose={() => setOpen(null)} canManage={meta.can_manage} reload={load} />}
    </div>
  );
}
