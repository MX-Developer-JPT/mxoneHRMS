import React, { useCallback, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Loader2, Send, Trash2, FlaskConical } from 'lucide-react';
import { toast } from 'sonner';

const call = async (name, args = {}) => {
  const r = await base44.functions.invoke(name, args); const d = r?.data || r;
  if (d && d.success === false) throw new Error(d.error || 'Request failed');
  return d;
};
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

// Admin Panel → Joining Forms Test: runs the real workflow (real e-mails, real IT mail, real IT and Front Desk notifications)
// for a made-up joiner. Nothing here touches a candidate or an employee record; every mail and entry is marked TEST.
export default function JoiningFormsTestTab() {
  const [employees, setEmployees] = useState([]);
  const [forms, setForms] = useState([]);
  const [f, setF] = useState({ candidate_name: '', candidate_email: '', manager_user_id: '', manager_email: '', designation: 'Test Executive', department: 'Sales', joining_date: '', kinds: ['enrollment', 'prejoining'] });
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const load = useCallback(async () => { try { setForms((await call('jf_test_list')).forms); } catch (e) { toast.error(e.message); } }, []);
  useEffect(() => {
    load();
    base44.entities.Employee.filter({ status: 'active' }).then((e) => setEmployees((e || []).filter((x) => x.user_id).sort((a, b) => String(a.display_name).localeCompare(String(b.display_name))))).catch(() => {});
  }, [load]);

  const toggle = (k) => set('kinds', f.kinds.includes(k) ? f.kinds.filter((x) => x !== k) : [...f.kinds, k]);
  const send = async () => {
    setBusy('send'); setResult(null);
    try { const d = await call('jf_test_send', f); setResult(d.results); load(); } catch (e) { toast.error(e.message); }
    setBusy('');
  };
  const clear = async () => {
    if (!window.confirm('Delete all test forms? Their e-mail links stop working. Real forms are not touched.')) return;
    setBusy('clear');
    try { const d = await call('jf_test_clear'); toast.success(`Removed ${d.removed} test form(s)`); load(); } catch (e) { toast.error(e.message); }
    setBusy('');
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><FlaskConical className="w-5 h-5 text-amber-700" />Joining Forms — test environment</CardTitle></CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="text-gray-600">Sends the real e-mails for a made-up joiner so you can fill the forms yourself. When the Pre-Joining form is submitted, IT and Front Desk get the real e-mails; IT gets an app notification, and Front Desk gets one if a card, phone, number or hotel is needed. Everything is marked <b>TEST</b>; no candidate or employee record is created or changed, and HR and recruiters are not notified.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="space-y-1"><span className="text-xs text-gray-500">Test candidate name</span><Input value={f.candidate_name} onChange={(e) => set('candidate_name', e.target.value)} placeholder="Test Candidate" /></label>
            <label className="space-y-1"><span className="text-xs text-gray-500">Candidate e-mail (receives the Enrollment form)</span><Input value={f.candidate_email} onChange={(e) => set('candidate_email', e.target.value)} placeholder="your own address" /></label>
            <label className="space-y-1"><span className="text-xs text-gray-500">Reporting manager (gets the Pre-Joining form)</span>
              <select className="w-full h-9 rounded-md border px-2 text-sm bg-transparent" value={f.manager_user_id} onChange={(e) => { const emp = employees.find((x) => x.user_id === e.target.value); setF((x) => ({ ...x, manager_user_id: e.target.value, manager_email: emp?.work_email || emp?.email || x.manager_email })); }}>
                <option value="">Choose…</option>{employees.map((e) => <option key={e.id} value={e.user_id}>{e.display_name}{e.department ? ` — ${e.department}` : ''}</option>)}
              </select></label>
            <label className="space-y-1"><span className="text-xs text-gray-500">Manager e-mail (change it to send to your own mailbox)</span><Input value={f.manager_email} onChange={(e) => set('manager_email', e.target.value)} /></label>
            <label className="space-y-1"><span className="text-xs text-gray-500">Designation</span><Input value={f.designation} onChange={(e) => set('designation', e.target.value)} /></label>
            <label className="space-y-1"><span className="text-xs text-gray-500">Joining date</span><Input type="date" value={f.joining_date} onChange={(e) => set('joining_date', e.target.value)} /></label>
          </div>
          <div className="flex gap-4">
            {[['enrollment', 'Employee Enrollment Form'], ['prejoining', 'Pre-Joining Arrangements']].map(([k, l]) => (
              <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={f.kinds.includes(k)} onChange={() => toggle(k)} />{l}</label>
            ))}
          </div>
          <Button onClick={send} disabled={busy === 'send'}>{busy === 'send' ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Send className="w-4 h-4 mr-1" />}Send test forms</Button>
          {result && <div className="rounded-lg border bg-gray-50 p-3 space-y-1">{Object.entries(result).map(([k, v]) => <div key={k}><b>{k === 'enrollment' ? 'Enrollment' : 'Pre-Joining'}:</b> {v}</div>)}</div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between"><CardTitle className="text-base">Test forms</CardTitle><Button variant="outline" size="sm" onClick={clear} disabled={busy === 'clear' || !forms.length}><Trash2 className="w-4 h-4 mr-1" />Delete all test forms</Button></CardHeader>
        <CardContent className="space-y-2">
          {!forms.length && <p className="text-sm text-gray-500">None yet.</p>}
          {forms.map((x) => (
            <div key={x.id} className="flex items-center gap-3 rounded-lg border p-2.5 text-sm">
              <div className="flex-1 min-w-0"><div className="font-medium truncate">{x.label} — {x.candidate_name}</div><div className="text-xs text-gray-500 truncate">Sent to {x.recipient_email} · {when(x.created_at)}{x.it_mail ? ` · IT mail: ${x.it_mail}` : ''}{x.front_desk_mail ? ` · Front Desk mail: ${x.front_desk_mail}` : ''}</div></div>
              <Badge className={x.status === 'submitted' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}>{x.status === 'submitted' ? `Submitted ${when(x.submitted_at)}` : 'Waiting'}</Badge>
            </div>
          ))}
          <p className="text-xs text-gray-500 pt-1">Open the e-mailed links to fill the forms. IT and Front Desk see the result under Joining Arrangements, tagged TEST.</p>
        </CardContent>
      </Card>
    </div>
  );
}
