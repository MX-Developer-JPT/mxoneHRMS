import React, { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { Loader2, Search, Ban, Pencil, History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { call, dayText, hoursText, dateText, timeText, StatusBadge } from '@/components/compoff/shared';

// HR / admin view of every comp off claim (Comp Off page → All requests, and Admin Panel → Comp-Off Requests): correct an
// entitlement, cancel a claim (an approved one is taken back out of the balance), read the audit trail, and set the
// period within which worked days may be claimed.
export default function CompOffAdminTab() {
  const [rows, setRows] = useState([]);
  const [windowDays, setWindowDays] = useState('0');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [view, setView] = useState('active');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);     // { claim, mode: 'correct' | 'cancel', days, reason }
  const [audit, setAudit] = useState(null);         // { claim, log }

  const load = async () => {
    setLoading(true);
    try {
      const d = await call('co_all');
      setRows(d.comp_offs || []);
      setWindowDays(String(d.config?.claim_window_days || 0));
    } catch (e) { toast.error('Failed to load comp offs: ' + e.message); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    const { claim, mode, days, reason } = editing;
    setBusy(true);
    try {
      if (mode === 'correct') { await call('co_correct', { comp_off_id: claim.id, days, reason }); toast.success('Entitlement corrected'); }
      else {
        const d = await call('co_cancel', { comp_off_id: claim.id, reason });
        toast.success(d.credit_not_recovered > 0 ? `Cancelled. ${d.credit_not_recovered} day(s) could not be taken back because they were already used.` : 'Cancelled — the date can be claimed again.');
      }
      setEditing(null);
      await load();
    } catch (e) { toast.error(e.message); }
    setBusy(false);
  };

  const showAudit = async (claim) => {
    setAudit({ claim, log: null });
    try { const d = await call('co_audit', { user_id: claim.user_id }); setAudit({ claim, log: d.log.filter((a) => !a.work_date || a.work_date === claim.work_date) }); }
    catch (e) { toast.error(e.message); setAudit(null); }
  };

  const saveWindow = async () => {
    try { await call('co_config_save', { claim_window_days: Number(windowDays) }); toast.success('Claim period saved'); }
    catch (e) { toast.error(e.message); }
  };

  const shown = rows
    .filter((c) => view === 'all' || (view === 'active' ? ['pending', 'approved'].includes(c.status) : c.status === view))
    .filter((c) => !search || `${c.employee_name} ${c.employee_code} ${c.department} ${c.work_date}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Comp-Off Requests</h2>
        <p className="text-sm text-muted-foreground">Correct or cancel a claim. Changes to an approved claim move the employee&apos;s Compensatory Off balance, and every change is recorded.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
        <label className="text-sm">Days allowed to claim a worked day (0 = no limit)
          <Input type="number" min="0" max="730" className="mt-1 w-32" value={windowDays} onChange={(e) => setWindowDays(e.target.value)} />
        </label>
        <Button size="sm" variant="outline" onClick={saveWindow}>Save claim period</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {[['active', 'Pending & approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled'], ['all', 'All']].map(([k, label]) => (
          <Button key={k} size="sm" variant={view === k ? 'default' : 'outline'} onClick={() => setView(k)}>{label}</Button>
        ))}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search name, code, date" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>
      {loading ? (
        <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
      ) : shown.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No comp-off requests found.</p>
      ) : (
        <div className="border rounded-lg divide-y">
          {shown.slice(0, 300).map((c) => (
            <div key={c.id} className="p-3 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[220px]">
                <p className="font-medium text-sm">{c.employee_name || 'Unknown'} <span className="text-xs text-muted-foreground">· {[c.employee_code, c.department].filter(Boolean).join(' · ')}</span></p>
                <p className="text-xs text-muted-foreground">Worked {dateText(c.work_date)} ({c.holiday_name || c.day_type}) · {dayText(c.days || 1)}{c.reason ? ` · ${c.reason}` : ''}</p>
                {c.attendance && <p className="text-xs text-muted-foreground">In {timeText(c.attendance.check_in)} · Out {timeText(c.attendance.check_out)} · {hoursText(c.attendance.minutes)}</p>}
                {c.decided_at && <p className="text-xs text-muted-foreground">Decided by {c.decided_by_name || '—'} on {dateText(String(c.decided_at).slice(0, 10))}{c.decision_note ? ` · ${c.decision_note}` : ''}</p>}
                {c.status === 'cancelled' && c.cancel_reason && <p className="text-xs text-muted-foreground">Cancelled: {c.cancel_reason}</p>}
              </div>
              <StatusBadge status={c.status} />
              <Button size="sm" variant="ghost" onClick={() => showAudit(c)}><History className="w-4 h-4 mr-1" />Audit</Button>
              {['pending', 'approved'].includes(c.status) && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setEditing({ claim: c, mode: 'correct', days: Number(c.days) === 0.5 ? 1 : 0.5, reason: '' })}><Pencil className="w-4 h-4 mr-1" />Correct</Button>
                  <Button size="sm" variant="outline" className="text-red-600 border-red-200 hover:bg-red-50" onClick={() => setEditing({ claim: c, mode: 'cancel', reason: '' })}><Ban className="w-4 h-4 mr-1" />Cancel</Button>
                </>
              )}
            </div>
          ))}
          {shown.length > 300 && <p className="p-3 text-xs text-muted-foreground">Showing the latest 300. Search to narrow the list.</p>}
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{editing?.mode === 'correct' ? 'Correct entitlement' : 'Cancel comp off'}</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-3 text-sm">
              <p>{editing.claim.employee_name} · {dateText(editing.claim.work_date)} · currently {dayText(editing.claim.days || 1)}</p>
              {editing.mode === 'correct' && <p>New entitlement: <strong>{dayText(editing.days)}</strong></p>}
              {editing.mode === 'cancel' && editing.claim.status === 'approved' && <p className="text-muted-foreground">The credited days that are still unused are taken back from the balance.</p>}
              <Textarea rows={3} value={editing.reason} onChange={(e) => setEditing({ ...editing, reason: e.target.value })} placeholder={editing.mode === 'correct' ? 'Reason (required)' : 'Reason'} />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditing(null)}>Close</Button>
                <Button size="sm" disabled={busy || (editing.mode === 'correct' && !editing.reason.trim())} onClick={save}>{busy && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}Save</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!audit} onOpenChange={(o) => !o && setAudit(null)}>
        <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Audit trail · {audit && dateText(audit.claim.work_date)}</DialogTitle></DialogHeader>
          {!audit?.log ? <Loader2 className="w-5 h-5 animate-spin mx-auto" /> : audit.log.length === 0 ? <p className="text-sm text-muted-foreground">No recorded events (older claims were made before the audit trail started).</p> : (
            <ul className="divide-y text-sm">
              {audit.log.map((a) => (
                <li key={a.id} className="py-2">
                  <p className="font-medium capitalize">{a.action.replace(/_/g, ' ')}</p>
                  <p className="text-xs text-muted-foreground">{new Date(a.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} · {a.by_name || (a.by ? '—' : 'System')}</p>
                  {a.detail && <p className="text-xs">{a.detail}</p>}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
