import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { Loader2, UserCheck, RefreshCw } from 'lucide-react';
import { serverDate } from '@/lib/dateUtils';

const call = async (name, args) => { const r = await base44.functions.invoke(name, args); return r?.data || r; };
const label = (a) => `${a.name}${a.code ? ` (${a.code})` : ''}`;
const TONE = { pending: 'border-amber-300 bg-amber-50 text-amber-900', approved: 'border-green-300 bg-green-50 text-green-800', rejected: 'border-red-300 bg-red-50 text-red-800' };

// Approval of one offer letter: choose an employee, who approves or rejects from the email. `current` is the request that
// decides whether the offer may be sent; `onRequest(userId, note)` sends the letter as it stands on the form.
export default function ApprovalSection({ current, canCancel, disabled, busy, onRequest, onCancel, onRefresh }) {
  const [people, setPeople] = useState(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { call('of_approvers', {}).then((d) => setPeople(d.approvers || [])).catch((e) => { toast.error(e.message); setPeople([]); }); }, []);
  const chosen = people?.find((p) => label(p) === text);

  const request = async () => {
    if (!window.confirm(`Email this offer letter to ${chosen.name} (${chosen.email}) for approval?`)) return;
    if (await onRequest(chosen.id, note)) { setText(''); setNote(''); }
  };

  return (
    <div className="space-y-3">
      {current ? (
        <div className={`border rounded-lg p-3 text-xs space-y-1 ${TONE[current.status] || ''}`}>
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold">
              {current.status === 'pending' && `Waiting for approval from ${current.approver_name}`}
              {current.status === 'approved' && `Approved by ${current.approver_name}`}
              {current.status === 'rejected' && `Rejected by ${current.approver_name}`}
            </p>
            <button type="button" onClick={onRefresh} className="flex items-center gap-1 underline"><RefreshCw className="w-3 h-3" />Check again</button>
          </div>
          <p>Asked by {current.requested_by_name} on {serverDate(current.requested_at, true)} · sent to {current.approver_email}{current.decided_at ? ` · answered on ${serverDate(current.decided_at, true)}` : ''}</p>
          {current.remarks && <p>Remarks: {current.remarks}</p>}
          {current.status === 'pending' && <p>The offer can be sent to the candidate once it is approved.</p>}
          {current.status === 'approved' && <p>The approval covers the terms that were sent. If you change them, request approval again.</p>}
          {current.status === 'rejected' && <p>Make the changes and request approval again before sending.</p>}
          {current.status === 'pending' && canCancel && <button type="button" onClick={onCancel} disabled={!!busy} className="underline">Withdraw this request</button>}
        </div>
      ) : (
        <p className="text-xs text-gray-600">Optional. Choose an employee to approve this letter by email. Once approval is requested, the offer cannot be sent until it is approved.</p>
      )}
      <div className="grid md:grid-cols-2 gap-3">
        <div><Label className="text-xs">Approver</Label>
          <Input list="offer-approvers" placeholder={people ? 'Type a name or code' : 'Loading…'} value={text} onChange={(e) => setText(e.target.value)} />
          <datalist id="offer-approvers">{(people || []).filter((p) => p.email).map((p) => <option key={p.id} value={label(p)}>{p.designation}</option>)}</datalist>
          {text && !chosen && <p className="text-xs text-amber-700 mt-0.5">Pick a name from the list.</p>}
          {chosen && <p className="text-xs text-gray-500 mt-0.5">The request goes to {chosen.email}</p>}
        </div>
        <div><Label className="text-xs">Note to the approver (optional)</Label><Input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={request} disabled={disabled || !chosen || !!busy}>
        {busy === 'approval' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <UserCheck className="w-4 h-4 mr-2" />}
        {current ? 'Request approval again' : 'Request approval'}
      </Button>
    </div>
  );
}
