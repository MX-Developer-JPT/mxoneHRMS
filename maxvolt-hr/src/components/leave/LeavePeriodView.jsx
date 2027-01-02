import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Download, Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const sel = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const dmy = (d) => (d ? d.split('-').reverse().join('-') : '');
const STATUS = { approved: 'bg-green-100 text-green-800', pending: 'bg-yellow-100 text-yellow-800', rejected: 'bg-red-100 text-red-800' };

/** Every employee's leave taken and balance for a chosen year or month, with search. HR / admin. */
export default function LeavePeriodView() {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState('');

  useEffect(() => {
    let current = true;
    setData(null); setError(''); setOpen('');
    base44.functions.invoke('lg_period', { year, month })
      .then((r) => { const d = r.data || r; if (!current) return; if (d.success) setData(d); else setError(d.error || 'Could not load the leave records'); })
      .catch((e) => current && setError(e.message));
    return () => { current = false; };
  }, [year, month]);

  const years = Array.from({ length: now.getFullYear() - 2024 + 1 }, (_, i) => now.getFullYear() - i);
  const needle = q.trim().toLowerCase();
  const rows = (data?.employees || []).filter((e) => !needle || `${e.name} ${e.employee_code} ${e.department} ${e.designation}`.toLowerCase().includes(needle));
  const period = month ? `${MONTHS[month - 1]} ${year}` : String(year);
  const past = data && data.end < new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

  const download = async () => {
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((e) => Object.fromEntries([['Code', e.employee_code], ['Employee', e.name], ['Department', e.department],
        ...data.codes.flatMap((c) => [[`${c} taken`, e.types[c]?.taken ?? ''], [`${c} balance`, e.types[c]?.balance ?? '']])]))), 'Balances');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.flatMap((e) => e.leaves.map((l) => ({ Code: e.employee_code, Employee: e.name, Leave: l.code, From: dmy(l.from), To: dmy(l.to), [`Days in ${period}`]: l.days, Status: l.status, Reason: l.reason })))), 'Leaves');
      XLSX.writeFile(wb, `Leave_${month ? `${year}-${String(month).padStart(2, '0')}` : year}.xlsx`);
    } catch (e) { toast.error('Download failed: ' + e.message); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[12rem] max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input className="pl-9 h-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, code, department..." aria-label="Search employees" />
        </div>
        <select className={sel} aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        <select className={sel} aria-label="Month" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
          <option value={0}>Whole year</option>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <Button size="sm" variant="outline" onClick={download} disabled={!rows.length}><Download className="w-3.5 h-3.5 mr-1" /> Download {period}</Button>
      </div>
      <p className="text-xs text-gray-500">Each cell shows leave taken in {period} and the balance {past ? `at the end of ${period}` : 'now'}.{month && past ? ' Balances for past months come from the imported Leave Book where it has that month, and are otherwise worked back from the app’s leave and credit records.' : ''}</p>
      {error ? <p role="alert" className="text-sm text-red-600 py-4">{error}</p>
        : !data ? <div className="flex items-center justify-center py-8 gap-2 text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
        : rows.length === 0 ? <p className="text-center text-gray-400 py-8">No employees match</p>
        : (
          <div className="overflow-auto max-h-[70vh]">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left">
                <th className="pb-2 pr-4 font-semibold text-gray-700">Employee</th>
                {data.codes.map((c) => <th key={c} className="pb-2 pr-4 font-semibold text-gray-700 text-center">{c}</th>)}
                <th className="pb-2 pr-4 font-semibold text-gray-700 text-center">Leaves</th>
              </tr></thead>
              <tbody>
                {rows.map((e) => (
                  <React.Fragment key={e.user_id}>
                    <tr className="border-b hover:bg-gray-50">
                      <td className="py-2 pr-4"><div className="font-medium text-gray-900">{e.name}{e.left && <Badge className="ml-2 bg-gray-100 text-gray-600 text-xs">Left</Badge>}</div><div className="text-xs text-gray-500">{e.employee_code} · {e.department}</div></td>
                      {data.codes.map((c) => { const t = e.types[c]; return (
                        <td key={c} className="py-2 pr-4 text-center">
                          {t ? <><span className="font-semibold text-green-700">{t.balance ?? '—'}</span><div className="text-xs text-gray-400">Taken: {t.taken}</div></> : <span className="text-gray-300">—</span>}
                        </td>); })}
                      <td className="py-2 pr-4 text-center"><Button size="sm" variant="ghost" onClick={() => setOpen(open === e.user_id ? '' : e.user_id)}>{open === e.user_id ? 'Hide' : `View (${e.leaves.length})`}</Button></td>
                    </tr>
                    {open === e.user_id && (
                      <tr><td colSpan={data.codes.length + 2} className="pb-3">
                        <div className="bg-gray-50 rounded-lg p-3 space-y-2 text-xs">
                          {e.leaves.length === 0 ? <p className="text-gray-500">No leave in {period}.</p> : e.leaves.map((l) => (
                            <div key={l.id} className="flex flex-wrap items-center gap-2"><b>{l.code}</b><span>{dmy(l.from)}{l.to && l.to !== l.from ? ` to ${dmy(l.to)}` : ''}</span><span>{l.days} day(s)</span><Badge className={STATUS[l.status] || 'bg-gray-100 text-gray-700'}>{l.status}</Badge><span className="text-gray-500">{l.reason}</span></div>
                          ))}
                          {e.book_months.length > 0 && (
                            <div className="overflow-x-auto border-t pt-2">
                              <p className="font-semibold mb-1">Imported Leave Book {year}</p>
                              <table className="w-full"><thead><tr className="text-gray-500">{['Month', 'Working days', 'Taken EL', 'Taken CL', 'Taken SL', 'Balance EL', 'Balance CL', 'Balance SL'].map((h) => <th key={h} className="px-2 py-1 text-center">{h}</th>)}</tr></thead>
                                <tbody>{e.book_months.map((m) => <tr key={m.month} className="border-t">{[m.month, m.working_day, m.taken_el, m.taken_cl, m.taken_sl, m.balance_el, m.balance_cl, m.balance_sl].map((v, i) => <td key={i} className="px-2 py-1 text-center">{v ?? '—'}</td>)}</tr>)}</tbody></table>
                            </div>
                          )}
                        </div>
                      </td></tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}
