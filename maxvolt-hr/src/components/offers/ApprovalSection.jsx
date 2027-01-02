import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { Loader2, UserCheck, RefreshCw, X } from 'lucide-react';
import { serverDate } from '@/lib/dateUtils';

const call = async (name, args) => { const r = await base44.functions.invoke(name, args); return r?.data || r; };
const label = (a) => `${a.name}${a.code ? ` (${a.code})` : ''}`;
const TONE = { pending: 'border-amber-300 bg-amber-50 text-amber-900', approved: 'border-green-300 bg-green-50 text-green-800', rejected: 'border-red-300 bg-red-50 text-red-800' };

// Approval of one offer letter: choose an employee, who approves or rejects from the email. `current` is the request that
// decides whether the offer may be sent; `onRequest(userId, note)` sends the letter as it stands on the form.
export default function ApprovalSection({ current, canCancel, disabled, reason, fixes, busy, onRequest, onCancel, onRefresh }) {
  const [people, setPeople] = useState(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { call('of_approvers', {}).then((d) => setPeople(d.approvers || [])).catch((e) => { toast.error(e.message); setPeople([]); }); }, []);
  const [cc, setCc] = useState([]);
  const [ccText, setCcText] = useState('');
  const chosen = people?.find((p) => label(p) === text);
  const copied = cc.filter((p) => p.id !== chosen?.id);
  const pickCc = (v) => {
    const p = people?.find((x) => label(x) === v);
    if (!p) { setCcText(v); return; }
    if (copied.length >= 10) toast.error('At most 10 employees in CC');
    else if (!cc.some((x) => x.id === p.id)) setCc([...cc, p]);
    setCcText('');
  };

  const request = async () => {
    if (!window.confirm(`Email this offer letter to ${chosen.name} (${chosen.email}) for approval?${copied.length ? `\n\nIn CC: ${copied.map((p) => p.name).join(', ')}` : ''}`)) return;
    if (await onRequest(chosen.id, note, copied.map((p) => p.id))) { setText(''); setNote(''); setCc([]); setCcText(''); }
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
          {current.cc?.length > 0 && <p>In CC: {current.cc.map((x) => x.name).join(', ')}</p>}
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
      <div className="space-y-1.5">
        <Label className="text-xs">Employees in CC (optional)</Label>
        {copied.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {copied.map((p) => (
              <span key={p.id} className="flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs">{label(p)}
                <button type="button" aria-label={`Remove ${p.name} from approval CC`} onClick={() => setCc(cc.filter((x) => x.id !== p.id))}><X className="w-3 h-3 text-gray-500" /></button></span>
            ))}
          </div>
        )}
        <Input aria-label="Add employee to approval CC" list="offer-approval-cc" placeholder={people ? 'Type a name or code, and pick from the list' : 'Loading…'} value={ccText} onChange={(e) => pickCc(e.target.value)} />
        <datalist id="offer-approval-cc">{(people || []).filter((p) => p.email && p.id !== chosen?.id && !cc.some((x) => x.id === p.id)).map((p) => <option key={p.id} value={label(p)}>{p.designation}</option>)}</datalist>
        <p className="text-xs text-gray-500">They receive the letter and salary details, and the decision. Only the approver gets the Approve and Reject buttons.</p>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={request} disabled={disabled || !chosen || !!busy}>
        {busy === 'approval' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <UserCheck className="w-4 h-4 mr-2" />}
        {current ? 'Request approval again' : 'Request approval'}
      </Button>
      {/* a greyed-out button always says what it is waiting for */}
      {(reason || !chosen) && <p role="status" className="text-xs font-medium text-amber-700">{reason ? `“Request approval” is off: ${reason}` : 'Pick the approver above to turn on “Request approval”.'}</p>}
      {reason && fixes}
    </div>
  );
}
