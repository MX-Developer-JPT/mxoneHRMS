import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, MessageCircle, Plus, X, Save, CheckCircle2, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';

const call = async (name, args) => { const r = await base44.functions.invoke(name, args); const d = r?.data || r; if (d?.success === false) throw new Error(d.error || 'Failed'); return d; };
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const STATE = { sent: 'Sent, waiting for answer', answered: 'Answered', failed: 'Not delivered' };

// Admin Panel → WhatsApp Gate Pass: whose gate pass requests are sent on WhatsApp (through MAXTICK). Pick the approvers
// (normally the Management department); a gate pass raised by one of their direct reports goes to them on WhatsApp as well
// as appearing in Maxvolt One, and they can answer in either place.
export default function WhatsAppGatePassTab() {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [visitors, setVisitors] = useState(true);
  const [rows, setRows] = useState([]);          // [{ user_id, phone }]
  const [find, setFind] = useState('');
  const [hosts, setHosts] = useState([]);        // visitor requests on another number: [{ user_id, phone }]
  const [findHost, setFindHost] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await call('mt_config_get', {});
      setData(d); setEnabled(d.config.enabled); setVisitors(d.config.visitors !== false); setRows(d.config.approvers); setHosts(d.config.visitor_numbers || []); setDirty(false); setError('');
      call('mt_status', {}).then(setStatus).catch(() => {});
    } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const byId = useMemo(() => Object.fromEntries((data?.employees || []).map((e) => [e.user_id, e])), [data]);
  const chosen = new Set(rows.map((r) => r.user_id));
  const q = find.trim().toLowerCase();
  const matches = q ? (data?.employees || []).filter((e) => !chosen.has(e.user_id) && `${e.name} ${e.code} ${e.department} ${e.designation}`.toLowerCase().includes(q)).slice(0, 8) : [];
  const edit = (fn) => { setRows(fn); setDirty(true); };
  const editHosts = (fn) => { setHosts(fn); setDirty(true); };
  const hq = findHost.trim().toLowerCase();
  const hostChosen = new Set(hosts.map((h) => h.user_id));
  const hostMatches = hq ? (data?.employees || []).filter((e) => !hostChosen.has(e.user_id) && `${e.name} ${e.code} ${e.department} ${e.designation}`.toLowerCase().includes(hq)).slice(0, 8) : [];
  const addManagement = () => edit((r) => [...r, ...(data.employees || []).filter((e) => e.management && !chosen.has(e.user_id)).map((e) => ({ user_id: e.user_id, phone: '' }))]);
  const save = async () => {
    setBusy(true);
    try { const d = await call('mt_config_save', { enabled, visitors, approvers: rows, visitor_numbers: hosts }); setRows(d.config.approvers); setHosts(d.config.visitor_numbers || []); setEnabled(d.config.enabled); setDirty(false); toast.success('Saved'); load(); }
    catch (e) { toast.error(e.message); }
    setBusy(false);
  };

  if (error) return <p className="py-8 text-center text-sm text-red-600">{error}</p>;
  if (!data) return <div className="py-10 text-center text-gray-400"><Loader2 className="w-5 h-5 animate-spin inline" /></div>;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><MessageCircle className="w-4 h-4" />Gate pass approval on WhatsApp</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-gray-600">Choose the approvers whose team’s gate pass requests are also sent to them on WhatsApp (through MAXTICK). They get the request with <b>Approve</b> and <b>Reject</b> buttons and can answer there or in Maxvolt One — whichever comes first. Requests of everyone else are unchanged.</p>
          <div className={`flex items-center gap-2 text-sm rounded-md px-3 py-2 ${status?.connection?.ok ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-800'}`}>
            {status?.connection?.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {!status ? 'Checking the MAXTICK connection…' : status.connection.ok ? `Connected to MAXTICK${status.connection.account ? ` (${status.connection.account})` : ''}${status.webhook_secret_set ? '' : ' — answers cannot come back yet: MAXTICK_WEBHOOK_SECRET is not set'}` : `MAXTICK is not connected: ${status.connection.error}`}
          </div>
          <label className="flex items-center gap-2 text-sm font-medium rounded-md bg-amber-50/60 px-3 py-2"><input type="checkbox" checked={visitors} onChange={(e) => { setVisitors(e.target.checked); setDirty(true); }} />Send visitor approval requests to every host on WhatsApp <span className="font-normal text-gray-500">(all employees with a valid mobile number; the host taps Approve or Reject)</span></label>
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={enabled} onChange={(e) => { setEnabled(e.target.checked); setDirty(true); }} />Send gate pass requests to the approvers below on WhatsApp</label>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left bg-gray-100">{['Approver', 'Department', 'Direct reports', 'Gate pass number', 'Number used', ''].map((h) => <th key={h} className="px-2 py-2 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => {
                  const e = byId[r.user_id] || {};
                  const used = r.phone || e.phone;
                  return (
                    <tr key={r.user_id} className="border-b align-middle">
                      <td className="px-2 py-2"><p className="font-medium">{e.name || 'Unknown employee'}</p><p className="text-gray-400">{[e.code, e.designation].filter(Boolean).join(' · ')}</p></td>
                      <td className="px-2 py-2">{e.department}</td>
                      <td className="px-2 py-2 text-center">{e.direct_reports ?? 0}</td>
                      <td className="px-2 py-2"><Input className="h-8 w-44" placeholder="Same as employee record" value={r.phone} onChange={(ev) => edit((x) => x.map((y) => (y.user_id === r.user_id ? { ...y, phone: ev.target.value } : y)))} /></td>
                      <td className={`px-2 py-2 ${used ? '' : 'text-red-600'}`}>{used || 'No number — nothing can be sent'}</td>
                      <td className="px-2 py-2"><button type="button" aria-label="Remove" className="text-gray-400 hover:text-red-600" onClick={() => edit((x) => x.filter((y) => y.user_id !== r.user_id))}><X className="w-4 h-4" /></button></td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={7} className="py-8 text-center text-gray-400">No approver chosen yet — nothing is sent on WhatsApp.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="relative max-w-md">
            <Input placeholder="Add an approver: type a name, code or department" value={find} onChange={(e) => setFind(e.target.value)} />
            {!!matches.length && (
              <div className="absolute z-10 mt-1 w-full bg-white border rounded-md shadow-lg">
                {matches.map((e) => (
                  <button key={e.user_id} type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center justify-between" onClick={() => { edit((x) => [...x, { user_id: e.user_id, phone: '' }]); setFind(''); }}>
                    <span>{e.name} <span className="text-gray-400">{[e.code, e.department].filter(Boolean).join(' · ')}</span></span><Plus className="w-4 h-4" />
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex gap-2 flex-wrap">
            <Button type="button" variant="outline" size="sm" onClick={addManagement}>Add everyone in the Management department</Button>
            <Button type="button" size="sm" disabled={!dirty || busy} onClick={save}>{busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}Save</Button>
          </div>
          {data.config.updated_at && <p className="text-xs text-gray-400">Last saved {when(data.config.updated_at)}{data.config.updated_by_name ? ` by ${data.config.updated_by_name}` : ''}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Visitor approval numbers</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-gray-600">Add only the employees who should get visitor approval requests on a <b>different</b> number. Everyone else gets them on the mobile number in the employee master.</p>
          {!visitors && <p className="text-sm text-amber-800 bg-amber-50 rounded-md px-3 py-2">Visitor requests on WhatsApp are switched off above, so nothing is sent to anyone.</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left bg-gray-100">{['Employee', 'Department', 'Number in employee master', 'Send visitor requests to', ''].map((h) => <th key={h} className="px-2 py-2 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {hosts.map((h) => {
                  const e = byId[h.user_id] || {};
                  return (
                    <tr key={h.user_id} className="border-b align-middle">
                      <td className="px-2 py-2"><p className="font-medium">{e.name || 'Unknown employee'}</p><p className="text-gray-400">{[e.code, e.designation].filter(Boolean).join(' · ')}</p></td>
                      <td className="px-2 py-2">{e.department}</td>
                      <td className="px-2 py-2">{e.phone || <span className="text-gray-400">None</span>}</td>
                      <td className="px-2 py-2"><Input className="h-8 w-44" inputMode="tel" placeholder="10-digit mobile number" aria-label={`Visitor request number for ${e.name || 'employee'}`} value={h.phone} onChange={(ev) => editHosts((x) => x.map((y) => (y.user_id === h.user_id ? { ...y, phone: ev.target.value } : y)))} /></td>
                      <td className="px-2 py-2"><button type="button" aria-label="Remove" className="text-gray-400 hover:text-red-600" onClick={() => editHosts((x) => x.filter((y) => y.user_id !== h.user_id))}><X className="w-4 h-4" /></button></td>
                    </tr>
                  );
                })}
                {!hosts.length && <tr><td colSpan={5} className="py-8 text-center text-gray-400">No one added — every host gets visitor requests on their employee master number.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="relative max-w-md">
            <Input placeholder="Add an employee: type a name, code or department" value={findHost} onChange={(e) => setFindHost(e.target.value)} />
            {!!hostMatches.length && (
              <div className="absolute z-10 mt-1 w-full bg-white border rounded-md shadow-lg">
                {hostMatches.map((e) => (
                  <button key={e.user_id} type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center justify-between" onClick={() => { editHosts((x) => [...x, { user_id: e.user_id, phone: '' }]); setFindHost(''); }}>
                    <span>{e.name} <span className="text-gray-400">{[e.code, e.department].filter(Boolean).join(' · ')}</span></span><Plus className="w-4 h-4" />
                  </button>
                ))}
              </div>
            )}
          </div>
          <Button type="button" size="sm" disabled={!dirty || busy} onClick={save}>{busy ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}Save</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Recent WhatsApp requests</CardTitle></CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left bg-gray-100">{['Type', 'Reference', 'Employee / visitor', 'Sent to', 'Status', 'Sent', 'Answered'].map((h) => <th key={h} className="px-2 py-2 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {(status?.recent || []).map((l, i) => (
                  <tr key={i} className="border-b align-top">
                    <td className="px-2 py-2 whitespace-nowrap">{l.kind}</td><td className="px-2 py-2 whitespace-nowrap">{l.pass_no}</td><td className="px-2 py-2">{l.employee}</td><td className="px-2 py-2">{l.manager}<p className="text-gray-400">{l.to}</p></td>
                    <td className="px-2 py-2">{STATE[l.state] || l.state}{l.decision && <span className="capitalize"> — {l.decision}</span>}{l.mode === 'template' && <p className="text-gray-400">via template</p>}{l.error && <p className="text-red-600">{l.error}</p>}</td>
                    <td className="px-2 py-2 whitespace-nowrap">{when(l.sent_at)}</td><td className="px-2 py-2 whitespace-nowrap">{when(l.decided_at)}</td>
                  </tr>
                ))}
                {!status?.recent?.length && <tr><td colSpan={7} className="py-8 text-center text-gray-400">No request has been sent on WhatsApp yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
