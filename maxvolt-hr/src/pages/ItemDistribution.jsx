import { useEffect, useMemo, useState, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Loader2, Search, Plus, Minus, X, PackageCheck, FileSpreadsheet, Shirt, Settings2, ListChecks, CheckCircle2 } from 'lucide-react';
import { openPdfBlob } from '@/utils/letterhead';
import { toast } from 'sonner';

// Front desk: give jackets, T-shirts, raincoats… to employees in a few taps. No letter; a record is kept and can be exported.
const call = async (name, params = {}) => {
  const res = await base44.functions.invoke(name, params);
  const d = res?.data || res;
  if (d && d.success === false && !d.needs_confirm) throw new Error(d.error || 'Request failed');
  return d;
};
const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const fmt = (s) => { const d = new Date(String(s || '').slice(0, 10) + 'T00:00:00'); return isNaN(d) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
const chipOn = 'bg-amber-600 text-white border-amber-600', chipOff = 'bg-white text-gray-800 border-gray-300 hover:border-amber-500';

function GiveTab({ items, people, reloadPeople }) {
  const [q, setQ] = useState('');
  const [emp, setEmp] = useState(null);
  const [lines, setLines] = useState([]);          // [{ item_id, size, quantity }]
  const [date, setDate] = useState(today());
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [offroll, setOffroll] = useState(null);     // { name, contact } — someone without a Maxvolt One account
  const active = items.filter((i) => i.active !== false);
  const hits = useMemo(() => { const s = q.trim().toLowerCase(); return s.length < 2 ? [] : people.filter((p) => `${p.name} ${p.code} ${p.department}`.toLowerCase().includes(s)).slice(0, 8); }, [q, people]);
  const toggle = (it) => setLines((ls) => (ls.some((l) => l.item_id === it.id) ? ls.filter((l) => l.item_id !== it.id) : [...ls, { item_id: it.id, size: '', quantity: 1 }]));
  const patch = (id, p) => setLines((ls) => ls.map((l) => (l.item_id === id ? { ...l, ...p } : l)));
  const ready = emp && lines.length && lines.every((l) => { const it = items.find((i) => i.id === l.item_id); return !it.sizes.length || l.size; });
  const reset = () => { setOffroll(null); setEmp(null); setLines([]); setRemarks(''); setQ(''); setDate(today()); };
  const give = async (confirm = false) => {
    setBusy(true);
    try {
      const d = await call('di_issue', { ...(emp.external ? { person: { name: emp.name, contact: emp.contact } } : { user_id: emp.user_id }), date, remarks, lines, confirm });
      if (d.needs_confirm) { if (window.confirm(d.error)) { await give(true); return; } setBusy(false); return; }
      setDone({ name: emp.name, rows: d.records, external: !!emp.external }); toast.success(`Recorded for ${emp.name}`); reset(); reloadPeople();
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <div className="space-y-5">
      {done && (
        <div className="rounded-xl border border-green-200 bg-green-50 p-3 flex items-center gap-3 text-sm text-green-900">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <div className="flex-1"><b>{done.name}</b> received {done.rows.map((r) => `${r.item_name}${r.size ? ` (${r.size})` : ''}${r.quantity > 1 ? ` × ${r.quantity}` : ''}`).join(', ')}. {done.external ? '' : 'The employee has been told in the app.'}</div>
          <button onClick={() => setDone(null)} aria-label="Dismiss"><X className="w-4 h-4" /></button>
        </div>
      )}
      <section className="rounded-2xl border bg-white p-4 space-y-3">
        <h2 className="font-semibold">1. Who is it for?</h2>
        {emp ? (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-start justify-between gap-3">
            <div>
              <div className="text-lg font-semibold">{emp.name} <span className="text-sm font-normal text-gray-500">{emp.code}</span></div>
              <div className="text-sm text-gray-600">{[emp.designation, emp.department, emp.location].filter(Boolean).join(' · ')}</div>
              {emp.received.length > 0 && <div className="text-xs text-gray-600 mt-1.5">Already received: {emp.received.map((r) => `${r.item}${r.size ? ` (${r.size})` : ''}${r.quantity > 1 ? ` × ${r.quantity}` : ''} on ${fmt(r.date)}`).join(' · ')}</div>}
            </div>
            <Button variant="outline" size="sm" onClick={reset}>Change</Button>
          </div>
        ) : (
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-3.5 text-gray-400" />
            <Input autoFocus className="pl-9 h-11 text-base" placeholder="Type the employee's name, code or department…" value={q} onChange={(e) => setQ(e.target.value)} />
            {hits.length > 0 && <div className="absolute z-10 mt-1 w-full rounded-xl border bg-white shadow-lg overflow-hidden">{hits.map((p) => (
              <button key={p.user_id} className="block w-full text-left px-4 py-2.5 hover:bg-amber-50 border-b last:border-0" onClick={() => { setEmp(p); setQ(''); }}>
                <span className="font-medium">{p.name}</span> <span className="text-xs text-gray-500">{p.code}</span>
                <span className="block text-xs text-gray-500">{[p.designation, p.department].filter(Boolean).join(' · ')}{p.received.length ? ` · ${p.received.length} item${p.received.length > 1 ? 's' : ''} received before` : ''}</span>
              </button>))}</div>}
            {q.trim().length >= 2 && !hits.length && <p className="text-sm text-gray-500 mt-2">No employee found.</p>}
            {!offroll ? <button className="text-sm text-amber-800 underline mt-3" onClick={() => setOffroll({ name: q.trim(), contact: '' })}>Not in the system? (off-roll / contract worker) — enter the name</button> : (
              <div className="mt-3 rounded-xl border bg-gray-50 p-3 grid sm:grid-cols-3 gap-2 items-end">
                <label className="text-xs text-gray-500">Name<Input value={offroll.name} onChange={(e) => setOffroll({ ...offroll, name: e.target.value })} /></label>
                <label className="text-xs text-gray-500">Contact no. (optional)<Input value={offroll.contact} onChange={(e) => setOffroll({ ...offroll, contact: e.target.value })} /></label>
                <div className="flex gap-2"><Button disabled={!offroll.name.trim()} onClick={() => { setEmp({ external: true, name: offroll.name.trim(), contact: offroll.contact, code: 'Off-roll', designation: 'Off-roll', department: '', location: '', received: [] }); setOffroll(null); }}>Continue</Button><Button variant="outline" onClick={() => setOffroll(null)}>Cancel</Button></div>
              </div>)}
          </div>
        )}
      </section>

      <section className="rounded-2xl border bg-white p-4 space-y-3">
        <h2 className="font-semibold">2. What is being given?</h2>
        <div className="flex flex-wrap gap-2">{active.map((it) => { const on = lines.some((l) => l.item_id === it.id); return (
          <button key={it.id} onClick={() => toggle(it)} className={`px-4 py-2.5 rounded-xl border text-base font-medium flex items-center gap-2 ${on ? chipOn : chipOff}`}><Shirt className="w-4 h-4" />{it.name}</button>); })}</div>
        {lines.map((l) => { const it = items.find((i) => i.id === l.item_id); return (
          <div key={l.item_id} className="rounded-xl border bg-gray-50 p-3 space-y-2">
            <div className="flex items-center justify-between"><b>{it.name}</b><button onClick={() => toggle(it)} aria-label={`Remove ${it.name}`}><X className="w-4 h-4 text-gray-500" /></button></div>
            {it.sizes.length > 0 && <div><div className="text-xs text-gray-500 mb-1">Size</div><div className="flex flex-wrap gap-2">{it.sizes.map((s) => <button key={s} onClick={() => patch(it.id, { size: s })} className={`min-w-[3rem] px-3 py-2 rounded-lg border text-base font-semibold ${l.size === s ? chipOn : chipOff}`}>{s}</button>)}</div></div>}
            <div className="flex items-center gap-3"><span className="text-xs text-gray-500">Quantity</span>
              <button className="w-9 h-9 rounded-lg border bg-white flex items-center justify-center" onClick={() => patch(it.id, { quantity: Math.max(1, l.quantity - 1) })}><Minus className="w-4 h-4" /></button>
              <span className="w-6 text-center font-semibold">{l.quantity}</span>
              <button className="w-9 h-9 rounded-lg border bg-white flex items-center justify-center" onClick={() => patch(it.id, { quantity: Math.min(20, l.quantity + 1) })}><Plus className="w-4 h-4" /></button></div>
          </div>); })}
        {!lines.length && <p className="text-sm text-gray-500">Tap one or more items.</p>}
      </section>

      <section className="rounded-2xl border bg-white p-4 space-y-3">
        <h2 className="font-semibold">3. Date and note</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="text-xs text-gray-500">Date given<Input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="text-xs text-gray-500">Remarks (optional)<Input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. replacement for torn jacket" /></label>
        </div>
        <Button size="lg" className="w-full h-12 text-base" disabled={!ready || busy} onClick={() => give(false)}>{busy ? <Loader2 className="w-5 h-5 animate-spin mr-2" /> : <PackageCheck className="w-5 h-5 mr-2" />}Record items given</Button>
        {emp && lines.length > 0 && !ready && <p className="text-xs text-amber-700">Choose a size for every item that has sizes.</p>}
      </section>
    </div>
  );
}

function RegisterTab({ items }) {
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [f, setF] = useState({ q: '', item_id: '', from: '', to: '' });
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { const d = await call('di_list', f); setRows(d.records); setTotal(d.total); } catch (e) { toast.error(e.message); setRows([]); } }, [f]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const exportXlsx = async () => {
    setBusy(true);
    try { const d = await call('di_export', { from: f.from, to: f.to }); openPdfBlob(d.base64, d.filename, { download: true, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); toast.success(`Exported ${d.count} entries`); } catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  const cancel = async (r) => {
    const reason = window.prompt(`Cancel "${r.item_name}${r.size ? ` (${r.size})` : ''}" given to ${r.employee_name}? Give a reason:`);
    if (!reason) return;
    try { await call('di_cancel', { id: r.id, reason }); toast.success('Entry cancelled'); load(); } catch (e) { toast.error(e.message); }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-end">
        <Input className="w-56" placeholder="Search name, code, item…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select className="h-10 rounded-md border px-2 text-sm" value={f.item_id} onChange={(e) => setF({ ...f, item_id: e.target.value })}><option value="">All items</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
        <label className="text-xs text-gray-500">From<Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="text-xs text-gray-500">To<Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <Button variant="outline" onClick={exportXlsx} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <FileSpreadsheet className="w-4 h-4 mr-1" />}Export to Excel</Button>
      </div>
      {!rows ? <div className="py-10 flex justify-center"><Loader2 className="animate-spin" /></div> : (
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="w-full text-sm">
            <thead><tr className="text-left bg-gray-100 text-xs">{['Date', 'Employee', 'Department', 'Item', 'Size', 'Qty', 'Given by', 'Remarks', ''].map((h) => <th key={h} className="px-3 py-2 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className={`border-t ${r.status === 'cancelled' ? 'text-gray-400 line-through' : ''}`}>
                <td className="px-3 py-2 whitespace-nowrap">{fmt(r.issued_date)}</td><td className="px-3 py-2">{r.employee_name}<span className="block text-xs text-gray-500">{r.employee_code}</span></td><td className="px-3 py-2">{r.department}</td>
                <td className="px-3 py-2">{r.item_name}</td><td className="px-3 py-2">{r.size || '—'}</td><td className="px-3 py-2">{r.quantity}</td><td className="px-3 py-2">{r.issued_by_name}</td><td className="px-3 py-2 text-xs">{r.status === 'cancelled' ? `Cancelled: ${r.cancel_reason}` : r.remarks}</td>
                <td className="px-3 py-2">{r.status !== 'cancelled' && <button className="text-xs text-red-600 underline" onClick={() => cancel(r)}>Cancel</button>}</td>
              </tr>))}
              {!rows.length && <tr><td colSpan={9} className="py-10 text-center text-gray-400">Nothing recorded yet.</td></tr>}</tbody>
          </table>
          {total > rows.length && <p className="p-2 text-xs text-gray-500">Showing the latest {rows.length} of {total}. Narrow the filters or export to Excel for everything.</p>}
        </div>
      )}
    </div>
  );
}

function ItemsTab({ items, setItems }) {
  const [edit, setEdit] = useState(null);
  const save = async () => {
    try { const d = await call('di_item_save', edit); setItems(d.items); setEdit(null); toast.success('Saved'); } catch (e) { toast.error(e.message); }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">The items shown on the Give screen, with the sizes to choose from. Leave sizes empty for free-size items.</p>
      <Button onClick={() => setEdit({ name: '', sizes: '', active: true })}><Plus className="w-4 h-4 mr-1" />Add item</Button>
      <div className="grid sm:grid-cols-2 gap-2">{items.map((i) => (
        <div key={i.id} className={`rounded-xl border bg-white p-3 flex items-center justify-between ${i.active === false ? 'opacity-50' : ''}`}>
          <div><b>{i.name}</b>{i.active === false && <span className="text-xs text-gray-500"> (switched off)</span>}<div className="text-xs text-gray-500">{i.sizes.length ? i.sizes.join(', ') : 'Free size'}</div></div>
          <Button size="sm" variant="outline" onClick={() => setEdit({ id: i.id, name: i.name, sizes: i.sizes.join(', '), active: i.active !== false })}>Edit</Button>
        </div>))}</div>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="max-w-md"><DialogHeader><DialogTitle>{edit?.id ? 'Edit item' : 'Add item'}</DialogTitle></DialogHeader>
          {edit && <div className="space-y-3">
            <label className="block text-xs text-gray-500">Item name<Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Sweatshirt" /></label>
            <label className="block text-xs text-gray-500">Sizes, separated by commas<Input value={edit.sizes} onChange={(e) => setEdit({ ...edit, sizes: e.target.value })} placeholder="S, M, L, XL" /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Show on the Give screen</label>
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={save} disabled={!edit.name.trim()}>Save</Button></div>
          </div>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ImportTab({ onDone }) {
  const [file, setFile] = useState(null);
  const [date, setDate] = useState('2026-12-15');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const toB64 = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
  const run = async (commit) => {
    if (!file) return; setBusy(true);
    try { const d = await call('di_import', { base64: await toB64(file), default_date: date, commit }); setRes(d); if (commit) { toast.success(`${d.added} entries imported`); onDone(); } } catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">Bring in an existing paper register (like the "Distribution Master Sheet"). Every sheet with a Name column and a Jacket / Dis. column holding values such as "Jacket (L)" is read. People are matched by employee code, then by name; anyone not found is kept by name. Entries already recorded are skipped, so importing twice is safe. You see a preview first.</p>
      <div className="grid sm:grid-cols-3 gap-3 items-end">
        <label className="text-xs text-gray-500 sm:col-span-2">Excel file (.xlsx)<Input type="file" accept=".xlsx" onChange={(e) => { setFile(e.target.files?.[0] || null); setRes(null); }} /></label>
        <label className="text-xs text-gray-500">Date, if the sheet heading has none<Input type="date" value={date} onChange={(e) => { setDate(e.target.value); setRes(null); }} /></label>
      </div>
      <Button variant="outline" disabled={!file || busy} onClick={() => run(false)}>{busy ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}Check the file</Button>
      {res && (
        <div className="rounded-xl border bg-white p-4 space-y-2 text-sm">
          <div><b>{res.found}</b> entries found ({Object.entries(res.by_sheet).map(([k, v]) => `${k}: ${v}`).join(', ')}).</div>
          <div>{res.matched} matched to employees · {res.by_name_only} kept by name only · {res.already_recorded} already recorded (skipped).</div>
          {res.unmatched_sample.length > 0 && <div className="text-xs text-gray-600">Kept by name: {res.unmatched_sample.join(', ')}{res.by_name_only > res.unmatched_sample.length ? '…' : ''}</div>}
          {res.problem_count > 0 && <div className="text-xs text-red-700">{res.problem_count} cells could not be read: {res.problems.slice(0, 6).join(' · ')}</div>}
          {res.preview && res.found - res.already_recorded > 0 && <Button disabled={busy} onClick={() => run(true)}>Import {res.found - res.already_recorded} entries</Button>}
          {!res.preview && <div className="text-green-800 font-medium">Done — {res.added} entries added to the register.</div>}
        </div>)}
    </div>
  );
}

export default function ItemDistribution() {
  const [tab, setTab] = useState('give');
  const [items, setItems] = useState(null);
  const [people, setPeople] = useState([]);
  const [canGive, setCanGive] = useState(true);
  const reloadPeople = useCallback(() => call('di_people').then((d) => setPeople(d.people)).catch(() => setCanGive(false)), []);
  useEffect(() => { call('di_items').then((d) => setItems(d.items)).catch((e) => { toast.error(e.message); setItems([]); }); reloadPeople(); }, [reloadPeople]);
  useEffect(() => { if (!canGive && tab === 'give') setTab('register'); }, [canGive, tab]);
  if (!items) return <div className="py-20 flex justify-center"><Loader2 className="animate-spin" /></div>;
  const tabs = [...(canGive ? [['give', 'Give items', PackageCheck]] : []), ['register', 'Register & export', ListChecks], ...(canGive ? [['items', 'Items & sizes', Settings2], ['import', 'Import from sheet', FileSpreadsheet]] : [])];
  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-4">
      <div><h1 className="text-2xl font-bold">Item Distribution</h1><p className="text-sm text-gray-500">Jackets, T-shirts, raincoats and other items given to employees. No letter is issued; every hand-over is recorded and can be exported.</p></div>
      <div className="flex gap-2 flex-wrap">{tabs.map(([k, l, Icon]) => <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 rounded-full border text-sm font-medium flex items-center gap-2 ${tab === k ? chipOn : chipOff}`}><Icon className="w-4 h-4" />{l}</button>)}</div>
      {tab === 'give' && <GiveTab items={items} people={people} reloadPeople={reloadPeople} />}
      {tab === 'register' && <RegisterTab items={items} />}
      {tab === 'items' && <ItemsTab items={items} setItems={setItems} />}
      {tab === 'import' && <ImportTab onDone={reloadPeople} />}
    </div>
  );
}
