import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Download } from 'lucide-react';
import downloadPdf from '@/lib/downloadPdf';
import { ROLE_STATEMENTS, MANAGER_STATEMENTS, TEXTS } from '@/lib/exitInterview';

const average = (list) => { const n = (list || []).filter(Boolean); return n.length ? (n.reduce((a, b) => a + b, 0) / n.length).toFixed(1) : '—'; };

// A submitted company exit interview, with its PDF.
export default function ExitInterviewView({ exit }) {
  const iv = exit.exit_interview || {};
  const [busy, setBusy] = useState(false);
  const pdf = async () => {
    setBusy(true);
    try {
      const res = await base44.functions.invoke('ex_interview_pdf', { exit_id: exit.id });
      if (res?.data?.success) downloadPdf(res.data.base64, res.data.filename); else toast.error(res?.data?.error || 'Could not create the PDF');
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };
  const block = (title, value) => value ? <div className="bg-muted/50 rounded-lg p-3"><p className="text-xs font-semibold text-muted-foreground mb-1">{title}</p><p className="text-sm whitespace-pre-line">{value}</p></div> : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span>Job and role: <strong>{average(iv.role_ratings)}/5</strong></span>
        <span>Reporting manager: <strong>{average(iv.manager_ratings)}/5</strong></span>
        <span>Would rejoin: <strong>{iv.would_rejoin === true ? 'Yes' : iv.would_rejoin === false ? 'No' : '—'}</strong></span>
        <Button size="sm" variant="outline" className="ml-auto" onClick={pdf} disabled={busy}><Download className="w-4 h-4 mr-1" />Exit interview form (PDF)</Button>
      </div>
      {block('Reasons for leaving', (iv.reasons || []).map((r, i) => `${i + 1}. ${r}`).join('\n'))}
      {block(TEXTS.strengths, iv.strengths)}
      {block(TEXTS.improvements, iv.improvements)}
      {block(TEXTS.treated_well, iv.treated_well)}
      {block(TEXTS.rejoin_reason, iv.rejoin_reason)}
      {block(TEXTS.new_job, iv.new_job)}
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">All 24 ratings</summary>
        {[['Job responsibilities / role', ROLE_STATEMENTS, iv.role_ratings], ['Reporting manager', MANAGER_STATEMENTS, iv.manager_ratings]].map(([title, list, given]) => (
          <div key={title} className="mt-2">
            <p className="font-semibold">{title}</p>
            {list.map((s, i) => <div key={s} className="flex gap-3 border-b py-1"><span className="flex-1">{i + 1}. {s}</span><strong>{given?.[i] || '—'}</strong></div>)}
          </div>
        ))}
      </details>
    </div>
  );
}
