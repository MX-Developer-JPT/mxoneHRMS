import { useEffect, useState, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

const call = async (name, params = {}) => {
  const res = await base44.functions.invoke(name, params);
  const d = res?.data || res;
  if (d && d.success === false) throw new Error(d.error || 'Request failed');
  return d;
};
const label = (a) => `${a.name}${a.code ? ` · ${a.code}` : ''} · ${a.login ? a.email : 'no working login'}`;

function Picker({ title, accounts, value, onChange }) {
  const [q, setQ] = useState('');
  const chosen = accounts.find((a) => a.user_id === value);
  const hits = q.trim().length < 2 ? [] : accounts.filter((a) => label(a).toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-semibold text-gray-600">{title}</div>
      {chosen ? (
        <div className="rounded-lg border p-2.5 text-sm">
          <div className="font-medium">{chosen.name}{chosen.left && <Badge className="ml-2 bg-gray-200 text-gray-800">left</Badge>}</div>
          <div className="text-xs text-gray-500">{[chosen.code, chosen.email, chosen.role, chosen.department].filter(Boolean).join(' · ')}</div>
          <div className="text-xs text-gray-500">{chosen.has_employee ? 'Has an employee record' : 'No employee record'} · {chosen.records} records</div>
          <button type="button" className="text-xs underline text-amber-800" onClick={() => onChange('')}>Change</button>
        </div>
      ) : (
        <>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, employee code or e-mail…" />
          {hits.length > 0 && <div className="rounded-lg border bg-white shadow-sm">{hits.map((a) => <button key={a.user_id} type="button" className="block w-full text-left px-3 py-1.5 text-sm hover:bg-amber-50" onClick={() => { onChange(a.user_id); setQ(''); }}>{label(a)}</button>)}</div>}
        </>
      )}
    </div>
  );
}

// Admin Panel → Merge Accounts: two accounts of one person become one. Preview first; every merge can be undone.
export default function AccountMergeTab() {
  const [data, setData] = useState(null);
  const [keep, setKeep] = useState('');
  const [remove, setRemove] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => call('mg_options').then(setData).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const pick = (k, r) => { setKeep(k); setRemove(r); setPreview(null); };
  const run = async (fn) => { setBusy(true); try { await fn(); } catch (e) { toast.error(e.message); } setBusy(false); };
  const doPreview = () => run(async () => setPreview(await call('mg_preview', { keep_user_id: keep, remove_user_id: remove })));

  if (error) return <div className="p-4 text-sm text-red-700">{error}</div>;
  if (!data) return <div className="py-10 flex justify-center"><Loader2 className="animate-spin" /></div>;
  const byId = Object.fromEntries(data.accounts.map((a) => [a.user_id, a]));

  const doMerge = () => {
    if (!window.confirm(`Merge ${label(byId[remove])}\ninto ${label(byId[keep])}?\n\nOnly the kept account can sign in afterwards.`)) return;
    run(async () => { await call('mg_merge', { keep_user_id: keep, remove_user_id: remove }); toast.success('Accounts merged'); pick('', ''); await load(); });
  };
  const doUndo = (h) => {
    if (!window.confirm(`Undo the merge of ${h.remove.email} into ${h.keep.email}?`)) return;
    run(async () => { const d = await call('mg_undo', { batch_id: h.id }); toast.success(d.edited ? `Undone. ${d.edited} record(s) edited since the merge stay on the kept account.` : 'Merge undone'); await load(); });
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="rounded-xl border bg-white p-4 space-y-3">
        <div className="font-semibold">Merge two accounts of the same person</div>
        <p className="text-xs text-gray-500">Attendance, leave, payroll, documents, assets, approvals and team links of the removed account move to the kept one. Blank details on the kept employee record are filled from the other. The removed login stops working.</p>
        <div className="grid md:grid-cols-2 gap-3">
          <Picker title="Keep this account" accounts={data.accounts.filter((a) => a.user_id !== remove)} value={keep} onChange={(v) => pick(v, remove)} />
          <Picker title="Remove this account" accounts={data.accounts.filter((a) => a.user_id !== keep)} value={remove} onChange={(v) => pick(keep, v)} />
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={doPreview} disabled={!keep || !remove || busy}>Preview</Button>
          <Button variant="outline" onClick={() => pick(remove, keep)} disabled={!keep || !remove || busy}>Swap</Button>
          {preview && <Button onClick={doMerge} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Merge accounts'}</Button>}
        </div>
        {preview && (
          <div className="rounded-lg border bg-gray-50 p-3 text-sm space-y-2">
            {preview.warnings.map((w) => <div key={w} className="text-amber-800">⚠ {w}</div>)}
            <div><b>Moves:</b> {Object.entries(preview.counts).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing'}</div>
            {preview.filled.length > 0 && <div><b>Filled on the kept record:</b> {preview.filled.join(', ').replace(/_/g, ' ')}</div>}
            {preview.conflict_total > 0 && <div><b>Both accounts have ({preview.conflict_total}):</b><ul className="list-disc pl-5 max-h-48 overflow-y-auto text-xs mt-1">{preview.conflicts.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
          </div>
        )}
      </div>

      <div className="rounded-xl border bg-white p-4 space-y-2">
        <div className="font-semibold">Possible duplicates ({data.suggestions.length})</div>
        {data.suggestions.length === 0 && <p className="text-sm text-gray-500">No two active accounts share a name, PAN, Aadhaar or bank account. Pick the accounts above if you know of one.</p>}
        {data.suggestions.map((s) => (
          <div key={`${s.keep_user_id}${s.remove_user_id}`} className="flex items-center gap-3 border-b last:border-0 py-2">
            <div className="flex-1 min-w-0 text-sm">
              <div className="truncate"><b>Keep:</b> {label(byId[s.keep_user_id])}</div>
              <div className="truncate"><b>Remove:</b> {label(byId[s.remove_user_id])}</div>
              <div className="text-xs text-gray-500">Same {s.matched_on.join(', ')}{s.strong ? '' : ' only — check it is the same person'}</div>
            </div>
            <Button size="sm" variant="outline" onClick={() => { pick(s.keep_user_id, s.remove_user_id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Review</Button>
          </div>
        ))}
      </div>

      {data.history.length > 0 && (
        <div className="rounded-xl border bg-white p-4 space-y-2">
          <div className="font-semibold">Merges done</div>
          {data.history.map((h) => (
            <div key={h.id} className="flex items-center gap-3 text-sm border-b last:border-0 py-2">
              <div className="flex-1 min-w-0 truncate">{h.remove.email || h.remove.name} → <b>{h.keep.email}</b><span className="text-xs text-gray-500"> · {new Date(h.created_at).toLocaleDateString('en-IN')} · {h.by_name}</span></div>
              {h.status === 'done' ? <Button size="sm" variant="outline" onClick={() => doUndo(h)} disabled={busy}>Undo</Button> : <Badge className="bg-gray-200 text-gray-800">undone</Badge>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
