// Improvement plans raised from KRAs, with the steps the viewer may take.
import React, { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { kra, Ask, Empty, Stage, fmt, words } from './shared';

const NEXT = {
  pending_hr_review: ['active', 'draft', 'closed'], active: ['under_review', 'extended', 'successfully_completed', 'not_satisfactory', 'closed'], under_review: ['active', 'extended', 'successfully_completed', 'not_satisfactory', 'closed'],
  extended: ['under_review', 'successfully_completed', 'not_satisfactory', 'closed'], successfully_completed: ['closed'], not_satisfactory: ['extended', 'closed'],
};
const LABEL = { active: 'Activate', draft: 'Return to manager', closed: 'Close', under_review: 'Start review', extended: 'Extend', successfully_completed: 'Completed successfully', not_satisfactory: 'Not satisfactory' };

export default function Pips({ plans, userId, isHr, onChanged, onEdit, onOpen }) {
  const [ask, setAsk] = useState(null);
  if (!plans.length) return <Empty>No improvement plans.</Empty>;
  const act = (p, status) => setAsk({
    title: `${LABEL[status]}: ${p.employee_name || 'plan'}`, date: status === 'extended' ? 'New end date' : null,
    run: async (remarks, date) => { try { await kra('kr_pip_action', { pip_id: p.id, status, remarks, end_date: date }); toast.success('Plan updated'); await onChanged(); } catch (e) { toast.error(e.message); return false; } },
  });
  return (
    <div className="space-y-3">
      {plans.map((p) => {
        const manages = p.manager_user_id === userId && p.employee_user_id !== userId;
        const may = (NEXT[p.status] || []).filter((s) => (isHr && p.employee_user_id !== userId) || (manages && p.status !== 'pending_hr_review' && ['under_review', 'active'].includes(s)));
        return (
          <Card key={p.id}><CardContent className="p-4 space-y-2 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="font-semibold">{p.employee_name ? <button type="button" className="underline" onClick={() => onOpen?.(p.kra_assignment_id)}>{p.employee_name}</button> : 'Improvement plan'}</p><p className="text-xs text-muted-foreground">{fmt(p.start_date)} – {fmt(p.end_date)} · reviewed {p.review_frequency}</p></div>
              <Stage stage={p.status} label={words(p.status)} />
            </div>
            <p><span className="text-muted-foreground">KRAs:</span> {p.pip_goals.map((g) => g.goal_description).join(', ')}</p>
            {[['Gaps', p.performance_gaps], ['Reason', p.reason], ['Expected improvement', p.expected_improvement], ['Targets', p.improvement_targets], ['Manager remarks', p.manager_remarks], ['HR remarks', p.hr_remarks], ['Outcome', p.final_outcome]].map(([k, v]) => (v ? <p key={k}><span className="text-muted-foreground">{k}:</span> {v}</p> : null))}
            <details><summary className="cursor-pointer text-muted-foreground">History</summary><ul className="list-disc pl-5">{(p.history || []).map((h, i) => <li key={i}>{fmt(h.at)} · {words(h.status)} · {h.by_name}{h.remarks ? ` — ${h.remarks}` : ''}</li>)}</ul></details>
            <div className="flex flex-wrap gap-2">
              {p.status === 'draft' && (manages || isHr) && onEdit && <Button size="sm" onClick={() => onEdit(p)}>Edit and send</Button>}
              {may.map((s) => <Button key={s} size="sm" variant="outline" onClick={() => act(p, s)}>{LABEL[s]}</Button>)}
            </div>
          </CardContent></Card>
        );
      })}
      <Ask open={ask} onClose={() => setAsk(null)} />
    </div>
  );
}
