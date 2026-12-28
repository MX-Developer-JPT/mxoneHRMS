import React, { useMemo, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Calculator, Download } from 'lucide-react';
import FnFEditor from './FnFEditor';
import downloadPdf from '@/lib/downloadPdf';

const PERSON = [['name', 'Name'], ['designation', 'Designation'], ['department', 'Department'], ['pf_number', 'PF account number'],
  ['joining_date', 'Joining date', 'date'], ['resignation_date', 'Date of resignation', 'date'], ['leaving_date', 'Date of leaving', 'date'], ['ff_date', 'F&F date', 'date']];

// Full & final for any employee — including people who left before their exit was recorded here. Nothing is saved.
export default function FnFCalculator({ employees }) {
  const [search, setSearch] = useState('');
  const [userId, setUserId] = useState('');
  const [lwd, setLwd] = useState('');
  const [resigned, setResigned] = useState('');
  const [fnf, setFnf] = useState(null);
  const [person, setPerson] = useState({});
  const [notes, setNotes] = useState([]);
  const [busy, setBusy] = useState('');

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (employees || [])
      .filter((e) => e.user_id && (!q || `${e.display_name || ''} ${e.employee_code || ''} ${e.department || ''}`.toLowerCase().includes(q)))
      .sort((a, b) => String(a.display_name || '').localeCompare(String(b.display_name || '')));
  }, [employees, search]);

  const calculate = async () => {
    if (!userId) { toast.error('Choose an employee'); return; }
    setBusy('calc');
    try {
      const res = await base44.functions.invoke('getEmployeeSalaryForFnF', { user_id: userId, lwd, resignation_date: resigned });
      const r = res?.data;
      if (r?.success && r.draft) {
        setFnf({ ...r.draft, notes: undefined });
        setPerson(r.person || {});
        setNotes(r.draft.notes || []);
        if (!r.draft.gross_monthly) toast.error('No salary structure is recorded for this employee — type the salary figures.');
      } else toast.error(r?.error || 'Could not read the salary records');
    } catch (e) { toast.error(e.message); }
    setBusy('');
  };

  const download = async (kind) => {
    setBusy(kind);
    try {
      const res = await base44.functions.invoke('fnf_calculator_pdf', { user_id: userId, fnf, person, kind });
      if (res?.data?.success) downloadPdf(res.data.base64, res.data.filename); else toast.error(res?.data?.error || 'Could not create the PDF');
    } catch (e) { toast.error(e.message); }
    setBusy('');
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <p className="text-sm text-muted-foreground">Works out a full and final settlement from the employee's records on the company F&F sheet's rules, and prints the No Claim Agreement. Nothing is saved.</p>
      <div className="grid md:grid-cols-2 gap-3">
        <div><Label htmlFor="fc-search" className="text-xs">Find employee</Label><Input id="fc-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, code or department" /></div>
        <div>
          <Label htmlFor="fc-emp" className="text-xs">Employee ({list.length})</Label>
          <select id="fc-emp" className="w-full h-9 rounded-md border bg-background px-2 text-sm" value={userId} onChange={(e) => { setUserId(e.target.value); setFnf(null); }}>
            <option value="">Choose…</option>
            {list.map((e) => <option key={e.id} value={e.user_id}>{e.display_name || 'Unnamed'} {e.employee_code ? `(${e.employee_code})` : ''}</option>)}
          </select>
        </div>
        <div><Label htmlFor="fc-res" className="text-xs">Date of resignation</Label><Input id="fc-res" type="date" value={resigned} onChange={(e) => setResigned(e.target.value)} /></div>
        <div><Label htmlFor="fc-lwd" className="text-xs">Date of leaving (blank = from the records)</Label><Input id="fc-lwd" type="date" value={lwd} onChange={(e) => setLwd(e.target.value)} /></div>
      </div>
      <Button onClick={calculate} disabled={!!busy}><Calculator className="w-4 h-4 mr-2" />{busy === 'calc' ? 'Calculating…' : 'Calculate settlement'}</Button>

      {fnf && (
        <>
          <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-2">
            {PERSON.map(([k, label, type]) => (
              <div key={k}><Label htmlFor={`fc-${k}`} className="text-xs">{label}</Label><Input id={`fc-${k}`} type={type || 'text'} value={person[k] || ''} onChange={(e) => setPerson((p) => ({ ...p, [k]: e.target.value }))} /></div>
            ))}
          </div>
          {notes.length > 0 && <ul className="text-xs text-muted-foreground list-disc pl-5 space-y-1">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <FnFEditor value={fnf} onChange={setFnf} canEdit />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => download('agreement')} disabled={!!busy}><Download className="w-4 h-4 mr-2" />No Claim Agreement (PDF)</Button>
            <Button variant="outline" onClick={() => download('statement')} disabled={!!busy}><Download className="w-4 h-4 mr-2" />Statement only (PDF)</Button>
          </div>
        </>
      )}
    </div>
  );
}
