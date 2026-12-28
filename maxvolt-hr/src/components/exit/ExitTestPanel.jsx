// Admin only: the exit test environment (backend/routes/exitTest.js). Made-up logins to run a whole exit cycle with.
import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

const STEPS = [
  ['Test employee', 'sign in (use a private window) → My Exit → submit the resignation.'],
  ['Test manager', 'sign in → Exit Management → approve it, then clear the working department under My Clearances.'],
  ['Test front desk', 'sign in → My Clearances → take back the test laptop and press Clear.'],
  ['Test IT', 'sign in → My Clearances → tick the access you revoked and press Clear.'],
  ['You (admin) or HR', 'open the case → Clearance → clear the other departments.'],
  ['Test employee', 'My Exit → fill the exit interview and sign the exit declaration.'],
  ['You (admin) or HR', 'generate the No Dues Certificate; prepare, verify, approve and process the full & final settlement.'],
  ['Test employee', 'My Exit → accept the settlement.'],
  ['You (admin) or HR', 'close the case and generate the relieving and experience letters.'],
];

export default function ExitTestPanel() {
  const [state, setState] = useState(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const call = async (name, payload, done) => {
    setBusy(true);
    try {
      const res = await base44.functions.invoke(name, payload || {});
      const d = res?.data || res;
      if (!d.success) throw new Error(d.error || 'Could not do that');
      setState(d);
      if (done) toast.success(done);
    } catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  };
  useEffect(() => { call('exit_test_status'); }, []);

  if (!state) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-4 max-w-2xl">
      <div className="rounded-xl border bg-card p-4 space-y-2 text-sm">
        <h3 className="font-semibold">Exit test environment</h3>
        <p>Emails from a test case go only to these two inboxes. No real HR, management, manager or clearance owner is mailed or notified.</p>
        <p><b>Instead of management:</b> {state.management_mail}<br /><b>Instead of HR and everyone else:</b> {state.hr_mail}</p>
        <p className="text-muted-foreground">While they exist, the four test people and their cases also show in employee lists and reports. Clear them when you finish.</p>
      </div>

      <div className="rounded-xl border bg-card p-4 space-y-3 text-sm">
        {state.ready
          ? <p><b>Test logins:</b> {state.logins.map((l) => `${l.name}: ${l.email}`).join(' · ')}</p>
          : <p>No test logins yet. Choose one password for all four.</p>}
        <div className="flex flex-wrap gap-2">
          <Input type="password" autoComplete="new-password" className="max-w-xs" placeholder="Password, 8+ characters" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Button disabled={busy || password.length < 8} onClick={() => call('exit_test_setup', { password }, 'Test logins are ready').then(() => setPassword(''))}>
            {state.ready ? 'Set new password' : 'Create test logins'}
          </Button>
          {state.logins.length > 0 && (
            <Button variant="outline" disabled={busy} onClick={() => window.confirm('Delete the test logins and everything they produced, including their exit cases?') && call('exit_test_clear', {}, 'Test data cleared')}>
              Clear test data
            </Button>
          )}
        </div>
        {state.cases.length > 0 && <p><b>Test cases:</b> {state.cases.map((c) => `${c.reference_no} (${c.status.replace(/_/g, ' ')})`).join(', ')}</p>}
        <p className="text-muted-foreground">To run another cycle, clear the test data and create the logins again.</p>
      </div>

      <ol className="rounded-xl border bg-card p-4 text-sm list-decimal list-inside space-y-1">
        {STEPS.map(([who, what], i) => <li key={i}><b>{who}:</b> {what}</li>)}
      </ol>
    </div>
  );
}
