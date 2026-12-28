import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { ROLE_STATEMENTS, MANAGER_STATEMENTS, SCALE, TEXTS, REASON_SLOTS, interviewProblem } from '@/lib/exitInterview';

// The company's Exit Interview Form, filled by the person leaving.
function Ratings({ title, statements, value, onRate, name }) {
  return (
    <section className="space-y-2">
      <h3 className="font-semibold text-sm uppercase tracking-wide">{title}</h3>
      <p className="text-xs text-muted-foreground">{SCALE}</p>
      <div className="border rounded-lg divide-y">
        {statements.map((s, i) => (
          <fieldset key={s} className="flex flex-col sm:flex-row sm:items-center gap-2 px-3 py-2">
            <legend className="sr-only">{s}</legend>
            <span className="text-sm flex-1">{i + 1}. {s}</span>
            <span className="flex gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" aria-pressed={value?.[i] === n} aria-label={`${name} ${i + 1}: rate ${n}`}
                  onClick={() => onRate(i, n)}
                  className={`w-9 h-9 rounded-full border text-sm font-semibold ${value?.[i] === n ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted'}`}>{n}</button>
              ))}
            </span>
          </fieldset>
        ))}
      </div>
    </section>
  );
}

export default function ExitInterviewForm({ exitRecord, employee, user, onComplete }) {
  const [form, setForm] = useState(() => ({
    role_ratings: [], manager_ratings: [], strengths: '', improvements: '', treated_well: '', would_rejoin: null, rejoin_reason: '',
    reasons: Array(REASON_SLOTS).fill(''), new_job: '', signature_name: '',
    designation_on_joining: '', personal_contact: employee?.phone || employee?.mobile || '', personal_email: employee?.personal_email || '',
    ...(exitRecord?.exit_interview?.form === 'company' ? exitRecord.exit_interview : {}),
  }));
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const rate = (k) => (i, n) => setForm((p) => ({ ...p, [k]: Array.from({ length: 12 }, (_, x) => (x === i ? n : p[k]?.[x] || 0)) }));
  const text = (k, label, rows = 3) => (
    <div>
      <Label htmlFor={`ei-${k}`} className="text-sm">{label}</Label>
      <Textarea id={`ei-${k}`} rows={rows} value={form[k] || ''} onChange={(e) => set(k, e.target.value)} />
    </div>
  );

  const submit = async (e) => {
    e.preventDefault();
    const problem = interviewProblem(form);
    if (problem) { toast.error(problem); return; }
    setSaving(true);
    try {
      const res = await base44.functions.invoke('ex_submit_interview', { exit_id: exitRecord.id, interview: form });
      if (res?.data?.success) { toast.success('Exit interview submitted. Thank you.'); onComplete?.(); }
      else toast.error(res?.data?.error || 'Could not submit the interview');
    } catch (err) { toast.error(err.message || 'Could not submit the interview'); }
    setSaving(false);
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <h2 className="font-bold text-lg">Exit Interview Form</h2>
        <p className="text-sm text-muted-foreground">{[user?.full_name, employee?.employee_code, employee?.department, employee?.designation].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="grid sm:grid-cols-3 gap-3">
        {[['designation_on_joining', 'Designation on joining'], ['personal_contact', 'Personal contact no.'], ['personal_email', 'Personal mail ID']].map(([k, label]) => (
          <div key={k}><Label htmlFor={`ei-${k}`} className="text-xs">{label}</Label><Input id={`ei-${k}`} value={form[k] || ''} onChange={(e) => set(k, e.target.value)} /></div>
        ))}
      </div>
      <Ratings title="Job responsibilities / role" name="Role statement" statements={ROLE_STATEMENTS} value={form.role_ratings} onRate={rate('role_ratings')} />
      <Ratings title="Reporting manager / supervisor" name="Manager statement" statements={MANAGER_STATEMENTS} value={form.manager_ratings} onRate={rate('manager_ratings')} />
      {text('strengths', TEXTS.strengths)}
      {text('improvements', TEXTS.improvements)}
      <section className="space-y-3">
        <h3 className="font-semibold text-sm uppercase tracking-wide">On leaving</h3>
        {text('treated_well', TEXTS.treated_well, 2)}
        <div className="flex gap-2 items-center">
          <span className="text-sm">Would you like to rejoin?</span>
          {[[true, 'Yes'], [false, 'No']].map(([v, label]) => (
            <Button key={label} type="button" size="sm" variant={form.would_rejoin === v ? 'default' : 'outline'} aria-pressed={form.would_rejoin === v} onClick={() => set('would_rejoin', v)}>{label}</Button>
          ))}
        </div>
        {text('rejoin_reason', TEXTS.rejoin_reason, 2)}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold text-sm uppercase tracking-wide">Main reasons for leaving (in order of priority)</h3>
        {Array.from({ length: REASON_SLOTS }, (_, i) => (
          <Input key={i} aria-label={`Reason ${i + 1}`} placeholder={`${i + 1}.${i === 0 ? ' Main reason' : ''}`} value={form.reasons?.[i] || ''}
            onChange={(e) => set('reasons', Array.from({ length: REASON_SLOTS }, (_, k) => (k === i ? e.target.value : form.reasons?.[k] || '')))} />
        ))}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold text-sm uppercase tracking-wide">New job</h3>
        {text('new_job', TEXTS.new_job)}
      </section>
      <div>
        <Label htmlFor="ei-sign" className="text-sm">Signature of the outgoing associate (type your full name)</Label>
        <Input id="ei-sign" value={form.signature_name || ''} onChange={(e) => set('signature_name', e.target.value)} />
      </div>
      <Button type="submit" className="w-full" disabled={saving}>{saving ? 'Submitting…' : 'Submit Exit Interview'}</Button>
    </form>
  );
}
