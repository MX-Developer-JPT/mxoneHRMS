import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import WorkLocationSelect from '@/components/common/WorkLocationSelect';

const ROLES = [
  ['employee', 'Employee'], ['manager', 'Manager'], ['management', 'Management'], ['hr', 'HR'], ['admin', 'Admin'],
  ['recruiter', 'Recruiter'], ['ld_trainer', 'L&D Trainer'], ['gate_admin', 'Gate Admin'], ['front_desk_admin', 'Front Desk Admin'],
];
const TIERS = ['executive', 'senior_executive', 'territory_manager', 'manager', 'general_manager', 'director'];
const EMPTY = {
  full_name: '', email: '', password: '', role: 'employee',
  employee_code: '', department: '', designation: '', designation_tier: '', reporting_manager_id: '',
  date_of_joining: '', employee_status: 'probation', confirmation_date: '', phone: '', personal_email: '', work_location: '',
};
const SELECT = 'w-full border border-input rounded-md px-3 h-9 text-sm bg-background';
const title = (s) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const randomPassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(10)), (n) => chars[n % chars.length]).join('');
};

const Field = ({ label, required, children }) => (
  <div className="space-y-1">
    <Label className="text-sm">{label}{required && <span className="text-red-500"> *</span>}</Label>
    {children}
  </div>
);

/** HR/admin adds a person straight away: login plus employee record, with no onboarding. */
export default function CreateUserDialog({ open, onClose, onCreated, canMakeAdmin }) {
  const [form, setForm] = useState(EMPTY);
  const [asEmployee, setAsEmployee] = useState(true);
  const [restrict, setRestrict] = useState(false);
  const [places, setPlaces] = useState([]);
  const [lists, setLists] = useState({ departments: [], employees: [], locations: [] });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(EMPTY); setAsEmployee(true); setRestrict(false); setPlaces([]);
    Promise.all([
      base44.entities.Department.list(),
      base44.entities.Employee.list(),
      base44.entities.AppLocation.filter({ is_active: true }),
    ]).then(([departments, employees, locations]) => setLists({
      departments: departments.filter((d) => d.is_active !== false),
      employees: employees.filter((e) => e.user_id && (e.status || 'active') === 'active').sort((a, b) => String(a.display_name || '').localeCompare(String(b.display_name || ''))),
      locations,
    })).catch(() => toast.error('Could not load departments and employees'));
  }, [open]);

  const set = (k) => (e) => { const v = e.target.value; setForm((f) => ({ ...f, [k]: v })); };
  const isGate = ['gate_admin', 'front_desk_admin'].includes(form.role);

  const submit = async (event) => {
    event.preventDefault();
    const { full_name, email, password, role, ...employee } = form;
    setSaving(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('base44_access_token')}` },
        body: JSON.stringify({ full_name, email, password, role, ...(asEmployee ? { employee } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not create the account');
      if (isGate && restrict) {
        try { await base44.functions.invoke('setGateAdminLocations', { user_id: data.id, locations: places }); }
        catch (e) { toast.error(`Account created, but location assignment failed: ${e.message}`); }
      }
      toast.success(`${asEmployee ? 'Employee' : 'Account'} created. Share the password with them; it is not emailed.`);
      onCreated?.(data);
      onClose();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Create User</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">The account is active straight away. No onboarding link is sent and no onboarding approval is needed.</p>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Full name" required={asEmployee}><Input value={form.full_name} onChange={set('full_name')} required={asEmployee} /></Field>
            <Field label="Login email" required><Input type="email" value={form.email} onChange={set('email')} required autoComplete="off" /></Field>
            <Field label="Password" required>
              <div className="flex gap-2">
                <Input value={form.password} onChange={set('password')} required minLength={6} placeholder="Min 6 characters" autoComplete="off" />
                <Button type="button" variant="outline" size="sm" className="h-9" onClick={() => setForm((f) => ({ ...f, password: randomPassword() }))}>Generate</Button>
              </div>
            </Field>
            <Field label="Role" required>
              <select className={SELECT} value={form.role} onChange={set('role')}>
                {ROLES.filter(([r]) => r !== 'admin' || canMakeAdmin).map(([r, l]) => <option key={r} value={r}>{l}</option>)}
              </select>
            </Field>
          </div>

          {isGate && (
            <div className="border rounded-lg p-3 space-y-2">
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                <input type="checkbox" checked={restrict} onChange={(e) => setRestrict(e.target.checked)} />
                Restrict to specific office location(s)
              </label>
              {restrict && (
                <div className="grid grid-cols-2 gap-1.5 max-h-32 overflow-y-auto">
                  {lists.locations.map((loc) => (
                    <label key={loc.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input type="checkbox" checked={places.includes(loc.name)} onChange={(e) => setPlaces((p) => (e.target.checked ? [...p, loc.name] : p.filter((n) => n !== loc.name)))} />
                      {loc.name}
                    </label>
                  ))}
                  {!lists.locations.length && <p className="text-xs text-muted-foreground col-span-2">No locations in Location Master yet.</p>}
                </div>
              )}
            </div>
          )}

          <label className="flex items-start gap-2 text-sm cursor-pointer border-t pt-3">
            <input type="checkbox" className="mt-1" checked={asEmployee} onChange={(e) => setAsEmployee(e.target.checked)} />
            <span><b>Add as an employee</b><span className="block text-xs text-muted-foreground">Untick for a login only, such as a shared gate or front desk account.</span></span>
          </label>

          {asEmployee && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Employee code"><Input value={form.employee_code} onChange={set('employee_code')} /></Field>
              <Field label="Department">
                <select className={SELECT} value={form.department} onChange={set('department')}>
                  <option value="">— None —</option>
                  {lists.departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
                </select>
              </Field>
              <Field label="Designation"><Input value={form.designation} onChange={set('designation')} /></Field>
              <Field label="Designation tier">
                <select className={SELECT} value={form.designation_tier} onChange={set('designation_tier')}>
                  <option value="">— None —</option>
                  {TIERS.map((t) => <option key={t} value={t}>{title(t)}</option>)}
                </select>
              </Field>
              <Field label="Reporting manager">
                <select className={SELECT} value={form.reporting_manager_id} onChange={set('reporting_manager_id')}>
                  <option value="">— None —</option>
                  {lists.employees.map((e) => <option key={e.id} value={e.user_id}>{e.display_name || e.user_id}{e.employee_code ? ` (${e.employee_code})` : ''}</option>)}
                </select>
              </Field>
              <Field label="Date of joining"><Input type="date" value={form.date_of_joining} onChange={set('date_of_joining')} /></Field>
              <Field label="Employment status">
                <select className={SELECT} value={form.employee_status} onChange={set('employee_status')}>
                  <option value="probation">Probation</option>
                  <option value="confirmation">Confirmed</option>
                  <option value="trainee">Trainee</option>
                </select>
              </Field>
              {form.employee_status === 'confirmation' && <Field label="Confirmation date" required><Input type="date" value={form.confirmation_date} onChange={set('confirmation_date')} required /></Field>}
              <Field label="Phone"><Input value={form.phone} onChange={set('phone')} /></Field>
              <Field label="Personal email"><Input type="email" value={form.personal_email} onChange={set('personal_email')} /></Field>
              <Field label="Work location">
                <WorkLocationSelect value={form.work_location} offices={lists.locations.map((l) => l.name)} onChange={(v) => setForm((f) => ({ ...f, work_location: v }))} />
              </Field>
              <p className="text-xs text-muted-foreground sm:col-span-2">Salary structure, bank details and documents are added later from their usual pages.</p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create User'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
