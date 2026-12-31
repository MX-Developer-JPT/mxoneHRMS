import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Download, Loader2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { safeDate } from '@/lib/dateUtils';

const KIND = { grant: 'Credited', carry_forward: 'Carried forward', lapse: 'Lapsed', manual: 'Changed by HR', import: 'Imported' };
const day = (d) => (d ? safeDate(d, 'dd MMM yyyy') : '—');
const signed = (n) => (n > 0 ? `+${n}` : String(n));
const nameOf = (policies, r) => policies.find((p) => p.id === r.leave_policy_id)?.name || r.code || 'Leave';
const progress = (g) => (g.every && !g.note.startsWith('For ') && !g.note.startsWith('Starts ') ? `${g.present_days} of ${g.every} present days` : '');
const ruleText = (rules) => (rules || []).map((r) => `${r.code}: 1 day for every ${r.every} days present, up to ${r.cap} a year`).join(' · ');

function useCredits(name) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    base44.functions.invoke(name, {})
      .then((r) => (r.data?.success ? setData(r.data) : setError(r.data?.error || 'Could not load leave credits')))
      .catch((e) => setError(e.message));
  }, [name]);
  return { data, error };
}

const Loading = ({ error }) => (error ? <p className="text-sm text-red-600">{error}</p> : <Loader2 className="w-5 h-5 animate-spin text-primary" />);

function History({ rows, policies, withName }) {
  if (!rows.length) return <p className="text-sm text-gray-500">No leave has been credited yet.</p>;
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-gray-500 border-b">
          <th className="py-2 pr-3">Date</th>{withName && <th className="pr-3">Employee</th>}<th className="pr-3">Leave</th><th className="pr-3">Days</th><th className="pr-3">For year</th><th className="pr-3">What</th><th>By</th>
        </tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || i} className="border-b last:border-0">
              <td className="py-1.5 pr-3 whitespace-nowrap">{day(r.date)}</td>
              {withName && <td className="pr-3">{r.name}</td>}
              <td className="pr-3">{nameOf(policies, r)}</td>
              <td className={`pr-3 font-medium ${r.days < 0 ? 'text-red-600' : 'text-green-700'}`}>{signed(r.days)}</td>
              <td className="pr-3">{r.year}</td>
              <td className="pr-3">{KIND[r.kind] || r.kind}<span className="block text-xs text-gray-400">{r.reason}</span></td>
              <td>{r.by}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The employee's own view: when the next day of each leave is due, and what has been credited. */
export default function LeaveCredits({ policies = [] }) {
  const { data, error } = useCredits('lg_status');
  const [open, setOpen] = useState(false);
  return (
    <Card className="border border-gray-200">
      <CardHeader className="pb-2"><CardTitle className="text-base">Next leave credit</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {!data ? <Loading error={error} /> : (
          <>
            <div className="grid md:grid-cols-3 gap-3">
              {data.next.map((g) => (
                <div key={g.code} className="rounded-lg border p-3">
                  <p className="text-sm font-semibold text-gray-800">{nameOf(policies, g)}</p>
                  <p className="text-xl font-bold text-gray-900">{g.next_on ? day(g.next_on) : 'Not due'}</p>
                  <p className="text-xs text-gray-500">{[progress(g), g.note].filter(Boolean).join(' · ')}</p>
                  <p className="text-xs text-gray-400">{g.granted_this_year} of {g.cap} given this year</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-gray-500">{ruleText(data.rules)}. The date assumes you are present on every working day; weekly offs, holidays, leave and absences do not count. Casual leave is not carried into the next year.</p>
            <Button variant="outline" size="sm" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} allocation history</Button>
            {open && <History rows={data.history} policies={policies} />}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** HR / admin: next credit for every employee, and the full allocation record. */
export function LeaveCreditsAll({ policies = [] }) {
  const { data, error } = useCredits('lg_all');
  const [q, setQ] = useState('');
  if (!data) return <Loading error={error} />;
  const match = (r) => !q.trim() || `${r.name} ${r.employee_code || ''} ${r.department}`.toLowerCase().includes(q.trim().toLowerCase());
  const employees = data.employees.filter(match).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const history = data.history.filter(match);
  const codes = ['EL', 'CL', 'SL'];
  const cell = (e, code) => e.next.find((g) => g.code === code);

  const download = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.employees.map((e) => Object.fromEntries([['Code', e.employee_code], ['Employee', e.name], ['Department', e.department],
      ...codes.flatMap((c) => { const g = cell(e, c); return [[`${c} next on`, g?.next_on || ''], [`${c} present days`, g?.present_days ?? ''], [`${c} given this year`, g?.granted_this_year ?? ''], [`${c} note`, g?.note || '']]; })]))), 'Next credit');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.history.map((r) => ({ Date: r.date, Employee: r.name, Leave: nameOf(policies, r), Days: r.days, 'For year': r.year, What: KIND[r.kind] || r.kind, Note: r.reason, By: r.by }))), 'Allocation record');
    XLSX.writeFile(wb, `Leave_Credits_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap items-center">
        <Input className="max-w-xs" placeholder="Search name or department" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button variant="outline" size="sm" onClick={download}><Download className="w-4 h-4 mr-1" /> Excel</Button>
        <p className="text-xs text-gray-500">{ruleText(data.rules)}</p>
      </div>
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Next leave credit ({employees.length})</CardTitle></CardHeader>
        <CardContent><div className="max-h-96 overflow-auto"><table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-gray-500 border-b"><th className="py-2 pr-3">Employee</th>{codes.map((c) => <th key={c} className="pr-3">{c}</th>)}</tr></thead>
          <tbody>{employees.map((e) => (
            <tr key={e.user_id} className="border-b last:border-0 align-top">
              <td className="py-1.5 pr-3">{e.name}<span className="block text-xs text-gray-400">{e.department}</span></td>
              {codes.map((c) => { const g = cell(e, c); return <td key={c} className="pr-3">{g?.next_on ? day(g.next_on) : '—'}<span className="block text-xs text-gray-400">{g ? [progress(g), g.note].filter(Boolean).join(' · ') : ''}</span></td>; })}
            </tr>
          ))}</tbody>
        </table></div></CardContent>
      </Card>
      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Allocation record ({history.length})</CardTitle></CardHeader>
        <CardContent><History rows={history.slice(0, 500)} policies={policies} withName /></CardContent>
      </Card>
    </div>
  );
}
