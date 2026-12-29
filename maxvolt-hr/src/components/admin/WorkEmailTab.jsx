import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Loader2, Save, Trash2, Mail, Download, Upload, Users, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const ACTIONS = { added: 'Added', updated: 'Changed', removed: 'Removed', options: 'Setting changed', imported: 'Excel import', team: 'HR team changed' };
const VIA = { code: 'by employee code', account: 'entered for this account', login: 'its login' };

const download = (base64, filename) => {
  const bin = atob(base64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
};
const toBase64 = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = reject; r.readAsDataURL(file); });

/** Admin Panel → Work Emails: one @maxvoltenergy.com address per employee code, the HR team that receives HR mail, and the hold on personal addresses. */
export default function WorkEmailTab({ adminFetch }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [draft, setDraft] = useState({});
  const [team, setTeam] = useState({ ids: new Set(), codes: {} });
  const [q, setQ] = useState('');
  const [only, setOnly] = useState('all');
  const [imp, setImp] = useState(null);       // { file64, preview }
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const d = await adminFetch('/work-emails');
      setData(d); setError('');
      setDraft(Object.fromEntries(d.employees.map((e) => [e.code, e.work_email])));
      setTeam({ ids: new Set(d.hr_candidates.filter((c) => c.selected).map((c) => c.user_id)), codes: Object.fromEntries(d.hr_candidates.map((c) => [c.user_id, c.code || ''])) });
    } catch (e) { setError(e.message); }
  }, [adminFetch]);
  useEffect(() => { load(); }, [load]);

  const act = async (key, fn, done) => { setBusy(key); try { const r = await fn(); if (done) toast.success(typeof done === 'function' ? done(r) : done); await load(); } catch (e) { toast.error(e.message); } setBusy(''); };
  const rows = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.employees.filter((e) => (only === 'missing' ? e.has_account && !e.work_email && !/@maxvoltenergy\.com$/i.test(e.login_email) : only === 'set' ? !!e.work_email : true)
      && (!s || [e.code, e.name, e.department, e.login_email, e.work_email].join(' ').toLowerCase().includes(s)));
  }, [data, q, only]);

  if (error) return <p className="py-8 text-center text-sm text-red-600">{error}</p>;
  if (!data) return <div className="py-10 text-center text-gray-400"><Loader2 className="w-5 h-5 animate-spin inline" /></div>;
  const st = data.stats;
  const teamDirty = JSON.stringify([...team.ids].sort()) !== JSON.stringify(data.hr_candidates.filter((c) => c.selected).map((c) => c.user_id).sort())
    || data.hr_candidates.some((c) => !c.code_from_record && (team.codes[c.user_id] || '') !== (c.code || ''));

  const pickFile = async (f) => {
    if (!f) return;
    setBusy('import');
    try { const file64 = await toBase64(f); const preview = await adminFetch('/work-emails/import', { method: 'POST', body: JSON.stringify({ base64: file64, commit: false }) }); setImp({ file64, preview, name: f.name }); }
    catch (e) { toast.error(e.message); }
    setBusy('');
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Mail className="w-4 h-4" />Work emails</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm text-gray-600">
          <p>Every system email to a person goes to their <b>@{data.domain}</b> address, matched by <b>employee code</b>. The login address is not changed. A person with an employee account and an HR account uses the same code, so both reach one inbox.</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Badge className="bg-gray-100 text-gray-700">{st.mapped} of {st.with_account} employees with an account have a work email</Badge>
            {st.missing > 0 && <Badge className="bg-amber-100 text-amber-800">{st.missing} still on a personal address</Badge>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Users className="w-4 h-4" />HR team — who receives HR emails</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-gray-600">Tick the HR and recruiter accounts that should receive HR emails (and the HR copy). Everyone else with an HR or recruiter role, and all admin accounts, stop receiving them. {!data.hr_team_set && <b className="text-amber-700">Nobody is chosen yet, so every HR account still receives HR emails.</b>}</p>
          {data.hr_candidates.length === 0 && <p className="text-sm text-gray-500">There are no HR or recruiter accounts.</p>}
          {data.hr_candidates.map((c) => (
            <div key={c.user_id} className={`flex flex-col md:flex-row md:items-center gap-2 border rounded-lg p-3 ${team.ids.has(c.user_id) ? 'bg-green-50/50 border-green-200' : ''}`}>
              <label className="flex items-center gap-2 md:w-80 min-w-0 cursor-pointer">
                <input type="checkbox" checked={team.ids.has(c.user_id)} onChange={(e) => setTeam((t) => { const ids = new Set(t.ids); if (e.target.checked) ids.add(c.user_id); else ids.delete(c.user_id); return { ...t, ids }; })} />
                <span className="min-w-0"><span className="text-sm font-medium block truncate">{c.name} <Badge className="ml-1 bg-gray-100 text-gray-600 capitalize">{c.role}</Badge></span><span className="text-xs text-gray-500 block truncate">Login: {c.login_email}</span></span>
              </label>
              <div className="flex items-center gap-2 flex-1">
                <Input className="h-9 w-36" placeholder="Employee code" disabled={c.code_from_record} value={team.codes[c.user_id] || ''} onChange={(e) => setTeam((t) => ({ ...t, codes: { ...t.codes, [c.user_id]: e.target.value.toUpperCase() } }))} title={c.code_from_record ? 'Taken from this account\'s employee record' : 'The employee code this HR account belongs to'} />
                <span className={`text-xs ${c.work_email ? 'text-green-700' : 'text-amber-700'}`}>{c.work_email ? `${c.work_email} (${VIA[c.via]})` : 'No work email yet — set it by employee code below'}</span>
              </div>
            </div>
          ))}
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={busy === 'team' || (!teamDirty && data.hr_team_set)} onClick={() => act('team', () => adminFetch('/work-emails/hr-team', { method: 'PUT', body: JSON.stringify({ user_ids: [...team.ids], account_codes: team.codes }) }), 'HR team saved')}>
              {busy === 'team' ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Save className="w-4 h-4 mr-1" />}Save HR team</Button>
            {data.admins.length > 0 && <span className="text-xs text-gray-500">Admin accounts ({data.admins.map((a) => a.name).join(', ')}) never receive HR emails. Sign-in codes and mails addressed to an approver still reach them.</span>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Work email by employee code</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input className="h-9 w-64" placeholder="Search code, name, department…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="h-9 rounded-md border px-2 text-sm" value={only} onChange={(e) => setOnly(e.target.value)}>
              <option value="all">All employees</option><option value="missing">Still on a personal address</option><option value="set">Work email set</option>
            </select>
            <div className="flex-1" />
            <Button size="sm" variant="outline" disabled={busy === 'export'} onClick={() => act('export', async () => { const r = await adminFetch('/work-emails/export'); download(r.base64, r.filename); }, null)}>
              {busy === 'export' ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Download className="w-4 h-4 mr-1" />}Excel</Button>
            <Button size="sm" variant="outline" disabled={busy === 'import'} onClick={() => fileRef.current?.click()}>{busy === 'import' ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Upload className="w-4 h-4 mr-1" />}Import Excel</Button>
            <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => { pickFile(e.target.files[0]); e.target.value = ''; }} />
          </div>
          <p className="text-xs text-gray-500">Fill the "Work Email" column of the Excel and import it, or type each address here. One address belongs to one employee code.</p>
          {imp && (
            <div className="rounded-lg border bg-gray-50 p-3 text-sm space-y-2">
              <p><b>{imp.name}</b>: {imp.preview.added} to add, {imp.preview.changed} to change, {imp.preview.unchanged} unchanged, {imp.preview.problems.length} with a problem.</p>
              {imp.preview.problems.slice(0, 8).map((p) => <p key={p.row} className="text-xs text-red-600">Row {p.row}: {p.code || '—'} {p.email} — {p.error}</p>)}
              {imp.preview.problems.length > 8 && <p className="text-xs text-gray-500">…and {imp.preview.problems.length - 8} more.</p>}
              <div className="flex gap-2">
                <Button size="sm" disabled={busy === 'commit' || (imp.preview.added + imp.preview.changed) === 0} onClick={() => act('commit', async () => { const r = await adminFetch('/work-emails/import', { method: 'POST', body: JSON.stringify({ base64: imp.file64, commit: true }) }); setImp(null); return r; }, (r) => `${r.added + r.changed} work emails saved`)}>Save {imp.preview.added + imp.preview.changed} addresses</Button>
                <Button size="sm" variant="outline" onClick={() => setImp(null)}>Cancel</Button>
              </div>
            </div>
          )}
          <div className="overflow-x-auto max-h-[520px] overflow-y-auto border rounded-lg">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white"><tr className="text-left text-xs text-gray-500 border-b"><th className="py-2 px-3">Code</th><th className="pr-3">Name</th><th className="pr-3">Login</th><th className="pr-3 w-80">Work email</th><th /></tr></thead>
              <tbody>
                {rows.slice(0, 400).map((e) => {
                  const v = (draft[e.code] ?? '').trim().toLowerCase();
                  return (
                    <tr key={e.code} className="border-b last:border-0">
                      <td className="py-1.5 px-3 font-mono text-xs">{e.code}</td>
                      <td className="pr-3"><span className="block truncate max-w-[200px]">{e.name}</span><span className="text-xs text-gray-400">{e.department}</span></td>
                      <td className="pr-3 text-xs text-gray-500">{e.has_account ? e.login_email : 'No account'}</td>
                      <td className="pr-3"><Input type="email" className="h-8" placeholder={`name@${data.domain}`} value={draft[e.code] ?? ''} onChange={(ev) => setDraft((p) => ({ ...p, [e.code]: ev.target.value }))} /></td>
                      <td className="whitespace-nowrap">
                        <Button size="sm" className="h-8" disabled={busy === e.code || !v || v === e.work_email} onClick={() => act(e.code, () => adminFetch(`/work-emails/code/${encodeURIComponent(e.code)}`, { method: 'PUT', body: JSON.stringify({ email: v }) }), 'Saved')}>{busy === e.code ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}</Button>
                        {e.work_email && <Button size="sm" variant="outline" className="h-8 ml-1 text-red-600" disabled={busy === e.code} onClick={() => { if (window.confirm(`Remove the work email of ${e.name}?`)) act(e.code, () => adminFetch(`/work-emails/code/${encodeURIComponent(e.code)}`, { method: 'DELETE' }), 'Removed'); }}><Trash2 className="w-3.5 h-3.5" /></Button>}
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-gray-500">No employees match.</td></tr>}
              </tbody>
            </table>
          </div>
          {rows.length > 400 && <p className="text-xs text-gray-500">Showing the first 400 — use the search to narrow down.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Personal addresses and HR copy</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={data.block_personal} disabled={busy === 'block'} onChange={(e) => act('block', () => adminFetch('/work-emails/options', { method: 'PUT', body: JSON.stringify({ block_personal: e.target.checked }) }), 'Saved')} />
            <span>Never send staff email to a personal address. Someone with no work email gets no mail (they still get the in-app notification) and appears in the list below. Candidates, visitors and other outsiders are not affected, and sign-in codes are never held.</span></label>
          {data.block_personal && st.missing > 0 && <p className="text-xs text-amber-700 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" />{st.missing} people have no work email yet and are not receiving email.</p>}
          <label className="flex items-center gap-2"><input type="checkbox" checked={data.cc_enabled} disabled={busy === 'options'} onChange={(e) => act('options', () => adminFetch('/hr-email-options', { method: 'PUT', body: JSON.stringify({ cc_enabled: e.target.checked, excluded_types: data.excluded_types }) }), 'Saved')} />Copy the HR team on system emails</label>
          {data.cc_enabled && (
            <label className="flex items-center gap-2 pl-6"><input type="checkbox" checked={data.copy_mode !== 'each'} disabled={busy === 'options'} onChange={(e) => act('options', () => adminFetch('/hr-email-options', { method: 'PUT', body: JSON.stringify({ cc_enabled: true, copy_mode: e.target.checked ? 'digest' : 'each', excluded_types: data.excluded_types }) }), 'Saved')} />Send routine copies as one daily summary at 6:30 PM (offer letters, employee letters, probation reviews and MIS reports are still copied at once)</label>)}
          {data.cc_enabled && data.optional_types.map((t) => (
            <label key={t.key} className="flex items-center gap-2 pl-6"><input type="checkbox" disabled={busy === 'options'} checked={!data.excluded_types.includes(t.key)}
              onChange={(e) => act('options', () => adminFetch('/hr-email-options', { method: 'PUT', body: JSON.stringify({ cc_enabled: true, excluded_types: e.target.checked ? data.excluded_types.filter((k) => k !== t.key) : [...data.excluded_types, t.key] }) }), 'Saved')} />{t.label}</label>))}
          <p className="text-xs text-gray-500 pt-1">One-time codes and password resets are never copied. Emails with a private link reach HR as a separate copy with the link removed.</p>
        </CardContent>
      </Card>

      {data.missing.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Without a work email ({st.missing})</CardTitle></CardHeader>
          <CardContent><p className="text-sm text-gray-600 break-words">{data.missing.map((m) => `${m.code} ${m.name}`).join(' · ')}{st.missing > data.missing.length ? ' …' : ''}</p></CardContent>
        </Card>
      )}

      {data.skipped.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Recently held back</CardTitle></CardHeader>
          <CardContent><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-gray-500 border-b"><th className="py-1.5 pr-3">When</th><th className="pr-3">Address</th><th className="pr-3">Why</th><th>Email</th></tr></thead>
            <tbody>{data.skipped.map((s, i) => <tr key={i} className="border-b last:border-0"><td className="py-1.5 pr-3 whitespace-nowrap">{when(s.at)}</td><td className="pr-3">{s.address}</td><td className="pr-3">{s.reason}</td><td className="truncate max-w-[260px]">{s.subject}</td></tr>)}</tbody></table></div>
            <p className="text-xs text-gray-500 mt-2">Kept in memory since the server last restarted.</p></CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Change history</CardTitle></CardHeader>
        <CardContent>
          {data.audit.length === 0 ? <p className="text-sm text-gray-500">No changes yet.</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-gray-500 border-b"><th className="py-1.5 pr-3">When</th><th className="pr-3">Administrator</th><th className="pr-3">Change</th><th className="pr-3">For</th><th className="pr-3">Previous</th><th>New</th></tr></thead>
              <tbody>{data.audit.map((r) => <tr key={r.id} className="border-b last:border-0"><td className="py-1.5 pr-3 whitespace-nowrap">{when(r.at)}</td><td className="pr-3">{r.actor_name}</td><td className="pr-3">{ACTIONS[r.action] || r.action}</td><td className="pr-3">{r.hr_name || '—'}</td><td className="pr-3">{r.previous_email || '—'}</td><td>{r.new_email || '—'}</td></tr>)}</tbody>
            </table></div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
