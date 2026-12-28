import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { safeDate } from '@/lib/dateUtils';
import { CheckCircle2, Package, Lock, Loader2 } from 'lucide-react';

const STATUS = {
  cleared: ['Cleared', 'bg-green-100 text-green-800'], not_applicable: ['Not applicable', 'bg-gray-100 text-gray-700'],
  not_cleared: ['Not cleared', 'bg-red-100 text-red-700'], pending: ['Waiting', 'bg-amber-100 text-amber-800'],
};

// One person's clearance, as the people who give it see it: what to check, what to take back, and one button to clear.
// `data` is one case from ex_my_clearances.
export default function ClearanceCase({ data, onChanged }) {
  const [busy, setBusy] = useState('');
  const [remarks, setRemarks] = useState({});
  // assets sit on the Admin card (or the IT card when the viewer has no Admin one)
  const assetKey = (data.departments.find((d) => d.kind === 'admin' && d.can_act) || data.departments.find((d) => d.kind === 'it' && d.can_act))?.key;

  const run = async (key, fn, params, message) => {
    setBusy(key);
    try {
      let r = await base44.functions.invoke(fn, { exit_id: data.exit_id, ...params });
      if (r?.data?.needs_confirm && window.confirm(r.data.error)) r = await base44.functions.invoke(fn, { exit_id: data.exit_id, ...params, early_ok: true });
      if (r?.data?.success) {
        toast.success(message);
        if (r.data.cancelled_letters?.length) toast.success(`Asset letter ${r.data.cancelled_letters.join(', ')} cancelled`);
        await onChanged?.();
      } else if (!r?.data?.needs_confirm) toast.error(r?.data?.error || 'Action failed', { duration: 8000 });
    } catch (e) { toast.error(e.message); }
    setBusy('');
  };

  const setStatus = (d, status, message) => {
    const note = (remarks[d.key] || '').trim();
    if (status === 'action_requested' && !note) return toast.error('Write what is pending, then press the button again');
    return run(d.key, 'updateExitClearance', {
      dept_key: d.key, status, remarks: note || (status === 'cleared' ? '' : d.remarks),
      checklist_items: d.items.map((i) => ({ ...i, checked: status === 'cleared' })),
    }, message);
  };

  return (
    <div className="space-y-3">
      {data.departments.map((d) => {
        const [label, cls] = STATUS[d.status] || STATUS.pending;
        const done = ['cleared', 'not_applicable'].includes(d.status);
        const canEdit = d.can_act && data.open;
        return (
          <div key={d.key} className={`border rounded-lg p-3 space-y-2.5 ${done ? 'bg-green-50 border-green-200' : 'bg-white'}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-sm">{d.label}</p>
                {d.by && done && <p className="text-xs text-gray-500">By {d.by}{d.at ? ` · ${safeDate(d.at, 'dd MMM yyyy')}` : ''}</p>}
                {!d.owner_count && !done && <p className="text-xs text-gray-500">Nobody is set for this: HR clears it</p>}
                {d.remarks && <p className="text-xs text-gray-600">{d.remarks}</p>}
              </div>
              <Badge className={cls}>{label}</Badge>
            </div>

            {d.key === assetKey && (data.assets.length > 0 || data.returned.length > 0 || data.active_letters > 0) && (
              <div className="rounded-md border bg-gray-50 p-2.5 space-y-2">
                <p className="text-xs font-semibold text-gray-700 flex items-center gap-1.5"><Package className="w-3.5 h-3.5" />Company assets with the employee</p>
                {data.assets.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-2">
                    <p className="text-sm flex-1 min-w-[140px]">{a.name} <span className="text-xs text-gray-500">{[a.code, a.serial_no].filter(Boolean).join(' · ')}</span></p>
                    {[['good', 'Returned'], ['damaged', 'Damaged'], ['missing', 'Missing']].map(([c, t]) => (
                      <Button key={c} size="sm" variant={c === 'good' ? 'default' : 'outline'} className="h-8 text-xs" disabled={!!busy}
                        onClick={() => (c === 'missing' && !window.confirm(`Mark ${a.name} as not returned?`)) || run(a.id, 'ex_return_asset', { asset_id: a.id, condition: c }, `${a.name}: ${t.toLowerCase()}`)}>{t}</Button>
                    ))}
                  </div>
                ))}
                {!data.assets.length && <p className="text-xs text-green-700">Nothing is left to take back.</p>}
                {data.returned.map((a, i) => <p key={i} className="text-xs text-gray-500">{a.name}: {a.condition === 'good' ? 'returned' : a.condition}{a.returned_by ? ` · ${a.returned_by}` : ''}</p>)}
                {data.active_letters > 0 && <p className="text-xs text-gray-500">{data.active_letters} asset letter(s) will be cancelled automatically when the assets are back.</p>}
              </div>
            )}

            {d.kind === 'it' && d.can_act && data.access.length > 0 && (
              <div className="rounded-md border bg-gray-50 p-2.5 space-y-1.5">
                <p className="text-xs font-semibold text-gray-700 flex items-center gap-1.5"><Lock className="w-3.5 h-3.5" />Access to revoke on {data.last_working_date ? safeDate(data.last_working_date, 'dd MMM yyyy') : 'the last day'}</p>
                {data.access.map((a) => (
                  <label key={a.key} className="flex items-center gap-2 text-sm py-0.5">
                    <input type="checkbox" className="w-4 h-4" disabled={!!busy} checked={a.status !== 'pending'}
                      onChange={(e) => run(d.key, 'ex_access_update', { key: a.key, status: e.target.checked ? 'revoked' : 'pending' }, e.target.checked ? `${a.label}: revoked` : `${a.label}: re-opened`)} />
                    {a.label}
                  </label>
                ))}
              </div>
            )}

            {d.kind === 'working' && data.kt_pending > 0 && !done && <p className="text-xs text-amber-800">{data.kt_pending} knowledge transfer item(s) must be verified first.</p>}

            {canEdit && !done && (
              <>
                {d.items.length > 0 && <p className="text-xs text-gray-600">Check before clearing: {d.items.map((i) => i.label).join(' · ')}</p>}
                <Input className="h-9 text-sm" placeholder="Remarks (needed only if something is pending)" value={remarks[d.key] || ''} onChange={(e) => setRemarks((p) => ({ ...p, [d.key]: e.target.value }))} />
                <div className="flex flex-wrap items-center gap-2">
                  <Button className="bg-green-600 hover:bg-green-600 hover:brightness-95" disabled={!!busy} onClick={() => setStatus(d, 'cleared', `${d.label}: cleared`)}>
                    {busy === d.key ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-1.5" />}Clear
                  </Button>
                  <Button variant="outline" disabled={!!busy} onClick={() => setStatus(d, 'action_requested', 'The employee has been told what is pending')}>Something is pending</Button>
                  <button type="button" className="text-xs text-gray-500 underline ml-auto" disabled={!!busy} onClick={() => setStatus(d, 'not_applicable', `${d.label}: not applicable`)}>Not applicable</button>
                </div>
              </>
            )}
            {canEdit && done && <button type="button" className="text-xs text-gray-500 underline" disabled={!!busy} onClick={() => setStatus(d, 'pending', `${d.label}: re-opened`)}>Undo</button>}
          </div>
        );
      })}
    </div>
  );
}
