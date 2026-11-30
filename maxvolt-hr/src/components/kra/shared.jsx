// Shared pieces of the KRA screens: the server call, badges, fields, a searchable table and file helpers.
import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, Paperclip, Loader2, ArrowUpDown } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export const kra = async (name, params = {}) => {
  const res = await base44.functions.invoke(name, params);
  const d = res?.data || res;
  if (!d?.success) { const e = new Error(d?.error || 'The request could not be completed'); e.data = d; throw e; }
  return d;
};
export const fmt = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const words = (v) => String(v || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()).replace(/\bhr\b/gi, 'HR');
export const inputCls = 'w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm disabled:opacity-60';

const HEALTH = { on_track: ['On Track', 'bg-emerald-100 text-emerald-800'], needs_attention: ['Needs Attention', 'bg-amber-100 text-amber-800'], at_risk: ['At Risk', 'bg-orange-100 text-orange-800'], overdue: ['Overdue', 'bg-red-100 text-red-800'], completed: ['Completed', 'bg-blue-100 text-blue-800'] };
export const Health = ({ value }) => (HEALTH[value] ? <Badge className={`border-0 whitespace-nowrap ${HEALTH[value][1]}`}>{HEALTH[value][0]}</Badge> : null);
const STAGE_TONE = { not_allocated: 'bg-red-100 text-red-800', draft: 'bg-slate-100 text-slate-700', returned: 'bg-orange-100 text-orange-800', pending_approval: 'bg-amber-100 text-amber-800', pending_ack: 'bg-amber-100 text-amber-800', active: 'bg-emerald-100 text-emerald-800', self_open: 'bg-violet-100 text-violet-800', manager_pending: 'bg-indigo-100 text-indigo-800', moderation: 'bg-purple-100 text-purple-800', completed: 'bg-blue-100 text-blue-800' };
export const Stage = ({ stage, label }) => <Badge className={`border-0 whitespace-nowrap ${STAGE_TONE[stage] || 'bg-slate-100 text-slate-700'}`}>{label || words(stage)}</Badge>;
export const Bar = ({ value, className = '' }) => (
  <div className={`flex items-center gap-2 ${className}`}>
    <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuenow={Math.round(value || 0)} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, value || 0)}%` }} /></div>
    <span className="text-xs font-medium tabular-nums w-11 text-right">{Math.round(value || 0)}%</span>
  </div>
);
export const Field = ({ label, children, className = '', hint }) => (
  <label className={`block text-sm ${className}`}><span className="block text-xs font-medium text-muted-foreground mb-1">{label}</span>{children}{hint && <span className="block text-xs text-muted-foreground mt-0.5">{hint}</span>}</label>
);
export const Area = ({ label, value, onChange, rows = 2, disabled, className }) => <Field label={label} className={className}><textarea className={inputCls} rows={rows} value={value || ''} disabled={disabled} onChange={(e) => onChange(e.target.value)} /></Field>;
export const Empty = ({ children }) => <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{children}</div>;
export const Errors = ({ list }) => (list?.length ? <ul role="alert" className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-800 dark:text-red-200 list-disc pl-6">{list.slice(0, 12).map((e, i) => <li key={i}>{e}</li>)}</ul> : null);
export const Tile = ({ label, value, tone = '', onClick, sub }) => {
  const C = onClick ? 'button' : 'div';
  return <C type={onClick ? 'button' : undefined} onClick={onClick} className={`rounded-xl border bg-card p-3 text-left ${onClick ? 'hover:shadow-md transition-shadow' : ''}`}><p className="text-xs text-muted-foreground leading-tight">{label}</p><p className={`text-2xl font-bold ${tone}`}>{value}</p>{sub && <p className="text-[11px] text-muted-foreground">{sub}</p>}</C>;
};
export const Rating = ({ scale, value, onChange, disabled, label = 'Rating' }) => (
  <select aria-label={label} className={inputCls} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}>
    <option value="">Not rated</option>
    {[...scale].sort((a, b) => a.value - b.value).map((s) => <option key={s.value} value={s.value}>{s.value} – {s.label}</option>)}
  </select>
);

/** A table with search, sorting and paging. columns: [{ key, label, render, sort }] */
export function DataTable({ columns, rows, onRow, search = ['name', 'code'], pageSize = 20, empty = 'Nothing to show.' }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState({ key: '', dir: 1 });
  const [page, setPage] = useState(0);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    let list = term ? rows.filter((r) => search.some((k) => String(r[k] || '').toLowerCase().includes(term))) : rows;
    if (sort.key) list = [...list].sort((a, b) => (typeof a[sort.key] === 'number' || typeof b[sort.key] === 'number' ? (Number(a[sort.key] ?? -1) - Number(b[sort.key] ?? -1)) : String(a[sort.key] || '').localeCompare(String(b[sort.key] || ''))) * sort.dir);
    return list;
  }, [rows, q, sort, search]);
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const at = Math.min(page, pages - 1);
  return (
    <div className="space-y-2">
      {search.length > 0 && <Input className="max-w-xs h-9" placeholder="Search…" aria-label="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead><tr className="bg-muted/60 text-left">{columns.map((c) => <th key={c.key} className="p-2 font-medium whitespace-nowrap"><button type="button" className="inline-flex items-center gap-1" onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : 1 }))}>{c.label}<ArrowUpDown className="w-3 h-3 opacity-40" /></button></th>)}</tr></thead>
          <tbody>
            {shown.slice(at * pageSize, (at + 1) * pageSize).map((r, i) => (
              <tr key={r.id || r.user_id || i} className={`border-t align-top ${onRow ? 'cursor-pointer hover:bg-muted/50' : ''}`} onClick={onRow ? () => onRow(r) : undefined}>
                {columns.map((c) => <td key={c.key} className="p-2">{c.render ? c.render(r) : r[c.key] ?? '—'}</td>)}
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={columns.length} className="p-8 text-center text-muted-foreground">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">{shown.length} rows · page {at + 1} of {pages}</span>
          <Button size="icon" variant="outline" aria-label="Previous page" disabled={at === 0} onClick={() => setPage(at - 1)}><ChevronLeft className="w-4 h-4" /></Button>
          <Button size="icon" variant="outline" aria-label="Next page" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}><ChevronRight className="w-4 h-4" /></Button>
        </div>
      )}
    </div>
  );
}

/** Asks for a remark (and optionally a date) before an action. open: { title, label, required, date, confirm, run } */
export function Ask({ open, onClose }) {
  const [value, setValue] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const close = () => { setValue(''); setDate(''); onClose(); };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{open.title}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {open.note && <p className="text-sm text-muted-foreground">{open.note}</p>}
          {open.date && <Field label={open.date}><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
          <Area label={`${open.label || 'Remarks'}${open.required === false ? ' (optional)' : ''}`} rows={4} value={value} onChange={setValue} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
            <Button disabled={busy || (open.required !== false && !value.trim()) || (open.date && !date)} onClick={async () => { setBusy(true); const ok = await open.run(value.trim(), date); setBusy(false); if (ok !== false) close(); }}>{busy && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}{open.confirm || 'Confirm'}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function download({ base64, filename, mime }) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Upload a file (existing document storage) and hand back { name, url }. */
export function FileButton({ onUploaded, label = 'Attach file' }) {
  const [busy, setBusy] = useState(false);
  return (
    <label className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm cursor-pointer hover:bg-muted">
      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}{label}
      <input type="file" className="sr-only" disabled={busy} onChange={async (e) => {
        const file = e.target.files?.[0]; e.target.value = '';
        if (!file) return;
        setBusy(true);
        try { const r = await base44.integrations.Core.UploadFile({ file }); await onUploaded({ name: file.name, url: r.file_url }); }
        catch (err) { toast.error(err.message || 'Upload failed'); }
        setBusy(false);
      }} />
    </label>
  );
}
