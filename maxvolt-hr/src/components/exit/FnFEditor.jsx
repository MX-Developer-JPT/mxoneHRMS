import React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Plus, Trash2 } from 'lucide-react';
import { computeFnF, bonusForMonth, leavePerDay, noticePerDay, r2 } from '@/lib/fnf';

// The settlement statement, laid out like the company's F&F sheet. `value` holds what HR typed; totals are worked out here the same way
// the server does when it saves.
const EARN = [['Basic Salary', 'basic_salary'], ['HRA', 'hra'], ['Special allowances', 'special_allowances'], ['Conveyance', 'conveyance'], ['GWI', 'gwi'], ['Others', 'others']];
const DED = [['EPF (12% of earned basic)', 'epf'], ['ESI (0.75% of earned basic)', 'esi'], ['Medical Insurance', 'medical_insurance'], ['Tax', 'tax'], ['Advance / Loan', 'advance'], ['EPF Arrear', 'epf_arrear'], ['Amount already paid', 'paid_amount']];
const money = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const monthLabel = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

function Num({ value, onChange, canEdit, label, className = 'w-28', asMoney = true }) {
  if (!canEdit) return <span className={`${className} text-right text-sm`}>{asMoney ? money(value) : value || 0}</span>;
  return <Input type="number" step="any" aria-label={label} className={`${className} h-7 text-sm text-right`} value={value || ''} placeholder="0" onChange={(e) => onChange(Number(e.target.value) || 0)} />;
}
const Row = ({ label, children }) => <div className="flex items-center gap-3 px-3 py-2"><span className="text-sm flex-1">{label}</span>{children}</div>;
const Head = ({ children }) => <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{children}</p>;

export default function FnFEditor({ value, onChange, canEdit }) {
  const f = computeFnF(value);
  const d = value.deductions || {}, o = value.other_earnings || {};
  const basic = f.earnings.basic_salary.actual;
  const set = (patch) => onChange((p) => ({ ...p, ...patch }));
  const setDed = (patch) => onChange((p) => ({ ...p, deductions: { ...p.deductions, ...patch } }));
  const setOther = (patch) => onChange((p) => ({ ...p, other_earnings: { ...p.other_earnings, ...patch } }));
  const lines = d.other_lines || [];
  const noticeDays = value.notice?.recoverable_days || 0;
  const months = o.bonus?.months || [];
  const setMonth = (i, patch) => {
    const next = months.map((m, k) => { if (k !== i) return m; const row = { ...m, ...patch }; return { ...row, amount: bonusForMonth(row.basic, row.days, row.in_month) }; });
    setOther({ bonus: { ...o.bonus, months: next, amount: next.reduce((n, m) => n + m.amount, 0) } });
  };

  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-3 gap-3">
        <div><Label className="text-xs">For the month</Label><Input disabled={!canEdit} value={value.for_month || ''} onChange={(e) => set({ for_month: e.target.value })} placeholder="e.g. November 2026" /></div>
        <div><Label className="text-xs">Total days in the month</Label><Input type="number" disabled={!canEdit} value={value.total_days_in_month || ''} onChange={(e) => set({ total_days_in_month: Number(e.target.value) || 0 })} /></div>
        <div><Label className="text-xs">Paid days</Label><Input type="number" step="any" disabled={!canEdit} value={value.paid_days || ''} onChange={(e) => set({ paid_days: Number(e.target.value) || 0 })} /></div>
      </div>

      <Head>Earnings (actual → earned)</Head>
      <div className="border rounded-lg divide-y">
        <div className="flex gap-3 px-3 py-1.5 bg-muted/50 text-xs font-semibold"><span className="flex-1">Component</span><span className="w-24 text-right">Actual</span><span className="w-24 text-right">Earned</span></div>
        {EARN.map(([label, k]) => (
          <Row key={k} label={label}>
            <Num className="w-24" label={`${label} actual`} canEdit={canEdit} value={value.earnings?.[k]?.actual} onChange={(n) => onChange((p) => ({ ...p, earnings: { ...p.earnings, [k]: { actual: n } } }))} />
            <span className="w-24 text-right text-sm text-muted-foreground">{money(f.earnings[k].earned)}</span>
          </Row>
        ))}
        <div className="flex gap-3 px-3 py-2 font-semibold text-sm bg-muted/50"><span className="flex-1">Total</span><span className="w-24 text-right">{money(f.total_earnings_actual)}</span><span className="w-24 text-right">{money(f.total_earnings_earned)}</span></div>
      </div>

      <Head>Less deductions (-)</Head>
      <div className="border rounded-lg divide-y">
        {DED.map(([label, k]) => <Row key={k} label={label}><Num label={label} canEdit={canEdit} value={d[k]} onChange={(n) => setDed({ [k]: n })} /></Row>)}
        <Row label="Notice period (days short)">
          <Num className="w-20" asMoney={false} label="Notice days short" canEdit={canEdit} value={noticeDays}
            onChange={(n) => onChange((p) => ({ ...p, notice: { ...p.notice, recoverable_days: n }, deductions: { ...p.deductions, notice_period: r2(n * noticePerDay(computeFnF(p).total_earnings_actual, p.total_days_in_month)) } }))} />
          <Num label="Notice recovery amount" canEdit={canEdit} value={d.notice_period} onChange={(n) => setDed({ notice_period: n })} />
        </Row>
        {lines.map((l, i) => (
          <div key={i} className="flex items-center gap-2 px-3 py-2">
            <Input aria-label={`Other deduction ${i + 1} name`} className="flex-1 h-7 text-sm" disabled={!canEdit} value={l.label} placeholder="What is deducted" onChange={(e) => setDed({ other_lines: lines.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })} />
            <Num label={`Other deduction ${i + 1} amount`} canEdit={canEdit} value={l.amount} onChange={(n) => setDed({ other_lines: lines.map((x, k) => (k === i ? { ...x, amount: n } : x)) })} />
            {canEdit && <Button type="button" size="icon" variant="ghost" aria-label="Remove deduction" className="h-7 w-7" onClick={() => setDed({ other_lines: lines.filter((_, k) => k !== i) })}><Trash2 className="w-3.5 h-3.5" /></Button>}
          </div>
        ))}
        {canEdit && <div className="px-3 py-2"><Button type="button" size="sm" variant="ghost" onClick={() => setDed({ other_lines: [...lines, { label: '', amount: 0 }] })}><Plus className="w-4 h-4 mr-1" />Add another deduction</Button></div>}
        <div className="flex justify-between px-3 py-2 font-semibold text-sm bg-muted/50"><span>Total deductions</span><span>{money(f.total_deductions)}</span></div>
      </div>

      <Head>Other earnings</Head>
      <div className="border rounded-lg divide-y">
        <Row label={`Leave encashment (days × basic ÷ 26 = ${money(leavePerDay(basic))} a day)`}>
          <Num className="w-20" asMoney={false} label="Leave encashment days" canEdit={canEdit} value={o.leave_encashment?.days} onChange={(n) => setOther({ leave_encashment: { days: n, amount: r2(n * leavePerDay(basic)) } })} />
          <Num label="Leave encashment amount" canEdit={canEdit} value={o.leave_encashment?.amount} onChange={(n) => setOther({ leave_encashment: { ...o.leave_encashment, amount: n } })} />
        </Row>
        <Row label="Gratuity (years)">
          <Num className="w-20" asMoney={false} label="Gratuity years" canEdit={canEdit} value={o.gratuity?.years} onChange={(n) => setOther({ gratuity: { ...o.gratuity, years: n } })} />
          <Num label="Gratuity amount" canEdit={canEdit} value={o.gratuity?.amount} onChange={(n) => setOther({ gratuity: { ...o.gratuity, amount: n } })} />
        </Row>
        <div className="flex items-center gap-3 px-3 py-2">
          <span className="text-sm">Bonus / VPP</span>
          <Input aria-label="Bonus period" className="flex-1 h-7 text-xs" disabled={!canEdit} placeholder="e.g. April 2026 to November 2026" value={o.bonus?.eligibility_period || ''} onChange={(e) => setOther({ bonus: { ...o.bonus, eligibility_period: e.target.value } })} />
          <Num label="Bonus amount" canEdit={canEdit} value={o.bonus?.amount} onChange={(n) => setOther({ bonus: { ...o.bonus, amount: n } })} />
        </div>
        {months.length > 0 && (
          <details className="px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium">Month by month (8.33% of basic, pro-rated by days)</summary>
            <table className="w-full text-xs mt-2">
              <thead><tr className="text-muted-foreground text-right"><th className="text-left">Month</th><th>Basic</th><th>Days paid</th><th>Days in month</th><th>Amount</th></tr></thead>
              <tbody>
                {months.map((m, i) => (
                  <tr key={m.month} className="text-right">
                    <td className="text-left py-0.5">{monthLabel(m.month)}</td>
                    <td><span className="inline-block"><Num className="w-24" label={`${m.month} basic`} canEdit={canEdit} value={m.basic} onChange={(n) => setMonth(i, { basic: n })} /></span></td>
                    <td><span className="inline-block"><Num className="w-16" asMoney={false} label={`${m.month} days`} canEdit={canEdit} value={m.days} onChange={(n) => setMonth(i, { days: n })} /></span></td>
                    <td>{m.in_month}</td>
                    <td>{money(m.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
        <Row label="OT"><Num label="OT" canEdit={canEdit} value={o.ot} onChange={(n) => setOther({ ot: n })} /></Row>
        <div className="flex items-center gap-3 px-3 py-2">
          <Input aria-label="Name of other earning" className="flex-1 h-7 text-sm" disabled={!canEdit} placeholder="Others (name it, e.g. July paid amount)" value={o.others_label || ''} onChange={(e) => setOther({ others_label: e.target.value })} />
          <Num label="Other earnings" canEdit={canEdit} value={o.others} onChange={(n) => setOther({ others: n })} />
        </div>
      </div>

      <div className="flex justify-between px-4 py-3 rounded-lg font-bold text-base bg-primary text-primary-foreground"><span>Net payable</span><span>{money(f.net_payable)}</span></div>
    </div>
  );
}
