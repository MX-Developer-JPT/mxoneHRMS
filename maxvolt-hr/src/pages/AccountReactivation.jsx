import { useEffect, useState, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Loader2, UserCheck } from 'lucide-react';
import { toast } from 'sonner';

const call = async (name, params = {}) => {
  const res = await base44.functions.invoke(name, params);
  const d = res?.data || res;
  if (d && d.success === false) throw new Error(d.error || 'Request failed');
  return d;
};
const day = (s) => { const d = new Date(String(s || '').slice(0, 10) + 'T00:00:00'); return isNaN(d) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
const who = (p) => [p.code, p.department].filter(Boolean).join(' · ');

export default function AccountReactivation() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [remarks, setRemarks] = useState({});
  const [busy, setBusy] = useState('');
  const [q, setQ] = useState('');
  const [risk, setRisk] = useState(null);

  const load = useCallback(() => Promise.all([call('ab_list').then(setData), call('ab_check').then(setRisk)]).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const run = async (key, fn, done) => { setBusy(key); try { await fn(); if (done) toast.success(done); await load(); } catch (e) { toast.error(e.message); } setBusy(''); };

  if (error) return <div className="p-6 text-red-700">{error}</div>;
  if (!data) return <div className="p-10 flex justify-center"><Loader2 className="animate-spin" /></div>;
  const { suspended, history, config, people } = data;
  const exempt = config.exempt_user_ids;
  const saveExempt = (ids) => run('cfg', () => call('ab_config_save', { exempt_user_ids: ids }), 'Saved');
  const hits = q.trim().length < 2 ? [] : people.filter((p) => !exempt.includes(p.user_id) && `${p.name} ${p.code}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto space-y-4">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><UserCheck className="w-6 h-6 text-amber-700" />Account Reactivation</h1>
        <p className="text-sm text-gray-500">An account is deactivated on the 4th day after 3 consecutive working days absent with no leave or regularisation applied.</p>
      </div>

      <div className="rounded-xl border bg-white p-4 space-y-2">
        <div className="font-semibold">Deactivated accounts ({suspended.length})</div>
        {suspended.length === 0 && <p className="text-sm text-gray-500">No account is deactivated.</p>}
        {suspended.map((s) => (
          <div key={s.id} className="border-b last:border-0 py-3 space-y-2">
            <div>
              <div className="font-medium">{s.name}</div>
              <div className="text-xs text-gray-500">{who(s)}</div>
              <div className="text-xs text-gray-500">Absent: {s.days.map(day).join(', ')} · deactivated {day(s.suspended_day)}</div>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Input className="flex-1 min-w-[12rem]" placeholder="Remark (reason given by the employee)" value={remarks[s.id] || ''} onChange={(e) => setRemarks((r) => ({ ...r, [s.id]: e.target.value }))} />
              <Button disabled={!!busy} onClick={() => run(s.id, () => call('ab_reactivate', { id: s.id, remark: remarks[s.id] || '' }), `${s.name} can sign in again`)}>{busy === s.id ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Reactivate'}</Button>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border bg-white p-4 space-y-2">
        <div className="font-semibold">At risk ({risk ? risk.atRisk.length : '…'})</div>
        <p className="text-xs text-gray-500">Employees absent up to yesterday with no leave or regularisation applied. Those exempted from attendance are never listed or deactivated.</p>
        {risk?.hold && <p className="text-sm text-amber-800">The next run would deactivate nobody: {risk.hold}</p>}
        {risk && risk.atRisk.length === 0 && <p className="text-sm text-gray-500">Nobody is absent at present.</p>}
        <div className="max-h-[28rem] overflow-y-auto">
          {risk?.atRisk.map((r) => (
            <div key={r.user_id} className="flex items-center gap-3 border-b last:border-0 py-2">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{r.name} <span className="text-xs font-normal text-gray-500">{who(r)}</span></div>
                <div className="text-xs text-gray-500">{r.days.length} working day{r.days.length > 1 ? 's' : ''} absent, since {day(r.days[0])}</div>
              </div>
              <Badge className={r.due ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-700'}>{r.duplicate ? 'Duplicate record: not deactivated' : r.due ? 'Deactivates at next run' : `${Math.min(r.counted, 3)} of 3 days counted`}</Badge>
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => saveExempt([...exempt, r.user_id])}>Never deactivate</Button>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-semibold">Automatic deactivation is {config.enabled ? 'on' : 'off'}</div>
            <p className="text-xs text-gray-500">Runs daily at 10:30 AM. Days before {day(config.start_date)} are not counted. Admin and HR accounts are never deactivated.</p>
          </div>
          <Button variant="outline" disabled={!!busy} onClick={() => { if (window.confirm(config.enabled ? 'Switch automatic deactivation off?' : 'Switch automatic deactivation on? Counting starts from today.')) run('cfg', () => call('ab_config_save', { enabled: !config.enabled }), 'Saved'); }}>{config.enabled ? 'Switch off' : 'Switch on'}</Button>
        </div>
        <div>
          <div className="text-sm font-medium">Never deactivate these people</div>
          <p className="text-xs text-gray-500 mb-1">Employees exempted from attendance are already covered. Add others here, such as staff always in the field.</p>
          <div className="flex flex-wrap gap-1.5 mb-1.5">{exempt.map((id) => <span key={id} className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-900 text-xs px-2 py-1">{people.find((p) => p.user_id === id)?.name || id}<button type="button" aria-label="Remove" onClick={() => saveExempt(exempt.filter((x) => x !== id))}>×</button></span>)}</div>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add by name or employee code…" />
          {hits.length > 0 && <div className="rounded-lg border bg-white shadow-sm">{hits.map((p) => <button key={p.user_id} type="button" className="block w-full text-left px-3 py-1.5 text-sm hover:bg-amber-50" onClick={() => { setQ(''); saveExempt([...exempt, p.user_id]); }}>{p.name}<span className="text-xs text-gray-500"> · {who(p)}</span></button>)}</div>}
        </div>
      </div>

      {history.length > 0 && (
        <div className="rounded-xl border bg-white p-4 space-y-2">
          <div className="font-semibold">Reactivated earlier</div>
          {history.map((h) => (
            <div key={h.id} className="text-sm border-b last:border-0 py-2">
              <b>{h.name}</b> <Badge className="bg-green-100 text-green-800 ml-1">reactivated {day(h.reactivated_at)}</Badge>
              <div className="text-xs text-gray-500">By {h.reactivated_by_name}{h.remark ? ` · ${h.remark}` : ''} · was absent {h.days.map(day).join(', ')}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
