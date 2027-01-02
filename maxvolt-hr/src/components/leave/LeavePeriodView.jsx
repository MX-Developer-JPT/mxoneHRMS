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

// The employee's own account for the year, then each leave in the chosen period.
function OwnLeave({ me, codes, year, period }) {
  const accounts = codes.filter((c) => me.types[c]?.account);
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-gray-700 mb-1">{year === new Date().getFullYear() ? `${year} so far` : `Year ${year}`}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-gray-600">{['Leave', 'Carried forward', `Granted in ${year}`, 'Taken', 'Awaiting approval', 'Balance'].map((h, i) => <th key={h} className={`pb-2 pr-3 font-semibold ${i ? 'text-center' : 'text-left'}`}>{h}</th>)}</tr></thead>
            <tbody>
              {accounts.length === 0 && <tr><td colSpan={6} className="py-4 text-center text-gray-400">No leave granted for {year}</td></tr>}
              {accounts.map((c) => { const a = me.types[c].account; return (
                <tr key={c} className="border-b text-center">
                  <td className="py-2 pr-3 text-left font-semibold">{c}</td>
                  <td className="py-2 pr-3">{a.carried}</td>
                  <td className="py-2 pr-3 font-semibold text-primary">{a.granted}</td>
                  <td className="py-2 pr-3 font-semibold text-red-600">{a.used}</td>
                  <td className="py-2 pr-3 text-yellow-700">{a.pending}</td>
                  <td className="py-2 pr-3 font-bold text-green-700">{a.balance}{a.closed && <div className="text-xs font-normal text-gray-500">moved to {year + 1}</div>}</td>
                </tr>); })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-500 mt-1">Taken includes approved leave that is still to come.</p>
      </div>
      <div>
        <p className="text-sm font-semibold text-gray-700 mb-1">Leave in {period}</p>
        {me.leaves.length === 0 ? <p className="text-sm text-gray-400 py-3">No leave in {period}</p> : (
          <div className="space-y-2">
            {[...me.leaves].reverse().map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2 border rounded-lg px-3 py-2 text-sm">
                <b>{l.code}</b><span>{dmy(l.from)}{l.to && l.to !== l.from ? ` to ${dmy(l.to)}` : ''}</span><span>{l.days} day(s)</span><Badge className={STATUS[l.status] || 'bg-gray-100 text-gray-700'}>{l.status}</Badge><span className="text-gray-500">{l.reason}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Leave granted, taken and left for a chosen year or month. HR / admin see everyone with search; `self` is an employee's own page. */
export default function LeavePeriodView({ self = false }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [span, setSpan] = useState(self ? 'ytd' : String(now.getMonth() + 1));   // a month number, 'year' or 'ytd'
  const [view, setView] = useState('employees');
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState('');

  const ytd = span === 'ytd' && year === now.getFullYear();   // only the running year has a "to date"
  const month = Number(span) || 0;

  useEffect(() => {
    let current = true;
    setData(null); setError(''); setOpen('');
    base44.functions.invoke('lg_period', { year, month, to_date: ytd, mine: self })
      .then((r) => { const d = r.data || r; if (!current) return; if (d.success) setData(d); else setError(d.error || 'Could not load the leave records'); })
      .catch((e) => current && setError(e.message));
    return () => { current = false; };
  }, [year, month, ytd, self]);

  const years = Array.from({ length: now.getFullYear() - 2024 + 1 }, (_, i) => now.getFullYear() - i);
  const needle = q.trim().toLowerCase();
  const rows = (data?.employees || []).filter((e) => !needle || `${e.name} ${e.employee_code} ${e.department} ${e.designation}`.toLowerCase().includes(needle));
  const period = month ? `${MONTHS[month - 1]} ${year}` : ytd ? `${year} to date` : String(year);
  const entries = rows.flatMap((e) => e.leaves.map((l) => ({ ...l, emp: e }))).sort((a, b) => b.from.localeCompare(a.from) || a.emp.name.localeCompare(b.emp.name));
  const past = data && data.end < new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

  const download = async () => {
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((e) => Object.fromEntries([['Code', e.employee_code], ['Employee', e.name], ['Department', e.department],
        ...data.codes.flatMap((c) => [...(!month ? [[`${c} carried forward`, e.types[c]?.account?.carried ?? ''], [`${c} granted`, e.types[c]?.account?.granted ?? '']] : []), [`${c} taken`, (!month ? e.types[c]?.account?.used : e.types[c]?.taken) ?? ''], [`${c} balance`, e.types[c]?.balance ?? '']])]))), 'Balances');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.flatMap((e) => e.leaves.map((l) => ({ Code: e.employee_code, Employee: e.name, Leave: l.code, From: dmy(l.from), To: dmy(l.to), [`Days in ${period}`]: l.days, Status: l.status, Reason: l.reason })))), 'Leaves');
      XLSX.writeFile(wb, `Leave_${month ? `${year}-${String(month).padStart(2, '0')}` : ytd ? `${year}_to_date` : year}.xlsx`);
    } catch (e) { toast.error('Download failed: ' + e.message); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {!self && <div className="relative flex-1 min-w-[12rem] max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input className="pl-9 h-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, code, department..." aria-label="Search employees" />
        </div>}
        <select className={sel} aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        <select className={sel} aria-label="Period" value={span === 'ytd' && !ytd ? 'year' : span} onChange={(e) => setSpan(e.target.value)}>
          <option value="year">Whole year</option>
          {year === now.getFullYear() && <option value="ytd">Year to date</option>}
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <Button size="sm" variant="outline" onClick={download} disabled={!rows.length}><Download className="w-3.5 h-3.5 mr-1" /> Download {period}</Button>
      </div>
      {!self && <div className="flex gap-2">
        <Button size="sm" variant={view === 'employees' ? 'default' : 'outline'} onClick={() => setView('employees')}>By employee</Button>
        <Button size="sm" variant={view === 'entries' ? 'default' : 'outline'} onClick={() => setView('entries')}>All leave entries{data ? ` (${entries.length})` : ''}</Button>
      </div>}
      {!self && view === 'employees' && <p className="text-xs text-gray-500">Each cell shows leave taken in {period} and the balance {past ? `at the end of ${period}` : 'now'}.{month && past ? ' Balances for past months come from the imported Leave Book where it has that month, and are otherwise worked back from the app’s leave and credit records.' : ''}</p>}
      {error ? <p role="alert" className="text-sm text-red-600 py-4">{error}</p>
        : !data ? <div className="flex items-center justify-center py-8 gap-2 text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
        : rows.length === 0 ? <p className="text-center text-gray-400 py-8">{self ? 'No leave records yet' : 'No employees match'}</p>
        : self ? <OwnLeave me={rows[0]} codes={data.codes} year={year} period={period} />
        : view === 'entries' ? (entries.length === 0 ? <p className="text-center text-gray-400 py-8">No leave in {period}</p> : (
          <div className="overflow-auto max-h-[70vh]">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left">{['Employee', 'Leave', 'From', 'To', `Days in ${period}`, 'Status', 'Reason'].map((h) => <th key={h} className="pb-2 pr-4 font-semibold text-gray-700">{h}</th>)}</tr></thead>
              <tbody>{entries.map((l) => (
                <tr key={l.id} className="border-b hover:bg-gray-50 align-top">
                  <td className="py-2 pr-4"><div className="font-medium text-gray-900">{l.emp.name}</div><div className="text-xs text-gray-500">{l.emp.employee_code} · {l.emp.department}</div></td>
                  <td className="py-2 pr-4 font-semibold">{l.code}</td><td className="py-2 pr-4 whitespace-nowrap">{dmy(l.from)}</td><td className="py-2 pr-4 whitespace-nowrap">{dmy(l.to)}</td><td className="py-2 pr-4">{l.days}</td>
                  <td className="py-2 pr-4"><Badge className={STATUS[l.status] || 'bg-gray-100 text-gray-700'}>{l.status}</Badge></td><td className="py-2 text-gray-600">{l.reason}</td>
                </tr>))}
              </tbody>
            </table>
          </div>))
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
                          {t ? <><span className="font-semibold text-green-700">{t.balance ?? '—'}</span>
                            <div className="text-xs text-gray-500 whitespace-nowrap">{!month && t.account ? <>Granted: {t.account.granted}{t.account.carried > 0 && ` + ${t.account.carried} carried`}<br />Used: {t.account.used}</> : <>Taken: {t.taken}</>}</div></> : <span className="text-gray-300">—</span>}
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
