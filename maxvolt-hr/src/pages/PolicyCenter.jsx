import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Document, Page, pdfjs } from 'react-pdf';
import { base44 } from '@/api/base44Client';
import { createPageUrl } from '@/utils';
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from 'sonner';
import { BookOpen, Search, FileText, Download, Upload, Plus, Pencil, Trash2, Loader2, EyeOff, Settings2 } from 'lucide-react';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

const CATEGORIES = { leave: 'Leave', attendance: 'Attendance', travel: 'Travel', payroll: 'Payroll', conduct: 'Conduct', safety: 'Safety', other: 'Other' };
const COLORS = {
  leave: 'bg-green-100 text-green-700', attendance: 'bg-blue-100 text-blue-700', travel: 'bg-purple-100 text-purple-700',
  payroll: 'bg-yellow-100 text-yellow-700', conduct: 'bg-red-100 text-red-700', safety: 'bg-orange-100 text-orange-700', other: 'bg-gray-100 text-gray-700',
};
const EMPTY = { title: '', category: 'other', description: '', file_url: '', file_name: '', is_active: true };
// Stored links may carry the host of the server that saved them; the page always opens the file from the host it is on.
const guessCategory = (n) => { const s = n.toLowerCase(); return /leave|maternity|paternity/.test(s) ? 'leave' : /attendance|flexi/.test(s) ? 'attendance' : /travel/.test(s) ? 'travel' : /loan|gratuity|payroll|salary/.test(s) ? 'payroll' : /zero tolerance|posh|harass|conduct|diversity|ethic/.test(s) ? 'conduct' : /safety|uniform|ppe/.test(s) ? 'safety' : 'other'; };
const rel = (u) => String(u || '').replace(/^https?:\/\/[^/]+(?=\/api\/upload\/file\/)/, '');
const isPdf = (u) => /\.pdf(\?|#|$)/i.test(String(u || ''));
const when = (p) => { const d = new Date(p.updated_date || p.created_date || 0); return isNaN(d) || !d.getTime() ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };

function PdfView({ url }) {
  const box = useRef(null);
  const [pages, setPages] = useState(0);
  const [width, setWidth] = useState(640);
  const [failed, setFailed] = useState(false);
  useEffect(() => { const m = () => box.current && setWidth(Math.max(260, box.current.clientWidth - 24)); m(); window.addEventListener('resize', m); return () => window.removeEventListener('resize', m); }, []);
  return (
    <div ref={box} className="flex-1 min-h-0 rounded-lg border bg-gray-100 overflow-y-auto">
      {failed ? <div className="p-6 text-sm text-red-600">This policy could not be displayed. Use Download instead, or tell HR.</div> : (
        <Document file={url} onLoadSuccess={({ numPages }) => setPages(numPages)} onLoadError={() => setFailed(true)}
          loading={<div className="p-8 text-center text-gray-400"><Loader2 className="w-5 h-5 animate-spin inline mr-2" />Opening policy…</div>}>
          {Array.from({ length: pages }, (_, i) => <div key={i} className="flex justify-center py-2"><Page pageNumber={i + 1} width={width} renderTextLayer={false} renderAnnotationLayer={false} /></div>)}
        </Document>
      )}
    </div>
  );
}

export default function PolicyCenter() {
  const [me, setMe] = useState(null);
  const [policies, setPolicies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [reading, setReading] = useState(null);
  const [form, setForm] = useState(null); // null = closed
  const [editing, setEditing] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const canManage = !!me && (['hr', 'admin'].includes(me.role) || ['hr', 'admin'].includes(me.custom_role));

  const load = async () => {
    try { setPolicies(await base44.entities.CompanyPolicy.list('-created_date', 500)); }
    catch { toast.error('Could not load the policies'); }
    setLoading(false);
  };
  useEffect(() => { (async () => { try { setMe(await base44.auth.me()); } catch { /* not signed in */ } load(); })(); }, []);

  // Employees see only published policies; HR and admin also see the hidden ones.
  const visible = useMemo(() => policies.filter(p => canManage || p.is_active !== false), [policies, canManage]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return visible
      .filter(p => (cat === 'all' || (p.category || 'other') === cat) && (!s || `${p.title} ${p.description || ''}`.toLowerCase().includes(s)))
      .sort((a, b) => String(a.title).localeCompare(String(b.title)));
  }, [visible, q, cat]);
  const counts = useMemo(() => visible.reduce((m, p) => { const c = p.category || 'other'; m[c] = (m[c] || 0) + 1; return m; }, {}), [visible]);

  const openNew = () => { setEditing(null); setForm({ ...EMPTY }); };
  const openEdit = (p) => { setEditing(p); setForm({ title: p.title || '', category: p.category || 'other', description: p.description || '', file_url: p.file_url || '', file_name: p.file_name || '', is_active: p.is_active !== false }); };

  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { toast.error('The file is larger than 25 MB'); return; }
    setUploading(true);
    try {
      const { file_url } = await base44.integrations.Core.UploadFile({ file });
      setForm(f => ({ ...f, file_url, file_name: file.name, title: f.title || file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim() }));
    } catch (err) { toast.error('Upload failed: ' + err.message); }
    setUploading(false);
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) { toast.error('Give the policy a title'); return; }
    if (!form.file_url) { toast.error('Upload the policy document'); return; }
    setSaving(true);
    try {
      if (editing) { await base44.entities.CompanyPolicy.update(editing.id, { ...form, title: form.title.trim() }); toast.success('Policy updated'); }
      else {
        const dup = policies.find(p => String(p.title).trim().toLowerCase() === form.title.trim().toLowerCase());
        if (dup && !window.confirm(`A policy called "${dup.title}" already exists. Add this one as well?`)) { setSaving(false); return; }
        // A new policy is for reading; HR adds it to the joining induction separately (Company Policies page).
        await base44.entities.CompanyPolicy.create({ ...form, title: form.title.trim(), induction_required: false, uploaded_by: me?.id });
        toast.success('Policy published to everyone');
      }
      setForm(null); load();
    } catch (err) { toast.error('Save failed: ' + err.message); }
    setSaving(false);
  };

  // Many files at once: each becomes a published policy (title from the file name, category guessed). Names already in the list are skipped.
  const [bulk, setBulk] = useState(null);
  const bulkUpload = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    setBulk({ done: 0, total: files.length });
    let added = 0; const problems = [];
    const have = new Set(policies.map(p => String(p.title).trim().toLowerCase()));
    for (const [i, file] of files.entries()) {
      const title = file.name.replace(/\.[^.]+$/, '').replace(/\s*\(\d+\)\s*$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
      try {
        if (!/\.(pdf|docx?)$/i.test(file.name)) problems.push(`${file.name}: only PDF or Word files`);
        else if (have.has(title.toLowerCase())) problems.push(`${title}: already in the Policy Center`);
        else if (file.size > 25 * 1024 * 1024) problems.push(`${title}: larger than 25 MB`);
        else {
          const { file_url } = await base44.integrations.Core.UploadFile({ file });
          await base44.entities.CompanyPolicy.create({ title, category: guessCategory(file.name), description: '', file_url, file_name: file.name, is_active: true, induction_required: false, uploaded_by: me?.id });
          have.add(title.toLowerCase()); added++;
        }
      } catch (err) { problems.push(`${file.name}: ${err.message}`); }
      setBulk({ done: i + 1, total: files.length });
    }
    setBulk(null);
    if (added) toast.success(`${added} polic${added === 1 ? 'y' : 'ies'} published — open the pencil on each to add a description or fix the category`);
    if (problems.length) toast.warning(problems.slice(0, 5).join(' · '), { duration: 12000 });
    load();
  };

  const remove = async (p) => {
    if (!window.confirm(`Delete "${p.title}" for everyone? Employees who already signed it in the induction keep their signed record.`)) return;
    try { await base44.entities.CompanyPolicy.delete(p.id); toast.success('Policy deleted'); load(); } catch (err) { toast.error(err.message); }
  };
  const toggle = async (p) => {
    try { await base44.entities.CompanyPolicy.update(p.id, { is_active: p.is_active === false }); load(); } catch (err) { toast.error(err.message); }
  };

  if (loading) return <div className="flex items-center justify-center py-24"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><BookOpen className="w-6 h-6 text-primary" />Policy Center</h1>
          <p className="text-sm text-gray-500 mt-1">All Maxvolt company policies in one place. Open any policy to read it here, or download a copy.</p>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            <Link to={createPageUrl('CompanyPolicies')}><Button variant="outline" size="sm"><Settings2 className="w-4 h-4 mr-1.5" />Induction settings</Button></Link>
            <label className={`inline-flex items-center gap-1.5 cursor-pointer border rounded-md px-3 h-9 text-sm bg-white hover:bg-gray-50 ${bulk ? 'opacity-60 pointer-events-none' : ''}`}>
              {bulk ? <><Loader2 className="w-4 h-4 animate-spin" />{bulk.done}/{bulk.total}…</> : <><Upload className="w-4 h-4" />Upload several</>}
              <input type="file" multiple accept=".pdf,.doc,.docx" className="hidden" onChange={bulkUpload} />
            </label>
            <Button onClick={openNew}><Plus className="w-4 h-4 mr-1.5" />Upload policy</Button>
          </div>
        )}
      </div>

      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input className="pl-9" placeholder="Search policies…" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[['all', 'All', visible.length], ...Object.entries(CATEGORIES).filter(([k]) => counts[k]).map(([k, v]) => [k, v, counts[k]])].map(([k, label, n]) => (
            <button key={k} onClick={() => setCat(k)} className={`px-3 h-9 rounded-full text-sm border ${cat === k ? 'bg-primary text-white border-primary' : 'bg-white text-gray-700 hover:bg-gray-50'}`}>{label} <span className="opacity-70">{n}</span></button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <Card><CardContent className="py-16 text-center text-gray-400">
          <BookOpen className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p>{visible.length === 0 ? (canManage ? 'No policies yet. Use “Upload policy” to add the first one.' : 'HR has not published any policies yet.') : 'No policy matches your search.'}</p>
        </CardContent></Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map(p => (
            <Card key={p.id} className={`flex flex-col ${p.is_active === false ? 'opacity-70 border-dashed' : ''}`}>
              <CardContent className="p-4 flex flex-col gap-2 flex-1">
                <div className="flex items-start gap-2">
                  <FileText className="w-5 h-5 text-primary mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-gray-900 leading-snug">{p.title}</div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <Badge className={COLORS[p.category] || COLORS.other}>{CATEGORIES[p.category] || 'Other'}</Badge>
                      {p.is_active === false && <Badge className="bg-gray-100 text-gray-600"><EyeOff className="w-3 h-3 mr-1" />Hidden from staff</Badge>}
                    </div>
                  </div>
                </div>
                {p.description && <p className="text-sm text-gray-600 line-clamp-3">{p.description}</p>}
                <div className="mt-auto pt-2 flex items-center gap-2">
                  <span className="text-[11px] text-gray-400 mr-auto">{when(p) && `Updated ${when(p)}`}</span>
                  {p.file_url ? (
                    <>
                      <a href={`${rel(p.file_url)}${rel(p.file_url).includes('?') ? '&' : '?'}download=1`} download title="Download"><Button size="sm" variant="outline"><Download className="w-3.5 h-3.5" /></Button></a>
                      <Button size="sm" onClick={() => setReading(p)}>Read</Button>
                    </>
                  ) : <span className="text-xs text-amber-700">No document attached</span>}
                </div>
                {canManage && (
                  <div className="flex items-center gap-2 border-t pt-2">
                    <Switch checked={p.is_active !== false} onCheckedChange={() => toggle(p)} />
                    <span className="text-xs text-gray-500 mr-auto">Visible to staff</span>
                    <Button size="sm" variant="ghost" onClick={() => openEdit(p)}><Pencil className="w-3.5 h-3.5" /></Button>
                    <Button size="sm" variant="ghost" className="text-red-500" onClick={() => remove(p)}><Trash2 className="w-3.5 h-3.5" /></Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Reader */}
      <Dialog open={!!reading} onOpenChange={o => { if (!o) setReading(null); }}>
        <DialogContent className="max-w-4xl h-[88vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3 pr-6">
              <span className="truncate">{reading?.title}</span>
              {reading?.file_url && <a className="ml-auto" href={`${rel(reading.file_url)}${rel(reading.file_url).includes('?') ? '&' : '?'}download=1`} download><Button size="sm" variant="outline"><Download className="w-3.5 h-3.5 mr-1" />Download</Button></a>}
            </DialogTitle>
          </DialogHeader>
          {reading?.description && <p className="text-sm text-gray-600">{reading.description}</p>}
          {reading && (isPdf(reading.file_url)
            ? <PdfView key={reading.id} url={rel(reading.file_url)} />
            : <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-gray-600 border rounded-lg bg-gray-50">
                <FileText className="w-10 h-10 text-gray-300" />This document is not a PDF, so it cannot be shown in the page.
                <a href={`${rel(reading.file_url)}${rel(reading.file_url).includes('?') ? '&' : '?'}download=1`} download><Button><Download className="w-4 h-4 mr-1.5" />Download to read</Button></a>
              </div>)}
        </DialogContent>
      </Dialog>

      {/* Upload / edit (HR and admin) */}
      <Dialog open={!!form} onOpenChange={o => { if (!o) setForm(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{editing ? 'Edit policy' : 'Upload policy'}</DialogTitle></DialogHeader>
          {form && (
            <form onSubmit={save} className="space-y-4">
              <div>
                <Label>Policy document * <span className="text-gray-400 font-normal">(PDF recommended, up to 25 MB)</span></Label>
                <label className="mt-1 flex items-center gap-2 cursor-pointer border border-dashed rounded-md px-3 py-3 text-sm text-gray-600 hover:bg-gray-50">
                  <Upload className="w-4 h-4 text-gray-400" />
                  <span className="truncate">{uploading ? 'Uploading…' : form.file_url ? `${form.file_name || 'Document attached'} — click to replace` : 'Choose a file'}</span>
                  <input type="file" className="hidden" accept=".pdf,.doc,.docx" onChange={upload} disabled={uploading} />
                </label>
              </div>
              <div><Label>Title *</Label><Input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. Leave Policy 2027" /></div>
              <div>
                <Label>Category</Label>
                <Select value={form.category} onValueChange={v => setForm({ ...form, category: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(CATEGORIES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>What it covers</Label><Textarea rows={3} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="One or two lines telling staff what this policy is about" /></div>
              <div className="flex items-center gap-3"><Switch checked={form.is_active} onCheckedChange={v => setForm({ ...form, is_active: v })} /><Label>Visible to all employees</Label></div>
              <div className="flex justify-end gap-3 pt-1">
                <Button type="button" variant="outline" onClick={() => setForm(null)}>Cancel</Button>
                <Button type="submit" disabled={saving || uploading}>{saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{editing ? 'Save changes' : 'Publish'}</Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
