import React, { useState, useEffect, useMemo } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Plus, Edit2, Trash2, Laptop, Monitor, Smartphone, Keyboard, Mouse, Headphones, Printer, Router, HardDrive, Usb, Cable, Search, CheckCircle2, AlertTriangle, Download, Package, Boxes, Tags, ArrowLeft, UserCheck, UserX, RotateCcw, Clock, FileText, PrinterIcon, Wrench, Upload, FileSpreadsheet, ChevronsUpDown, Check, Tv, Camera, Car, Phone, Wind, Flame, ScanLine, Server, Network, Tablet, Cpu, Wifi, Coffee, BookOpen, Hammer } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { toast } from 'sonner';
import { format } from 'date-fns';
import { fmtDate } from '@/lib/assetDates';
import AssetActivityLog from '@/components/assets/AssetActivityLog';
import AssetLetterDialog from '@/components/assets/AssetLetterDialog';
import AssetLettersHistory from '@/components/assets/AssetLettersHistory';
import { AssetSpecFields, CustomFieldsEditor, specValue } from '@/components/assets/AssetSpecFields';
import { al } from '@/lib/assetLetters';
import AssetHistoryDialog from '@/components/assets/AssetHistoryDialog';
import { matchesSearch, matchesFilters, isOverdue as overdueOn, detectHeaderRow, importDate, statusText, STATUS_OPTIONS } from '@/lib/assetRegister';
import { downloadBase64 } from '@/lib/download';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const TYPE_ICONS = {
  laptop: Laptop, monitor: Monitor, smartphone: Smartphone, keyboard: Keyboard,
  mouse: Mouse, headphones: Headphones, printer: Printer, router: Router,
  hard_drive: HardDrive, usb: Usb, cable: Cable, sim: Router,
  desktop: Monitor, tablet: Tablet, chair: Package, desk: Package, other: Package,
  tv: Tv, camera: Camera, vehicle: Car, phone: Phone, ac: Wind,
  fire_extinguisher: Flame, scanner: ScanLine, server: Server,
  network_switch: Network, projector: Tv, cpu: Cpu, wifi: Wifi,
  coffee_machine: Coffee, books: BookOpen, tools: Hammer,
};

const ICON_OPTIONS = [
  { value: 'laptop',           label: 'Laptop' },
  { value: 'desktop',          label: 'Desktop' },
  { value: 'monitor',          label: 'Monitor' },
  { value: 'tablet',           label: 'Tablet' },
  { value: 'smartphone',       label: 'Smartphone' },
  { value: 'phone',            label: 'Phone / Landline' },
  { value: 'keyboard',         label: 'Keyboard' },
  { value: 'mouse',            label: 'Mouse' },
  { value: 'headphones',       label: 'Headphones' },
  { value: 'printer',          label: 'Printer' },
  { value: 'scanner',          label: 'Scanner' },
  { value: 'router',           label: 'Router / Modem' },
  { value: 'network_switch',   label: 'Network Switch' },
  { value: 'server',           label: 'Server' },
  { value: 'cpu',              label: 'CPU / Tower' },
  { value: 'wifi',             label: 'WiFi Device' },
  { value: 'hard_drive',       label: 'Hard Drive / Storage' },
  { value: 'usb',              label: 'USB / Pen Drive' },
  { value: 'cable',            label: 'Cable / Accessory' },
  { value: 'sim',              label: 'SIM / Dongle' },
  { value: 'camera',           label: 'Camera / CCTV' },
  { value: 'projector',        label: 'Projector / TV' },
  { value: 'tv',               label: 'Television' },
  { value: 'vehicle',          label: 'Vehicle' },
  { value: 'ac',               label: 'AC / Air Conditioner' },
  { value: 'fire_extinguisher',label: 'Fire Extinguisher' },
  { value: 'coffee_machine',   label: 'Coffee Machine / Appliance' },
  { value: 'chair',            label: 'Chair / Furniture' },
  { value: 'desk',             label: 'Desk / Table' },
  { value: 'tools',            label: 'Tools / Equipment' },
  { value: 'books',            label: 'Books / Library' },
  { value: 'other',            label: 'Other' },
];

const STATUS_COLORS = {
  available: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  assigned: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  signed: 'bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300',
  under_repair: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
  discarded: 'bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-400',
  lost: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
};

// An asset assigned to an employee stays "in active use" whether or not they've
// completed the digital-signature acknowledgment yet — 'signed' is a sub-state
// of 'assigned', not a separate lifecycle branch, so counts/filters treat both alike.
const ACTIVE_ASSIGNMENT_STATUSES = ['assigned', 'signed'];

const CONDITION_COLORS = {
  new: 'bg-emerald-100 text-emerald-700', good: 'bg-green-100 text-green-700',
  fair: 'bg-yellow-100 text-yellow-700', poor: 'bg-orange-100 text-orange-700',
  damaged: 'bg-red-100 text-red-700',
};

function getTypeIcon(iconName) {
  const Icon = TYPE_ICONS[iconName] || Package;
  return Icon;
}

export default function AssetTracking() {
  const [assets, setAssets] = useState([]);
  const [assetTypes, setAssetTypes] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [invSearch, setInvSearch] = useState('');
  // user_ids of HR/admin/recruiter accounts — excluded from "assign to
  // employee" pickers since they're operators of the app, not employees.
  // NOT used to filter already-assigned asset name lookups (getEmployeeName).
  const [operatorUserIds, setOperatorUserIds] = useState(new Set());
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterCondition, setFilterCondition] = useState('all');
  const [filterDept, setFilterDept] = useState('all');
  const [historyAsset, setHistoryAsset] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [selectedTypeId, setSelectedTypeId] = useState(null);
  const [tab, setTab] = useState(() => { try { return new URLSearchParams(window.location.search).get('tab') || 'inventory'; } catch { return 'inventory'; } });
  const goTab = (t) => { setTab(t); try { const u = new URL(window.location.href); u.searchParams.set('tab', t); window.history.replaceState({}, '', u); } catch { /* ignore */ } };
  const [showAssetDialog, setShowAssetDialog] = useState(false);
  const [showTypeDialog, setShowTypeDialog] = useState(false);
  const [editingAsset, setEditingAsset] = useState(null);
  const [editingType, setEditingType] = useState(null);
  const [saving, setSaving] = useState(false);
  const [showReturnDialog, setShowReturnDialog] = useState(false);
  const [returningAsset, setReturningAsset] = useState(null);
  const [returnForm, setReturnForm] = useState({ returned_condition: 'good', returned_date: format(new Date(), 'yyyy-MM-dd'), notes: '', send_for_repair: false });
  const [showMaintenanceDialog, setShowMaintenanceDialog] = useState(false);
  const [editingMaintenance, setEditingMaintenance] = useState(null);
  const [maintenanceLogs, setMaintenanceLogs] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  const [selectedAssetForMaintenance, setSelectedAssetForMaintenance] = useState(null);
  const [maintenanceForm, setMaintenanceForm] = useState({
    asset_id: '', maintenance_type: 'repair', service_date: format(new Date(), 'yyyy-MM-dd'),
    completion_date: '', cost: '', vendor_name: '', description: '',
    status: 'pending', technician_notes: '', parts_replaced: '', warranty_covered: false,
  });
  const [bulkSelected, setBulkSelected] = useState(new Set());
  const [bulkEmployeeId, setBulkEmployeeId] = useState('');
  const [bulkEmpOpen, setBulkEmpOpen] = useState(false);
  const [assetAssignOpen, setAssetAssignOpen] = useState({});
  const [assetDialogEmpOpen, setAssetDialogEmpOpen] = useState(false);
  const [bulkAssigning, setBulkAssigning] = useState(false);
  const [assetForm, setAssetForm] = useState({
    asset_name: '', asset_type_id: '', serial_number: '', model_number: '',
    specification: '', accessories: '',
    assigned_to_user_id: '', assignment_date: '', return_date: '',
    condition: 'good', purchase_date: '', purchase_cost: '',
    warranty_expiry: '', status: 'available', notes: '',
    asset_id: '', is_temporary: false, temporary_reason: '', specs: {},
  });
  const [typeForm, setTypeForm] = useState({ name: '', code: '', icon: 'other', description: '', spec_category: '', custom_fields: [], is_common: false });
  const [schemas, setSchemas] = useState({ categories: {}, types: {} });   // specification schema per asset type (from the server)
  const [letters, setLetters] = useState([]);
  const [lettersLoading, setLettersLoading] = useState(false);
  const [showLetters, setShowLetters] = useState(false);
  const [letterDlg, setLetterDlg] = useState(null);   // { employee, assets, preselect, letter }
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importResults, setImportResults] = useState(null);

  useEffect(() => { loadData(); }, []);
  // employees sign while this page is open elsewhere: bring in new signatures and statuses when the tab is used again
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') { loadData(); } };
    document.addEventListener('visibilitychange', again); window.addEventListener('focus', again);
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('focus', again); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loadData = async () => {
    try {
      const [assetData, typeData, empData, logsData, activityData, users] = await Promise.all([
        base44.entities.Asset.list('-created_date', 10000),
        base44.entities.AssetType.filter({ is_active: true }, 'name'),
        base44.entities.Employee.list(),
        base44.entities.MaintenanceLog.list('-created_date', 5000),
        base44.entities.AssetActivityLog.list('-created_date', 500),
        base44.entities.User.list().catch(() => []),
      ]);
      setAssets(assetData);
      setAssetTypes(typeData);
      setEmployees(empData);
      const roleMap = {};
      users.forEach(u => { roleMap[u.id] = u.custom_role || u.role; });
      setOperatorUserIds(new Set(empData.filter(e => ['admin', 'hr', 'recruiter', 'gate_admin', 'front_desk_admin', 'ld_trainer'].includes(roleMap[e.user_id])).map(e => e.user_id)));
      setMaintenanceLogs(logsData);
      setActivityLogs(activityData);
    } catch (err) { console.error(err); }
    loadSpecsAndLetters();
    setLoading(false);
  };

  const loadSpecsAndLetters = async () => {
    try { const d = await al('al_schemas'); setSchemas({ categories: d.categories || {}, types: d.types || {} }); } catch (e) { console.error('al_schemas', e); }
    try { const d = await al('al_list'); setLetters(d.letters || []); } catch (e) { console.error('al_list', e); }
  };
  const reloadLetters = async () => { setLettersLoading(true); try { const d = await al('al_list'); setLetters(d.letters || []); } catch { /* keep the old list */ } setLettersLoading(false); };

  const getEmployeeName = (userId) => {
    if (!userId) return '—';
    if (userId === '__common__') return 'Common asset';
    return getEmployee(userId)?.display_name || 'Not in employee records';
  };

  const getEmployee = (userId) => {
    if (userId === '__common__') return { display_name: 'Common Asset', employee_code: 'SHARED', department: 'All', designation: 'Shared Asset' };
    // imported rows can carry the employee record's id instead of the login id
    return employees.find(e => e.user_id === userId) || employees.find(e => e.id === userId);
  };

  const getTypeName = (typeId) => {
    if (!typeId) return 'Unmapped';
    const t = assetTypes.find(at => at.id === typeId);
    return t?.name || 'Unknown';
  };

  // Group assets by type
  const groupedAssets = useMemo(() => {
    const groups = {};
    assetTypes.forEach(type => {
      const typeAssets = assets.filter(a => a.asset_type_id === type.id);
      groups[type.id] = {
        type,
        total: typeAssets.length,
        available: typeAssets.filter(a => a.status === 'available').length,
        assigned: typeAssets.filter(a => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)).length,
        underRepair: typeAssets.filter(a => a.status === 'under_repair').length,
        assets: typeAssets,
      };
    });
    // Handle legacy assets without asset_type_id
    const legacyAssets = assets.filter(a => !a.asset_type_id);
    if (legacyAssets.length > 0) {
      groups['_legacy'] = {
        type: { id: '_legacy', name: 'Legacy / Unmapped', code: 'LEG', icon: 'other' },
        total: legacyAssets.length,
        available: legacyAssets.filter(a => a.status === 'available').length,
        assigned: legacyAssets.filter(a => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)).length,
        underRepair: legacyAssets.filter(a => a.status === 'under_repair').length,
        assets: legacyAssets,
      };
    }
    return groups;
  }, [assets, assetTypes]);

  // Flat filtered list
  const today = format(new Date(), 'yyyy-MM-dd');
  const holderText = (a) => {
    if (!a.assigned_to_user_id) return '';
    const e = getEmployee(a.assigned_to_user_id);
    return [e?.display_name, e?.employee_code, e?.department].filter(Boolean).join(' ');
  };
  const holderDept = (a) => (a.assigned_to_user_id && a.assigned_to_user_id !== '__common__' ? employees.find(e => e.user_id === a.assigned_to_user_id)?.department || '' : '');
  const departments = useMemo(() => [...new Set(assets.map(holderDept).filter(Boolean))].sort(), [assets, employees]);
  const filteredAssets = useMemo(() => assets.filter(a => matchesSearch(a, search, holderText(a))
    && matchesFilters(a, { status: filterStatus, condition: filterCondition, typeId: selectedTypeId, department: filterDept }, holderDept(a), today)),
  [assets, employees, search, filterStatus, filterCondition, filterDept, selectedTypeId]);

  const stats = useMemo(() => ({
    total: assets.length,
    assigned: assets.filter(a => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)).length,
    available: assets.filter(a => a.status === 'available').length,
    underRepair: assets.filter(a => a.status === 'under_repair').length,
    overdueReturns: assets.filter(a => overdueOn(a, today)).length,
  }), [assets]);

  // --- Asset Type Management ---
  const openNewType = () => {
    setEditingType(null);
    setTypeForm({ name: '', code: '', icon: 'other', description: '', spec_category: '', custom_fields: [], is_common: false });
    setShowTypeDialog(true);
  };

  const openEditType = (type) => {
    setEditingType(type);
    setTypeForm({ name: type.name, code: type.code, icon: type.icon || 'other', description: type.description || '', spec_category: type.spec_category || '', custom_fields: type.custom_fields || [], is_common: !!type.is_common });
    setShowTypeDialog(true);
  };

  const handleSaveType = async () => {
    if (!typeForm.name.trim() || !typeForm.code.trim()) { toast.error('Name and code are required'); return; }
    if ((typeForm.custom_fields || []).some(f => !String(f.label || '').trim())) { toast.error('Give every custom field a name (or remove it)'); return; }
    setSaving(true);
    try {
      if (editingType) {
        await base44.entities.AssetType.update(editingType.id, typeForm);
        toast.success('Asset type updated');
      } else {
        await base44.entities.AssetType.create({ ...typeForm, is_active: true });
        toast.success('Asset type created');
      }
      setShowTypeDialog(false);
      loadData();
    } catch { toast.error('Error saving asset type'); }
    setSaving(false);
  };

  const handleDeleteType = async (type) => {
    const count = assets.filter(a => a.asset_type_id === type.id).length;
    if (count > 0) {
      toast.error(`Cannot delete "${type.name}" — ${count} asset(s) still exist under this type`);
      return;
    }
    if (!confirm(`Delete asset type "${type.name}"?`)) return;
    try {
      await base44.entities.AssetType.delete(type.id);
      toast.success('Asset type deleted');
      loadData();
    } catch (e) { toast.error(e?.message || 'Could not delete the asset type'); }
  };

  // --- Asset Management ---
  const generateAssetId = (typeId) => {
    const type = assetTypes.find(t => t.id === typeId);
    const prefix = type?.code || 'AST';
    const existing = assets.filter(a => a.asset_type_id === typeId && a.asset_id?.startsWith(prefix));
    const maxNum = existing.reduce((max, a) => {
      const num = parseInt(a.asset_id?.replace(prefix + '-', '')) || 0;
      return Math.max(max, num);
    }, 0);
    return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
  };

  const openNewAsset = (typeId) => {
    setEditingAsset(null);
    const autoId = typeId ? generateAssetId(typeId) : '';
    setAssetForm({
      asset_id: autoId,
      asset_name: '', asset_type_id: typeId || '', serial_number: '', model_number: '',
      specification: '', accessories: '',
      assigned_to_user_id: '', assignment_date: '', return_date: '', common_location: '',
      condition: 'good', purchase_date: '', purchase_cost: '',
      warranty_expiry: '', status: 'available', notes: '',
      is_temporary: false, temporary_reason: '', specs: {}, vendor_name: '', invoice_number: '', ownership: '',
    });
    setSelectedTypeId(typeId || null);
    setShowAssetDialog(true);
  };

  const openEditAsset = (asset) => {
    setEditingAsset(asset);
    setAssetForm({
      asset_id: asset.asset_id || '',
      asset_name: asset.asset_name || '', asset_type_id: asset.asset_type_id || '',
      serial_number: asset.serial_number || '', model_number: asset.model_number || '',
      specification: asset.specification || '', accessories: asset.accessories || '',
      assigned_to_user_id: asset.assigned_to_user_id || '', assignment_date: asset.assignment_date || '',
      return_date: asset.return_date || '', condition: asset.condition || 'good',
      purchase_date: asset.purchase_date || '', purchase_cost: asset.purchase_cost || '',
      warranty_expiry: asset.warranty_expiry || '', status: asset.status || 'available', notes: asset.notes || '',
      is_temporary: asset.is_temporary || false, temporary_reason: asset.temporary_reason || '',
      specs: { ...(asset.specs || {}) }, common_location: asset.common_location || '',
      vendor_name: asset.vendor_name || '', invoice_number: asset.invoice_number || '', ownership: asset.ownership || '',
    });
    setShowAssetDialog(true);
  };

  const handleAssetFormTypeChange = (typeId) => {
    const newForm = { ...assetForm, asset_type_id: typeId };
    // Auto-generate ID when type changes on new asset
    if (!editingAsset && typeId) {
      newForm.asset_id = generateAssetId(typeId);
    }
    setAssetForm(newForm);
  };

  const handleSaveAsset = async () => {
    if (!assetForm.asset_type_id) { toast.error('Asset type is required'); return; }
    const schema = schemas.types[assetForm.asset_type_id];
    const isCommonType = !!assetTypes.find(t => t.id === assetForm.asset_type_id)?.is_common;
    if (isCommonType && assetForm.status !== 'under_repair' && assetForm.status !== 'discarded' && !String(assetForm.common_location || '').trim() && assetForm.assigned_to_user_id === '__common__') { toast.error('Say where this common asset is assigned (e.g. Reception, Conference Room 2, Production Floor)'); return; }
    // The name defaults to "Brand Model" when left blank, so a phone or laptop needs no double typing.
    const autoName = [assetForm.specs?.brand || assetForm.specs?.make, assetForm.specs?.model_name || assetForm.specs?.vehicle_model || assetForm.specs?.item_description].filter(Boolean).join(' ').trim();
    const finalName = (assetForm.asset_name || '').trim() || autoName;
    if (!finalName) { toast.error('Asset name is required'); return; }
    const missing = (schema?.fields || []).filter(f => f.required && !String(specValue(assetForm, f)).trim());
    if (!editingAsset && missing.length) { toast.error(`${missing[0].label} is required${missing.length > 1 ? ` (and ${missing.length - 1} more)` : ''}`); return; }
    setSaving(true);
    try {
      const type = assetTypes.find(t => t.id === assetForm.asset_type_id);
      const data = {
        ...assetForm,
        asset_name: finalName,
        purchase_cost: parseFloat(assetForm.purchase_cost) || 0,
        asset_type_name: type?.name || '',
      };
      if (!editingAsset && !data.asset_id) {
        data.asset_id = generateAssetId(data.asset_type_id);
      }
      data.asset_id = String(data.asset_id || '').trim();
      if (data.asset_id && assets.some(a => a.id !== editingAsset?.id && String(a.asset_id || '').toLowerCase() === data.asset_id.toLowerCase())) {
        toast.error(`Asset ID ${data.asset_id} is already used by another asset`);
        setSaving(false);
        return;
      }
      // 'signed' is a sub-state of 'assigned' (the employee acknowledged the hand-over): editing other details must not undo it.
      if (isCommonType) {
        // a common asset belongs to a PLACE: no employee, no letter, no digital signature
        const place = String(assetForm.common_location || '').trim();
        data.common_location = place; data.assigned_to_user_id = place ? '__common__' : '';
        if (!['under_repair', 'discarded', 'lost'].includes(data.status)) data.status = place ? 'assigned' : 'available';
      } else { data.common_location = ''; if (data.assigned_to_user_id === '__common__') data.assigned_to_user_id = ''; }
      // Under repair / discarded / lost are chosen by the user; anything else follows from whether someone holds the asset.
      if (['discarded', 'lost'].includes(data.status)) { data.assigned_to_user_id = ''; data.common_location = ''; }
      else if (isCommonType || data.status === 'under_repair') { /* kept as chosen */ }
      else if (data.assigned_to_user_id) data.status = (editingAsset?.status === 'signed' && editingAsset.assigned_to_user_id === data.assigned_to_user_id) ? 'signed' : 'assigned';
      else data.status = 'available';

      let savedId = editingAsset?.id;
      if (editingAsset) {
        await base44.entities.Asset.update(editingAsset.id, data);
        toast.success('Asset updated');
      } else {
        const created = await base44.entities.Asset.create(data);
        savedId = created?.id;
        toast.success('Asset added');
      }
      setShowAssetDialog(false);
      await loadData();
      // Registered / assigned in one go: offer the handover letter straight away.
      const newlyAssigned = data.assigned_to_user_id && data.assigned_to_user_id !== '__common__' && data.assigned_to_user_id !== editingAsset?.assigned_to_user_id;
      if (newlyAssigned && savedId) openLetterFor(data.assigned_to_user_id, [savedId], [{ ...data, id: savedId }]);
    } catch (e) { toast.error(e?.message && e.message !== 'Not Found' ? e.message : 'Error saving asset'); }
    setSaving(false);
  };

  const handleDeleteAsset = async (id, name) => {
    if (!confirm(`Delete asset "${name}"?`)) return;
    try {
      await base44.entities.Asset.delete(id);
      toast.success('Asset deleted');
      loadData();
    } catch (e) { toast.error(e?.message || 'Could not delete the asset'); }
  };

  const handleAssignEmployee = async (asset, userId) => {
    const isCommon = userId === '__common__';
    const name = isCommon ? 'Common Asset Pool' : (employees.find(e => e.user_id === userId)?.display_name || 'employee');
    if (!confirm(`Assign ${asset.asset_name} to ${name}?`)) return;
    try {
      await base44.entities.Asset.update(asset.id, {
        assigned_to_user_id: userId,
        status: 'assigned',
        assignment_date: format(new Date(), 'yyyy-MM-dd'),
      });
      toast.success(`Asset assigned to ${name}`);
      await loadData();
      if (!isCommon) openLetterFor(userId, [asset.id], [{ ...asset, assigned_to_user_id: userId, status: 'assigned', assignment_date: format(new Date(), 'yyyy-MM-dd') }]);
    } catch (e) { toast.error(e?.message || 'Error assigning asset'); }
  };

  // A common asset is assigned to a PLACE: ask where, and record it (no employee, no letter).
  const handleAssignCommon = async (asset) => {
    const place = window.prompt(`Where is "${asset.asset_name}" assigned?\n(e.g., Reception, Conference Room 2, Production Floor)`, asset.common_location || '');
    if (place === null) return;
    if (!place.trim()) { toast.error('Enter the location'); return; }
    try {
      await base44.entities.Asset.update(asset.id, { assigned_to_user_id: '__common__', common_location: place.trim(), status: 'assigned', assignment_date: format(new Date(), 'yyyy-MM-dd') });
      toast.success(`${asset.asset_name} assigned to ${place.trim()}`);
      loadData();
    } catch { toast.error('Could not save the location'); }
  };

  const openReturnDialog = (asset) => {
    setReturningAsset(asset);
    setReturnForm({ returned_condition: ['new', 'good', 'fair', 'poor', 'damaged'].includes(asset.condition) ? asset.condition : 'good', returned_date: format(new Date(), 'yyyy-MM-dd'), notes: '', send_for_repair: false });
    setShowReturnDialog(true);
  };

  const handleConfirmReturn = async () => {
    if (!returningAsset) return;
    setSaving(true);
    try {
      const remarks = returnForm.notes.trim();
      await base44.entities.Asset.update(returningAsset.id, {
        assigned_to_user_id: '',
        status: returnForm.send_for_repair ? 'under_repair' : 'available',
        condition: returnForm.returned_condition,
        returned_condition: returnForm.returned_condition,
        returned_date: returnForm.returned_date,
        return_notes: remarks,
        assignment_date: '',
        return_date: '',
        common_location: '',
        is_temporary: false,
        temporary_reason: '',
        ...(remarks ? { notes: `${returningAsset.notes ? returningAsset.notes + '\n' : ''}Returned ${returnForm.returned_date}: ${remarks}` } : {}),
      });
      toast.success(`${returningAsset.asset_name} returned successfully`);
      setShowReturnDialog(false);
      loadData();
    } catch (e) { toast.error(e?.message || 'Error returning asset'); }
    setSaving(false);
  };

  // Takes an asset out of use (or brings it back), keeping its record and history.
  const setAssetStatus = async (asset, status, question) => {
    if (question && !confirm(question)) return;
    try {
      await base44.entities.Asset.update(asset.id, { status });
      toast.success(`${asset.asset_name} updated`);
      loadData();
    } catch (e) { toast.error(e?.message || 'Could not change the status'); }
  };

  // Hands an asset straight from one employee to another; the history keeps both periods.
  const handleTransfer = async (asset, userId) => {
    const name = employees.find(e => e.user_id === userId)?.display_name || 'employee';
    if (!confirm(`Transfer ${asset.asset_name} from ${getEmployeeName(asset.assigned_to_user_id)} to ${name}?`)) return;
    try {
      const patch = { assigned_to_user_id: userId, status: 'assigned', assignment_date: today };
      await base44.entities.Asset.update(asset.id, patch);
      toast.success(`Asset transferred to ${name}`);
      await loadData();
      openLetterFor(userId, [asset.id], [{ ...asset, ...patch }]);
    } catch (e) { toast.error(e?.message || 'Error transferring asset'); }
  };

  const handleUnassignAsset = async (asset) => {
    if (!confirm(`Unassign ${asset.asset_name}?`)) return;
    try {
      await base44.entities.Asset.update(asset.id, {
        assigned_to_user_id: '',
        status: 'available',
        assignment_date: '',
        return_date: '',
        common_location: '',
      });
      toast.success('Asset unassigned');
      loadData();
    } catch (e) { toast.error(e?.message || 'Error unassigning asset'); }
  };

  // --- Bulk Selection ---
  const toggleBulkSelect = (assetId) => {
    setBulkSelected(prev => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId); else next.add(assetId);
      return next;
    });
  };

  const selectAllFiltered = () => {
    const selectable = filteredAssets.filter(a => a.status === 'available');
    if (selectable.length === 0) return;
    const allSelected = selectable.every(a => bulkSelected.has(a.id));
    setBulkSelected(new Set(allSelected ? [] : selectable.map(a => a.id)));
  };

  const clearBulkSelection = () => { setBulkSelected(new Set()); setBulkEmployeeId(''); };

  const handleBulkAssign = async () => {
    if (bulkSelected.size === 0 || !bulkEmployeeId) return;
    const emp = getEmployee(bulkEmployeeId);
    if (!emp) { toast.error('Employee not found'); return; }
    const commonTypeIds = new Set(assetTypes.filter(t => t.is_common).map(t => t.id));
    const selectedAssets = assets.filter(a => bulkSelected.has(a.id) && a.status === 'available' && !commonTypeIds.has(a.asset_type_id));
    if (selectedAssets.length === 0) { toast.error(assets.some(a => bulkSelected.has(a.id) && commonTypeIds.has(a.asset_type_id)) ? 'Common assets are assigned to a place, not a person — use “Set location” on each' : 'No available assets selected'); return; }
    setBulkAssigning(true);
    try {
      const today = format(new Date(), 'yyyy-MM-dd');
      await Promise.all(selectedAssets.map(a =>
        base44.entities.Asset.update(a.id, { assigned_to_user_id: bulkEmployeeId, status: 'assigned', assignment_date: today })
      ));
      toast.success(`${selectedAssets.length} asset(s) assigned to ${emp.display_name}`);
      const updatedAssets = selectedAssets.map(a => ({ ...a, assigned_to_user_id: bulkEmployeeId, status: 'assigned', assignment_date: today }));
      const empId = bulkEmployeeId;
      clearBulkSelection();
      await loadData();
      openLetterFor(empId, updatedAssets.map(a => a.id), updatedAssets);
    } catch { toast.error('Error assigning assets'); }
    setBulkAssigning(false);
  };

  // Opens the letter dialog for an employee. `justAssigned` covers assets whose assignment was saved a moment ago (state not yet refreshed).
  const openLetterFor = (userId, preselect, justAssigned = []) => {
    const emp = getEmployee(userId);
    if (!emp) { toast.error('Employee record not found'); return; }
    const byId = new Map();
    assets.filter(a => a.assigned_to_user_id === userId && ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)).forEach(a => byId.set(a.id, a));
    justAssigned.forEach(a => byId.set(a.id, { ...(byId.get(a.id) || {}), ...a }));
    const list = [...byId.values()];
    if (!list.length) { toast.error('No assets assigned to this employee'); return; }
    const want = [...preselect].sort().join('|');
    // The exact same set of assets already has an up-to-date letter on record: open that one instead of numbering a duplicate.
    const existing = letters.find(l => l.user_id === userId && !['superseded', 'cancelled'].includes(l.status) && !l.outdated && [...(l.asset_ids || [])].sort().join('|') === want);
    setLetterDlg({ employee: { user_id: userId, display_name: emp.display_name, employee_code: emp.employee_code }, assets: list, preselect, letter: existing || null });
  };

  // --- Maintenance Log Management ---
  const openMaintenanceDialog = (asset) => {
    setSelectedAssetForMaintenance(asset);
    setEditingMaintenance(null);
    setMaintenanceForm({
      asset_id: asset.id, maintenance_type: 'repair', service_date: format(new Date(), 'yyyy-MM-dd'),
      completion_date: '', cost: '', vendor_name: '', description: '',
      status: 'pending', technician_notes: '', parts_replaced: '', warranty_covered: false,
    });
    setShowMaintenanceDialog(true);
  };

  const openEditMaintenance = (log) => {
    setEditingMaintenance(log);
    setSelectedAssetForMaintenance(assets.find(a => a.id === log.asset_id));
    setMaintenanceForm({
      asset_id: log.asset_id, maintenance_type: log.maintenance_type || 'repair',
      service_date: log.service_date || '', completion_date: log.completion_date || '',
      cost: log.cost || '', vendor_name: log.vendor_name || '',
      description: log.description || '', status: log.status || 'pending',
      technician_notes: log.technician_notes || '', parts_replaced: log.parts_replaced || '',
      warranty_covered: log.warranty_covered || false,
    });
    setShowMaintenanceDialog(true);
  };

  const handleSaveMaintenance = async () => {
    if (!maintenanceForm.asset_id || !maintenanceForm.maintenance_type || !maintenanceForm.service_date) {
      toast.error('Asset, type and service date are required'); return;
    }
    if (maintenanceForm.completion_date && maintenanceForm.completion_date < maintenanceForm.service_date) { toast.error('The completion date cannot be before the service date'); return; }
    setSaving(true);
    try {
      const data = { ...maintenanceForm, cost: parseFloat(maintenanceForm.cost) || 0 };
      if (editingMaintenance) {
        await base44.entities.MaintenanceLog.update(editingMaintenance.id, data);
        toast.success('Maintenance log updated');
      } else {
        await base44.entities.MaintenanceLog.create(data);
        toast.success('Maintenance log added');
      }
      setShowMaintenanceDialog(false);
      loadData();
    } catch (e) { toast.error(e?.message || 'Error saving maintenance log'); }
    setSaving(false);
  };

  const handleDeleteMaintenance = async (logId) => {
    if (!confirm('Delete this maintenance log?')) return;
    try {
      await base44.entities.MaintenanceLog.delete(logId);
      toast.success('Maintenance log deleted');
      loadData();
    } catch (e) { toast.error(e?.message || 'Could not delete the record'); }
  };

  const maintenanceTypeColors = {
    repair: 'bg-red-100 text-red-800', service: 'bg-blue-100 text-blue-800',
    upgrade: 'bg-purple-100 text-purple-800', inspection: 'bg-green-100 text-green-800',
    replacement: 'bg-orange-100 text-orange-800', other: 'bg-gray-100 text-gray-800',
  };
  const maintenanceStatusColors = {
    pending: 'bg-yellow-100 text-yellow-800', in_progress: 'bg-blue-100 text-blue-800',
    completed: 'bg-green-100 text-green-800', cancelled: 'bg-gray-100 text-gray-800',
  };

  const handlePrintLetter = (asset) => openLetterFor(asset.assigned_to_user_id, [asset.id]);

  // --- Bulk Import ---
  // Parses arbitrary multi-sheet asset registers (e.g. the real "IT Assets
  // Details.xlsx" master — separate sheets per category like "Owned V5
  // Laptops", "Rented Desktops", "Switch Hub", "Mouse details", each with
  // its own slightly different column layout) as well as the single-sheet
  // template this page generates itself. Every sheet in the workbook is
  // scanned; a sheet with no recognizable header row is skipped rather than
  // failing the whole import.
  const handleImportFileSelect = (e) => {
    const f = e.target.files?.[0];
    if (f) setImportFile(f);
  };

  // "Owned V5 Laptops" -> "V5 Laptops", "Switch Hub" -> "Switch Hub" — used
  // as the asset category for sheets with no per-row System/Category column.
  const sheetCategoryHint = (sheetName) => sheetName.replace(/^\s*(owned|rented)\s+/i, '').trim() || sheetName;

  const parseWorkbookToRows = (wb, XLSX) => {
    const parsed = [];
    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      const rawRows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
      const header = detectHeaderRow(rawRows);
      if (!header) continue;
      const { rowIdx, colMap } = header;
      const get = (field, row) => (colMap[field] !== undefined ? row[colMap[field]] : '');

      for (let r = rowIdx + 1; r < rawRows.length; r++) {
        const row = rawRows[r] || [];
        if (!row.some(c => String(c ?? '').trim() !== '')) continue; // fully blank row

        const personName  = String(get('personName', row) || '').trim();
        const serial       = String(get('serial', row) || '').trim();
        const legacyName   = String(get('assetNameLegacy', row) || '').trim();
        const categoryRaw  = String(get('category', row) || '').trim();
        if (!personName && !serial && !legacyName && !categoryRaw) continue; // nothing usable on this row

        parsed.push({
          sheetName,
          personName,
          hasCategoryColumn: !!categoryRaw,
          designation: String(get('designation', row) || '').trim(),
          department: String(get('department', row) || '').trim(),
          category: categoryRaw || sheetCategoryHint(sheetName),
          usageState: String(get('usageState', row) || '').trim(),
          location: String(get('location', row) || '').trim(),
          quantity: Math.max(1, Math.min(50, parseInt(get('quantity', row)) || 1)),
          serial,
          spec: String(get('spec', row) || '').trim(),
          productId: String(get('productId', row) || '').trim(),
          ownership: String(get('ownership', row) || '').trim(),
          letterIssued: String(get('letterIssued', row) || '').trim(),
          purchaseDate: importDate(get('putToDate', row)),
          assignmentDate: importDate(get('handoverDate', row)),
          assetNameLegacy: legacyName,
          purchaseCost: parseFloat(get('purchaseCost', row)) || 0,
          warrantyExpiry: importDate(get('warrantyExpiry', row)),
          vendor: String(get('vendor', row) || '').trim(),
          invoice: String(get('invoice', row) || '').trim(),
          notes: String(get('notesCol', row) || '').trim(),
          condition: String(get('condition', row) || '').trim(),
        });
      }
    }
    return parsed;
  };

  const handleImport = async () => {
    if (!importFile) return;
    setImporting(true);
    setImportResults(null);
    try {
      const buf = await importFile.arrayBuffer();
      // Loaded on demand — xlsx is a ~430KB chunk this page shouldn't pay
      // for until someone actually clicks Import.
      const XLSX = await import('xlsx');
      const wb = XLSX.read(buf, { type: 'array', cellDates: true });
      const rows = parseWorkbookToRows(wb, XLSX);
      if (rows.length === 0) {
        setImportResults({ success: 0, errors: ['No recognizable asset rows found in any sheet. Expected columns like Name, Department, System/Category, Serial Number.'] });
        setImporting(false);
        return;
      }

      // Local mutable copies so newly auto-created asset types / generated
      // asset IDs are visible to later rows in the same import, without
      // waiting for a full loadData() round-trip after every row.
      const localTypes = [...assetTypes];
      const usedCodes = new Set(localTypes.map(t => (t.code || '').toUpperCase()));
      const idCounters = {}; // prefix -> next number
      localTypes.forEach(t => {
        assets.filter(a => a.asset_type_id === t.id).forEach(a => {
          const n = parseInt(String(a.asset_id || '').replace(`${t.code}-`, '')) || 0;
          idCounters[t.code] = Math.max(idCounters[t.code] || 0, n);
        });
      });

      const genCode = (name) => {
        let base = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'AST';
        let code = base, n = 1;
        while (usedCodes.has(code)) code = `${base}${++n}`;
        usedCodes.add(code);
        return code;
      };

      const findOrCreateType = async (categoryName) => {
        const clean = categoryName.trim().replace(/\s+/g, ' ');
        let type = localTypes.find(t => t.name?.toLowerCase() === clean.toLowerCase());
        if (type) return type;
        const code = genCode(clean);
        const created = await base44.entities.AssetType.create({ name: clean, code, icon: 'other', description: 'Auto-created during bulk import', is_active: true });
        localTypes.push(created);
        return created;
      };

      const nextAssetId = (type) => {
        const n = (idCounters[type.code] || 0) + 1;
        idCounters[type.code] = n;
        return `${type.code}-${String(n).padStart(3, '0')}`;
      };

      let success = 0;
      const errors = [];

      for (const row of rows) {
        try {
          const emp = row.personName
            ? employees.find(e => e.display_name?.trim().toLowerCase() === row.personName.toLowerCase())
            : null;
          // See baseName below for why an unmatched Name on a column-less
          // sheet is treated as the item label rather than the category.
          const effectiveCategory = (!emp && !row.hasCategoryColumn && row.personName) ? row.personName : row.category;
          const type = await findOrCreateType(effectiveCategory);

          const noteParts = [];
          if (row.usageState) noteParts.push(`Status: ${row.usageState}`);
          if (row.productId) noteParts.push(`Product ID: ${row.productId}`);
          if (row.letterIssued) noteParts.push(`Letter Issued: ${row.letterIssued}`);
          if (!emp && row.personName) noteParts.push(`Recorded name: ${row.personName}`);
          if (row.designation && !emp) noteParts.push(`Designation: ${row.designation}`);
          if (row.location) noteParts.push(`Location: ${row.location}`);
          if (row.notes) noteParts.push(row.notes);
          noteParts.push(`Imported from "${row.sheetName}" sheet`);

          // When a sheet has no explicit category/System column, "Name" is
          // sometimes the item label itself (e.g. "Pendrive", "D-Link") on
          // sheets of mixed IT accessories, not a person — and no employee
          // will ever match those. Prefer that label over the generic
          // sheet-name fallback so "Pendrive" doesn't get filed as a
          // type named after the worksheet tab.
          const baseName = row.assetNameLegacy
            || [effectiveCategory, row.spec].filter(Boolean).join(' - ')
            || effectiveCategory;

          for (let i = 0; i < row.quantity; i++) {
            const data = {
              asset_id: '',
              asset_name: row.quantity > 1 ? `${baseName} (${i + 1}/${row.quantity})` : baseName,
              asset_type_id: type.id,
              asset_type_name: type.name,
              serial_number: row.quantity > 1 && row.serial ? `${row.serial}-${i + 1}` : row.serial,
              model_number: row.spec || '',
              condition: ['new', 'good', 'fair', 'poor', 'damaged'].includes(row.condition.toLowerCase()) ? row.condition.toLowerCase() : 'good',
              purchase_date: row.purchaseDate || '',
              purchase_cost: row.purchaseCost || 0,
              warranty_expiry: row.warrantyExpiry || '',
              vendor_name: row.vendor, invoice_number: row.invoice, ownership: row.ownership,
              notes: noteParts.join(' | '),
              status: emp ? 'assigned' : 'available',
              ...(emp ? { assigned_to_user_id: emp.user_id, assignment_date: row.assignmentDate || row.purchaseDate || '' } : {}),
            };
            data.asset_id = nextAssetId(type);
            await base44.entities.Asset.create(data);
            success++;
          }
        } catch (e) {
          errors.push(`${row.sheetName} — ${row.personName || row.category}: ${e.message}`);
        }
      }

      setImportResults({ success, errors });
      if (success > 0) loadData();
    } catch (err) {
      setImportResults({ success: 0, errors: [err.message || 'Import failed'] });
    }
    setImporting(false);
  };

  const resetImport = () => {
    setImportFile(null);
    setImportResults(null);
  };

  const handleDownloadTemplate = () => {
    const headers = ['asset_name', 'asset_type_name', 'serial_number', 'model_number', 'condition', 'purchase_date', 'purchase_cost', 'warranty_expiry', 'vendor_name', 'invoice_number', 'notes'];
    const sampleTypeNames = assetTypes.length > 0
      ? assetTypes.slice(0, 3).map(t => t.name)
      : ['Laptop', 'Monitor', 'Chair'];
    const rows = [
      { asset_name: 'Dell Latitude 5420', asset_type_name: sampleTypeNames[0] || 'Laptop', serial_number: 'SN-LAP-001', model_number: 'Latitude 5420', condition: 'good', purchase_date: '2024-01-15', purchase_cost: 65000, warranty_expiry: '2027-01-15', notes: 'Sample entry - replace with real data' },
      { asset_name: 'Dell 24" Monitor', asset_type_name: sampleTypeNames[1] || sampleTypeNames[0] || 'Monitor', serial_number: 'SN-MON-002', model_number: 'P2422H', condition: 'new', purchase_date: '2024-03-10', purchase_cost: 12000, warranty_expiry: '2027-03-10', notes: 'Sample entry - replace with real data' },
      { asset_name: 'Office Chair', asset_type_name: sampleTypeNames[2] || sampleTypeNames[0] || 'Chair', serial_number: 'SN-CHR-003', model_number: 'ErgoPro', condition: 'fair', purchase_date: '2023-11-20', purchase_cost: 8500, warranty_expiry: '2025-11-20', notes: 'Sample entry - replace with real data' },
    ];
    exportToCSV('Asset_Import_Template.csv', headers, rows);
  };

  // --- Bulk Export ---
  const exportToCSV = (filename, headers, rows) => {
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [headers.map(escape).join(','), ...rows.map(r => headers.map(h => escape(r[h])).join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
    toast.success(`${filename} downloaded`);
  };

  // The Excel workbook is built by the server, which holds the specifications, history, repairs and letters.
  const handleExport = async (list, label) => {
    if (list && list.length === 0) { toast.error(`No ${label} assets to export`); return; }
    setExporting(true);
    try {
      const d = await al('al_export', list ? { asset_ids: list.map(a => a.id) } : {});
      downloadBase64(d.base64, list ? d.filename.replace('Assets', `Assets_${label}`) : d.filename);
      toast.success(`${d.count} asset(s) exported`);
    } catch (e) { toast.error(e?.message || 'Export failed'); }
    setExporting(false);
  };

  const handlePrintAllForEmployee = (userId) => {
    const empAssets = assets.filter(a => a.assigned_to_user_id === userId && ACTIVE_ASSIGNMENT_STATUSES.includes(a.status));
    openLetterFor(userId, empAssets.map(a => a.id));
  };

  if (loading) return <div className="flex items-center justify-center h-64"><Loader2 className="w-8 h-8 animate-spin" /></div>;

  return (
    <div className="min-h-screen bg-background p-4 md:p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Asset Tracking</h1>
            <p className="text-muted-foreground text-sm mt-1">Inventory management — track and assign company assets</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" disabled={exporting}>{exporting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}Export Excel</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => handleExport(null, 'all')}>Everything (all assets)</DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport(filteredAssets, 'filtered')}>Current search and filters ({filteredAssets.length})</DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport(assets.filter(a => a.status === 'available'), 'available')}>Available only</DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport(assets.filter(a => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)), 'assigned')}>Assigned only</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" onClick={() => setShowImportDialog(true)}><Upload className="w-4 h-4 mr-2" />Import</Button>
            <Button variant="outline" onClick={() => { setShowLetters(true); reloadLetters(); }}><FileText className="w-4 h-4 mr-2" />Letters{letters.some(l => l.outdated) && <Badge className="ml-1.5 bg-amber-100 text-amber-800 text-[10px]">{letters.filter(l => l.outdated).length}</Badge>}</Button>
            <Button variant="outline" onClick={openNewType}><Tags className="w-4 h-4 mr-2" />Types</Button>
            <Button onClick={() => openNewAsset(null)}><Plus className="w-4 h-4 mr-2" />Add Asset</Button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: 'Total Assets', value: stats.total, icon: Boxes, color: 'text-primary', bg: 'bg-blue-50 dark:bg-blue-900/20', go: () => { setSelectedTypeId(null); setFilterStatus('all'); goTab('all'); } },
            { label: 'Available', value: stats.available, icon: CheckCircle2, color: 'text-green-600', bg: 'bg-green-50 dark:bg-green-900/20', go: () => { setSelectedTypeId(null); setFilterStatus('available'); goTab('all'); } },
            { label: 'Assigned', value: stats.assigned, icon: UserCheck, color: 'text-primary', bg: 'bg-blue-50 dark:bg-blue-900/20', go: () => goTab('assignments') },
            { label: 'Under Repair', value: stats.underRepair, icon: AlertTriangle, color: 'text-yellow-600', bg: 'bg-yellow-50 dark:bg-yellow-900/20', go: () => { setSelectedTypeId(null); setFilterStatus('under_repair'); goTab('all'); } },
            { label: 'Overdue Returns', value: stats.overdueReturns, icon: AlertTriangle, color: 'text-red-600', bg: 'bg-red-50 dark:bg-red-900/20', go: () => { setSelectedTypeId(null); setFilterStatus('overdue'); goTab('all'); } },
          ].map(s => (
            <Card key={s.label} className={`${s.bg} border-0 ${s.go ? 'cursor-pointer hover:shadow-md transition-shadow' : ''}`} onClick={s.go}>
              <CardContent className="p-4 flex items-center gap-3">
                <s.icon className={`w-5 h-5 ${s.color}`} />
                <div><p className={`text-2xl font-bold ${s.color}`}>{s.value}</p><p className="text-xs text-muted-foreground">{s.label}</p></div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Sections: each job has its own easy-to-reach tab */}
        <div className="flex gap-1 border-b overflow-x-auto" role="tablist" aria-label="Asset sections">
          {[['inventory', 'Inventory', Boxes, `${assetTypes.length} types`], ['assignments', 'Employee assignments', UserCheck, (() => { const n = new Set(assets.filter(a => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status) && a.assigned_to_user_id && a.assigned_to_user_id !== '__common__').map(a => a.assigned_to_user_id)).size; return `${n} employee${n === 1 ? '' : 's'}`; })()], ['all', 'All assets', Package, `${assets.length}`], ['maintenance', 'Maintenance & activity', Wrench, '']].map(([id, label, Icon, count]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => goTab(id)}
              className={`shrink-0 px-4 py-2.5 text-sm flex items-center gap-2 border-b-2 -mb-px transition-colors ${tab === id ? 'border-primary text-primary font-semibold' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
              <Icon className="w-4 h-4" />{label}{count && <span className="text-[11px] rounded-full bg-muted px-2 py-0.5 text-muted-foreground">{count}</span>}
            </button>
          ))}
        </div>

        {/* Overdue Return Alerts */}
        {stats.overdueReturns > 0 && (
          <Card className="border-red-200 bg-red-50/50 dark:bg-red-900/10">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2 text-red-700">
                <AlertTriangle className="w-5 h-5" /> Overdue Returns ({stats.overdueReturns})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {assets.filter(a => overdueOn(a, today)).slice(0, 5).map(a => (
                  <div key={a.id} className="flex items-center justify-between gap-2 flex-wrap text-sm bg-white dark:bg-gray-800 rounded p-2 border">
                    <span className="font-medium min-w-0 break-words">{a.asset_id} — {a.asset_name}</span>
                    <span className="text-gray-500 min-w-0 break-words">{getEmployeeName(a.assigned_to_user_id)}</span>
                    <Badge className="bg-red-100 text-red-800 shrink-0">Due: {fmtDate(a.return_date, 'dd MMM yyyy')}</Badge>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Inventory grouped by type */}
        {tab === 'inventory' && (<Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-lg">Inventory</CardTitle>
            <div className="relative mt-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <Input
                className="pl-9"
                placeholder="Search assets by name, ID, serial number, or assigned employee..."
                value={invSearch}
                onChange={e => setInvSearch(e.target.value)}
              />
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {assetTypes.filter(type => {
                if (!invSearch.trim()) return true;
                const s = invSearch.toLowerCase();
                if (type.name?.toLowerCase().includes(s) || type.code?.toLowerCase().includes(s)) return true;
                const group = groupedAssets[type.id];
                return (group?.assets || []).some(a => matchesSearch(a, invSearch, holderText(a)));
              }).map(type => {
                const group = groupedAssets[type.id] || { total: 0, available: 0, assigned: 0, underRepair: 0, assets: [] };
                const Icon = getTypeIcon(type.icon);
                return (
                  <Card key={type.id} className="hover:shadow-md transition-shadow cursor-pointer border" onClick={() => { setSelectedTypeId(type.id); setFilterStatus('all'); setSearch(invSearch); goTab('all'); }}>
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <div className="p-2 bg-primary/10 rounded-lg"><Icon className="w-4 h-4 text-primary" /></div>
                          <p className="font-semibold text-sm">{type.name}</p>
                        </div>
                        <Badge variant="outline" className="text-xs">{type.code}</Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-muted rounded p-2 text-center">
                          <p className="text-lg font-bold">{group.total}</p>
                          <p className="text-muted-foreground">Total</p>
                        </div>
                        <div className="bg-green-50 dark:bg-green-900/20 rounded p-2 text-center">
                          <p className="text-lg font-bold text-green-700 dark:text-green-400">{group.available}</p>
                          <p className="text-green-600 dark:text-green-400">Available</p>
                        </div>
                        <div className="bg-blue-50 dark:bg-blue-900/20 rounded p-2 text-center">
                          <p className="text-lg font-bold text-primary">{group.assigned}</p>
                          <p className="text-primary">Assigned</p>
                        </div>
                        <div className="bg-yellow-50 dark:bg-yellow-900/20 rounded p-2 text-center">
                          <p className="text-lg font-bold text-yellow-700 dark:text-yellow-400">{group.underRepair}</p>
                          <p className="text-yellow-600 dark:text-yellow-400">Repair</p>
                        </div>
                      </div>
                      <div className="flex gap-2 mt-3">
                        <Button size="sm" variant="outline" className="flex-1 text-xs" onClick={(e) => { e.stopPropagation(); openNewAsset(type.id); }}>
                          <Plus className="w-3 h-3 mr-1" />Add
                        </Button>
                        <Button size="sm" variant="ghost" className="text-xs" onClick={(e) => { e.stopPropagation(); openEditType(type); }}>
                          <Edit2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
              {/* Add new type card */}
              <Card className="hover:shadow-md transition-shadow cursor-pointer border-dashed border-2" onClick={openNewType}>
                <CardContent className="p-4 flex flex-col items-center justify-center h-full min-h-[200px] text-muted-foreground">
                  <Plus className="w-8 h-8 mb-2" />
                  <p className="text-sm font-medium">Create Asset Type</p>
                </CardContent>
              </Card>
            </div>
          </CardContent>
        </Card>)}

        {/* Employee-wise Asset Summary */}
        {tab === 'assignments' && (() => {
          const empAssetMap = {};
          assets.filter(a => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status) && a.assigned_to_user_id).forEach(a => {
            if (!empAssetMap[a.assigned_to_user_id]) empAssetMap[a.assigned_to_user_id] = [];
            empAssetMap[a.assigned_to_user_id].push(a);
          });
          const empEntries = Object.entries(empAssetMap);
          if (empEntries.length === 0) return <Card><CardContent className="py-12 text-center text-muted-foreground">No assets are assigned to employees yet. Assign one from the All assets tab.</CardContent></Card>;
          return (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg flex items-center gap-2">
                  <FileText className="w-5 h-5 text-primary" /> Employee Asset Assignments
                  <Badge variant="secondary" className="text-xs">{empEntries.length} employee{empEntries.length !== 1 ? 's' : ''}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {empEntries.map(([userId, empAssets]) => {
                    const emp = getEmployee(userId);
                    return (
                      <Card key={userId} className="border">
                        <CardContent className="p-3">
                          <div className="flex items-center justify-between mb-2">
                            <div>
                              <p className="font-semibold text-sm">{emp?.display_name || 'Unknown'}</p>
                              <p className="text-xs text-muted-foreground">{emp?.employee_code} · {emp?.designation || '—'}</p>
                            </div>
                            <Badge>{empAssets.length} asset{empAssets.length !== 1 ? 's' : ''}</Badge>
                          </div>
                          <div className="text-xs text-muted-foreground space-y-0.5 mb-3">
                            {empAssets.map(a => (
                              <div key={a.id} className="flex items-center gap-1">
                                <span className="font-mono text-primary">{a.asset_id}</span>
                                <span>— {a.asset_name}</span>
                                {a.is_temporary && <Badge className="text-[9px] bg-orange-100 text-orange-700 py-0">Temp</Badge>}
                              </div>
                            ))}
                          </div>
                          <Button size="sm" variant="outline" className="w-full text-xs" onClick={() => handlePrintAllForEmployee(userId)}>
                            <PrinterIcon className="w-3 h-3 mr-1" /> Print All Assets Letter
                          </Button>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          );
        })()}

        {/* Asset list with filters */}
        {tab === 'all' && (<Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <CardTitle className="text-lg flex items-center gap-2">
                {selectedTypeId ? (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setSelectedTypeId(null)} className="p-0 h-auto">
                      <ArrowLeft className="w-4 h-4" />
                    </Button>
                    {getTypeName(selectedTypeId)} Assets
                  </>
                ) : 'All Assets'}
                <Badge variant="secondary" className="text-xs ml-1">{filteredAssets.length}</Badge>
              </CardTitle>
              <div className="flex gap-2 flex-wrap items-center">
                <div className="relative w-48">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <Input className="pl-9" placeholder="Search..." value={search} onChange={e => setSearch(e.target.value)} />
                </div>
                <Select value={selectedTypeId || 'all'} onValueChange={v => setSelectedTypeId(v === 'all' ? null : v)}>
                  <SelectTrigger className="w-36" aria-label="Asset type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    {assetTypes.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger className="w-36" aria-label="Status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All status</SelectItem>
                    {STATUS_OPTIONS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                    <SelectItem value="overdue">Overdue return</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={filterCondition} onValueChange={setFilterCondition}>
                  <SelectTrigger className="w-36" aria-label="Condition"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All conditions</SelectItem>
                    {['new', 'good', 'fair', 'poor', 'damaged'].map(c => <SelectItem key={c} value={c}>{c[0].toUpperCase() + c.slice(1)}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterDept} onValueChange={setFilterDept}>
                  <SelectTrigger className="w-40" aria-label="Department"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All departments</SelectItem>
                    {departments.map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
                {selectedTypeId && (
                  <Button size="sm" onClick={() => openNewAsset(selectedTypeId)}>
                    <Plus className="w-3 h-3 mr-1" /> Add {getTypeName(selectedTypeId)}
                  </Button>
                )}
                {filteredAssets.some(a => a.status === 'available') && (
                  <Button size="sm" variant="ghost" className="text-xs" onClick={selectAllFiltered}>
                    {bulkSelected.size > 0 ? 'Deselect All' : 'Select All Available'}
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {/* Bulk Selection Bar */}
            {bulkSelected.size > 0 && (
              <div className="flex flex-wrap items-center gap-3 mb-3 p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg">
                <span className="text-sm font-medium">{bulkSelected.size} selected</span>
                <Popover open={bulkEmpOpen} onOpenChange={setBulkEmpOpen}>
                  <PopoverTrigger asChild>
                    <button type="button" className="flex items-center justify-between rounded-md border border-input bg-background px-2 py-1 text-xs h-8 w-48 hover:bg-accent">
                      <span className={bulkEmployeeId ? 'text-foreground truncate' : 'text-muted-foreground'}>
                        {bulkEmployeeId ? (employees.find(e => e.user_id === bulkEmployeeId)?.display_name || bulkEmployeeId) : 'Pick employee...'}
                      </span>
                      <ChevronsUpDown className="ml-1 h-3 w-3 shrink-0 opacity-50" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[260px] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search employee..." />
                      <CommandList>
                        <CommandEmpty>No employee found.</CommandEmpty>
                        <CommandGroup>
                          {employees.filter(e => e.status === 'active' && !operatorUserIds.has(e.user_id)).map(e => (
                            <CommandItem key={e.user_id} value={`${e.display_name || ''} ${e.employee_code || ''}`} onSelect={() => { setBulkEmployeeId(e.user_id); setBulkEmpOpen(false); }}>
                              <Check className={`mr-2 h-4 w-4 ${bulkEmployeeId === e.user_id ? 'opacity-100' : 'opacity-0'}`} />
                              {e.display_name} ({e.employee_code})
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <Button size="sm" disabled={!bulkEmployeeId || bulkAssigning} onClick={handleBulkAssign}>
                  {bulkAssigning ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <UserCheck className="w-3 h-3 mr-1" />}
                  Assign & Print Letter
                </Button>
                <Button size="sm" variant="ghost" onClick={clearBulkSelection}>Cancel</Button>
              </div>
            )}
            {filteredAssets.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">No assets found</p>
            ) : (
              <div className="space-y-2">
                {filteredAssets.map(asset => {
                  const emp = getEmployee(asset.assigned_to_user_id);
                  const Icon = getTypeIcon(assetTypes.find(t => t.id === asset.asset_type_id)?.icon);
                  const isOverdue = overdueOn(asset, today);
                  return (
                    <div key={asset.id} className="flex flex-wrap items-center justify-between border rounded-lg p-3 hover:bg-muted/30 transition-colors gap-2">
                      <div className="flex items-center gap-3">
                        {asset.status === 'available' && !assetTypes.find(t => t.id === asset.asset_type_id)?.is_common && (
                          <input type="checkbox" className="w-4 h-4 rounded accent-blue-600 cursor-pointer" checked={bulkSelected.has(asset.id)} onChange={() => toggleBulkSelect(asset.id)} />
                        )}
                        <div className="p-2 bg-primary/10 rounded-lg"><Icon className="w-4 h-4 text-primary" /></div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-semibold text-sm">{asset.asset_name}</p>
                            <Badge className={STATUS_COLORS[asset.status]}>{statusText(asset.status)}</Badge>
                            <Badge className={CONDITION_COLORS[asset.condition]}>{asset.condition}</Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            <span className="font-mono text-primary">{asset.asset_id}</span>
                            {asset.model_number && <> · Model: {asset.model_number}</>}
                            {asset.serial_number && <> · SN: {asset.serial_number}</>}
                          </p>
                          {asset.assigned_to_user_id === '__common__' && (
                            <div className="text-xs text-muted-foreground">📍 Common asset — assigned to <span className="font-medium">{asset.common_location || 'a shared area (location not set)'}</span></div>
                          )}
                          {emp && asset.assigned_to_user_id !== '__common__' && (
                            <div className="text-xs text-muted-foreground">
                              Assigned: <span className="font-medium">{emp.display_name}</span> ({emp.employee_code})
                              {asset.assignment_date && <> · Since {fmtDate(asset.assignment_date, 'dd MMM yyyy')}</>}
                              {isOverdue && <Badge className="ml-1 bg-red-100 text-red-700 text-[10px]">Overdue</Badge>}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-1 items-center flex-wrap">
                        {asset.is_temporary && (
                          <Badge className="bg-orange-100 text-orange-700 text-[10px]"><Clock className="w-3 h-3 mr-0.5" />Temporary</Badge>
                        )}
                        {asset.status === 'under_repair' ? (
                          <>
                            <Button size="xs" variant="outline" className="h-7 text-xs text-green-600" onClick={() => setAssetStatus(asset, asset.assigned_to_user_id ? 'assigned' : 'available', `Mark the repair of ${asset.asset_name} as done?`)}><Check className="w-3 h-3 mr-1" /> Repair done</Button>
                            {asset.assigned_to_user_id && <Button size="xs" variant="outline" className="h-7 text-xs" onClick={() => openReturnDialog(asset)}><RotateCcw className="w-3 h-3 mr-1" /> Return</Button>}
                          </>
                        ) : ['discarded', 'lost'].includes(asset.status) ? (
                          <Button size="xs" variant="outline" className="h-7 text-xs" onClick={() => setAssetStatus(asset, 'available', `Put ${asset.asset_name} back into stock?`)}><RotateCcw className="w-3 h-3 mr-1" /> Restore</Button>
                        ) : ACTIVE_ASSIGNMENT_STATUSES.includes(asset.status) && asset.assigned_to_user_id === '__common__' ? (
                          <>
                            <Button size="xs" variant="outline" className="h-7 text-xs" onClick={() => handleAssignCommon(asset)}>📍 Move</Button>
                            <Button size="xs" variant="ghost" className="h-7 text-xs text-orange-600" onClick={() => handleUnassignAsset(asset)} title="Take back to stock"><UserX className="w-3 h-3" /></Button>
                          </>
                        ) : ACTIVE_ASSIGNMENT_STATUSES.includes(asset.status) ? (
                          <>
                            <Button size="xs" variant="outline" className="h-7 text-xs" onClick={() => handlePrintLetter(asset)}>
                              <Download className="w-3 h-3 mr-1" /> Letter
                            </Button>
                            <Button size="xs" variant="outline" className="h-7 text-xs text-green-600" onClick={() => openReturnDialog(asset)}>
                              <RotateCcw className="w-3 h-3 mr-1" /> Return
                            </Button>
                            <Popover open={!!assetAssignOpen[asset.id]} onOpenChange={open => setAssetAssignOpen(prev => ({ ...prev, [asset.id]: open }))}>
                              <PopoverTrigger asChild>
                                <Button size="xs" variant="outline" className="h-7 text-xs">Transfer</Button>
                              </PopoverTrigger>
                              <PopoverContent className="w-[240px] p-0" align="end">
                                <Command>
                                  <CommandInput placeholder="Transfer to..." />
                                  <CommandList>
                                    <CommandEmpty>No employee found.</CommandEmpty>
                                    <CommandGroup>
                                      {employees.filter(e => e.status === 'active' && !operatorUserIds.has(e.user_id) && e.user_id !== asset.assigned_to_user_id).map(e => (
                                        <CommandItem key={e.user_id} value={`${e.display_name || ''} ${e.employee_code || ''}`} onSelect={() => { setAssetAssignOpen(prev => ({ ...prev, [asset.id]: false })); handleTransfer(asset, e.user_id); }}>
                                          {e.display_name} ({e.employee_code})
                                        </CommandItem>
                                      ))}
                                    </CommandGroup>
                                  </CommandList>
                                </Command>
                              </PopoverContent>
                            </Popover>
                            <Button size="xs" variant="ghost" className="h-7 text-xs text-orange-600" title="Unassign (no return details)" onClick={() => handleUnassignAsset(asset)}>
                              <UserX className="w-3 h-3" />
                            </Button>
                          </>
                        ) : assetTypes.find(t => t.id === asset.asset_type_id)?.is_common ? (
                          <Button size="xs" variant="outline" className="h-7 text-xs" onClick={() => handleAssignCommon(asset)}>📍 Set location</Button>
                        ) : (
                          <Popover open={!!assetAssignOpen[asset.id]} onOpenChange={open => setAssetAssignOpen(prev => ({ ...prev, [asset.id]: open }))}>
                            <PopoverTrigger asChild>
                              <button type="button" className="flex items-center justify-between rounded-md border border-input bg-background px-2 py-0.5 text-xs h-7 w-32 hover:bg-accent">
                                <span className="text-muted-foreground truncate">Assign...</span>
                                <ChevronsUpDown className="ml-1 h-3 w-3 shrink-0 opacity-50" />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent className="w-[240px] p-0" align="end">
                              <Command>
                                <CommandInput placeholder="Search employee..." />
                                <CommandList>
                                  <CommandEmpty>No employee found.</CommandEmpty>
                                  <CommandGroup>
                                    {employees.filter(e => e.status === 'active' && !operatorUserIds.has(e.user_id)).map(e => (
                                      <CommandItem key={e.user_id} value={`${e.display_name || ''} ${e.employee_code || ''}`} onSelect={() => { handleAssignEmployee(asset, e.user_id); setAssetAssignOpen(prev => ({ ...prev, [asset.id]: false })); }}>
                                        {e.display_name}
                                      </CommandItem>
                                    ))}
                                  </CommandGroup>
                                </CommandList>
                              </Command>
                            </PopoverContent>
                          </Popover>
                        )}
                        <Button size="xs" variant="ghost" className="h-7 w-7 p-0" title="History" aria-label="History" onClick={() => setHistoryAsset(asset)}><Clock className="w-3 h-3" /></Button>
                        <Button size="xs" variant="ghost" className="h-7 w-7 p-0" title="Edit" aria-label="Edit" onClick={() => openEditAsset(asset)}><Edit2 className="w-3 h-3" /></Button>
                        <Button size="xs" variant="ghost" className="h-7 w-7 p-0 text-red-500" title="Delete" aria-label="Delete" onClick={() => handleDeleteAsset(asset.id, asset.asset_name)}><Trash2 className="w-3 h-3" /></Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>)}

        {/* Maintenance Log Section */}
        {tab === 'maintenance' && (<>
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg flex items-center gap-2">
                <Wrench className="w-5 h-5 text-primary" /> Maintenance History
              </CardTitle>
              <Select value="_none" onValueChange={(v) => { if (v !== '_none') { const a = assets.find(x => x.id === v); if (a) openMaintenanceDialog(a); } }}>
                <SelectTrigger className="w-48 h-8 text-xs"><SelectValue placeholder="+ Log for asset..." /></SelectTrigger>
                <SelectContent>
                  {assets.map(a => <SelectItem key={a.id} value={a.id}>{a.asset_id} — {a.asset_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            {maintenanceLogs.length === 0 ? (
              <p className="text-center text-muted-foreground py-6 text-sm">No maintenance records yet. Select an asset above to log service history.</p>
            ) : (
              <div className="space-y-2">
                {maintenanceLogs.slice(0, 50).map(log => {
                  const asset = assets.find(a => a.id === log.asset_id);
                  return (
                    <div key={log.id} className="flex flex-wrap items-center justify-between border rounded-lg p-3 hover:bg-muted/30 gap-2">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-orange-100 dark:bg-orange-900/20 rounded-lg"><Wrench className="w-4 h-4 text-orange-600" /></div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-semibold text-sm">{asset?.asset_name || 'Unknown'} <span className="font-mono text-xs text-muted-foreground">({asset?.asset_id})</span></p>
                            <Badge className={maintenanceTypeColors[log.maintenance_type]}>{log.maintenance_type}</Badge>
                            <Badge className={maintenanceStatusColors[log.status]}>{log.status.replace('_', ' ')}</Badge>
                            {log.warranty_covered && <Badge className="bg-teal-100 text-teal-800 text-[10px]">Warranty</Badge>}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {log.service_date && <span>{fmtDate(log.service_date, 'dd MMM yyyy')}</span>}
                            {log.completion_date && <span> → {fmtDate(log.completion_date, 'dd MMM yyyy')}</span>}
                            {log.vendor_name && <span> · {log.vendor_name}</span>}
                            {log.cost > 0 && <span className="font-semibold text-foreground"> · ₹{log.cost.toLocaleString('en-IN')}</span>}
                          </p>
                          {log.description && <p className="text-xs text-muted-foreground mt-0.5 italic">"{log.description}"</p>}
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <Button size="xs" variant="ghost" className="h-7 w-7 p-0" onClick={() => openEditMaintenance(log)}><Edit2 className="w-3 h-3" /></Button>
                        <Button size="xs" variant="ghost" className="h-7 w-7 p-0 text-red-500" onClick={() => handleDeleteMaintenance(log.id)}><Trash2 className="w-3 h-3" /></Button>
                      </div>
                    </div>
                  );
                })}
                {maintenanceLogs.length > 50 && <p className="text-xs text-muted-foreground text-center py-2">Showing 50 of {maintenanceLogs.length} records</p>}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Activity Log Section */}
        <AssetActivityLog logs={activityLogs} />
        </>)}
      </div>

      {historyAsset && (
        <AssetHistoryDialog asset={historyAsset} holderName={historyAsset.assigned_to_user_id === '__common__' ? historyAsset.common_location : historyAsset.assigned_to_user_id ? getEmployeeName(historyAsset.assigned_to_user_id) : ''}
          maintenance={maintenanceLogs} letters={letters} onClose={() => setHistoryAsset(null)} />
      )}

      {letterDlg && (
        <AssetLetterDialog open employee={letterDlg.employee} assets={letterDlg.assets} preselect={letterDlg.preselect} letter={letterDlg.letter}
          onClose={() => setLetterDlg(null)} onChanged={reloadLetters} />
      )}
      <AssetLettersHistory open={showLetters} onClose={() => setShowLetters(false)} letters={letters} loading={lettersLoading} refreshKey={reloadLetters}
        onOpen={(l) => {
          const emp = getEmployee(l.user_id);
          const list = assets.filter(a => a.assigned_to_user_id === l.user_id && ACTIVE_ASSIGNMENT_STATUSES.includes(a.status));
          setShowLetters(false);
          setLetterDlg({ employee: { user_id: l.user_id, display_name: emp?.display_name || l.employee_name, employee_code: emp?.employee_code || l.employee_code }, assets: list, preselect: l.asset_ids || [], letter: l });
        }} />

      {/* Asset Dialog */}
      <Dialog open={showAssetDialog} onOpenChange={setShowAssetDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editingAsset ? 'Edit Asset' : 'Add New Asset'}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Asset Type *</Label>
                {assetTypes.length === 0 ? (
                  <div className="mt-1 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2">
                    No asset types yet. Close and click <strong>Types</strong> button to create one first.
                  </div>
                ) : (
                  <Select value={assetForm.asset_type_id || ''} onValueChange={v => v && handleAssetFormTypeChange(v)}>
                    <SelectTrigger><SelectValue placeholder="Select type..." /></SelectTrigger>
                    <SelectContent>
                      {assetTypes.map(t => (
                        <SelectItem key={t.id} value={t.id}>{t.name} ({t.code})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div>
                <Label>Asset Name / Model</Label>
                <Input value={assetForm.asset_name} onChange={e => setAssetForm({...assetForm, asset_name: e.target.value})} placeholder="Leave blank to use Brand + Model" />
              </div>
              <div><Label>Asset ID</Label><Input value={assetForm.asset_id} onChange={e => setAssetForm({...assetForm, asset_id: e.target.value})} placeholder="Auto-generated" /></div>
              {schemas.types[assetForm.asset_type_id]
                ? <AssetSpecFields schema={schemas.types[assetForm.asset_type_id]} form={assetForm} setForm={setAssetForm} />
                : <p className="col-span-2 text-xs text-muted-foreground">Choose the asset type to enter its specifications (IMEI, processor, RAM, serial number…).</p>}
              {assetForm.specification && (
                <div className="col-span-2"><Label>Specification (earlier free-text entry)</Label><Input value={assetForm.specification} onChange={e => setAssetForm({...assetForm, specification: e.target.value})} /></div>
              )}
              {assetTypes.find(t => t.id === assetForm.asset_type_id)?.is_common && (
                <div className="col-span-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <Label>Where is this common asset assigned? *</Label>
                  <Input className="mt-1" value={assetForm.common_location || ''} onChange={e => setAssetForm({...assetForm, common_location: e.target.value, assigned_to_user_id: e.target.value.trim() ? '__common__' : '', status: e.target.value.trim() ? 'assigned' : 'available'})} placeholder="e.g., Reception, Conference Room 2, Production Floor, Ghaziabad Plant" />
                  <p className="text-xs text-muted-foreground mt-1">Common assets belong to a place, not a person — no handover letter or signature is needed.</p>
                </div>
              )}
              {!assetTypes.find(t => t.id === assetForm.asset_type_id)?.is_common && <div><Label>Assign To</Label>
                <Popover open={assetDialogEmpOpen} onOpenChange={setAssetDialogEmpOpen}>
                  <PopoverTrigger asChild>
                    <button type="button" className="mt-0.5 flex w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm h-9 hover:bg-accent">
                      <span className={assetForm.assigned_to_user_id ? 'text-foreground truncate' : 'text-muted-foreground'}>
                        {assetForm.assigned_to_user_id ? (employees.find(e => e.user_id === assetForm.assigned_to_user_id)?.display_name || assetForm.assigned_to_user_id) : 'Unassigned'}
                      </span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[280px] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search employee..." />
                      <CommandList>
                        <CommandEmpty>No employee found.</CommandEmpty>
                        <CommandGroup>
                          <CommandItem value="unassigned" onSelect={() => { setAssetForm({...assetForm, assigned_to_user_id: '', status: 'available'}); setAssetDialogEmpOpen(false); }}>
                            <Check className={`mr-2 h-4 w-4 ${!assetForm.assigned_to_user_id ? 'opacity-100' : 'opacity-0'}`} /> Unassigned
                          </CommandItem>
                          {employees.filter(e => e.status === 'active' && !operatorUserIds.has(e.user_id)).map(e => (
                            <CommandItem key={e.user_id} value={`${e.display_name || ''} ${e.employee_code || ''}`} onSelect={() => { setAssetForm({...assetForm, assigned_to_user_id: e.user_id, status: 'assigned'}); setAssetDialogEmpOpen(false); }}>
                              <Check className={`mr-2 h-4 w-4 ${assetForm.assigned_to_user_id === e.user_id ? 'opacity-100' : 'opacity-0'}`} />
                              {e.display_name} ({e.employee_code})
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>}
              <div><Label>Assignment Date</Label><Input type="date" value={assetForm.assignment_date} onChange={e => setAssetForm({...assetForm, assignment_date: e.target.value})} /></div>
              <div><Label>Return Date</Label><Input type="date" value={assetForm.return_date} onChange={e => setAssetForm({...assetForm, return_date: e.target.value})} /></div>
              <div className="col-span-2 flex items-center gap-3 pt-2">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={assetForm.is_temporary} onChange={e => setAssetForm({...assetForm, is_temporary: e.target.checked})} className="rounded" />
                  Temporary Asset
                </label>
                {assetForm.is_temporary && (
                  <Input className="flex-1" placeholder="Reason (e.g., original under repair)" value={assetForm.temporary_reason || ''} onChange={e => setAssetForm({...assetForm, temporary_reason: e.target.value})} />
                )}
              </div>
              <div>
                <Label>Status</Label>
                <Select value={['under_repair', 'discarded', 'lost'].includes(assetForm.status) ? assetForm.status : 'auto'} onValueChange={v => setAssetForm({ ...assetForm, status: v === 'auto' ? (assetForm.assigned_to_user_id ? 'assigned' : 'available') : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">In use / in stock</SelectItem>
                    <SelectItem value="under_repair">Under repair</SelectItem>
                    <SelectItem value="discarded">Discarded (retired)</SelectItem>
                    <SelectItem value="lost">Lost / missing</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Ownership</Label>
                <Select value={assetForm.ownership || 'unset'} onValueChange={v => setAssetForm({ ...assetForm, ownership: v === 'unset' ? '' : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unset">Not recorded</SelectItem>
                    {[...new Set(['Owned', 'Rented', 'Leased', assetForm.ownership].filter(Boolean))].map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div><Label>Vendor</Label><Input value={assetForm.vendor_name || ''} onChange={e => setAssetForm({...assetForm, vendor_name: e.target.value})} placeholder="Bought / rented from" /></div>
              <div><Label>Invoice No.</Label><Input value={assetForm.invoice_number || ''} onChange={e => setAssetForm({...assetForm, invoice_number: e.target.value})} /></div>
              <div><Label>Purchase Cost (₹)</Label><Input type="number" value={assetForm.purchase_cost} onChange={e => setAssetForm({...assetForm, purchase_cost: e.target.value})} /></div>
            </div>
            <div><Label>Notes</Label><Textarea value={assetForm.notes} onChange={e => setAssetForm({...assetForm, notes: e.target.value})} rows={2} /></div>
            <Button onClick={handleSaveAsset} disabled={saving} className="w-full">
              {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {editingAsset ? 'Update Asset' : 'Add Asset'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Return Dialog */}
      <Dialog open={showReturnDialog} onOpenChange={setShowReturnDialog}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Return Asset</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Returning: <span className="font-semibold text-foreground">{returningAsset?.asset_name}</span>
              {returningAsset?.asset_id && <span className="font-mono text-xs ml-1">({returningAsset.asset_id})</span>}
            </p>
            <div>
              <Label>Returned Condition</Label>
              <Select value={returnForm.returned_condition} onValueChange={v => setReturnForm({...returnForm, returned_condition: v})}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['new','good','fair','poor','damaged'].map(c => <SelectItem key={c} value={c}>{c.toUpperCase()}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Return Date</Label>
              <Input type="date" value={returnForm.returned_date} onChange={e => setReturnForm({...returnForm, returned_date: e.target.value})} />
            </div>
            <div>
              <Label>Notes</Label>
              <Textarea value={returnForm.notes} onChange={e => setReturnForm({...returnForm, notes: e.target.value})} rows={2} placeholder="Any remarks on condition..." />
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={returnForm.send_for_repair} onChange={e => setReturnForm({...returnForm, send_for_repair: e.target.checked})} />
              Send for repair (do not put back into stock yet)
            </label>
            <Button onClick={handleConfirmReturn} disabled={saving} className="w-full">
              {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RotateCcw className="w-4 h-4 mr-2" />}
              Confirm Return
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Maintenance Dialog */}
      <Dialog open={showMaintenanceDialog} onOpenChange={setShowMaintenanceDialog}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editingMaintenance ? 'Edit Maintenance Log' : 'Add Maintenance Log'}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            {selectedAssetForMaintenance && (
              <p className="text-sm text-muted-foreground bg-muted p-2 rounded">
                Asset: <span className="font-semibold">{selectedAssetForMaintenance.asset_name}</span> <span className="font-mono text-xs">({selectedAssetForMaintenance.asset_id})</span>
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Maintenance Type *</Label>
                <Select value={maintenanceForm.maintenance_type} onValueChange={v => setMaintenanceForm({...maintenanceForm, maintenance_type: v})}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['repair','service','upgrade','inspection','replacement','other'].map(t => (
                      <SelectItem key={t} value={t}>{t.replace('_',' ').replace(/\b\w/g,c=>c.toUpperCase())}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Status</Label>
                <Select value={maintenanceForm.status} onValueChange={v => setMaintenanceForm({...maintenanceForm, status: v})}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['pending','in_progress','completed','cancelled'].map(s => (
                      <SelectItem key={s} value={s}>{s.replace('_',' ').replace(/\b\w/g,c=>c.toUpperCase())}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div><Label>Service Date *</Label><Input type="date" value={maintenanceForm.service_date} onChange={e => setMaintenanceForm({...maintenanceForm, service_date: e.target.value})} /></div>
              <div><Label>Completion Date</Label><Input type="date" value={maintenanceForm.completion_date} onChange={e => setMaintenanceForm({...maintenanceForm, completion_date: e.target.value})} /></div>
              <div><Label>Cost (₹)</Label><Input type="number" value={maintenanceForm.cost} onChange={e => setMaintenanceForm({...maintenanceForm, cost: e.target.value})} placeholder="0" /></div>
              <div><Label>Vendor Name</Label><Input value={maintenanceForm.vendor_name} onChange={e => setMaintenanceForm({...maintenanceForm, vendor_name: e.target.value})} placeholder="Service provider" /></div>
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={maintenanceForm.warranty_covered} onChange={e => setMaintenanceForm({...maintenanceForm, warranty_covered: e.target.checked})} className="rounded" id="warranty_cb" />
              <Label htmlFor="warranty_cb" className="cursor-pointer text-sm">Covered under warranty</Label>
            </div>
            <div><Label>Description</Label><Textarea value={maintenanceForm.description} onChange={e => setMaintenanceForm({...maintenanceForm, description: e.target.value})} rows={2} placeholder="What was done..." /></div>
            <div><Label>Parts Replaced</Label><Input value={maintenanceForm.parts_replaced} onChange={e => setMaintenanceForm({...maintenanceForm, parts_replaced: e.target.value})} placeholder="e.g., Battery, Screen" /></div>
            <div><Label>Technician Notes</Label><Textarea value={maintenanceForm.technician_notes} onChange={e => setMaintenanceForm({...maintenanceForm, technician_notes: e.target.value})} rows={2} /></div>
            <Button onClick={handleSaveMaintenance} disabled={saving} className="w-full">
              {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              {editingMaintenance ? 'Update Log' : 'Add Log'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Import Dialog */}
      <Dialog open={showImportDialog} onOpenChange={setShowImportDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Import Assets</DialogTitle></DialogHeader>
          <div className="space-y-4">
            {!importResults ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Upload a CSV or Excel file with asset details, or the exact real IT-assets register (multi-sheet, one tab per category — laptops, desktops, printers, switches, etc.). Every sheet is scanned; recognized columns include:
                  <span className="block mt-1 text-xs font-mono text-foreground/70">
                    Name, Designation, Department, System/Category, Location, Serial Number, Specification, Ownership, Put To Date, Handover Date
                  </span>
                  <span className="block mt-1 text-xs">Asset types are matched by name and auto-created if missing. A Name that matches an existing employee assigns the asset to them.</span>
                </p>
                <Button type="button" variant="outline" size="sm" className="w-full" onClick={handleDownloadTemplate}>
                  <Download className="w-4 h-4 mr-2" /> Download Template (with sample entries)
                </Button>
                <div className="border-2 border-dashed rounded-lg p-6 text-center">
                  {importFile ? (
                    <div className="space-y-2">
                      <FileSpreadsheet className="w-8 h-8 mx-auto text-green-600" />
                      <p className="text-sm font-medium">{importFile.name}</p>
                      <p className="text-xs text-muted-foreground">{(importFile.size / 1024).toFixed(1)} KB</p>
                      <Button size="sm" variant="ghost" onClick={resetImport}>Remove</Button>
                    </div>
                  ) : (
                    <label className="cursor-pointer block">
                      <Upload className="w-8 h-8 mx-auto text-gray-400 mb-2" />
                      <p className="text-sm font-medium">Click to upload file</p>
                      <p className="text-xs text-muted-foreground">CSV, XLSX, XLS</p>
                      <input type="file" className="hidden" accept=".csv,.xlsx,.xls" onChange={handleImportFileSelect} />
                    </label>
                  )}
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-green-600 font-semibold">
                  <CheckCircle2 className="w-5 h-5" /> Import Complete
                </div>
                <p className="text-sm">{importResults.success} asset(s) imported successfully.</p>
                {importResults.errors?.length > 0 && (
                  <div className="bg-red-50 border border-red-200 rounded p-3 text-xs text-red-700 max-h-32 overflow-y-auto space-y-1">
                    {importResults.errors.map((e, i) => <p key={i}>{e}</p>)}
                  </div>
                )}
                <Button variant="outline" className="w-full" onClick={() => { setShowImportDialog(false); resetImport(); }}>
                  Close
                </Button>
              </div>
            )}
            {!importResults && (
              <Button onClick={handleImport} disabled={!importFile || importing} className="w-full">
                {importing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
                {importing ? 'Importing...' : 'Import Assets'}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Asset Type Dialog */}
      <Dialog open={showTypeDialog} onOpenChange={setShowTypeDialog}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editingType ? 'Edit Asset Type' : 'Create Asset Type'}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div><Label>Name *</Label><Input value={typeForm.name} onChange={e => setTypeForm({...typeForm, name: e.target.value})} placeholder="e.g., Laptop" /></div>
            <div><Label>Code *</Label><Input value={typeForm.code} onChange={e => setTypeForm({...typeForm, code: e.target.value.toUpperCase()})} placeholder="e.g., LAP" maxLength={5} /></div>
            <div>
              <Label>Icon</Label>
              <div className="mt-1.5 grid grid-cols-4 gap-1.5 max-h-52 overflow-y-auto border rounded-lg p-2">
                {ICON_OPTIONS.map(opt => {
                  const Icon = TYPE_ICONS[opt.value] || Package;
                  const active = typeForm.icon === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      title={opt.label}
                      onClick={() => setTypeForm({...typeForm, icon: opt.value})}
                      className={`flex flex-col items-center gap-1 p-2 rounded-lg border text-xs transition-all ${active ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted border-transparent'}`}
                    >
                      <Icon className="w-4 h-4" />
                      <span className="truncate w-full text-center leading-none" style={{fontSize:'9px'}}>{opt.label.split(' ')[0]}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div><Label>Description</Label><Textarea value={typeForm.description} onChange={e => setTypeForm({...typeForm, description: e.target.value})} rows={2} /></div>
            <label className="flex items-start gap-2 text-sm rounded-lg border p-3 cursor-pointer">
              <input type="checkbox" className="mt-0.5" checked={!!typeForm.is_common} onChange={e => setTypeForm({...typeForm, is_common: e.target.checked})} />
              <span><span className="font-medium">Common asset type</span><br /><span className="text-xs text-muted-foreground">Shared assets (printer, projector, furniture…) are assigned to a place — you enter where — instead of an employee.</span></span>
            </label>
            <div>
              <Label>Specification template</Label>
              <Select value={typeForm.spec_category || 'auto'} onValueChange={v => setTypeForm({...typeForm, spec_category: v === 'auto' ? '' : v})}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Detect from the type name</SelectItem>
                  {Object.entries(schemas.categories).map(([k, c]) => <SelectItem key={k} value={k}>{c.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">Decides which fields (IMEI, processor, RAM, screen size…) are asked for when adding an asset of this type and printed on its handover letter.</p>
            </div>
            <div>
              <Label>Custom fields</Label>
              <div className="mt-1"><CustomFieldsEditor fields={typeForm.custom_fields} onChange={v => setTypeForm({...typeForm, custom_fields: v})} /></div>
            </div>
            <div className="flex gap-2">
              <Button onClick={handleSaveType} disabled={saving} className="flex-1">
                {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
                {editingType ? 'Update' : 'Create'}
              </Button>
              {editingType && (
                <Button variant="destructive" onClick={() => handleDeleteType(editingType)}>
                  <Trash2 className="w-4 h-4" />
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}