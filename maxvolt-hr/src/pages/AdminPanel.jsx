import React, { useState, useEffect, useCallback, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Database, Users, RefreshCw, Trash2, Edit, Plus, Search,
  ChevronLeft, ChevronRight, Eye, Key, AlertTriangle, X, Check,
  BarChart3, Table2, UserCog, Shield, Mail, Send, CheckCircle2, XCircle, Loader2,
  Bot, Sparkles, ExternalLink, Zap, Fingerprint, Copy, RotateCcw, Globe, Code2,
  ScrollText, Clock, Download, Settings2, ChevronsUpDown, CalendarClock, Activity, Bell, Compass, PlayCircle
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { toast } from 'sonner';
import AdoptionDashboardTab from '@/components/admin/AdoptionDashboardTab';
import NotificationHealthTab from '@/components/admin/NotificationHealthTab';
import ExitClearanceConfigTab from '@/components/admin/ExitClearanceConfigTab';
import ProbationConfirmationTab from '@/components/admin/ProbationConfirmationTab';
import AttendanceTransferTab from '@/components/admin/AttendanceTransferTab';
import CompOffAdminTab from '@/components/admin/CompOffAdminTab';
import KioskManagementTab from '@/components/admin/KioskManagementTab';
import HrEmailTab from '@/components/admin/HrEmailTab';
import LeaveCancelTab from '@/components/admin/LeaveCancelTab';
import RegularisationDeleteTab from '@/components/admin/RegularisationDeleteTab';
import LeftGatePassMailTab from '@/components/admin/LeftGatePassMailTab';
import BulkMarkPresentTab from '@/components/admin/BulkMarkPresentTab';

const TOKEN_KEY = 'base44_access_token';
const API = (path) => `/api/admin${path}`;

async function adminFetch(path, opts = {}) {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(API(path), { ...opts, headers });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.error || res.statusText);
  }
  return res.status === 204 ? null : res.json();
}

// ── JSON editor modal ──────────────────────────────────────
function JsonEditorModal({ title, data, onSave, onClose, isNew = false, readOnly = false }) {
  const [text, setText] = useState(JSON.stringify(data || {}, null, 2));
  const [error, setError] = useState('');

  const handleSave = () => {
    try {
      const parsed = JSON.parse(text);
      onSave(parsed);
    } catch {
      setError('Invalid JSON — fix syntax errors before saving.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-background rounded-xl shadow-2xl w-full max-w-2xl mx-4 flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between p-4 border-b">
          <h3 className="font-semibold text-base">{title}</h3>
          <button onClick={onClose}><X className="w-5 h-5 text-muted-foreground" /></button>
        </div>
        <div className="flex-1 overflow-auto p-4">
          {error && <p className="text-destructive text-xs mb-2">{error}</p>}
          <textarea
            className="w-full h-96 font-mono text-xs bg-muted/40 border rounded-lg p-3 resize-none focus:outline-none focus:ring-2 focus:ring-primary"
            value={text}
            onChange={e => { setText(e.target.value); setError(''); }}
            spellCheck={false}
          />
        </div>
        <div className="flex justify-end gap-2 p-4 border-t">
          <Button variant="outline" size="sm" onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</Button>
          {!readOnly && (
            <Button size="sm" onClick={handleSave}>
              <Check className="w-4 h-4 mr-1" /> {isNew ? 'Create' : 'Save'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Confirm dialog ─────────────────────────────────────────
function ConfirmDialog({ message, onConfirm, onCancel }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-background rounded-xl shadow-2xl p-6 max-w-sm mx-4 text-center">
        <AlertTriangle className="w-10 h-10 text-destructive mx-auto mb-3" />
        <p className="text-sm mb-6">{message}</p>
        <div className="flex gap-3 justify-center">
          <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          <Button variant="destructive" size="sm" onClick={onConfirm}>Delete</Button>
        </div>
      </div>
    </div>
  );
}

// ── Stats cards ────────────────────────────────────────────
function StatsBar({ stats }) {
  if (!stats) return null;
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
      {[
        { label: 'Total Users',    value: stats.users,    icon: Users,    color: 'text-primary' },
        { label: 'Total Records',  value: stats.entities, icon: Database, color: 'text-primary' },
        { label: 'Entity Types',   value: stats.by_type?.length || 0, icon: Table2, color: 'text-purple-600' },
      ].map(({ label, value, icon: Icon, color }) => (
        <div key={label} className="bg-card border rounded-xl p-4 flex items-center gap-3">
          <Icon className={`w-8 h-8 ${color}`} />
          <div>
            <p className="text-2xl font-bold">{value}</p>
            <p className="text-xs text-muted-foreground">{label}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── CSV export helper ──────────────────────────────────────
function exportUsersCSV(users) {
  const header = ['Name', 'Email', 'Role', 'Joined'];
  const rows = users.map(u => [
    (u.full_name || '').replace(/,/g, ' '),
    u.email || '',
    u.role || '',
    u.created_at ? new Date(u.created_at).toLocaleDateString('en-IN') : '',
  ]);
  const csv = '﻿' + [header, ...rows].map(r => r.map(c => `"${c}"`).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `users_${new Date().toISOString().slice(0,10)}.csv`; a.click();
  URL.revokeObjectURL(a.href);
}

// ── User management tab ────────────────────────────────────
const ROLES = [
  { value: 'admin',              label: 'Admin',              color: 'bg-red-100 text-red-800' },
  { value: 'hr',                 label: 'HR',                 color: 'bg-purple-100 text-purple-800' },
  { value: 'manager',            label: 'Manager',            color: 'bg-orange-100 text-orange-800' },
  { value: 'employee',           label: 'Employee',           color: 'bg-blue-100 text-blue-800' },
  { value: 'management',         label: 'Management',         color: 'bg-teal-100 text-teal-800' },
  { value: 'recruiter',          label: 'Recruiter',          color: 'bg-pink-100 text-pink-800' },
  { value: 'ld_trainer',         label: 'L&D Trainer',        color: 'bg-indigo-100 text-indigo-800' },
  { value: 'gate_admin',         label: 'Gate Admin',         color: 'bg-green-100 text-green-800' },
  { value: 'front_desk_admin',   label: 'Front Desk Admin',   color: 'bg-amber-100 text-amber-800' },
  { value: 'onboarding_pending', label: 'Onboarding Pending', color: 'bg-gray-100 text-gray-700' },
];
const roleColor = (role) => ROLES.find(r => r.value === role)?.color || 'bg-gray-100 text-gray-700';

function UserFormModal({ title, initial, onSave, onClose, isNew, canEditEmail, appLocations = [] }) {
  const [form, setForm] = useState({
    full_name: initial?.full_name || '',
    email: initial?.email || '',
    role: initial?.role || 'employee',
    password: '',
  });
  // Gate Admin location scoping — same GateAdminLocation entity/toggle
  // pattern as UserRoleManagement.jsx's edit dialog (see setGateAdminLocations
  // in functions.js). Off (default) leaves a gate admin unrestricted —
  // every location, same as before this feature existed.
  const [restrictLocations, setRestrictLocations] = useState(false);
  const [gateAdminLocations, setGateAdminLocationsState] = useState([]);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  // Changing an existing account's login email is admin-only — creating a
  // brand-new account still needs it (that's a different action, not a
  // change), so this only locks the field in edit mode for non-admins.
  const emailLocked = !isNew && !canEditEmail;

  useEffect(() => {
    if (!isNew && ['gate_admin', 'front_desk_admin'].includes(initial?.role)) {
      base44.functions.invoke('getGateAdminLocations', { user_id: initial.id })
        .then(res => {
          const d = res.data || res;
          setRestrictLocations(Array.isArray(d.locations));
          setGateAdminLocationsState(d.locations || []);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = () => {
    if (!form.email) return toast.error('Email is required');
    if (isNew && form.password.length < 6) return toast.error('Password must be at least 6 characters');
    const payload = { full_name: form.full_name, email: form.email, role: form.role };
    if (isNew) payload.password = form.password;
    // Carried alongside the user payload but pulled out by the caller
    // (handleCreate/handleSaveEdit) before hitting the plain /admin/users
    // route — location assignment is a separate call (setGateAdminLocations).
    if (['gate_admin', 'front_desk_admin'].includes(form.role)) {
      payload._gateAdminLocations = restrictLocations ? gateAdminLocations : null;
    }
    onSave(payload);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-background rounded-xl shadow-2xl p-6 max-w-md w-full mx-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-lg">{title}</h3>
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClose}><X className="w-4 h-4" /></Button>
        </div>

        <div className="space-y-3">
          <div>
            <Label className="text-sm font-medium">Full Name</Label>
            <Input className="mt-1" placeholder="e.g. Jai Pratap Tyagi" value={form.full_name} onChange={e => set('full_name', e.target.value)} />
          </div>
          <div>
            <Label className="text-sm font-medium">Email <span className="text-red-500">*</span></Label>
            <Input className="mt-1" type="email" placeholder="user@company.com" value={form.email} onChange={e => set('email', e.target.value)} disabled={emailLocked} />
            {emailLocked && <p className="text-xs text-muted-foreground mt-1">Only admins can change a user's login email.</p>}
          </div>
          <div>
            <Label className="text-sm font-medium">Role <span className="text-red-500">*</span></Label>
            <select
              className="mt-1 w-full border rounded-md px-3 py-2 text-sm bg-background focus:ring-2 ring-primary outline-none"
              value={form.role}
              onChange={e => set('role', e.target.value)}
            >
              {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          {['gate_admin', 'front_desk_admin'].includes(form.role) && (
            <div className="space-y-2 border rounded-lg p-3 bg-green-50/50">
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                <input type="checkbox" checked={restrictLocations} onChange={e => setRestrictLocations(e.target.checked)} />
                Restrict to specific office location(s)
              </label>
              <p className="text-xs text-muted-foreground">
                Unchecked = this Gate Admin can manage visitors and gate passes at every location (default).
                Checked = restricted to only the location(s) selected below, from the Location Master.
              </p>
              {restrictLocations && (
                <div className="grid grid-cols-2 gap-1.5 pt-1 max-h-40 overflow-y-auto">
                  {appLocations.map(loc => (
                    <label key={loc.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={gateAdminLocations.includes(loc.name)}
                        onChange={e => setGateAdminLocationsState(prev => e.target.checked ? [...prev, loc.name] : prev.filter(n => n !== loc.name))}
                      />
                      {loc.name}
                    </label>
                  ))}
                  {appLocations.length === 0 && <p className="text-xs text-muted-foreground col-span-2">No locations configured in Location Master yet.</p>}
                </div>
              )}
            </div>
          )}
          {isNew && (
            <div>
              <Label className="text-sm font-medium">Password <span className="text-red-500">*</span></Label>
              <Input className="mt-1" type="password" placeholder="Min 6 characters" value={form.password} onChange={e => set('password', e.target.value)} />
            </div>
          )}
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={handleSubmit}>{isNew ? 'Create User' : 'Save Changes'}</Button>
        </div>
      </div>
    </div>
  );
}

function UsersTab() {
  const { user: currentUser } = useAuth();
  const isAdmin = currentUser?.role === 'admin';
  const [users, setUsers]     = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch]   = useState('');
  const [selected, setSelected] = useState(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [editUser, setEditUser]     = useState(null);
  const [newUserForm, setNewUserForm] = useState(false);
  const [pwdModal, setPwdModal]       = useState(null);
  const [confirm, setConfirm]         = useState(null);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [appLocations, setAppLocations] = useState([]);

  const load = useCallback(async () => {
    setLoading(true); setSelected(new Set());
    try { setUsers(await adminFetch('/users')); }
    catch(e) { toast.error(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);
  // Location Master, reused as-is for Gate Admin location assignment below
  // — never a separate hardcoded list.
  useEffect(() => { base44.entities.AppLocation.filter({ is_active: true }).then(setAppLocations).catch(() => {}); }, []);

  const filtered = users.filter(u =>
    search ? (u.email + u.full_name + u.role).toLowerCase().includes(search.toLowerCase()) : true
  );

  const allSelected = filtered.length > 0 && filtered.every(u => selected.has(u.id));
  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(filtered.map(u => u.id)));
  };
  const toggleOne = (id) => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  // Pulls the Gate Admin location-assignment field (see UserFormModal) out
  // of the payload before it hits the plain /admin/users route (which
  // knows nothing about it) and applies it as its own call.
  const applyGateAdminLocations = async (userId, data) => {
    if (!('_gateAdminLocations' in data)) return;
    try {
      await base44.functions.invoke('setGateAdminLocations', { user_id: userId, locations: data._gateAdminLocations });
    } catch (e) { toast.error(`User saved, but location assignment failed: ${e.message}`); }
  };

  const handleSaveEdit = async (data) => {
    const { _gateAdminLocations, ...userPayload } = data;
    try {
      await adminFetch(`/users/${editUser.id}`, { method: 'PATCH', body: JSON.stringify(userPayload) });
      await applyGateAdminLocations(editUser.id, data);
      toast.success('User updated'); setEditUser(null); load();
    } catch(e) { toast.error(e.message); }
  };

  const handleCreate = async (data) => {
    const { _gateAdminLocations, ...userPayload } = data;
    try {
      const created = await adminFetch('/users', { method: 'POST', body: JSON.stringify(userPayload) });
      await applyGateAdminLocations(created.id, data);
      toast.success('User created'); setNewUserForm(false); load();
    } catch(e) { toast.error(e.message); }
  };

  const handleDelete = async (id) => {
    try {
      await adminFetch(`/users/${id}`, { method: 'DELETE' });
      toast.success('User deleted'); setConfirm(null); load();
    } catch(e) { toast.error(e.message); }
  };

  const handleBulkDelete = async () => {
    setBulkDeleting(true); setBulkConfirm(false);
    try {
      const res = await adminFetch('/users/bulk-delete', { method: 'POST', body: JSON.stringify({ ids: [...selected] }) });
      toast.success(`Deleted ${res.deleted} user(s) and ${res.entities_deleted} related records`);
      load();
    } catch(e) { toast.error(e.message); }
    finally { setBulkDeleting(false); }
  };

  const handlePasswordReset = async ({ id, password }) => {
    try {
      await adminFetch(`/users/${id}/password`, { method: 'PATCH', body: JSON.stringify({ password }) });
      toast.success('Password updated'); setPwdModal(null);
    } catch(e) { toast.error(e.message); }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9 h-9" placeholder="Search users…" value={search} onChange={e=>setSearch(e.target.value)} />
        </div>
        <div className="flex gap-2 flex-wrap">
          {selected.size > 0 && (
            <Button size="sm" variant="destructive" onClick={() => setBulkConfirm(true)} disabled={bulkDeleting}>
              <Trash2 className="w-4 h-4 mr-1" />
              {bulkDeleting ? 'Deleting…' : `Delete Selected (${selected.size})`}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => exportUsersCSV(users)}>
            <Download className="w-4 h-4 mr-1" /> Export CSV
          </Button>
          <Button size="sm" onClick={() => setNewUserForm(true)}>
            <Plus className="w-4 h-4 mr-1" /> Add User
          </Button>
        </div>
      </div>

      {loading ? <p className="text-sm text-muted-foreground p-4">Loading…</p> : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="w-10 px-3 py-2.5">
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} className="rounded border-gray-300" />
                </th>
                {['Name','Email','Role','Joined','Actions'].map(h=><th key={h} className="text-left px-4 py-2.5 font-medium text-muted-foreground">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.map(u => (
                <tr key={u.id} className={`hover:bg-muted/30 ${selected.has(u.id) ? 'bg-blue-50/60' : ''}`}>
                  <td className="w-10 px-3 py-2.5">
                    <input type="checkbox" checked={selected.has(u.id)} onChange={() => toggleOne(u.id)} className="rounded border-gray-300" />
                  </td>
                  <td className="px-4 py-2.5 font-medium">{u.full_name || '—'}</td>
                  <td className="px-4 py-2.5 text-muted-foreground text-xs">{u.email}</td>
                  <td className="px-4 py-2.5">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${roleColor(u.role)}`}>{u.role}</span>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground text-xs">{u.created_at ? new Date(u.created_at).toLocaleDateString('en-IN') : '—'}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex gap-1">
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setEditUser(u)} title="Edit user"><Edit className="w-3.5 h-3.5" /></Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setPwdModal(u)} title="Reset password"><Key className="w-3.5 h-3.5" /></Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive hover:text-destructive" onClick={() => setConfirm(u)} title="Delete user"><Trash2 className="w-3.5 h-3.5" /></Button>
                    </div>
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr><td colSpan={6} className="text-center py-8 text-muted-foreground text-sm">No users found</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {selected.size > 0 && (
        <p className="text-xs text-muted-foreground mt-2">{selected.size} user(s) selected</p>
      )}

      {editUser && <UserFormModal title={`Edit User — ${editUser.email}`} initial={editUser} onSave={handleSaveEdit} onClose={() => setEditUser(null)} canEditEmail={isAdmin} appLocations={appLocations} />}
      {newUserForm && <UserFormModal title="Create New User" isNew onSave={handleCreate} onClose={() => setNewUserForm(false)} appLocations={appLocations} />}
      {pwdModal && <PasswordModal user={pwdModal} onSave={handlePasswordReset} onClose={() => setPwdModal(null)} />}
      {confirm && <ConfirmDialog message={`Delete user "${confirm.email}"? This cannot be undone.`} onConfirm={() => handleDelete(confirm.id)} onCancel={() => setConfirm(null)} />}
      {bulkConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-background rounded-xl shadow-2xl p-6 max-w-sm mx-4 text-center space-y-4">
            <AlertTriangle className="w-10 h-10 text-destructive mx-auto" />
            <p className="text-sm font-medium">Delete <strong>{selected.size}</strong> selected users?</p>
            <p className="text-xs text-muted-foreground">All employee records, attendance, payroll, and linked data will be permanently removed. This cannot be undone.</p>
            <div className="flex gap-3 justify-center">
              <Button variant="outline" size="sm" onClick={() => setBulkConfirm(false)}>Cancel</Button>
              <Button variant="destructive" size="sm" onClick={handleBulkDelete}>Delete All</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PasswordModal({ user, onSave, onClose }) {
  const [pwd, setPwd] = useState('');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-background rounded-xl shadow-2xl p-6 max-w-sm w-full mx-4">
        <h3 className="font-semibold mb-1">Reset Password</h3>
        <p className="text-sm text-muted-foreground mb-4">{user.email}</p>
        <Input type="password" placeholder="New password (min 6 chars)" value={pwd} onChange={e=>setPwd(e.target.value)} className="mb-4" />
        <div className="flex gap-2 justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={pwd.length<6} onClick={() => onSave({ id:user.id, password:pwd })}>Save</Button>
        </div>
      </div>
    </div>
  );
}

// ── Entity browser tab ─────────────────────────────────────
function EntitiesTab({ typeCounts }) {
  const [selectedType, setSelectedType]   = useState('');
  const [records, setRecords]             = useState([]);
  const [total, setTotal]                 = useState(0);
  const [page, setPage]                   = useState(1);
  const [pages, setPages]                 = useState(1);
  const [loading, setLoading]             = useState(false);
  const [search, setSearch]               = useState('');
  const [editRecord, setEditRecord]       = useState(null);
  const [newRecord, setNewRecord]         = useState(null);
  const [viewRecord, setViewRecord]       = useState(null);
  const [confirm, setConfirm]             = useState(null);
  const [selected, setSelected]           = useState(new Set());
  const [deleteAllTarget, setDeleteAllTarget] = useState(null);
  const searchDebounce = useRef(null);

  const loadRecords = useCallback(async (type = selectedType, pg = page, q = search) => {
    if (!type) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: pg, limit: 50, ...(q ? { search: q } : {}) });
      const data   = await adminFetch(`/entities/${type}?${params}`);
      setRecords(data.data);
      setTotal(data.total);
      setPages(data.pages);
      setSelected(new Set());
    } catch(e) { toast.error(e.message); }
    finally { setLoading(false); }
  }, [selectedType, page, search]);

  const selectType = (type) => {
    setSelectedType(type); setPage(1); setSearch('');
    loadRecords(type, 1, '');
  };

  const handleSearchChange = (val) => {
    setSearch(val);
    setPage(1);
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    searchDebounce.current = setTimeout(() => {
      loadRecords(selectedType, 1, val);
    }, 300);
  };

  // Client-side filter on top of server results for instant feedback
  const clientFiltered = search.trim()
    ? records.filter(r => Object.values(r).some(v => String(v ?? '').toLowerCase().includes(search.toLowerCase())))
    : records;

  const handleSaveEdit = async (data) => {
    try {
      await adminFetch(`/entities/${selectedType}/${editRecord.id}`, { method: 'PUT', body: JSON.stringify(data) });
      toast.success('Record updated'); setEditRecord(null); loadRecords();
    } catch(e) { toast.error(e.message); }
  };

  const handleCreate = async (data) => {
    try {
      await adminFetch(`/entities/${selectedType}`, { method: 'POST', body: JSON.stringify(data) });
      toast.success('Record created'); setNewRecord(null); loadRecords();
    } catch(e) { toast.error(e.message); }
  };

  const handleDelete = async (id) => {
    try {
      await adminFetch(`/entities/${selectedType}/${id}`, { method: 'DELETE' });
      toast.success('Record deleted'); setConfirm(null); loadRecords();
    } catch(e) { toast.error(e.message); }
  };

  const handleBulkDelete = async () => {
    if (!selected.size) return;
    try {
      await adminFetch(`/entities/${selectedType}/bulk-delete`, { method: 'POST', body: JSON.stringify({ ids: [...selected] }) });
      toast.success(`Deleted ${selected.size} records`); setSelected(new Set()); loadRecords();
    } catch(e) { toast.error(e.message); }
  };

  const toggleSelect = (id) => setSelected(prev => {
    const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n;
  });

  const handleDeleteAll = async () => {
    if (!deleteAllTarget) return;
    try {
      const r = await adminFetch(`/entities/${deleteAllTarget}/all`, { method: 'DELETE' });
      toast.success(`Deleted all ${r.deleted} ${deleteAllTarget} records`);
      setDeleteAllTarget(null);
      if (selectedType === deleteAllTarget) loadRecords();
    } catch(e) { toast.error(e.message); }
  };

  // Derive display columns from first record
  const SKIP = ['_created_at','_updated_at'];
  const getPreviewCols = (recs) => {
    if (!recs.length) return [];
    const keys = Object.keys(recs[0]).filter(k => !SKIP.includes(k) && !k.startsWith('_'));
    return keys.slice(0, 5);
  };
  const cols = getPreviewCols(clientFiltered.length ? clientFiltered : records);

  return (
    <div className="flex gap-4">
      {/* Type list */}
      <div className="w-56 flex-shrink-0 border rounded-xl overflow-hidden">
        <div className="bg-muted/50 px-3 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Entity Types</div>
        <div className="overflow-y-auto max-h-[calc(100vh-300px)]">
          {typeCounts.map(({ type, count }) => (
            <button
              key={type}
              onClick={() => selectType(type)}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm hover:bg-muted/50 transition-colors ${selectedType === type ? 'bg-primary/10 text-primary font-medium' : ''}`}
            >
              <span className="truncate">{type}</span>
              <span className="text-xs text-muted-foreground ml-2 flex-shrink-0">{count}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Records table */}
      <div className="flex-1 min-w-0">
        {!selectedType ? (
          <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
            <Database className="w-10 h-10 mb-3 opacity-30" />
            <p className="text-sm">Select an entity type from the left</p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 mb-3">
              <div className="relative flex-1 max-w-xs">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input className="pl-9 h-9" placeholder="Search records…" value={search}
                  onChange={e => handleSearchChange(e.target.value)} />
              </div>
              <Badge variant="secondary" className="text-xs">{total} records</Badge>
              {selected.size > 0 && (
                <Button size="sm" variant="destructive" onClick={handleBulkDelete}>
                  <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete {selected.size}
                </Button>
              )}
              <Button size="sm" variant="destructive" onClick={() => setDeleteAllTarget(selectedType)}>
                <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete All
              </Button>
              <Button size="sm" onClick={() => setNewRecord({})}>
                <Plus className="w-4 h-4 mr-1" /> New
              </Button>
              <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => loadRecords()}>
                <RefreshCw className="w-4 h-4" />
              </Button>
            </div>

            {loading ? <p className="text-sm text-muted-foreground p-4">Loading…</p> : (
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="w-8 px-3 py-2.5"><input type="checkbox" onChange={e => setSelected(e.target.checked ? new Set(records.map(r=>r.id)) : new Set())} /></th>
                      {cols.map(c => <th key={c} className="text-left px-3 py-2.5 font-medium text-muted-foreground capitalize">{c.replace(/_/g,' ')}</th>)}
                      <th className="px-3 py-2.5 font-medium text-muted-foreground">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {clientFiltered.map(r => (
                      <tr key={r.id} className={`hover:bg-muted/30 ${selected.has(r.id) ? 'bg-primary/5' : ''}`}>
                        <td className="px-3 py-2">
                          <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleSelect(r.id)} />
                        </td>
                        {cols.map(c => (
                          <td key={c} className="px-3 py-2 max-w-[160px] truncate text-muted-foreground">
                            {String(r[c] ?? '—')}
                          </td>
                        ))}
                        <td className="px-3 py-2">
                          <div className="flex gap-1">
                            <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setViewRecord(r)} title="View JSON">
                              <Eye className="w-3 h-3" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setEditRecord(r)} title="Edit">
                              <Edit className="w-3 h-3" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-6 w-6 text-destructive" onClick={() => setConfirm(r)} title="Delete">
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {pages > 1 && (
              <div className="flex items-center justify-between mt-3 text-sm text-muted-foreground">
                <span>Page {page} of {pages}</span>
                <div className="flex gap-1">
                  <Button size="icon" variant="ghost" className="h-8 w-8" disabled={page===1} onClick={() => { const p=page-1; setPage(p); loadRecords(selectedType,p); }}><ChevronLeft className="w-4 h-4" /></Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8" disabled={page>=pages} onClick={() => { const p=page+1; setPage(p); loadRecords(selectedType,p); }}><ChevronRight className="w-4 h-4" /></Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {viewRecord && <JsonEditorModal title={`View — ${selectedType}`} data={viewRecord} onSave={() => {}} onClose={() => setViewRecord(null)} readOnly />}
      {editRecord && <JsonEditorModal title={`Edit — ${selectedType}`} data={editRecord} onSave={handleSaveEdit} onClose={() => setEditRecord(null)} />}
      {newRecord  && <JsonEditorModal title={`New ${selectedType}`} data={newRecord} onSave={handleCreate} onClose={() => setNewRecord(null)} isNew />}
      {confirm && <ConfirmDialog message={`Delete record "${confirm.id}"?`} onConfirm={() => handleDelete(confirm.id)} onCancel={() => setConfirm(null)} />}
      {deleteAllTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-background rounded-xl shadow-2xl p-6 max-w-sm mx-4 text-center">
            <Trash2 className="w-10 h-10 text-destructive mx-auto mb-3" />
            <p className="font-semibold mb-1">Delete ALL {deleteAllTarget} records?</p>
            <p className="text-sm text-muted-foreground mb-6">This will permanently delete every record of this type. This cannot be undone.</p>
            <div className="flex gap-3 justify-center">
              <Button variant="outline" size="sm" onClick={() => setDeleteAllTarget(null)}>Cancel</Button>
              <Button variant="destructive" size="sm" onClick={handleDeleteAll}>Delete All</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Email settings tab ─────────────────────────────────────
function EmailTab() {
  const [from, setFrom]     = useState('');
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [status, setStatus] = useState(null);
  const [celeb, setCeleb] = useState({ emails: '', advance_days: 3, birthdays: true, anniversaries: true });
  const [celebSaving, setCelebSaving] = useState(false);

  useEffect(() => {
    adminFetch('/smtp-settings').then(r => setFrom(r.from || '')).catch(() => {});
    adminFetch('/celebration-settings').then(r => setCeleb({ emails: (r.emails || []).join(', '), advance_days: r.advance_days ?? 3, birthdays: r.birthdays !== false, anniversaries: r.anniversaries !== false })).catch(() => {});
  }, []);

  const saveCeleb = async () => {
    setCelebSaving(true);
    try {
      const emails = celeb.emails.split(/[\s,;]+/).map(e => e.trim()).filter(Boolean);
      await adminFetch('/celebration-settings', { method: 'POST', body: JSON.stringify({ ...celeb, emails }) });
      toast.success('Celebration alert settings saved');
    } catch (e) { toast.error(e.message); }
    finally { setCelebSaving(false); }
  };

  const save = async () => {
    setSaving(true);
    try {
      await adminFetch('/smtp-settings', { method: 'POST', body: JSON.stringify({ from }) });
      toast.success('From address saved');
    } catch (e) { toast.error(e.message); }
    finally { setSaving(false); }
  };

  const checkStatus = async () => {
    setChecking(true); setStatus(null);
    try { setStatus(await adminFetch('/email-status')); }
    catch (e) { setStatus({ ok: false, error: e.message }); }
    finally { setChecking(false); }
  };

  const sendTest = async () => {
    if (!testTo) return toast.error('Enter a recipient email');
    setSending(true);
    try {
      const r = await adminFetch('/test-email', { method: 'POST', body: JSON.stringify({ to: testTo }) });
      toast.success(`Test email sent to ${r.sentTo}`);
      setStatus({ ok: true });
    } catch (e) { toast.error('Send failed: ' + e.message); setStatus({ ok: false, error: e.message }); }
    finally { setSending(false); }
  };

  return (
    <div className="max-w-xl space-y-5">
      <div className="border rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Mail className="w-5 h-5 text-primary" />
          <h3 className="font-semibold">Email Settings</h3>
          <span className="ml-auto text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3" /> Brevo
          </span>
        </div>
        <p className="text-xs text-muted-foreground">Emails are sent via Brevo. Configure the sender address below.</p>

        <div className="space-y-1">
          <Label className="text-xs">From Address</Label>
          <Input
            value={from}
            onChange={e => setFrom(e.target.value)}
            placeholder="Maxvolt One <hr@maxvoltenergy.com>"
            className="h-9 text-sm"
          />
          <p className="text-xs text-muted-foreground">
            Format: <code>Name &lt;email@domain.com&gt;</code>. The sender domain must be verified in Brevo.
          </p>
        </div>

        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
          Save
        </Button>
      </div>

      <div className="border rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Bell className="w-5 h-5 text-primary" />
          <h3 className="font-semibold">Birthday &amp; Work Anniversary Alerts</h3>
        </div>
        <p className="text-xs text-muted-foreground">These addresses get one email a few days before each employee's birthday / work anniversary, and another on the day itself.</p>
        <div className="space-y-1">
          <Label className="text-xs">Recipient emails (comma or space separated)</Label>
          <Input value={celeb.emails} onChange={e => setCeleb(c => ({ ...c, emails: e.target.value }))} placeholder="hr@company.com, ceo@company.com" className="h-9 text-sm" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Send the heads-up email this many days before</Label>
          <Input type="number" min={1} max={30} value={celeb.advance_days} onChange={e => setCeleb(c => ({ ...c, advance_days: e.target.value }))} className="h-9 text-sm w-24" />
        </div>
        <div className="flex gap-5 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={celeb.birthdays} onChange={e => setCeleb(c => ({ ...c, birthdays: e.target.checked }))} /> Birthdays</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={celeb.anniversaries} onChange={e => setCeleb(c => ({ ...c, anniversaries: e.target.checked }))} /> Work anniversaries</label>
        </div>
        <Button size="sm" onClick={saveCeleb} disabled={celebSaving}>
          {celebSaving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
          Save
        </Button>
      </div>

      <div className="border rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Send className="w-4 h-4 text-primary" />
          <h3 className="font-semibold">Test Email</h3>
        </div>

        {status?.ok && (
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <p className="text-sm text-emerald-800 dark:text-emerald-300 font-medium">Email delivered successfully</p>
          </div>
        )}
        {status && !status.ok && (
          <div className="rounded-lg bg-destructive/5 border border-destructive/30 p-3 flex items-start gap-2">
            <XCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
            <p className="text-sm text-muted-foreground">{status.error}</p>
          </div>
        )}

        <div className="flex gap-2 flex-wrap">
          <Button size="sm" variant="outline" onClick={checkStatus} disabled={checking}>
            {checking ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-1" />}
            Check Connection
          </Button>
          <Input placeholder="recipient@email.com" value={testTo} onChange={e => setTestTo(e.target.value)} className="h-9 text-sm w-52" />
          <Button size="sm" onClick={sendTest} disabled={sending || !testTo}>
            {sending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Send className="w-4 h-4 mr-1" />}
            Send Test
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── Send Notification Tab ───────────────────────────────────
// Deliberately narrow: subject + body only, no attachments/links/type
// picker — a quick broadcast tool, not a replacement for Announcements
// (which supports rich content, audience targeting rules, etc.). Sends a
// plain in-app notification (+ push, same as every other notification in
// this app) via sendAdminNotification — never an email.
function NotifyTab() {
  const [target, setTarget] = useState('all');
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [selectedEmp, setSelectedEmp] = useState('');
  const [empOpen, setEmpOpen] = useState(false);
  const [selectedDept, setSelectedDept] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    base44.entities.Employee.filter({ status: 'active' }).then(setEmployees).catch(() => {});
    base44.entities.Department.list().then(setDepartments).catch(() => {});
  }, []);

  const activeEmployeeCount = employees.length;
  const deptEmployeeCount = selectedDept ? employees.filter(e => e.department === selectedDept).length : 0;

  const canSend = subject.trim() && body.trim() &&
    (target === 'all' || (target === 'employee' && selectedEmp) || (target === 'department' && selectedDept));

  const targetSummary = target === 'all'
    ? `all ${activeEmployeeCount} active employee(s)`
    : target === 'employee'
    ? employees.find(e => e.user_id === selectedEmp)?.display_name || 'the selected employee'
    : `everyone in ${selectedDept || 'the selected department'} (${deptEmployeeCount} employee(s))`;

  const doSend = async () => {
    setConfirming(false);
    setSending(true);
    setResult(null);
    try {
      const res = await base44.functions.invoke('sendAdminNotification', {
        target,
        user_id: target === 'employee' ? selectedEmp : undefined,
        department: target === 'department' ? selectedDept : undefined,
        subject: subject.trim(),
        body: body.trim(),
      });
      const d = res.data || res;
      if (d.success) {
        toast.success(`Notification sent to ${d.sent} employee(s)`);
        setResult(d);
        setSubject(''); setBody('');
      } else {
        toast.error(d.error || 'Failed to send notification');
      }
    } catch (e) { toast.error(e.message); }
    finally { setSending(false); }
  };

  return (
    <div className="max-w-xl space-y-5">
      <div className="border rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Bell className="w-5 h-5 text-primary" />
          <h3 className="font-semibold">Send Notification</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          Sends a plain in-app (+ push) notification — subject and body only, no email. For richer broadcasts with attachments or audience rules, use Announcements instead.
        </p>

        <div className="space-y-1">
          <Label className="text-xs">Send To</Label>
          <select
            className="w-full border rounded-md px-3 py-2 text-sm bg-background focus:ring-2 ring-primary outline-none"
            value={target}
            onChange={e => setTarget(e.target.value)}
          >
            <option value="all">All Employees</option>
            <option value="employee">Single Employee</option>
            <option value="department">Specific Department</option>
          </select>
        </div>

        {target === 'employee' && (
          <div className="space-y-1">
            <Label className="text-xs">Employee</Label>
            <Popover open={empOpen} onOpenChange={setEmpOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" className="w-full justify-between font-normal">
                  {employees.find(e => e.user_id === selectedEmp)?.display_name || 'Select employee...'}
                  <ChevronsUpDown className="w-4 h-4 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[350px] p-0">
                <Command>
                  <CommandInput placeholder="Search employee..." />
                  <CommandList>
                    <CommandEmpty>No employee found</CommandEmpty>
                    <CommandGroup>
                      {employees.map(emp => (
                        <CommandItem key={emp.user_id} value={emp.display_name} onSelect={() => { setSelectedEmp(emp.user_id); setEmpOpen(false); }}>
                          {emp.display_name} <span className="text-xs text-muted-foreground ml-1">— {emp.department}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
        )}

        {target === 'department' && (
          <div className="space-y-1">
            <Label className="text-xs">Department</Label>
            <select
              className="w-full border rounded-md px-3 py-2 text-sm bg-background focus:ring-2 ring-primary outline-none"
              value={selectedDept}
              onChange={e => setSelectedDept(e.target.value)}
            >
              <option value="">Select department...</option>
              {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
            </select>
            {selectedDept && <p className="text-xs text-muted-foreground">{deptEmployeeCount} active employee(s) in this department</p>}
          </div>
        )}

        <div className="space-y-1">
          <Label className="text-xs">Subject</Label>
          <Input value={subject} onChange={e => setSubject(e.target.value)} placeholder="Notification subject" className="h-9 text-sm" maxLength={200} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Body</Label>
          <textarea
            className="w-full border rounded-md px-3 py-2 text-sm bg-background focus:ring-2 ring-primary outline-none resize-none"
            rows={4}
            value={body}
            onChange={e => setBody(e.target.value)}
            placeholder="Notification message"
            maxLength={1000}
          />
        </div>

        <Button size="sm" onClick={() => setConfirming(true)} disabled={!canSend || sending}>
          {sending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
          Send Notification
        </Button>

        {result && (
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <p className="text-sm text-emerald-800 dark:text-emerald-300 font-medium">Sent to {result.sent} of {result.total} recipient(s)</p>
          </div>
        )}
      </div>

      {confirming && (
        <ConfirmDialogGeneric
          title="Send Notification"
          message={`Send this notification to ${targetSummary}?`}
          confirmLabel="Send"
          onConfirm={doSend}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

// Generic (non-destructive) confirm dialog — ConfirmDialog above is styled
// specifically for destructive/delete actions (red button, trash icon);
// this is the same shape for a neutral confirm like "send this broadcast".
function ConfirmDialogGeneric({ title, message, confirmLabel, onConfirm, onCancel }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-background rounded-xl shadow-2xl p-6 max-w-sm mx-4 text-center space-y-4">
        {title && <h3 className="font-semibold text-base">{title}</h3>}
        <p className="text-sm text-muted-foreground">{message}</p>
        <div className="flex gap-3 justify-center">
          <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" onClick={onConfirm}>{confirmLabel || 'Confirm'}</Button>
        </div>
      </div>
    </div>
  );
}

// ── App Walkthrough Tab ──────────────────────────────────────
// Manages the interactive guided-tour feature (see components/tour/AppTour.jsx
// and lib/appTour.js) — distinct from Employee Training/"My Training" (the
// formal Learning & Development module). A brand-new employee's very first
// login auto-triggers this; this tab is for the two other cases: turning it
// on for an EXISTING employee who never got it, and REPEATING it for anyone
// (the "enable" and "repeat" actions are literally the same reset).
const TOUR_STATUS_LABELS = { not_started: 'Not Started', pending: 'Pending (will show next login)', in_progress: 'In Progress', completed: 'Completed', skipped: 'Skipped' };
const TOUR_STATUS_COLORS = {
  not_started: 'bg-gray-100 text-gray-600', pending: 'bg-amber-100 text-amber-800',
  in_progress: 'bg-blue-100 text-blue-800', completed: 'bg-emerald-100 text-emerald-800', skipped: 'bg-gray-100 text-gray-500',
};

function WalkthroughTab() {
  const [statuses, setStatuses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [actioningId, setActioningId] = useState(null);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkRunning, setBulkRunning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await base44.functions.invoke('getEmployeeTourStatuses', {});
      const d = res.data || res;
      setStatuses(d.success ? d.statuses : []);
    } catch (e) { toast.error(e.message); }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const filtered = statuses.filter(s =>
    !search || (s.display_name + s.employee_code + s.department).toLowerCase().includes(search.toLowerCase())
  );

  const enableFor = async (userId) => {
    setActioningId(userId);
    try {
      const res = await base44.functions.invoke('setEmployeeTourStatus', { user_id: userId });
      const d = res.data || res;
      if (d.success) { toast.success('Walkthrough will show for this employee on next login'); load(); }
      else toast.error(d.error || 'Failed to enable');
    } catch (e) { toast.error(e.message); }
    finally { setActioningId(null); }
  };

  const enableForAll = async () => {
    setBulkConfirm(false);
    setBulkRunning(true);
    try {
      const res = await base44.functions.invoke('setAllEmployeesTourStatus', {});
      const d = res.data || res;
      if (d.success) { toast.success(`Enabled for ${d.updated} employee(s)`); load(); }
      else toast.error(d.error || 'Failed to enable for all');
    } catch (e) { toast.error(e.message); }
    finally { setBulkRunning(false); }
  };

  return (
    <div className="space-y-4">
      <div className="border rounded-xl p-5 space-y-2">
        <div className="flex items-center gap-2">
          <Compass className="w-5 h-5 text-primary" />
          <h3 className="font-semibold">App Walkthrough</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          A brand-new employee's very first login automatically shows the guided walkthrough. Use the actions below to turn it on for an
          existing employee who never saw it, or to have anyone go through it again.
        </p>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="relative max-w-xs flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9 h-9" placeholder="Search employees…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Button size="sm" variant="outline" onClick={() => setBulkConfirm(true)} disabled={bulkRunning}>
          {bulkRunning ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <PlayCircle className="w-4 h-4 mr-1.5" />}
          Enable for All Employees
        </Button>
      </div>

      {loading ? <p className="text-sm text-muted-foreground p-4">Loading…</p> : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {['Name', 'Code', 'Department', 'Status', 'Completed', 'Action'].map(h => (
                  <th key={h} className="text-left px-4 py-2.5 font-medium text-muted-foreground">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.map(s => (
                <tr key={s.user_id} className="hover:bg-muted/30">
                  <td className="px-4 py-2.5 font-medium">{s.display_name || '—'}</td>
                  <td className="px-4 py-2.5 text-muted-foreground text-xs">{s.employee_code}</td>
                  <td className="px-4 py-2.5 text-muted-foreground text-xs">{s.department}</td>
                  <td className="px-4 py-2.5">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${TOUR_STATUS_COLORS[s.tour_status] || 'bg-gray-100 text-gray-600'}`}>
                      {TOUR_STATUS_LABELS[s.tour_status] || s.tour_status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground text-xs">
                    {s.completed_at ? new Date(s.completed_at).toLocaleDateString('en-IN') : '—'}
                  </td>
                  <td className="px-4 py-2.5">
                    <Button size="sm" variant="outline" disabled={actioningId === s.user_id} onClick={() => enableFor(s.user_id)}>
                      {actioningId === s.user_id ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5 mr-1" />}
                      {s.tour_status === 'not_started' ? 'Enable' : 'Repeat'}
                    </Button>
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr><td colSpan={6} className="text-center py-8 text-muted-foreground text-sm">No employees found</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {bulkConfirm && (
        <ConfirmDialogGeneric
          title="Enable Walkthrough for All Employees"
          message={`This will show the guided walkthrough on next login for all ${statuses.length} active employee(s), including anyone who already completed or skipped it. Continue?`}
          confirmLabel="Enable for All"
          onConfirm={enableForAll}
          onCancel={() => setBulkConfirm(false)}
        />
      )}
    </div>
  );
}

// ── AI Settings Tab ────────────────────────────────────────
function AITab() {
  const [status, setStatus]     = useState(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => { check(); }, []);

  const check = async (live = false) => {
    setChecking(true); setStatus(null);
    try {
      const r = await base44.functions.invoke(live ? 'testAI' : 'getAIStatus', {});
      setStatus(r.data || r);
    } catch (e) { setStatus({ ok: false, error: e.message }); }
    finally { setChecking(false); }
  };

  return (
    <div className="max-w-xl space-y-5">
      <div className="border rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bot className="w-5 h-5 text-primary" />
            <h3 className="font-semibold">AI Status</h3>
            <span className="ml-2 text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 font-medium">Groq</span>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => check(false)} disabled={checking}>
              {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            </Button>
            <Button size="sm" onClick={() => check(true)} disabled={checking}>
              <Zap className="w-4 h-4 mr-1" /> Test AI
            </Button>
          </div>
        </div>

        {status?.ok ? (
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <p className="text-sm text-emerald-800 dark:text-emerald-300 font-medium">
              AI is active · {status.provider === 'groq' ? `Groq (${status.model})` : `Ollama (${status.model})`}
            </p>
          </div>
        ) : status ? (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-sm text-amber-800">{status.error || 'AI unavailable — check GROQ_API_KEY in Railway env vars'}</p>
          </div>
        ) : checking ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" /> Checking…
          </div>
        ) : null}

        <p className="text-xs text-muted-foreground">
          AI is configured via the <code>GROQ_API_KEY</code> environment variable in Railway. No keys are stored or displayed here.
        </p>
      </div>
    </div>
  );
}

// ── Audit Log Tab ──────────────────────────────────────────
function AuditLogTab() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const r = await base44.functions.invoke('getAuditLog', { entity_type: filterType || undefined, limit: 200 });
      setLogs(r?.data?.logs || []);
    } catch { }
    setLoading(false);
  };

  useEffect(() => { load(); }, [filterType]);

  const CHANGE_COLORS = { create: 'bg-green-100 text-green-800', update: 'bg-blue-100 text-blue-800', delete: 'bg-red-100 text-red-800', default: 'bg-gray-100 text-gray-700' };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">System-wide audit trail of entity changes</p>
        <div className="flex items-center gap-2">
          <select className="border rounded-md px-3 py-1.5 text-sm bg-background" value={filterType} onChange={e => setFilterType(e.target.value)}>
            <option value="">All Types</option>
            {['Asset', 'Employee', 'User', 'Leave', 'Payroll', 'Compliance', 'Loan', 'Insurance'].map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <button onClick={load} className="p-1.5 rounded border hover:bg-muted"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></button>
        </div>
      </div>

      {loading ? <div className="text-center py-10 text-muted-foreground">Loading audit logs...</div> : (
        <div className="border rounded-xl overflow-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-muted-foreground text-xs uppercase">
              <tr>
                <th className="px-4 py-3 text-left">Timestamp</th>
                <th className="px-4 py-3 text-left">Entity Type</th>
                <th className="px-4 py-3 text-left">Change</th>
                <th className="px-4 py-3 text-left">Changed By</th>
                <th className="px-4 py-3 text-left">Summary</th>
              </tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr><td colSpan={5} className="text-center py-10 text-muted-foreground">No audit logs found</td></tr>
              ) : logs.map((log, i) => (
                <tr key={i} className="border-t hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                    <Clock className="w-3 h-3 inline mr-1" />
                    {log.timestamp ? new Date(log.timestamp).toLocaleString('en-IN') : '-'}
                  </td>
                  <td className="px-4 py-3 font-medium">{log.entity_type || '-'}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${CHANGE_COLORS[log.change_type] || CHANGE_COLORS.default}`}>
                      {log.change_type || 'update'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{log.changed_by_name || log.changed_by || 'System'}</td>
                  <td className="px-4 py-3 text-muted-foreground text-xs max-w-xs truncate">{log.summary || log.entity_id?.slice(0, 12) || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Employee Attributes Tab ────────────────────────────────
function EmployeeAttrsTab() {
  const [employees, setEmployees] = useState([]);
  const [users, setUsers]         = useState([]);
  const [loading, setLoading]     = useState(true);
  const [search, setSearch]       = useState('');
  const [editEmp, setEditEmp]     = useState(null);
  const [form, setForm]           = useState({});
  const [adminMgrOpen, setAdminMgrOpen] = useState(false);
  const [saving, setSaving]       = useState(false);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const [emps, usersRes] = await Promise.all([
          base44.entities.Employee.list('-created_date', 500),
          base44.functions.invoke('getAllUsers', {}),
        ]);
        setEmployees(emps);
        setUsers(usersRes.data.users || []);
      } catch (e) { toast.error(e.message); }
      setLoading(false);
    })();
  }, []);

  const allManagers = employees.filter(e => e.designation || e.department);

  const getName = (uid) => {
    const e = employees.find(x => x.user_id === uid);
    if (e?.display_name) return e.display_name;
    const u = users.find(x => x.id === uid);
    return u ? (u.full_name || u.email) : 'Unknown';
  };

  const filtered = employees.filter(e => {
    const q = search.toLowerCase();
    return !q || getName(e.user_id).toLowerCase().includes(q) || (e.department || '').toLowerCase().includes(q) || (e.employee_code || '').toLowerCase().includes(q);
  });

  const openEdit = (emp) => {
    setEditEmp(emp);
    setForm({
      shift:             emp.shift || '',
      department:        emp.department || '',
      location:          emp.location || '',
      reporting_manager_id: emp.reporting_manager_id || '__none__',
      designation:       emp.designation || '',
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = { ...form, reporting_manager_id: form.reporting_manager_id === '__none__' ? '' : form.reporting_manager_id };
      await base44.entities.Employee.update(editEmp.id, payload);
      setEmployees(prev => prev.map(e => e.id === editEmp.id ? { ...e, ...payload } : e));
      toast.success('Employee attributes updated');
      setEditEmp(null);
    } catch (e) { toast.error(e.message); }
    setSaving(false);
  };

  if (loading) return <div className="flex items-center gap-2 text-muted-foreground py-8"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2"><Settings2 className="w-5 h-5 text-primary" /> Employee Attributes</h2>
        <p className="text-sm text-muted-foreground">Change shift, department, location, designation, and reporting manager for any employee.</p>
      </div>
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input className="pl-9 h-9" placeholder="Search employees…" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <div className="border rounded-xl overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>{['Employee', 'Department', 'Designation', 'Shift', 'Location', 'Reporting Manager', 'Actions'].map(h => (
              <th key={h} className="text-left px-4 py-2.5 font-medium text-muted-foreground whitespace-nowrap">{h}</th>
            ))}</tr>
          </thead>
          <tbody className="divide-y">
            {filtered.map(emp => (
              <tr key={emp.id} className="hover:bg-muted/30">
                <td className="px-4 py-2.5 font-medium whitespace-nowrap">{getName(emp.user_id)}<br/><span className="text-xs text-muted-foreground">{emp.employee_code}</span></td>
                <td className="px-4 py-2.5 text-muted-foreground">{emp.department || '—'}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{emp.designation || '—'}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{emp.shift || '—'}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{emp.location || '—'}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{emp.reporting_manager_id ? getName(emp.reporting_manager_id) : '—'}</td>
                <td className="px-4 py-2.5">
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEdit(emp)}><Edit className="w-3.5 h-3.5" /></Button>
                </td>
              </tr>
            ))}
            {!filtered.length && <tr><td colSpan={7} className="text-center py-8 text-muted-foreground text-sm">No employees found</td></tr>}
          </tbody>
        </table>
      </div>

      {/* Edit modal */}
      {editEmp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-background rounded-xl shadow-2xl p-6 max-w-md w-full mx-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-lg">Edit — {getName(editEmp.user_id)}</h3>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditEmp(null)}><X className="w-4 h-4" /></Button>
            </div>
            <div className="space-y-3">
              {[['Shift', 'shift'], ['Department', 'department'], ['Location', 'location'], ['Designation', 'designation']].map(([label, key]) => (
                <div key={key}>
                  <Label className="text-xs mb-1 block">{label}</Label>
                  <Input value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} placeholder={label} />
                </div>
              ))}
              <div>
                <Label className="text-xs mb-1 block">Reporting Manager</Label>
                <Popover open={adminMgrOpen} onOpenChange={setAdminMgrOpen}>
                  <PopoverTrigger asChild>
                    <button type="button" className="flex w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm h-9 hover:bg-accent">
                      <span className={form.reporting_manager_id && form.reporting_manager_id !== '__none__' ? 'text-foreground' : 'text-muted-foreground'}>
                        {form.reporting_manager_id && form.reporting_manager_id !== '__none__' ? getName(form.reporting_manager_id) : 'None'}
                      </span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[280px] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search manager..." />
                      <CommandList>
                        <CommandEmpty>No employee found.</CommandEmpty>
                        <CommandGroup>
                          <CommandItem value="none" onSelect={() => { setForm(f => ({ ...f, reporting_manager_id: '__none__' })); setAdminMgrOpen(false); }}>
                            <Check className={`mr-2 h-4 w-4 ${!form.reporting_manager_id || form.reporting_manager_id === '__none__' ? 'opacity-100' : 'opacity-0'}`} /> None
                          </CommandItem>
                          {employees.filter(e => e.id !== editEmp.id && e.user_id).map(e => (
                            <CommandItem key={e.id} value={getName(e.user_id)} onSelect={() => { setForm(f => ({ ...f, reporting_manager_id: e.user_id })); setAdminMgrOpen(false); }}>
                              <Check className={`mr-2 h-4 w-4 ${form.reporting_manager_id === e.user_id ? 'opacity-100' : 'opacity-0'}`} />
                              {getName(e.user_id)}
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" size="sm" onClick={() => setEditEmp(null)}>Cancel</Button>
              <Button size="sm" disabled={saving} onClick={handleSave}>{saving ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Check className="w-3.5 h-3.5 mr-1" />} Save</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── API Integration Tab ────────────────────────────────────
function ApiIntegrationTab() {
  const [apiInfo, setApiInfo]       = useState(null);
  const [loading, setLoading]       = useState(true);
  const [generating, setGenerating] = useState(false);
  const [showKey, setShowKey]       = useState(false);

  const loadInfo = async () => {
    setLoading(true);
    try {
      const res = await base44.functions.invoke('getAttendanceApiInfo', {});
      setApiInfo(res.data);
    } catch (e) { toast.error(e.message); }
    setLoading(false);
  };

  useEffect(() => { loadInfo(); }, []);

  const generateKey = async () => {
    if (!window.confirm('Generate a new API key? The old key will be invalidated immediately.')) return;
    setGenerating(true);
    try {
      const res = await base44.functions.invoke('generateAttendanceApiKey', {});
      setApiInfo(p => ({ ...p, api_key: res.data.api_key }));
      setShowKey(true);
      toast.success('New API key generated');
    } catch (e) { toast.error(e.message); }
    setGenerating(false);
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text).then(() => toast.success('Copied to clipboard'));
  };

  if (loading) return <div className="flex items-center gap-2 text-muted-foreground py-8"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>;

  const endpoint = apiInfo?.endpoint || '';
  const apiKey   = apiInfo?.api_key  || '';

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2"><Fingerprint className="w-5 h-5 text-primary" /> External Attendance API</h2>
        <p className="text-sm text-muted-foreground mt-1">Push attendance punch records from biometric devices, mobile apps, or third-party software into this HRMS in real time.</p>
      </div>

      {/* Endpoint */}
      <div className="border rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-primary" />
          <h3 className="font-semibold text-sm">API Endpoint</h3>
        </div>
        <div className="flex items-center gap-2">
          <code className="flex-1 text-xs bg-muted px-3 py-2 rounded font-mono break-all">{endpoint}</code>
          <Button size="sm" variant="outline" onClick={() => copyToClipboard(endpoint)}><Copy className="w-3.5 h-3.5" /></Button>
        </div>
        <div className="text-xs text-muted-foreground space-y-1">
          <p><span className="font-medium">Method:</span> POST · Content-Type: application/json</p>
          <p><span className="font-medium">Auth:</span> Authorization: Bearer &lt;API_KEY&gt; &nbsp;or&nbsp; X-Api-Key: &lt;API_KEY&gt;</p>
        </div>
      </div>

      {/* API Key */}
      <div className="border rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Key className="w-4 h-4 text-amber-500" />
            <h3 className="font-semibold text-sm">API Key</h3>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setShowKey(s => !s)}>
              <Eye className="w-3.5 h-3.5 mr-1" /> {showKey ? 'Hide' : 'Show'}
            </Button>
            <Button size="sm" variant="outline" onClick={generateKey} disabled={generating}>
              {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <RotateCcw className="w-3.5 h-3.5 mr-1" />}
              {apiKey ? 'Regenerate' : 'Generate Key'}
            </Button>
          </div>
        </div>
        {apiKey ? (
          <div className="flex items-center gap-2">
            <code className="flex-1 text-xs bg-muted px-3 py-2 rounded font-mono">
              {showKey ? apiKey : '•'.repeat(40)}
            </code>
            {showKey && <Button size="sm" variant="outline" onClick={() => copyToClipboard(apiKey)}><Copy className="w-3.5 h-3.5" /></Button>}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No API key set. Click "Generate Key" to create one.</p>
        )}
        <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded px-3 py-2">
          Keep this key secret. Anyone with this key can push attendance records to your HRMS.
        </p>
      </div>

      {/* Request Examples */}
      <div className="border rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4 text-green-600" />
          <h3 className="font-semibold text-sm">Request Examples</h3>
        </div>

        <div>
          <p className="text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wide">Single punch (IN/OUT)</p>
          <pre className="text-xs bg-muted text-foreground p-3 rounded overflow-x-auto">{`POST ${endpoint}
Authorization: Bearer ${apiKey || '<YOUR_API_KEY>'}
Content-Type: application/json

{
  "employee_code": "EMP001",
  "punch_time": "${new Date().toISOString()}",
  "type": "in",
  "device_id": "DEVICE01"
}`}</pre>
          <Button size="sm" variant="ghost" className="text-xs mt-1" onClick={() => copyToClipboard(`POST ${endpoint}\nAuthorization: Bearer ${apiKey || '<YOUR_API_KEY>'}\nContent-Type: application/json\n\n{\n  "employee_code": "EMP001",\n  "punch_time": "${new Date().toISOString()}",\n  "type": "in",\n  "device_id": "DEVICE01"\n}`)}>
            <Copy className="w-3 h-3 mr-1" /> Copy
          </Button>
        </div>

        <div>
          <p className="text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wide">Batch punch (multiple employees)</p>
          <pre className="text-xs bg-muted text-foreground p-3 rounded overflow-x-auto">{`POST ${endpoint}
Authorization: Bearer ${apiKey || '<YOUR_API_KEY>'}

{
  "records": [
    { "employee_code": "EMP001", "punch_time": "2024-06-19T09:00:00Z", "type": "in" },
    { "employee_code": "EMP002", "punch_time": "2024-06-19T09:05:00Z", "type": "in" },
    { "employee_code": "EMP001", "punch_time": "2024-06-19T18:30:00Z", "type": "out" }
  ]
}`}</pre>
        </div>

        <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-800 space-y-1">
          <p className="font-semibold">Field reference</p>
          <p><span className="font-medium">employee_code</span> — matches the Emp Code set during onboarding</p>
          <p><span className="font-medium">punch_time</span> — ISO 8601 format, e.g. 2024-06-19T09:00:00.000Z</p>
          <p><span className="font-medium">type</span> — <code>"in"</code> (check-in) or <code>"out"</code> (check-out)</p>
          <p><span className="font-medium">device_id</span> — optional, identifies which device sent the punch</p>
        </div>
      </div>

      {/* What happens after push */}
      <div className="border rounded-xl p-5 space-y-3">
        <h3 className="font-semibold text-sm">What happens after a push?</h3>
        <ol className="text-sm text-muted-foreground space-y-2 list-decimal list-inside">
          <li>The punch record is stored in <strong>Biometric Logs</strong> for audit trail</li>
          <li>Employee is looked up by <code>employee_code</code> (or <code>user_id</code> if provided)</li>
          <li>First punch of the day → creates check-in; subsequent punches update check-out</li>
          <li>Attendance status is computed against the employee's assigned shift rules</li>
          <li>Records appear immediately on the <strong>All Attendance</strong> page</li>
        </ol>
      </div>
    </div>
  );
}

// ── Attendance Import Tab ──────────────────────────────────
const XLS_STATUS_MAP = {
  P: 'present', A: 'absent', OFF: 'week_off',
  EL: 'leave', CL: 'leave', SL: 'leave', PL: 'leave',
  COF: 'on_duty', HD: 'half_day',
};

function parseXlsCell(raw) {
  if (raw == null) return null;
  const val = String(raw).trim().toUpperCase();
  if (!val || val === 'NAN' || val === '-') return null;
  const parts = val.split(':').map(p => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length > 1) {
    const hasPresent = parts.some(p => p === 'P');
    const hasLeave   = parts.some(p => ['EL','CL','SL','PL'].includes(p));
    const hasOff     = parts.some(p => p === 'OFF');
    if (hasPresent && (hasLeave || hasOff)) return 'half_day';
    if (hasLeave) return 'leave';
    return 'half_day';
  }
  return XLS_STATUS_MAP[parts[0]] || null;
}

function AttendanceImportTab() {
  const [file, setFile]             = useState(null);
  const [month, setMonth]           = useState(() => { const d = new Date(); return d.getMonth() === 0 ? 12 : d.getMonth(); });
  const [year, setYear]             = useState(() => { const d = new Date(); return d.getMonth() === 0 ? d.getFullYear()-1 : d.getFullYear(); });
  const [preview, setPreview]       = useState(null);
  const [importing, setImporting]   = useState(false);
  const [progress, setProgress]     = useState({ done: 0, total: 0 });
  const [results, setResults]       = useState(null);
  const [parseError, setParseError] = useState('');

  const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

  const parseFile = async (f) => {
    setParseError('');
    setPreview(null);
    setResults(null);
    try {
      const XLSX = await import('xlsx');
      const buf  = await f.arrayBuffer();
      const wb   = XLSX.read(buf, { type: 'array' });
      const ws   = wb.Sheets[wb.SheetNames[0]];
      const raw  = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });

      // Find the row that has day numbers in cols 4+
      let headerRow = -1, dataStart = -1;
      for (let i = 0; i < Math.min(raw.length, 10); i++) {
        const row = raw[i];
        if (row && String(row[4] ?? '').trim() === '1' && String(row[5] ?? '').trim() === '2') {
          headerRow = i; dataStart = i + 1; break;
        }
      }
      if (headerRow < 0) { setParseError('Could not find day header row. Expected day numbers (1, 2, 3…) starting in column E.'); return; }

      // Build col→day mapping (cols 4+ that have numeric day values 1–31)
      const dayMap = {};
      const headerRowData = raw[headerRow];
      for (let c = 4; c < headerRowData.length; c++) {
        const v = String(headerRowData[c] ?? '').trim();
        const d = parseInt(v);
        if (!isNaN(d) && d >= 1 && d <= 31) dayMap[c] = d;
      }
      const dayCols = Object.keys(dayMap).map(Number).sort((a,b) => a-b);

      // Parse employee rows
      const employees = [];
      for (let i = dataStart; i < raw.length; i++) {
        const row = raw[i];
        if (!row) continue;
        const empCode = String(row[1] ?? '').trim();
        if (!empCode || !empCode.match(/^MVE|^MVET/i)) continue;
        const empName = String(row[0] ?? '').trim();
        const days = {};
        for (const col of dayCols) {
          const status = parseXlsCell(row[col]);
          if (status) days[dayMap[col]] = status;
        }
        employees.push({ empCode, empName, days });
      }

      setPreview({ employees, dayCount: dayCols.length, totalDays: Object.keys(dayMap).length });
    } catch (e) {
      setParseError('Failed to parse file: ' + e.message);
    }
  };

  const handleFileChange = (e) => {
    const f = e.target.files?.[0];
    if (f) { setFile(f); parseFile(f); }
  };

  const handleImport = async () => {
    if (!preview || !file) return;
    setImporting(true);
    setResults(null);
    const m  = String(month).padStart(2, '0');
    const daysInMonth = new Date(year, month, 0).getDate();
    const monthStart  = `${year}-${m}-01`;
    const monthEnd    = `${year}-${m}-${String(daysInMonth).padStart(2,'0')}`;

    try {
      // 1. Load all employees to map code → user_id
      const allEmps = await base44.entities.Employee.list();
      const codeMap = {};
      allEmps.forEach(e => { if (e.employee_code) codeMap[e.employee_code.trim().toUpperCase()] = e.user_id; });

      // 2. Load existing attendance records for the month (bulk fetch)
      const existingRecs = await base44.entities.Attendance.filter({ date: { $gte: monthStart, $lte: monthEnd } });
      const existingMap  = {};
      existingRecs.forEach(r => { existingMap[`${r.user_id}|${r.date}`] = r; });

      let created = 0, updated = 0, skipped = 0, notFound = 0;
      const notFoundCodes = [];
      const total = preview.employees.length;
      setProgress({ done: 0, total });

      for (let ei = 0; ei < preview.employees.length; ei++) {
        const { empCode, days } = preview.employees[ei];
        const userId = codeMap[empCode.toUpperCase()];
        if (!userId) { notFound++; notFoundCodes.push(empCode); setProgress({ done: ei+1, total }); continue; }

        for (const [dayNum, status] of Object.entries(days)) {
          const dateStr = `${year}-${m}-${String(dayNum).padStart(2,'0')}`;
          if (parseInt(dayNum) > daysInMonth) continue;
          const key = `${userId}|${dateStr}`;
          const existing = existingMap[key];
          if (existing) {
            if (existing.status !== status) {
              await base44.entities.Attendance.update(existing.id, { status, notes: `Imported from muster (${MONTH_NAMES[month-1]} ${year})` });
              updated++;
            } else { skipped++; }
          } else {
            await base44.entities.Attendance.create({ user_id: userId, date: dateStr, status, notes: `Imported from muster (${MONTH_NAMES[month-1]} ${year})` });
            created++;
          }
        }
        setProgress({ done: ei+1, total });
      }

      setResults({ created, updated, skipped, notFound, notFoundCodes, month: MONTH_NAMES[month-1], year });
    } catch (e) {
      setResults({ error: e.message });
    }
    setImporting(false);
  };

  const years = [];
  for (let y = new Date().getFullYear(); y >= 2023; y--) years.push(y);

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h2 className="text-base font-semibold">Attendance Muster Import</h2>
        <p className="text-xs text-muted-foreground mt-1">
          Import attendance from the monthly muster XLS/XLSX file. Existing records for the selected month are updated; missing ones are created.
          Employee codes (MVE/MVET) must match the HRMS employee records.
        </p>
      </div>

      {/* Month / Year picker */}
      <div className="flex gap-3 items-end">
        <div>
          <Label className="text-xs">Month</Label>
          <Select value={String(month)} onValueChange={v => setMonth(Number(v))}>
            <SelectTrigger className="w-36 h-8 text-xs mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MONTH_NAMES.map((n, i) => <SelectItem key={i+1} value={String(i+1)}>{n}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-xs">Year</Label>
          <Select value={String(year)} onValueChange={v => setYear(Number(v))}>
            <SelectTrigger className="w-24 h-8 text-xs mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              {years.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* File upload */}
      <div>
        <Label className="text-xs">Attendance Muster File (.xls / .xlsx)</Label>
        <div className="mt-1 border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/60 transition-colors">
          <input type="file" accept=".xls,.xlsx" onChange={handleFileChange} className="hidden" id="muster-upload" />
          <label htmlFor="muster-upload" className="cursor-pointer">
            <div className="flex flex-col items-center gap-2">
              <div className="p-3 bg-primary/10 rounded-full">
                <svg className="w-6 h-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" /></svg>
              </div>
              {file ? (
                <div>
                  <p className="text-sm font-medium text-primary">{file.name}</p>
                  <p className="text-xs text-muted-foreground">Click to change file</p>
                </div>
              ) : (
                <div>
                  <p className="text-sm font-medium">Click to upload muster file</p>
                  <p className="text-xs text-muted-foreground">Supports XLS and XLSX format (Attendance_Muster style)</p>
                </div>
              )}
            </div>
          </label>
        </div>
        {parseError && <p className="text-destructive text-xs mt-2">{parseError}</p>}
      </div>

      {/* Preview */}
      {preview && !parseError && (
        <div className="border rounded-lg p-4 bg-muted/30 space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-green-600" />
            <span className="text-sm font-medium">File parsed successfully</span>
          </div>
          <div className="grid grid-cols-3 gap-3 text-xs">
            <div className="bg-background border rounded p-3 text-center">
              <p className="text-2xl font-bold text-primary">{preview.employees.length}</p>
              <p className="text-muted-foreground">Employees found</p>
            </div>
            <div className="bg-background border rounded p-3 text-center">
              <p className="text-2xl font-bold text-primary">{preview.totalDays}</p>
              <p className="text-muted-foreground">Days in file</p>
            </div>
            <div className="bg-background border rounded p-3 text-center">
              <p className="text-2xl font-bold text-primary">{MONTH_NAMES[month-1]} {year}</p>
              <p className="text-muted-foreground">Target month</p>
            </div>
          </div>

          {/* Sample rows */}
          <div>
            <p className="text-xs font-medium mb-1.5 text-muted-foreground">Preview (first 5 employees):</p>
            <div className="space-y-1">
              {preview.employees.slice(0, 5).map(e => (
                <div key={e.empCode} className="flex items-center justify-between text-xs bg-background border rounded px-3 py-1.5">
                  <span className="font-mono text-primary font-medium">{e.empCode}</span>
                  <span className="text-muted-foreground truncate mx-3">{e.empName}</span>
                  <span className="text-muted-foreground shrink-0">{Object.keys(e.days).length} days mapped</span>
                </div>
              ))}
            </div>
          </div>

          {/* Status legend */}
          <div className="flex flex-wrap gap-2 text-xs pt-1">
            {[['P','present','bg-green-100 text-green-700'],['A','absent','bg-red-100 text-red-700'],['OFF','week_off','bg-gray-100 text-gray-600'],
              ['EL/CL/SL','leave','bg-blue-100 text-blue-700'],['COF','on_duty','bg-teal-100 text-teal-700'],['P:CL etc.','half_day','bg-yellow-100 text-yellow-700']].map(([code, label, cls]) => (
              <span key={code} className={`px-2 py-0.5 rounded-full font-medium ${cls}`}>{code} → {label}</span>
            ))}
          </div>

          <Button onClick={handleImport} disabled={importing} className="w-full">
            {importing ? (
              <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Importing… ({progress.done}/{progress.total} employees)</>
            ) : (
              <>Import {preview.employees.length} Employees — {MONTH_NAMES[month-1]} {year}</>
            )}
          </Button>
        </div>
      )}

      {/* Progress bar */}
      {importing && progress.total > 0 && (
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Processing employees…</span>
            <span>{Math.round(progress.done / progress.total * 100)}%</span>
          </div>
          <div className="h-2 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary transition-all" style={{ width: `${Math.round(progress.done / progress.total * 100)}%` }} />
          </div>
        </div>
      )}

      {/* Results */}
      {results && !results.error && (
        <div className="border rounded-lg p-4 bg-green-50/50 dark:bg-green-900/10 space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-green-600" />
            <span className="text-sm font-medium">Import complete — {results.month} {results.year}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {[['Created',results.created,'text-green-700 bg-green-100'],['Updated',results.updated,'text-blue-700 bg-blue-100'],
              ['Unchanged',results.skipped,'text-gray-700 bg-gray-100'],['Not Found',results.notFound,'text-red-700 bg-red-100']].map(([l,v,cls]) => (
              <div key={l} className={`rounded p-3 text-center ${cls}`}>
                <p className="text-xl font-bold">{v}</p>
                <p className="font-medium">{l}</p>
              </div>
            ))}
          </div>
          {results.notFoundCodes.length > 0 && (
            <div className="text-xs">
              <p className="font-medium text-red-700 mb-1">Employee codes not found in HRMS:</p>
              <p className="font-mono text-muted-foreground break-all">{results.notFoundCodes.join(', ')}</p>
            </div>
          )}
        </div>
      )}
      {results?.error && (
        <div className="border border-destructive/30 rounded-lg p-4 bg-destructive/5">
          <p className="text-sm text-destructive font-medium">Import failed</p>
          <p className="text-xs text-muted-foreground mt-1">{results.error}</p>
        </div>
      )}

      <div className="text-xs text-muted-foreground border-t pt-3 space-y-1">
        <p className="font-medium">How it works:</p>
        <ul className="list-disc list-inside space-y-0.5 ml-1">
          <li>Reads the muster XLS (same format as <em>Attendance_Muster__June-2026 final.xls</em>)</li>
          <li>Matches employees by <strong>Employee Code</strong> (MVE/MVET prefix)</li>
          <li>Creates attendance records for days not yet in the system</li>
          <li>Updates existing records only if the status has changed</li>
          <li>Records not present in the file (blank cells) are left unchanged</li>
        </ul>
      </div>
    </div>
  );
}

// ── Manual Attendance Tab ───────────────────────────────────
// Admin-only: mark any employee present for any day with an explicit
// check-in/out time, or correct the check-in/out time (or status) of an
// existing record for any day — a search bar to find the employee, a
// calendar to pick the day (colour-coded by that day's current status).
const MA_MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const MA_STATUS_COLORS = {
  present: 'bg-green-100 text-green-800 border-green-300',
  late: 'bg-amber-100 text-amber-800 border-amber-300',
  half_day: 'bg-yellow-100 text-yellow-800 border-yellow-300',
  short_attendance: 'bg-orange-100 text-orange-800 border-orange-300',
  absent: 'bg-red-100 text-red-800 border-red-300',
  leave: 'bg-blue-100 text-blue-800 border-blue-300',
  holiday: 'bg-purple-100 text-purple-800 border-purple-300',
  week_off: 'bg-gray-100 text-gray-600 border-gray-300',
  on_duty: 'bg-teal-100 text-teal-800 border-teal-300',
  work_from_home: 'bg-cyan-100 text-cyan-800 border-cyan-300',
};
// Includes 'late'/'short_attendance' — MA_STATUS_COLORS above already has
// entries for both (the calendar correctly color-codes a late/short-attendance
// day), but this list previously didn't, so opening the editor for such a day
// silently defaulted the Status dropdown to "Present" (openEditor's fallback
// below only trusts a record's real status if it's in this list) instead of
// showing the day's actual status.
const MA_STATUS_OPTIONS = ['present', 'late', 'short_attendance', 'half_day', 'leave', 'absent', 'holiday', 'week_off', 'on_duty', 'work_from_home'];

function addMinutesHM(hm, mins) {
  const [h, m] = String(hm || '00:00').split(':').map(Number);
  const total = (h * 60 + m + Number(mins || 0) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function ManualAttendanceTab() {
  const [employees, setEmployees] = useState([]);
  const [loadingEmps, setLoadingEmps] = useState(true);
  const [empSearch, setEmpSearch] = useState('');
  const [selectedEmp, setSelectedEmp] = useState(null);

  const [calMonth, setCalMonth] = useState(new Date().getMonth() + 1);
  const [calYear, setCalYear] = useState(new Date().getFullYear());
  const [monthRecords, setMonthRecords] = useState([]);
  const [loadingCal, setLoadingCal] = useState(false);
  const [empShift, setEmpShift] = useState(null); // { start_time, end_time, grace_period_minutes } for the selected employee

  const [editDate, setEditDate] = useState(null); // 'YYYY-MM-DD' currently being edited
  const [form, setForm] = useState({ check_in_time: '', check_out_time: '', status: 'present', notes: '' });
  const [saving, setSaving] = useState(false);
  const [selfies, setSelfies] = useState({ in: null, out: null }); // newly chosen selfie URLs for the day being edited
  const [selfieRemoved, setSelfieRemoved] = useState({ in: false, out: false }); // existing photos marked for removal
  const [selfieBusy, setSelfieBusy] = useState('');

  useEffect(() => {
    (async () => {
      setLoadingEmps(true);
      try {
        const [emps, usersResp] = await Promise.all([
          base44.entities.Employee.list('-created_date', 1000),
          base44.functions.invoke('getAllUsers', {}),
        ]);
        const users = usersResp.data?.users || [];
        const userMap = Object.fromEntries(users.map(u => [u.id, u]));
        setEmployees(emps.map(e => ({ ...e, user: userMap[e.user_id] })));
      } catch (e) {
        toast.error('Failed to load employees: ' + e.message);
      }
      setLoadingEmps(false);
    })();
  }, []);

  const loadMonth = useCallback(async () => {
    if (!selectedEmp) return;
    setLoadingCal(true);
    try {
      const res = await base44.functions.invoke('adminGetEmployeeMonthAttendance', { user_id: selectedEmp.user_id, month: calMonth, year: calYear });
      if (res.data?.success) { setMonthRecords(res.data.records || []); setEmpShift(res.data.shift || null); }
      else toast.error(res.data?.error || 'Failed to load attendance');
    } catch (e) {
      toast.error('Failed to load attendance: ' + e.message);
    }
    setLoadingCal(false);
  }, [selectedEmp, calMonth, calYear]);

  useEffect(() => { loadMonth(); }, [loadMonth]);

  const filteredEmps = employees.filter(e => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return false; // don't dump the whole company — search first
    return (e.display_name || e.user?.full_name || '').toLowerCase().includes(q)
      || (e.employee_code || '').toLowerCase().includes(q)
      || (e.department || '').toLowerCase().includes(q)
      || (e.user?.email || '').toLowerCase().includes(q);
  }).slice(0, 20);

  const recByDate = Object.fromEntries(monthRecords.map(r => [r.date?.slice(0, 10), r]));
  const daysInMonth = new Date(calYear, calMonth, 0).getDate();
  const firstDow = new Date(calYear, calMonth - 1, 1).getDay();
  const todayStr = new Date().toISOString().slice(0, 10);

  const openEditor = (dateStr) => {
    const rec = recByDate[dateStr];
    setEditDate(dateStr);
    setSelfies({ in: null, out: null });
    setSelfieRemoved({ in: false, out: false });
    setForm({
      check_in_time: rec?.check_in_time ? safeDateHM(rec.check_in_time) : '',
      check_out_time: rec?.check_out_time ? safeDateHM(rec.check_out_time) : '',
      status: rec?.status && MA_STATUS_OPTIONS.includes(rec.status) ? rec.status : 'present',
      notes: rec?.notes || '',
    });
  };

  function safeDateHM(iso) {
    // Times are stored as IST digits marked UTC (app-wide convention) —
    // reading getUTCHours/Minutes back out gives the original IST clock time.
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }

  // Live "will this be marked late/early?" preview, mirroring the backend's
  // computeStatusFromSessions math exactly (shift start/end + grace period)
  // — shown before saving so the admin can see whether a chosen time falls
  // inside the employee's actual allowed window instead of guessing.
  function timingPreview(shift, checkIn, checkOut) {
    if (!shift || !checkIn) return null;
    const toMins = (t) => { const [h, m] = String(t || '00:00').split(':').map(Number); return h * 60 + m; };
    const shiftStart = toMins(shift.start_time || '09:00');
    const shiftEnd = toMins(shift.end_time || '18:00');
    const grace = Number(shift.grace_period_minutes || 15);
    const inMins = toMins(checkIn);
    const parts = [];
    if (inMins > shiftStart + grace) parts.push({ ok: false, text: `${inMins - shiftStart - grace} min late` });
    else parts.push({ ok: true, text: 'on-time check-in' });
    if (checkOut) {
      const outMins = toMins(checkOut);
      if (outMins < shiftEnd - grace) parts.push({ ok: false, text: `${shiftEnd - grace - outMins} min early departure` });
      else if (outMins > shiftEnd + grace) parts.push({ ok: true, text: `${outMins - shiftEnd - grace} min overtime` });
      else parts.push({ ok: true, text: 'on-time check-out' });
    }
    return parts;
  }

  const pickSelfie = async (which, file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('Please choose an image file'); return; }
    setSelfieBusy(which);
    try {
      const { file_url } = await base44.integrations.Core.UploadFile({ file });
      setSelfies(s => ({ ...s, [which]: file_url }));
      setSelfieRemoved(r => ({ ...r, [which]: false }));
    } catch (e) { toast.error('Upload failed: ' + e.message); }
    setSelfieBusy('');
  };

  const saveSelfieOnly = async () => {
    setSaving(true);
    try {
      const res = await base44.functions.invoke('adminSetAttendance', {
        user_id: selectedEmp.user_id, date: editDate, selfie_only: true,
        check_in_selfie_url: selfies.in || undefined, check_out_selfie_url: selfies.out || undefined,
        remove_check_in_selfie: selfieRemoved.in || undefined, remove_check_out_selfie: selfieRemoved.out || undefined,
      });
      if (res.data?.success) { toast.success('Selfie updated'); setSelfies({ in: null, out: null }); setSelfieRemoved({ in: false, out: false }); loadMonth(); }
      else toast.error(res.data?.error || 'Failed to update selfie');
    } catch (e) { toast.error('Failed to update selfie: ' + e.message); }
    setSaving(false);
  };

  const handleSave = async () => {
    if (!selectedEmp || !editDate) return;
    if (!form.check_in_time && form.status === 'present') {
      toast.error('Provide a check-in time, or choose a status like Leave/Absent that needs no punch time');
      return;
    }
    setSaving(true);
    try {
      const isPunchStatus = ['present', 'half_day', 'on_duty', 'work_from_home'].includes(form.status);
      // Work From Home / On Duty are explicit admin overrides, not something
      // punch times should ever recompute away from — computeStatusFromSessions
      // only ever resolves to present/late/half_day/short_attendance, so
      // letting it drive status here silently turned a WFH/OD day back into
      // "present" (or "late") the moment a check-in time was entered. Pin the
      // status for these two while still sending the times so the hours (and
      // late/early-departure minutes, computed the same way as any other
      // punch) get recorded correctly against the employee's shift.
      const preserveStatus = ['work_from_home', 'on_duty'].includes(form.status);
      const res = await base44.functions.invoke('adminSetAttendance', {
        user_id: selectedEmp.user_id,
        date: editDate,
        check_in_time: isPunchStatus ? (form.check_in_time || undefined) : undefined,
        check_out_time: isPunchStatus ? (form.check_out_time || undefined) : undefined,
        status: (isPunchStatus && form.check_in_time && !preserveStatus) ? undefined : form.status, // let punches drive status when both are given, except for WFH/OD
        notes: form.notes || undefined,
        check_in_selfie_url: selfies.in || undefined,
        check_out_selfie_url: selfies.out || undefined,
        remove_check_in_selfie: selfieRemoved.in || undefined,
        remove_check_out_selfie: selfieRemoved.out || undefined,
      });
      if (res.data?.success) {
        toast.success(`Attendance saved for ${selectedEmp.display_name || selectedEmp.user?.full_name} — ${editDate}`);
        setEditDate(null);
        loadMonth();
      } else {
        toast.error(res.data?.error || 'Failed to save');
      }
    } catch (e) {
      toast.error('Failed to save: ' + e.message);
    }
    setSaving(false);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold">Manual Attendance (Admin Only)</h2>
        <p className="text-xs text-muted-foreground mt-1">
          Mark any employee present for a specific day with an exact check-in/check-out time, or correct an existing
          punch time — for any employee, any date. This bypasses the normal biometric/geofence/selfie flow.
        </p>
      </div>

      {/* Employee search */}
      <div className="relative max-w-md">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
        <Input
          className="pl-8 h-9 text-sm"
          placeholder="Search employee by name, code, department, or email…"
          value={empSearch}
          onChange={e => { setEmpSearch(e.target.value); setSelectedEmp(null); }}
        />
        {loadingEmps && <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 animate-spin text-muted-foreground" />}
      </div>

      {empSearch.trim() && !selectedEmp && (
        <div className="border rounded-lg max-w-md divide-y max-h-64 overflow-y-auto">
          {filteredEmps.length === 0 ? (
            <p className="text-xs text-muted-foreground p-3">No employees match "{empSearch}"</p>
          ) : filteredEmps.map(e => (
            <button
              key={e.id}
              onClick={() => { setSelectedEmp(e); setEmpSearch(''); }}
              className="w-full text-left px-3 py-2 hover:bg-muted/50 text-sm flex items-center justify-between"
            >
              <span>
                <span className="font-medium">{e.display_name || e.user?.full_name}</span>
                <span className="text-muted-foreground"> · {e.employee_code} · {e.department || '—'}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {selectedEmp && (
        <div className="border rounded-lg p-4 space-y-4 max-w-3xl">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <p className="font-semibold text-sm">{selectedEmp.display_name || selectedEmp.user?.full_name}</p>
              <p className="text-xs text-muted-foreground">{selectedEmp.employee_code} · {selectedEmp.department || '—'} · {selectedEmp.user?.email}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => { setSelectedEmp(null); setMonthRecords([]); }}>
              <X className="w-3.5 h-3.5 mr-1" /> Change Employee
            </Button>
          </div>

          {/* Calendar month nav */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => { if (calMonth === 1) { setCalMonth(12); setCalYear(y => y - 1); } else setCalMonth(m => m - 1); }}>
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <span className="text-sm font-medium w-36 text-center">{MA_MONTH_NAMES[calMonth - 1]} {calYear}</span>
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => { if (calMonth === 12) { setCalMonth(1); setCalYear(y => y + 1); } else setCalMonth(m => m + 1); }}>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
            {loadingCal && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
          </div>

          {/* Calendar grid */}
          <div className="grid grid-cols-7 gap-1.5">
            {['S','M','T','W','T','F','S'].map((d, i) => (
              <div key={i} className="text-center text-[10px] font-semibold text-muted-foreground py-1">{d}</div>
            ))}
            {Array.from({ length: firstDow }).map((_, i) => <div key={`e${i}`} />)}
            {Array.from({ length: daysInMonth }, (_, i) => i + 1).map(d => {
              const dateStr = `${calYear}-${String(calMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
              const rec = recByDate[dateStr];
              const colorClass = rec ? (MA_STATUS_COLORS[rec.status] || 'bg-gray-50 border-gray-200 text-gray-600') : 'bg-white border-gray-200 text-gray-400';
              return (
                <button
                  key={d}
                  onClick={() => openEditor(dateStr)}
                  className={`relative border rounded-md py-1.5 text-[11px] font-medium hover:ring-2 hover:ring-primary/40 transition-shadow ${colorClass} ${dateStr === todayStr ? 'ring-1 ring-primary' : ''}`}
                  title={rec ? `${rec.status?.replace(/_/g, ' ')}${rec.admin_marked ? ' (admin edited)' : ''}` : 'No record — click to mark'}
                >
                  {d}
                  {rec?.admin_marked && <span className="absolute top-0.5 right-0.5 w-1 h-1 rounded-full bg-primary" />}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-2 text-[10px]">
            {Object.entries(MA_STATUS_COLORS).map(([status, cls]) => (
              <span key={status} className={`px-1.5 py-0.5 rounded border ${cls}`}>{status.replace(/_/g, ' ')}</span>
            ))}
          </div>

          {/* Edit panel */}
          {editDate && (
            <div className="border-t pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Editing {editDate}</p>
                <button onClick={() => setEditDate(null)} className="text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs">Status</Label>
                  <Select value={form.status} onValueChange={v => setForm(f => ({ ...f, status: v }))}>
                    <SelectTrigger className="h-9 text-sm mt-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MA_STATUS_OPTIONS.map(s => <SelectItem key={s} value={s}>{s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Check-In Time</Label>
                  <Input type="time" className="h-9 text-sm mt-1" value={form.check_in_time} onChange={e => setForm(f => ({ ...f, check_in_time: e.target.value }))} />
                </div>
                <div>
                  <Label className="text-xs">Check-Out Time</Label>
                  <Input type="time" className="h-9 text-sm mt-1" value={form.check_out_time} onChange={e => setForm(f => ({ ...f, check_out_time: e.target.value }))} />
                </div>
              </div>

              {empShift && ['present', 'half_day'].includes(form.status) && (
                <div className="text-[11px] text-muted-foreground bg-muted/40 rounded-md px-2.5 py-1.5">
                  Shift window: {empShift.start_time}–{empShift.end_time} · {empShift.grace_period_minutes ?? 15} min grace
                  {' '}(allowed check-in up to {addMinutesHM(empShift.start_time, empShift.grace_period_minutes ?? 15)})
                  {form.check_in_time && (() => {
                    const preview = timingPreview(empShift, form.check_in_time, form.check_out_time);
                    return preview ? (
                      <span className="block mt-1">
                        {preview.map((part, i) => (
                          <span key={i} className={`mr-2 font-medium ${part.ok ? 'text-green-600' : 'text-amber-600'}`}>
                            {part.ok ? '✓' : '⚠'} {part.text}
                          </span>
                        ))}
                      </span>
                    ) : null;
                  })()}
                </div>
              )}

              {/* Selfie photos: replace an existing one or add one where the punch has none */}
              <div className="rounded-md border p-3 space-y-2">
                <p className="text-xs font-semibold">Selfie photos</p>
                <div className="grid sm:grid-cols-2 gap-3">
                  {[['in', 'Check-in selfie', recByDate[editDate]?.check_in_selfie_url], ['out', 'Check-out selfie', recByDate[editDate]?.check_out_selfie_url]].map(([k, label, current]) => (
                    <div key={k} className="space-y-1.5">
                      <Label className="text-xs">{label}</Label>
                      <div className="flex items-start gap-3">
                        {(selfies[k] || (current && !selfieRemoved[k]))
                          ? <img src={selfies[k] || current} alt={label} className="w-20 h-20 object-cover rounded-md border" />
                          : <div className="w-20 h-20 rounded-md border border-dashed flex items-center justify-center text-[10px] text-muted-foreground text-center p-1">No photo</div>}
                        <div className="space-y-1">
                          <label className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md border cursor-pointer hover:bg-muted/50">
                            {selfieBusy === k ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                            {current || selfies[k] ? 'Replace photo' : 'Add photo'}
                            <input type="file" accept="image/*" className="hidden" onChange={e => { pickSelfie(k, e.target.files?.[0]); e.target.value = ''; }} />
                          </label>
                          {(current || selfies[k]) && !selfieRemoved[k] && <button type="button" className="block text-xs px-2.5 py-1.5 rounded-md border border-red-200 text-red-700 hover:bg-red-50" onClick={() => { setSelfies(s => ({ ...s, [k]: null })); setSelfieRemoved(r => ({ ...r, [k]: !!current })); }}>Remove photo</button>}
                          {selfieRemoved[k] && <p className="text-[10px] text-red-700">Will be removed - save to apply <button type="button" className="underline" onClick={() => setSelfieRemoved(r => ({ ...r, [k]: false }))}>undo</button></p>}
                          {selfies[k] && <p className="text-[10px] text-green-700">New photo ready - save to apply</p>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {recByDate[editDate] && (selfies.in || selfies.out || selfieRemoved.in || selfieRemoved.out) && (
                  <Button size="sm" variant="outline" onClick={saveSelfieOnly} disabled={saving}>Save selfie only (keep times and status)</Button>
                )}
                {!recByDate[editDate] && (selfies.in || selfies.out) && <p className="text-[10px] text-muted-foreground">This day has no record yet: Save Attendance below will create it with the selfie attached.</p>}
              </div>

              <div>
                <Label className="text-xs">Notes (optional)</Label>
                <Input className="h-9 text-sm mt-1" placeholder="Reason for manual edit…" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value.slice(0, 200) }))} />
              </div>

              <p className="text-[11px] text-muted-foreground">
                {['present', 'half_day'].includes(form.status)
                  ? 'A check-in time is required for this status; check-out is optional (leaves the day in progress). If the times you enter fall within the shift window above, the day is saved as on-time — it is only marked late/early when the time genuinely falls outside the allowed window.'
                  : ['on_duty', 'work_from_home'].includes(form.status)
                  ? 'Status stays as selected regardless of the times entered — On Duty / Work From Home are never auto-changed to Late based on check-in/out time.'
                  : 'This status needs no punch time — check-in/out fields will be ignored.'}
              </p>

              <Button onClick={handleSave} disabled={saving} className="w-full sm:w-auto">
                {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
                {saving ? 'Saving…' : 'Save Attendance'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Maintenance Tab ────────────────────────────────────────
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const prevMonth = () => { const now = new Date(); return now.getMonth() === 0 ? 12 : now.getMonth(); };
const prevYear  = () => { const now = new Date(); return now.getMonth() === 0 ? now.getFullYear()-1 : now.getFullYear(); };

function MaintenanceTab() {
  const [tsResult, setTsResult] = useState(null);
  const [tsRunning, setTsRunning] = useState(false);
  const [fromMonth, setFromMonth] = useState(prevMonth());
  const [fromYear,  setFromYear]  = useState(prevYear());
  const [toMonth,   setToMonth]   = useState(prevMonth());
  const [toYear,    setToYear]    = useState(prevYear());
  const [procResult, setProcResult] = useState(null);
  const [procRunning, setProcRunning] = useState(false);
  const [mgrResult, setMgrResult] = useState(null);
  const [mgrRunning, setMgrRunning] = useState(false);
  const [swapResult, setSwapResult] = useState(null);
  const [swapRunning, setSwapRunning] = useState(false);
  const [cleanAbsentResult, setCleanAbsentResult] = useState(null);
  const [cleanAbsentRunning, setCleanAbsentRunning] = useState(false);
  const [diagDate, setDiagDate] = useState(new Date().toISOString().slice(0, 10));
  const [diagResult, setDiagResult] = useState(null);
  const [diagRunning, setDiagRunning] = useState(false);

  const runDiagnostic = async () => {
    setDiagRunning(true); setDiagResult(null);
    try {
      const r = await base44.functions.invoke('scanAttendanceDiagnostic', { date: diagDate });
      setDiagResult(r?.data || r);
    } catch (e) {
      setDiagResult({ success: false, message: e.message });
    } finally { setDiagRunning(false); }
  };

  const runCleanAbsent = async (dryRun) => {
    setCleanAbsentRunning(true); setCleanAbsentResult(null);
    try {
      const r = await base44.functions.invoke('cleanupAutoAbsent', { dry_run: dryRun });
      setCleanAbsentResult(r?.data || r);
    } catch (e) {
      setCleanAbsentResult({ success: false, message: e.message });
    } finally { setCleanAbsentRunning(false); }
  };

  const runFixSwap = async (dryRun) => {
    setSwapRunning(true); setSwapResult(null);
    try {
      const r = await base44.functions.invoke('fixCheckInOutSwap', { dry_run: dryRun });
      setSwapResult(r?.data || r);
    } catch (e) {
      setSwapResult({ success: false, message: e.message });
    } finally { setSwapRunning(false); }
  };

  const runTsFix = async (dryRun) => {
    setTsRunning(true); setTsResult(null);
    try {
      const r = await base44.functions.invoke('fixAttendanceTimestamps', { dry_run: dryRun });
      setTsResult(r?.data || r);
    } catch (e) {
      setTsResult({ success: false, message: e.message });
    } finally { setTsRunning(false); }
  };

  const runProcessMonth = async (dryRun) => {
    setProcRunning(true); setProcResult(null);
    try {
      const r = await base44.functions.invoke('processMonthAttendance', {
        month_from: fromMonth, year_from: fromYear,
        month_to: toMonth,   year_to: toYear,
        dry_run: dryRun,
      });
      setProcResult(r?.data || r);
    } catch (e) {
      setProcResult({ success: false, message: e.message });
    } finally { setProcRunning(false); }
  };

  const runSyncManagers = async () => {
    setMgrRunning(true); setMgrResult(null);
    try {
      const r = await base44.functions.invoke('syncManagerRoles', {});
      setMgrResult(r?.data || r);
    } catch (e) {
      setMgrResult({ success: false, message: e.message });
    } finally { setMgrRunning(false); }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Data maintenance tools — use Preview / Dry Run before applying changes to production data.
      </p>

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">

        {/* ── Reprocess month attendance ── */}
        <div className="border rounded-xl p-5 space-y-4 bg-card">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-blue-50 rounded-lg"><RotateCcw className="w-4 h-4 text-primary" /></div>
            <div>
              <h3 className="font-semibold text-sm">Reprocess Month Attendance</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Rebuilds sessions from raw punch data. 1st punch = In, 2nd = Out, 3rd = In again. Regularised records are skipped.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <p className="text-muted-foreground mb-1 font-medium">From</p>
                <div className="flex gap-1">
                  <select className="border rounded px-1.5 py-1 text-xs bg-white flex-1" value={fromMonth} onChange={e => setFromMonth(Number(e.target.value))}>
                    {MONTHS.map((m,i) => <option key={i} value={i+1}>{m}</option>)}
                  </select>
                  <select className="border rounded px-1.5 py-1 text-xs bg-white" value={fromYear} onChange={e => setFromYear(Number(e.target.value))}>
                    {[0,1,2].map(d => { const y = new Date().getFullYear()-d; return <option key={y} value={y}>{y}</option>; })}
                  </select>
                </div>
              </div>
              <div>
                <p className="text-muted-foreground mb-1 font-medium">To</p>
                <div className="flex gap-1">
                  <select className="border rounded px-1.5 py-1 text-xs bg-white flex-1" value={toMonth} onChange={e => setToMonth(Number(e.target.value))}>
                    {MONTHS.map((m,i) => <option key={i} value={i+1}>{m}</option>)}
                  </select>
                  <select className="border rounded px-1.5 py-1 text-xs bg-white" value={toYear} onChange={e => setToYear(Number(e.target.value))}>
                    {[0,1,2].map(d => { const y = new Date().getFullYear()-d; return <option key={y} value={y}>{y}</option>; })}
                  </select>
                </div>
              </div>
            </div>
            <div className="flex gap-1.5">
              <Button variant="outline" size="sm" onClick={() => runProcessMonth(true)} disabled={procRunning} className="flex-1">
                {procRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Preview
              </Button>
              <Button size="sm" onClick={() => runProcessMonth(false)} disabled={procRunning} className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground">
                {procRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Process Range
              </Button>
            </div>
          </div>

          {procRunning && (
            <div className="flex items-center gap-2 text-xs text-blue-600 bg-blue-50 rounded-lg p-2.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Processing attendance records — this may take up to 60 seconds for large datasets…
            </div>
          )}

          {procResult && (
            <div className={`rounded-lg p-3 text-sm space-y-2 ${procResult.success ? 'bg-emerald-50 border border-emerald-200' : 'bg-red-50 border border-red-200'}`}>
              <p className={`font-medium text-xs ${procResult.success ? 'text-emerald-800' : 'text-red-800'}`}>{procResult.message}</p>
              {procResult.success && (
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { label:'Months', value: procResult.months_processed ?? 1, color:'text-primary' },
                    { label:'Total Records', value: procResult.total_records ?? '—', color:'text-gray-700' },
                    { label:'Processed', value: procResult.processed, color:'text-emerald-700' },
                    { label:'Skipped', value: procResult.skipped ?? 0, color:'text-amber-700' },
                  ].map(s => (
                    <div key={s.label} className="bg-white rounded border px-2.5 py-1.5">
                      <p className={`text-sm font-bold ${s.color}`}>{s.value}</p>
                      <p className="text-[10px] text-gray-400">{s.label}</p>
                    </div>
                  ))}
                </div>
              )}
              {procResult.preview?.length > 0 && (
                <div className="mt-2 space-y-1 max-h-48 overflow-auto">
                  <p className="text-[10px] font-semibold text-gray-600 uppercase tracking-wide">Preview (up to 50)</p>
                  {procResult.preview.map((r, i) => (
                    <div key={i} className="text-[10px] bg-white border rounded px-2 py-1 font-mono flex gap-2 flex-wrap">
                      <span className="text-gray-500">{r.date}</span>
                      <span className="font-medium">{r.employee_code}</span>
                      <span className="text-red-500">{r.old_status}</span>→
                      <span className="text-emerald-600 font-semibold">{r.new_status}</span>
                      <span className="text-gray-400">in:{r.new_check_in?.slice(11,16)}</span>
                      {r.new_check_out && <span className="text-gray-400">out:{r.new_check_out?.slice(11,16)}</span>}
                      <span className="text-gray-300">[{r.punch_count}p]</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Sync manager roles ── */}
        <div className="border rounded-xl p-5 space-y-4 bg-card">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-purple-50 rounded-lg"><UserCog className="w-4 h-4 text-purple-600" /></div>
            <div>
              <h3 className="font-semibold text-sm">Sync Manager Roles</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Auto-promotes all employees who are a reporting manager for someone to the <strong>management</strong> role.
              </p>
            </div>
          </div>
          <Button size="sm" onClick={runSyncManagers} disabled={mgrRunning} className="w-full bg-primary hover:bg-primary/90 text-primary-foreground">
            {mgrRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <UserCog className="w-3.5 h-3.5 mr-1" />}
            Sync Now
          </Button>
          {mgrResult && (
            <div className={`rounded-lg p-3 text-xs ${mgrResult.success ? 'bg-purple-50 border border-purple-200' : 'bg-red-50 border border-red-200'}`}>
              <p className={`font-medium ${mgrResult.success ? 'text-purple-800' : 'text-red-800'}`}>{mgrResult.message}</p>
            </div>
          )}
        </div>

        {/* ── Fix UTC timestamps ── */}
        <div className="border rounded-xl p-5 space-y-4 bg-card">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-amber-50 rounded-lg"><Clock className="w-4 h-4 text-amber-600" /></div>
            <div>
              <h3 className="font-semibold text-sm">Fix Timestamps (UTC→IST)</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Records stored in UTC (before timezone fix) show times 5:30 h early. Detects and corrects those records.
              </p>
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => runTsFix(true)} disabled={tsRunning}>
              {tsRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Dry Run
            </Button>
            <Button size="sm" onClick={() => runTsFix(false)} disabled={tsRunning} className="bg-amber-600 hover:bg-amber-600 hover:brightness-95 text-white">
              {tsRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Apply Fix
            </Button>
          </div>
          {tsResult && (
            <div className={`rounded-lg p-3 text-sm space-y-2 ${tsResult.success ? 'bg-emerald-50 border border-emerald-200' : 'bg-red-50 border border-red-200'}`}>
              <p className={`text-xs font-medium ${tsResult.success ? 'text-emerald-800' : 'text-red-800'}`}>{tsResult.message}</p>
              {tsResult.preview?.length > 0 && (
                <div className="space-y-1 max-h-40 overflow-auto">
                  <p className="text-[10px] font-semibold text-gray-600 uppercase tracking-wide">Sample fixes</p>
                  {tsResult.preview.map((r, i) => (
                    <div key={i} className="text-[10px] bg-white border rounded px-2 py-1 font-mono">
                      <span className="text-gray-500">{r.date}</span>
                      {' · '}
                      <span className="text-red-500">{r.old_check_in?.slice(11,16)}</span>
                      {' → '}
                      <span className="text-emerald-600">{r.new_check_in?.slice(11,16)}</span>
                      {r.old_check_out && <> · out <span className="text-red-500">{r.old_check_out?.slice(11,16)}</span>{' → '}<span className="text-emerald-600">{r.new_check_out?.slice(11,16)}</span></>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Fix swapped IN/OUT times ── */}
        <div className="border rounded-xl p-5 space-y-4 bg-card">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-rose-50 rounded-lg"><RefreshCw className="w-4 h-4 text-rose-600" /></div>
            <div>
              <h3 className="font-semibold text-sm">Fix Swapped IN / OUT Times</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Fixes two problems: (1) First In is blank but Last Out shows the arrival time, and (2) check-in time is later than check-out time. Corrects by re-sorting punch data and removing corrupt entries.
              </p>
            </div>
          </div>

          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => runFixSwap(true)} disabled={swapRunning}>
              {swapRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Dry Run
            </Button>
            <Button size="sm" onClick={() => runFixSwap(false)} disabled={swapRunning} className="bg-rose-600 hover:bg-rose-600 hover:brightness-95 text-white">
              {swapRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Apply Fix
            </Button>
          </div>

          {swapRunning && (
            <div className="flex items-center gap-2 text-xs text-rose-600 bg-rose-50 rounded-lg p-2.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Scanning attendance records…
            </div>
          )}

          {swapResult && (
            <div className={`rounded-lg p-3 text-sm space-y-2 ${swapResult.success ? 'bg-emerald-50 border border-emerald-200' : 'bg-red-50 border border-red-200'}`}>
              <p className={`text-xs font-medium ${swapResult.success ? 'text-emerald-800' : 'text-red-800'}`}>{swapResult.message}</p>
              {swapResult.success && (
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { label: 'Swapped Found', value: swapResult.found ?? 0, color: 'text-rose-700' },
                    { label: swapResult.dry_run ? 'Would Fix' : 'Fixed', value: swapResult.fixed ?? 0, color: 'text-emerald-700' },
                  ].map(s => (
                    <div key={s.label} className="bg-white rounded border px-2.5 py-1.5">
                      <p className={`text-sm font-bold ${s.color}`}>{s.value}</p>
                      <p className="text-[10px] text-gray-400">{s.label}</p>
                    </div>
                  ))}
                </div>
              )}
              {swapResult.preview?.length > 0 && (
                <div className="mt-2 space-y-1 max-h-48 overflow-auto">
                  <p className="text-[10px] font-semibold text-gray-600 uppercase tracking-wide">Preview (up to 50)</p>
                  {swapResult.preview.map((r, i) => (
                    <div key={i} className="text-[10px] bg-white border rounded px-2 py-1 font-mono flex gap-2 flex-wrap">
                      <span className="text-gray-500">{r.date}</span>
                      <span className="font-medium">{r.employee_code}</span>
                      <span className="text-rose-500">in:{r.old_check_in?.slice(11,16)}</span>→
                      <span className="text-emerald-600 font-semibold">in:{r.new_check_in?.slice(11,16)}</span>
                      {r.old_check_out && <>
                        <span className="text-rose-500">out:{r.old_check_out?.slice(11,16)}</span>→
                        <span className="text-emerald-600 font-semibold">out:{r.new_check_out?.slice(11,16)}</span>
                      </>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Attendance DB Diagnostic ── */}
        <div className="border rounded-xl p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center flex-shrink-0">
              <span className="text-primary text-sm font-bold">🔍</span>
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-gray-800">Attendance DB Diagnostic</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Shows raw check_in / check_out values and punch times exactly as stored in the database for a given date. Use this to identify what data shape is causing display issues.
              </p>
            </div>
          </div>
          <div className="flex gap-2 items-center">
            <input type="date" value={diagDate} onChange={e => setDiagDate(e.target.value)}
              className="text-xs border rounded px-2 py-1.5 flex-1" />
            <Button size="sm" variant="outline" onClick={runDiagnostic} disabled={diagRunning}>
              {diagRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Scan
            </Button>
          </div>
          {diagResult && (
            <div className="space-y-2">
              {diagResult.summary && (
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: 'Total Records', value: diagResult.summary.total },
                    { label: 'Biometric', value: diagResult.summary.biometric, color: 'text-emerald-700' },
                    { label: 'Auto-Absent', value: diagResult.summary.absent_auto, color: 'text-orange-600' },
                    { label: 'Midnight IN', value: diagResult.summary.midnight_checkin, color: 'text-red-600' },
                    { label: 'Null IN', value: diagResult.summary.null_checkin, color: 'text-red-600' },
                    { label: 'Has Check-Out', value: diagResult.summary.has_checkout },
                  ].map(s => (
                    <div key={s.label} className="bg-gray-50 border rounded px-2 py-1">
                      <p className={`text-sm font-bold ${s.color || 'text-gray-700'}`}>{s.value}</p>
                      <p className="text-[10px] text-gray-400">{s.label}</p>
                    </div>
                  ))}
                </div>
              )}
              {diagResult.records?.length > 0 && (
                <div className="max-h-64 overflow-auto space-y-1">
                  {diagResult.records.map((r, i) => (
                    <div key={i} className="text-[10px] bg-white border rounded px-2 py-1 font-mono">
                      <div className="flex gap-2 flex-wrap items-center">
                        <span className={`font-bold ${r.biometric_synced ? 'text-emerald-600' : r.source === 'auto_marked' ? 'text-orange-500' : 'text-gray-500'}`}>
                          {r.biometric_synced ? '[BIO]' : r.source === 'auto_marked' ? '[ABS]' : '[???]'}
                        </span>
                        <span className="text-gray-700">{r.employee_code}</span>
                        <span className="text-gray-600">{r.employee}</span>
                        <span className={/T00:00:00/.test(String(r.check_in_raw)) ? 'text-red-600 font-bold' : 'text-primary'}>
                          IN:{r.check_in_raw === 'NULL' ? '—' : r.check_in_raw?.slice(11,19)}
                        </span>
                        <span className="text-purple-700">
                          OUT:{r.check_out_raw === 'NULL' ? '—' : r.check_out_raw?.slice(11,19)}
                        </span>
                        <span className="text-gray-400">{r.punch_count}p</span>
                        {r.punch_times.slice(0,3).map((t,j) => (
                          <span key={j} className={/T00:00:00/.test(String(t)) ? 'text-red-500' : 'text-gray-400'}>
                            [{t?.slice?.(11,19) ?? t}]
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {!diagResult.success && <p className="text-xs text-red-600">{diagResult.message}</p>}
            </div>
          )}
        </div>

        {/* ── Clean up phantom auto-absent records ── */}
        <div className="border rounded-xl p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-orange-100 flex items-center justify-center flex-shrink-0">
              <span className="text-orange-600 text-sm font-bold">✕A</span>
            </div>
            <div>
              <p className="text-sm font-semibold text-gray-800">Remove Phantom Absent Records</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Deletes auto-absent entries for employees who already have biometric attendance on that date.
                These were created by a past bug in the auto-absent rule. Run this to restore correct IN/OUT times on the attendance page.
              </p>
            </div>
          </div>

          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => runCleanAbsent(true)} disabled={cleanAbsentRunning}>
              {cleanAbsentRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Dry Run
            </Button>
            <Button size="sm" onClick={() => runCleanAbsent(false)} disabled={cleanAbsentRunning} className="bg-primary hover:bg-primary/90 text-primary-foreground">
              {cleanAbsentRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}Apply Fix
            </Button>
          </div>

          {cleanAbsentRunning && (
            <div className="flex items-center gap-2 text-xs text-orange-600 bg-orange-50 rounded-lg p-2.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Scanning for phantom absent records…
            </div>
          )}

          {cleanAbsentResult && (
            <div className={`rounded-lg p-3 text-sm space-y-2 ${cleanAbsentResult.success ? 'bg-emerald-50 border border-emerald-200' : 'bg-red-50 border border-red-200'}`}>
              <p className={`text-xs font-medium ${cleanAbsentResult.success ? 'text-emerald-800' : 'text-red-800'}`}>{cleanAbsentResult.message}</p>
              {cleanAbsentResult.success && (
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { label: 'Phantom Found', value: cleanAbsentResult.found ?? 0, color: 'text-orange-700' },
                    { label: cleanAbsentResult.dry_run ? 'Would Delete' : 'Deleted', value: cleanAbsentResult.dry_run ? cleanAbsentResult.found ?? 0 : cleanAbsentResult.deleted ?? 0, color: 'text-emerald-700' },
                  ].map(s => (
                    <div key={s.label} className="bg-white rounded border px-2.5 py-1.5">
                      <p className={`text-sm font-bold ${s.color}`}>{s.value}</p>
                      <p className="text-[10px] text-gray-400">{s.label}</p>
                    </div>
                  ))}
                </div>
              )}
              {cleanAbsentResult.preview?.length > 0 && (
                <div className="space-y-1 max-h-48 overflow-auto">
                  <p className="text-[10px] font-semibold text-gray-600 uppercase tracking-wide">Preview (up to 50)</p>
                  {cleanAbsentResult.preview.map((r, i) => (
                    <div key={i} className="text-[10px] bg-white border rounded px-2 py-1 font-mono flex gap-2 flex-wrap">
                      <span className="text-gray-500">{r.date}</span>
                      <span className="font-medium">{r.employee_code}</span>
                      <span className="text-gray-700">{r.employee}</span>
                      <span className="text-emerald-600">in:{r.real_check_in?.slice?.(11,16) || r.real_check_in}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}

// ── Main AdminPanel page ───────────────────────────────────
export default function AdminPanel() {
  const { user } = useAuth();
  const [tab, setTab]     = useState('entities');
  const [stats, setStats] = useState(null);
  const [typeCounts, setTypeCounts] = useState([]);

  useEffect(() => {
    adminFetch('/stats').then(s => {
      setStats(s);
      setTypeCounts(s.by_type || []);
    }).catch(e => toast.error('Failed to load stats: ' + e.message));
  }, []);

  if (user?.role !== 'admin') {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
        <Shield className="w-10 h-10 mb-3 opacity-40" />
        <p>Admin role required to access this panel.</p>
      </div>
    );
  }

  const TABS = [
    { id: 'adoption',   label: 'Adoption Dashboard', icon: Activity },
    { id: 'entities',   label: 'Data Browser',      icon: Database },
    { id: 'users',      label: 'User Management',    icon: UserCog  },
    { id: 'emp',        label: 'Employee Attrs',     icon: Settings2 },
    { id: 'confirmation', label: 'Probation & Confirmation', icon: CheckCircle2 },
    { id: 'compoff',    label: 'Comp-Off Requests',  icon: CalendarClock },
    { id: 'leavecancel', label: 'Leave Cancellation', icon: CalendarClock },
    { id: 'reg_delete', label: 'Regularisation Deletion', icon: Trash2 },
    { id: 'bulkpresent', label: 'Bulk Mark Present', icon: CheckCircle2 },
    { id: 'kiosks',     label: 'Kiosk Management',   icon: Fingerprint },
    { id: 'att_import', label: 'Attendance Import',  icon: Download },
    { id: 'att_manual', label: 'Manual Attendance',  icon: CalendarClock },
    { id: 'att_transfer', label: 'Attendance Transfer', icon: RotateCcw },
    { id: 'stats',      label: 'Statistics',         icon: BarChart3 },
    { id: 'notify',     label: 'Send Notification',  icon: Bell },
    { id: 'notif_health', label: 'Notification Health & MIS Mail', icon: Mail },
    { id: 'walkthrough',label: 'App Walkthrough',    icon: Compass },
    { id: 'email',      label: 'Email Settings',     icon: Mail },
    { id: 'hr_emails',  label: 'HR Email Addresses', icon: Mail },
    { id: 'gp_mail',    label: 'Gate Pass Email', icon: Mail },
    { id: 'ai',         label: 'AI Settings',        icon: Bot },
    { id: 'api',        label: 'API Integration',    icon: Fingerprint },
    { id: 'audit',      label: 'Audit Log',          icon: ScrollText },
    { id: 'maintenance',label: 'Maintenance',        icon: RotateCcw },
    { id: 'exit_clearance', label: 'Exit Clearance Owners', icon: UserCog },
  ];

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2 bg-primary/10 rounded-lg"><Shield className="w-6 h-6 text-primary" /></div>
        <div>
          <h1 className="text-xl font-bold">Admin Panel</h1>
          <p className="text-sm text-muted-foreground">Manage users, entity data, and system settings</p>
        </div>
      </div>

      <StatsBar stats={stats} />

      {/* Tabs — scrollable so all tabs fit on small screens */}
      <div className="border-b mb-6 overflow-x-auto">
        <div className="flex gap-0.5 min-w-max">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${tab === id ? 'border-primary text-primary bg-primary/5' : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40'}`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'adoption'   && <AdoptionDashboardTab />}
      {tab === 'exit_clearance' && <ExitClearanceConfigTab />}
      {tab === 'entities'   && <EntitiesTab typeCounts={typeCounts} />}
      {tab === 'users'      && <UsersTab />}
      {tab === 'emp'        && <EmployeeAttrsTab />}
      {tab === 'confirmation' && <ProbationConfirmationTab />}
      {tab === 'compoff'    && <CompOffAdminTab />}
      {tab === 'leavecancel' && <LeaveCancelTab />}
      {tab === 'reg_delete' && <RegularisationDeleteTab />}
      {tab === 'gp_mail' && <LeftGatePassMailTab />}
      {tab === 'bulkpresent' && <BulkMarkPresentTab />}
      {tab === 'kiosks'     && <KioskManagementTab />}
      {tab === 'att_import' && <AttendanceImportTab />}
      {tab === 'att_manual' && <ManualAttendanceTab />}
      {tab === 'att_transfer' && <AttendanceTransferTab />}
      {tab === 'notify'     && <NotifyTab />}
      {tab === 'notif_health' && <NotificationHealthTab />}
      {tab === 'walkthrough' && <WalkthroughTab />}
      {tab === 'email'      && <EmailTab />}
      {tab === 'hr_emails'  && <HrEmailTab adminFetch={adminFetch} />}
      {tab === 'ai'         && <AITab />}
      {tab === 'api'        && <ApiIntegrationTab />}
      {tab === 'audit'      && <AuditLogTab />}
      {tab === 'maintenance'&& <MaintenanceTab />}
      {tab === 'stats'    && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {typeCounts.map(({ type, count }) => (
            <div key={type} className="border rounded-xl p-4">
              <p className="font-semibold text-sm">{type}</p>
              <p className="text-2xl font-bold text-primary mt-1">{count}</p>
              <p className="text-xs text-muted-foreground">records</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
