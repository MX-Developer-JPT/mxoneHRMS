import React, { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { carLeaseFor } from '@/lib/carLease';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DollarSign, Users, Plus, Edit, Printer, Search, TrendingUp, Building, ChevronDown, ChevronUp, Upload, FileSpreadsheet, AlertCircle, CheckCircle2, Download, ChevronsUpDown, Check } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { toast } from 'sonner';
import { openLetterheadPrintWindow } from '../utils/letterhead';
import SalaryBreakdownCard from '../components/salary/SalaryBreakdownCard';

// Defaults — overridden by PayrollConfiguration loaded from DB
let PF_CEILING = 25000;
let ESI_CEILING_MONTHLY = 21000;

const fmt = (val) => (val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });

// Bonus/VPP as per policy: Bonus 8.33% of Basic up to ₹10L CTC; above it VPP as a share of the GROSS salary by CTC slab
// (10-15L 5%, 15-20L 8%, 20-25L 12%, 25L+ 15%). VPP is part of the CTC, so Gross = CTC/12 − other contributions − VPP and
// VPP = pct × Gross gives VPP = pct × (CTC/12 − other contributions) / (1 + pct). Same rule as backend/utils/salaryStructure.js.
function calcBonus(annualCTC, basicAnnual, otherContribMonthly = 0) {
  if (annualCTC <= 1000000) {
    return { amount: Math.round(basicAnnual * 0.0833 / 12), type: 'Bonus (8.33% of Basic)' };
  }
  const vppPct = annualCTC <= 1500000 ? 0.05 : annualCTC <= 2000000 ? 0.08 : annualCTC <= 2500000 ? 0.12 : 0.15;
  const slab = annualCTC <= 1500000 ? '10-15L' : annualCTC <= 2000000 ? '15-20L' : annualCTC <= 2500000 ? '20-25L' : '25L+';
  return { amount: Math.round(vppPct * (annualCTC / 12 - otherContribMonthly) / (1 + vppPct)), type: `VPP (${Math.round(vppPct * 100)}% of Gross – ${slab} slab)` };
}

// Salary structure:
// Earnings: Basic (50% of CTC), HRA (40% of Basic), Conveyance (balance to complete gross)
// Gross = CTC - employer contributions
// PF: employee 12% on min(basic, ₹25,000) — ALL employees including ESI
// ESI: employee 0.75% on basic — only when basic ≤ ₹21,000
// Employer: PF 13%, ESI 3.25%, Medical (0 if not configured), Bonus/VPP
function calcStructure(annualCTC, medicalContribution = 0) {
  if (!annualCTC || annualCTC <= 0) return null;

  const basicAnnual = annualCTC * 0.5;
  const hraAnnual = basicAnnual * 0.4;
  const basicM = basicAnnual / 12;

  // PF: 12% on min(basic, ₹25,000) — applicable to ALL employees
  const pfBase = Math.min(basicM, PF_CEILING);
  const employeePF = Math.round(pfBase * 0.12);
  const employerPF = Math.round(pfBase * 0.13);

  // ESI: on basic salary, only when basic ≤ ESI ceiling
  const isESIApplicable = basicM <= ESI_CEILING_MONTHLY;
  const employeeESI = isESIApplicable ? Math.round(basicM * 0.0075) : 0;
  const employerESI = isESIApplicable ? Math.round(basicM * 0.0325) : 0;

  const medContribM = medicalContribution;
  const bonus = calcBonus(annualCTC, basicAnnual, employerPF + employerESI + medContribM);
  const bonusAnnual = bonus.amount * 12;
  const totalContribAnnual = (employerPF * 12) + (employerESI * 12) + bonusAnnual + (medContribM * 12);
  const grossAnnual = annualCTC - totalContribAnnual;
  const grossM = grossAnnual / 12;

  // Conveyance = balance (Gross - Basic - HRA)
  const conveyanceM = Math.max(grossM - basicM - (hraAnnual / 12), 0);

  const totalDeductions = employeePF + employeeESI;
  const netMonthly = grossM - totalDeductions;

  return {
    basic_salary: basicM,
    hra: hraAnnual / 12,
    conveyance: conveyanceM,
    lta: 0,
    special_allowance: 0,
    performance_bonus: bonus.amount,
    bonusVPPType: bonus.type,
    grossMonthly: grossM,
    pf_contribution: employeePF,
    employer_pf_contribution: employerPF,
    esi_contribution: employeeESI,
    employer_esi_contribution: employerESI,
    medical_contribution: medContribM,
    totalDeductions,
    netMonthly,
    annualCTC,
    isESIApplicable,
  };
}

function ComponentField({ label, hint, value, onChange, prefix = '₹' }) {
  return (
    <div>
      <Label className="text-xs">{label}</Label>
      {hint && <p className="text-xs text-gray-400 mb-1">{hint}</p>}
      <div className="relative">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm">{prefix}</span>
        <Input
          type="number"
          className="pl-7"
          value={value ?? ''}
          onChange={e => onChange(parseFloat(e.target.value) || 0)}
        />
      </div>
    </div>
  );
}

function printSalaryStructure(structure, emp) {
  const basicM = structure.basic_salary || 0;
  const hraM = structure.hra || 0;
  const convM = structure.conveyance || 0;
  const grossM = basicM + hraM + convM;
  const pfM = structure.pf_contribution || 0;
  const esiM = structure.esi_contribution || 0;
  const carLeaseM = carLeaseFor(structure);
  const totalDed = pfM + esiM + carLeaseM;
  const netM = grossM - totalDed;

  const L = (v) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const row = (label, monthly, annual) =>
    `<tr><td style="padding:6px 10px;border-bottom:1px solid #f0e0d0;font-size:11px;">${label}</td><td style="padding:6px 10px;border-bottom:1px solid #f0e0d0;text-align:right;font-size:11px;">${L(annual)}</td><td style="padding:6px 10px;border-bottom:1px solid #f0e0d0;text-align:right;font-size:11px;">${L(monthly)}</td></tr>`;

  const sectionRow = (label, color) =>
    `<tr><td colspan="3" style="background:${color};color:white;padding:5px 10px;font-size:10px;font-weight:bold;text-transform:uppercase;letter-spacing:0.5px;">${label}</td></tr>`;

  const contentHtml = `
    <div style="margin-bottom:8px;">
      <div style="text-align:center;font-size:17px;font-weight:bold;text-decoration:underline;text-underline-offset:4px;color:#1a1a1a;margin:4px 0 12px;">SALARY STRUCTURE</div>

      <table style="width:100%;border-collapse:collapse;margin-bottom:12px;font-size:11px;">
        <tr>
          <td style="padding:4px 6px;width:150px;"><b>Employee Name:</b></td><td style="padding:4px 6px;">${emp?.display_name || emp?.user?.full_name || 'N/A'}</td>
          <td style="padding:4px 6px;width:150px;"><b>Employee Code:</b></td><td style="padding:4px 6px;">${emp?.employee_code || 'N/A'}</td>
        </tr>
        <tr>
          <td style="padding:4px 6px;"><b>Designation:</b></td><td style="padding:4px 6px;">${emp?.designation || 'N/A'}</td>
          <td style="padding:4px 6px;"><b>Department:</b></td><td style="padding:4px 6px;">${emp?.department || 'N/A'}</td>
        </tr>
        <tr>
          <td style="padding:4px 6px;"><b>Date of Joining:</b></td><td style="padding:4px 6px;">${emp?.date_of_joining ? new Date(emp.date_of_joining).toLocaleDateString('en-IN') : 'N/A'}</td>
          <td style="padding:4px 6px;"><b>Effective From:</b></td><td style="padding:4px 6px;">${new Date(structure.effective_from).toLocaleDateString('en-IN')}</td>
        </tr>
        <tr>
          <td style="padding:4px 6px;"><b>Annual CTC:</b></td>
          <td colspan="3" style="padding:4px 6px;"><b style="color:#e87722;font-size:13px;">&#8377;${(structure.ctc || 0).toLocaleString('en-IN')}</b></td>
        </tr>
      </table>

      <table style="width:100%;border-collapse:collapse;border:1px solid #ccc;">
        <thead>
          <tr style="background:#d9d9d9;">
            <th style="padding:6px 10px;text-align:left;font-size:11px;border:1px solid #ccc;">Salary Head</th>
            <th style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">Annually</th>
            <th style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">Monthly</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colspan="3" style="padding:5px 10px;font-size:11px;font-weight:bold;text-decoration:underline;border:1px solid #ccc;">Earnings</td></tr>
          ${row('Basic (50% of CTC)', basicM, basicM * 12)}
          ${row('HRA (40% of Basic)', hraM, hraM * 12)}
          ${row('Conveyance Allowance (Balance)', convM, convM * 12)}
          <tr style="background:#d9d9d9;font-weight:bold;">
            <td style="padding:6px 10px;font-size:11px;border:1px solid #ccc;">Total Gross Salary (A)</td>
            <td style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">${L(grossM * 12)}</td>
            <td style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">${L(grossM)}</td>
          </tr>
          <tr><td colspan="3" style="padding:5px 10px;font-size:11px;font-weight:bold;text-decoration:underline;border:1px solid #ccc;">Deduction</td></tr>
          ${row('PF Employee Contribution (12% on Basic, max ₹25,000)', pfM, pfM * 12)}
          ${esiM > 0 ? row('ESI Employee Contribution (0.75% on Basic)', esiM, esiM * 12) : ''}
          ${carLeaseM > 0 ? row('Car Lease Deduction' + (structure.car_lease_note ? ' (' + String(structure.car_lease_note).replace(/[<>&]/g, '') + ')' : ''), carLeaseM, carLeaseM * 12) : ''}
          <tr style="background:#d9d9d9;font-weight:bold;">
            <td style="padding:6px 10px;font-size:11px;border:1px solid #ccc;">Total Deduction (B)</td>
            <td style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">${L(totalDed * 12)}</td>
            <td style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">${L(totalDed)}</td>
          </tr>
          <tr style="background:#d9d9d9;font-weight:bold;">
            <td style="padding:6px 10px;font-size:11px;border:1px solid #ccc;">Total Net Salary (A-B)</td>
            <td style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">${L(netM * 12)}</td>
            <td style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">${L(netM)}</td>
          </tr>
          <tr><td colspan="3" style="padding:5px 10px;font-size:11px;font-weight:bold;text-decoration:underline;border:1px solid #ccc;">Contribution</td></tr>
          ${row('PF Employer Contribution', structure.employer_pf_contribution || 0, (structure.employer_pf_contribution || 0) * 12)}
          ${(structure.employer_esi_contribution || 0) > 0 ? row('ESI Employer Contribution (3.25% on Basic)', structure.employer_esi_contribution, structure.employer_esi_contribution * 12) : ''}
          ${(structure.medical_contribution || 0) > 0 ? row('Medical Contribution', structure.medical_contribution, structure.medical_contribution * 12) : ''}
          ${row('Bonus / VPP', structure.performance_bonus || 0, (structure.performance_bonus || 0) * 12)}
          <tr style="background:#d9d9d9;font-weight:bold;">
            <td style="padding:6px 10px;font-size:11px;border:1px solid #ccc;">Total Contribution (C)</td>
            <td style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">${L(((structure.employer_pf_contribution||0)+(structure.employer_esi_contribution||0)+(structure.medical_contribution||0)+(structure.performance_bonus||0))*12)}</td>
            <td style="padding:6px 10px;text-align:right;font-size:11px;border:1px solid #ccc;">${L((structure.employer_pf_contribution||0)+(structure.employer_esi_contribution||0)+(structure.medical_contribution||0)+(structure.performance_bonus||0))}</td>
          </tr>
          <tr style="background:#d9d9d9;font-weight:bold;">
            <td style="padding:6px 10px;font-size:12px;border:1px solid #ccc;">Annually CTC (A+C)</td>
            <td style="padding:6px 10px;text-align:right;font-size:12px;border:1px solid #ccc;color:#1d4ed8;">${L(structure.ctc || 0)}</td>
            <td style="padding:6px 10px;text-align:right;font-size:12px;border:1px solid #ccc;color:#1d4ed8;">${L((structure.ctc || 0) / 12)}</td>
          </tr>
        </tbody>
      </table>

      <p style="font-size:9px;color:#888;margin-top:8px;"><b>Note:</b> This salary structure is subject to statutory deductions and applicable tax regulations.</p>

      <div style="margin-top:44px;display:flex;justify-content:space-between;font-size:10px;">
        <div style="text-align:center;">
          <div style="margin-bottom:22px;">_________________________</div>
          <img src="${(typeof window !== 'undefined' ? window.location.origin : '') + '/company-stamp.png'}" style="width:78px;opacity:0.85;display:block;margin:-52px auto 6px;" onerror="this.style.display='none'" />
          <b>HR Manager</b><br>Maxvolt Energy Industries Limited
        </div>
        <div style="text-align:center;">
          <div style="margin-bottom:22px;">_________________________</div>
          <b>Employee Signature</b><br>${emp?.display_name || emp?.user?.full_name || ''}
        </div>
      </div>
    </div>
  `;

  openLetterheadPrintWindow(`Salary Structure - ${emp?.display_name || emp?.user?.full_name || ''}`, contentHtml);
}

export default function SalaryStructureManagement() {
  const [salaryStructures, setSalaryStructures] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showDialog, setShowDialog] = useState(false);
  const [editingStructure, setEditingStructure] = useState(null);

  // Filters
  const [search, setSearch] = useState('');
  const [filterDept, setFilterDept] = useState('all');

  // Form state
  const [selectedEmployee, setSelectedEmployee] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().split('T')[0]);
  const [revisionReason, setRevisionReason] = useState('');
  const [ctc, setCtc] = useState('');
  const [reimbursements, setReimbursements] = useState({});
  const [computed, setComputed] = useState(null);

  const [medicalContrib, setMedicalContrib] = useState(0);
  // Car lease: a fixed monthly deduction from net salary, between two optional months
  const [carLease, setCarLease] = useState({ amount: '', from: '', to: '', note: '' });
  const formLease = Math.max(0, Math.round(parseFloat(carLease.amount) || 0));

  // Manual overrides (monthly values)
  const [overrides, setOverrides] = useState({
    basic_salary: '', hra: '', conveyance: '', performance_bonus: '',
    pf_contribution: '', esi_contribution: '',
    employer_pf_contribution: '', employer_esi_contribution: ''
  });
  const [useOverrides, setUseOverrides] = useState(false);

  // Expanded view
  const [expandedId, setExpandedId] = useState(null);

  // Import state
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [empSelectOpen, setEmpSelectOpen] = useState(false);
  const [importRows, setImportRows] = useState([]);
  const [importEffectiveFrom, setImportEffectiveFrom] = useState(new Date().toISOString().split('T')[0]);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);

  useEffect(() => { loadData(); }, []);

  useEffect(() => {
    if (ctc && !useOverrides) {
      setComputed(calcStructure(parseFloat(ctc), medicalContrib));
    }
  }, [ctc, useOverrides, medicalContrib]);

  const loadData = async () => {
    try {
      const [structures, empRecords, users, configs, deptRecords] = await Promise.all([
        base44.entities.SalaryStructure.filter({ status: 'active' }, '-effective_from'),
        base44.entities.Employee.list(),
        base44.entities.User.list(),
        base44.entities.PayrollConfiguration.list(),
        base44.entities.Department.list(),
      ]);
      // Apply payroll config settings to calc constants
      if (configs.length > 0) {
        const cfg = configs[0];
        PF_CEILING = (cfg.pf_ceiling && Number(cfg.pf_ceiling) !== 15000) ? Number(cfg.pf_ceiling) : 25000;
        ESI_CEILING_MONTHLY = cfg.esi_wage_ceiling || 21000;
      }
      // NOTE: salary structures intentionally still include HR/admin/recruiter
      // — they're operators of the app for org-chart/directory/headcount
      // purposes, but still paid employees who need a salary structure.
      const enriched = empRecords.map(e => ({ ...e, user: users.find(u => u.id === e.user_id) }));
      setSalaryStructures(structures);
      setEmployees(enriched);
      setDepartments(deptRecords);
    } catch (error) {
      console.error('Error loading:', error);
    }
    setLoading(false);
  };

  const getEffectiveValues = () => {
    if (useOverrides) {
      const ovr = (key) => parseFloat(overrides[key]) || 0;
      const basic = ovr('basic_salary');
      const hra = ovr('hra');
      const conveyance = ovr('conveyance');
      const grossM = basic + hra + conveyance;
      // PF: all employees; ESI: only when basic ≤ ESI ceiling, calculated on basic
      const pfBase = Math.min(basic, PF_CEILING);
      const isESIApplicable = basic <= ESI_CEILING_MONTHLY;
      return {
        basic_salary: basic,
        hra, conveyance, lta: 0, special_allowance: 0,
        performance_bonus: ovr('performance_bonus'),
        pf_contribution: ovr('pf_contribution') || Math.round(pfBase * 0.12),
        employer_pf_contribution: ovr('employer_pf_contribution') || Math.round(pfBase * 0.13),
        esi_contribution: ovr('esi_contribution') || (isESIApplicable ? Math.round(basic * 0.0075) : 0),
        employer_esi_contribution: ovr('employer_esi_contribution') || (isESIApplicable ? Math.round(basic * 0.0325) : 0),
        medical_contribution: medicalContrib,
        grossMonthly: grossM,
        isESIApplicable,
        annualCTC: parseFloat(ctc) || grossM * 12
      };
    }
    return computed;
  };

  const [exportingStructures, setExportingStructures] = useState(false);
  const handleExportStructures = async () => {
    setExportingStructures(true);
    try {
      const res = await base44.functions.invoke('exportSalaryStructures', {});
      const d = res?.data ?? res;
      if (d?.base64) {
        const bytes = Uint8Array.from(atob(d.base64), c => c.charCodeAt(0));
        const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = d.filename || 'Salary_Structures.xlsx'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.success(`Exported ${d.total || ''} salary structures`);
      } else { toast.error('Export failed: no data returned'); }
    } catch (e) { toast.error('Export failed: ' + (e.message || e)); }
    setExportingStructures(false);
  };

  const handleOpenCreate = () => {
    setEditingStructure(null);
    setSelectedEmployee('');
    setEffectiveFrom(new Date().toISOString().split('T')[0]);
    setRevisionReason('');
    setCtc('');
    setReimbursements({});
    setComputed(null);
    setUseOverrides(false);
    setMedicalContrib(0);
    setCarLease({ amount: '', from: '', to: '', note: '' });
    setOverrides({ basic_salary: '', hra: '', conveyance: '', performance_bonus: '', pf_contribution: '', esi_contribution: '', employer_pf_contribution: '', employer_esi_contribution: '' });
    setShowDialog(true);
  };

  const handleEdit = (structure) => {
    const emp = employees.find(e => e.user_id === structure.user_id);
    setEditingStructure(structure);
    setSelectedEmployee(structure.user_id);
    setEffectiveFrom(new Date().toISOString().split('T')[0]);
    setRevisionReason('');
    setCtc(structure.ctc?.toString() || '');
    setReimbursements(structure.other_allowances || {});
    setMedicalContrib(structure.medical_contribution ?? 0);
    setCarLease({ amount: structure.car_lease_deduction || '', from: (structure.car_lease_from || '').slice(0, 7), to: (structure.car_lease_to || '').slice(0, 7), note: structure.car_lease_note || '' });
    setUseOverrides(true);
    setOverrides({
      basic_salary: structure.basic_salary || '',
      hra: structure.hra || '',
      conveyance: structure.conveyance || '',
      performance_bonus: structure.performance_bonus || '',
      pf_contribution: structure.pf_contribution || '',
      esi_contribution: structure.esi_contribution || '',
      employer_pf_contribution: structure.employer_pf_contribution || '',
      employer_esi_contribution: structure.employer_esi_contribution || '',
    });
    setComputed(null);
    setShowDialog(true);
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        // Loaded on demand — xlsx is a ~430KB chunk this page shouldn't pay
        // for until someone actually clicks Import.
        const XLSX = await import('xlsx');
        const wb = XLSX.read(ev.target.result, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        // Find the header row — look for the row that contains 'EMPLOYEE ID'
        const rawData = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
        let headerRowIdx = rawData.findIndex(row =>
          row.some(cell => String(cell).toUpperCase().includes('EMPLOYEE ID'))
        );
        if (headerRowIdx === -1) { toast.error('Could not find header row with "EMPLOYEE ID" column'); return; }

        // Normalise headers: uppercase + collapse underscores→spaces for flexible matching
        const headers = rawData[headerRowIdx].map(h => String(h).trim().toUpperCase().replace(/_/g, ' '));
        // Returns the cell VALUE (not an index) — defaults to undefined on miss so numeric
        // fields safely become 0 via the backend's parseFloat fallback.
        const get = (row, ...names) => {
          for (const n of names) {
            const norm = n.replace(/_/g, ' ').toUpperCase();
            let ki = headers.findIndex(h => h === norm);
            if (ki === -1) ki = headers.findIndex(h => h.includes(norm));
            if (ki !== -1) return row[ki];
          }
          return undefined;
        };
        const empIdCol = (() => {
          for (const n of ['EMPLOYEE ID', 'EMP ID', 'EMPLOYEE CODE', 'EMP CODE']) {
            const norm = n.toUpperCase();
            let ki = headers.findIndex(h => h === norm);
            if (ki === -1) ki = headers.findIndex(h => h.includes(norm));
            if (ki !== -1) return ki;
          }
          return -1;
        })();
        const dataRows = rawData.slice(headerRowIdx + 1).filter(row =>
          row.some(c => c !== '' && c !== null && c !== undefined) &&
          String(row[empIdCol] || '').trim() !== ''
        );

        const parsed = dataRows.map(row => ({
          employee_id:           String(get(row, 'EMPLOYEE ID', 'EMP ID', 'EMPLOYEE CODE', 'EMP CODE') || '').trim(),
          employee_name:         String(get(row, 'EMPLOYEE NAME', 'EMP NAME', 'NAME') || '').trim(),
          employee_status:       String(get(row, 'EMPLOYEE STATUS', 'EMP STATUS', 'STATUS') || '').trim(),
          basic_salary:          get(row, 'BASIC SALARY', 'BASIC'),
          hra:                   get(row, 'HRA', 'HOUSE RENT ALLOWANCE', 'HOUSE RENT'),
          conveyance:            get(row, 'CONVEYANCE', 'CONVEYANCE ALLOWANCE'),
          car_fuel_maintenance:  get(row, 'CAR FUEL MAINTENANCE', 'CAR FUEL', 'FUEL MAINTENANCE'),
          health_and_wellness:   get(row, 'HEALTH AND WELLNESS', 'HEALTH WELLNESS', 'HEALTH'),
          hard_furnishing:       get(row, 'HARD FURNISHING', 'FURNISHING'),
          provident_fund:        get(row, 'PROVIDENT FUND', 'PF EMPLOYEE', 'EPF', 'PF'),
          medical_insurance:     get(row, 'MEDICAL INSURANCE', 'MEDICAL', 'INSURANCE'),
          admin_charge:          get(row, 'ADMIN CHARGE', 'ADMIN CHARGES', 'ADMIN CHRG'),
          vpp_deduction:         get(row, 'VPP DEDUCTION', 'VPP DED', 'VPP'),
          ctc_bonus:             get(row, 'CTC BONUS', 'CTC BONUS MONTHLY', 'BONUS'),
          esi_employer:          get(row, 'ESI EMPLOYER', 'ESI EMP', 'ESI CONTRIBUTION'),
          nps_employee:          get(row, 'NPS EMPLOYEE', 'NPS EMP', 'NPS'),
          car_lease:             get(row, 'CAR LEASE', 'LEASE'),
          total_ctc:             get(row, 'TOTAL CTC', 'TOTALCTC', 'TOTAL CTC MONTHLY', 'MONTHLY CTC', 'CTC MONTHLY'),
        })).filter(r => r.employee_id);

        setImportRows(parsed);
        setImportResult(null);
        toast.success(`Parsed ${parsed.length} rows from Excel`);
      } catch (err) {
        toast.error('Failed to parse Excel: ' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  const handleImport = async () => {
    if (!importRows.length) return;
    setImporting(true);
    try {
      const user = await base44.auth.me();
      const res = await base44.functions.invoke('importSalaryStructures', {
        rows: importRows,
        effective_from: importEffectiveFrom,
        approved_by: user.id,
      });
      const data = res?.data || res;
      setImportResult(data);
      if (data.created > 0) {
        toast.success(data.message);
        loadData();
      } else {
        toast.error(data.message || 'No records imported');
      }
    } catch (err) {
      toast.error('Import failed: ' + err.message);
    } finally {
      setImporting(false);
    }
  };

  const handleSave = async () => {
    if (!selectedEmployee || !ctc) { toast.error('Please select an employee and enter CTC'); return; }
    const vals = getEffectiveValues();
    if (!vals) { toast.error('Please calculate or enter salary components'); return; }

    try {
      const user = await base44.auth.me();

      // Mark existing structures as inactive
      if (editingStructure) {
        await base44.entities.SalaryStructure.update(editingStructure.id, { status: 'inactive', effective_to: new Date().toISOString().split('T')[0] });
      } else {
        const existing = salaryStructures.filter(s => s.user_id === selectedEmployee);
        for (const s of existing) {
          await base44.entities.SalaryStructure.update(s.id, { status: 'inactive', effective_to: effectiveFrom });
        }
      }

      await base44.entities.SalaryStructure.create({
        user_id: selectedEmployee,
        effective_from: effectiveFrom,
        ctc: parseFloat(ctc),
        is_manual_override: useOverrides,
        basic_salary: vals.basic_salary,
        hra: vals.hra,
        conveyance: vals.conveyance,
        lta: 0,
        special_allowance: 0,
        performance_bonus: vals.performance_bonus,
        pf_contribution: vals.pf_contribution,
        employer_pf_contribution: vals.employer_pf_contribution,
        esi_contribution: vals.esi_contribution,
        employer_esi_contribution: vals.employer_esi_contribution,
        medical_contribution: vals.medical_contribution ?? 0,
        car_lease_deduction: Math.max(0, parseFloat(carLease.amount) || 0),
        car_lease_from: carLease.from || '',
        car_lease_to: carLease.to || '',
        car_lease_note: (carLease.note || '').trim(),
        status: 'active',
        approved_by: user.id,
        revision_reason: revisionReason || (editingStructure ? 'Salary revision' : 'Initial setup')
      });

      toast.success(editingStructure ? 'Salary structure revised successfully' : 'Salary structure created successfully');
      setShowDialog(false);
      loadData();
    } catch (error) {
      toast.error('Error saving salary structure');
    }
  };

  const totalCTC = salaryStructures.reduce((s, st) => s + (st.ctc || 0), 0);

  const filteredStructures = salaryStructures.filter(s => {
    const emp = employees.find(e => e.user_id === s.user_id);
    const name = (emp?.display_name || emp?.user?.full_name || '').toLowerCase();
    const dept = emp?.department || '';
    const code = emp?.employee_code?.toLowerCase() || '';
    const q = search.toLowerCase();
    const matchSearch = !search || name.includes(q) || code.includes(q) || dept.toLowerCase().includes(q);
    const matchDept = filterDept === 'all' || dept === filterDept;
    return matchSearch && matchDept;
  });

  const vals = getEffectiveValues();

  if (loading) return <div className="flex items-center justify-center h-screen">Loading...</div>;

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap justify-between items-start gap-4">
          <div>
            <h1 className="text-3xl font-bold">Salary Structure Management</h1>
            <p className="text-gray-600 mt-1">CTC-based salary structures with auto-calculated components</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleExportStructures} disabled={exportingStructures}>
              <Download className="w-4 h-4 mr-2" /> {exportingStructures ? 'Exporting…' : 'Export Structures'}
            </Button>
            <Button variant="outline" onClick={() => { setShowImportDialog(true); setImportRows([]); setImportResult(null); }}>
              <Upload className="w-4 h-4 mr-2" /> Import from Excel
            </Button>
            <Button className="bg-primary hover:bg-primary/90" onClick={handleOpenCreate}>
              <Plus className="w-4 h-4 mr-2" /> Create Salary Structure
            </Button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card><CardContent className="p-4 flex items-center gap-3">
            <div className="p-3 bg-blue-100 rounded-full"><DollarSign className="w-5 h-5 text-primary" /></div>
            <div><p className="text-xs text-gray-500">Total Annual CTC</p><p className="text-lg font-bold text-primary">₹{(totalCTC / 100000).toFixed(1)}L</p></div>
          </CardContent></Card>
          <Card><CardContent className="p-4 flex items-center gap-3">
            <div className="p-3 bg-green-100 rounded-full"><Users className="w-5 h-5 text-green-600" /></div>
            <div><p className="text-xs text-gray-500">Employees Covered</p><p className="text-lg font-bold text-green-600">{salaryStructures.length}</p></div>
          </CardContent></Card>
          <Card><CardContent className="p-4 flex items-center gap-3">
            <div className="p-3 bg-purple-100 rounded-full"><TrendingUp className="w-5 h-5 text-purple-600" /></div>
            <div><p className="text-xs text-gray-500">Avg Monthly CTC</p><p className="text-lg font-bold text-purple-600">₹{salaryStructures.length ? Math.round(totalCTC / salaryStructures.length / 12).toLocaleString('en-IN') : 0}</p></div>
          </CardContent></Card>
          <Card><CardContent className="p-4 flex items-center gap-3">
            <div className="p-3 bg-orange-100 rounded-full"><Building className="w-5 h-5 text-orange-600" /></div>
            <div><p className="text-xs text-gray-500">Departments</p><p className="text-lg font-bold text-orange-600">{departments.length}</p></div>
          </CardContent></Card>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <Input className="pl-10" placeholder="Search by name, code, department..." value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <Select value={filterDept} onValueChange={setFilterDept}>
            <SelectTrigger className="w-48"><SelectValue placeholder="All Departments" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {departments.map(d => <SelectItem key={d.id} value={d.name}>{d.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {/* Structures List */}
        <Card>
          <CardHeader><CardTitle>Active Salary Structures ({filteredStructures.length})</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-4">
              {filteredStructures.map(structure => {
                const emp = employees.find(e => e.user_id === structure.user_id);
                const isExpanded = expandedId === structure.id;
                const basicM = structure.basic_salary || 0;
                const hraM = structure.hra || 0;
                const convM = structure.conveyance || 0;
                const medM = structure.medical || 0;
                const ltaM = structure.lta || 0;
                const saM = structure.special_allowance || 0;
                const grossM = basicM + hraM + convM + medM + ltaM + saM;
                const pfM = structure.pf_contribution || 0;
                const esiM = structure.esi_contribution || 0;
                const netM = grossM - pfM - esiM - carLeaseFor(structure);

                return (
                  <div key={structure.id} className="border rounded-xl overflow-hidden">
                    <div className="flex flex-wrap justify-between items-start gap-4 p-4 bg-white hover:bg-gray-50 transition-colors">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-full bg-blue-100 flex items-center justify-center">
                          <span className="text-primary font-bold text-lg">{(emp?.display_name || emp?.user?.full_name)?.charAt(0).toUpperCase()}</span>
                        </div>
                        <div>
                          <p className="font-semibold text-lg">{emp?.display_name || emp?.user?.full_name}</p>
                          <p className="text-sm text-gray-500">{emp?.designation} · {emp?.department} · {emp?.employee_code}</p>
                          <p className="text-xs text-gray-400">Effective: {new Date(structure.effective_from).toLocaleDateString('en-IN')}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 flex-wrap">
                        <div className="text-right">
                          <p className="text-2xl font-bold text-primary">₹{(structure.ctc || 0).toLocaleString('en-IN')}</p>
                          <p className="text-xs text-gray-500">Annual CTC</p>
                          <p className="text-sm font-semibold text-green-600">Net: ₹{netM.toLocaleString('en-IN')}/mo</p>
                        </div>
                        <div className="flex flex-col gap-1">
                          <Button size="sm" variant="outline" onClick={() => handleEdit(structure)}>
                            <Edit className="w-3 h-3 mr-1" /> Edit
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => printSalaryStructure(structure, emp)}>
                            <Printer className="w-3 h-3 mr-1" /> Print
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setExpandedId(isExpanded ? null : structure.id)}>
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </Button>
                        </div>
                      </div>
                    </div>

                    {/* Quick breakdown row */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-gray-200">
                      {[
                        { label: 'Basic', val: basicM },
                        { label: 'HRA', val: hraM },
                        { label: 'Conveyance', val: convM },
                        { label: 'Gross/mo', val: grossM, highlight: true }
                        ].map(({ label, val, highlight }) => (
                        <div key={label} className={`p-2 text-center text-sm ${highlight ? 'bg-blue-50' : 'bg-white'}`}>
                          <p className="text-xs text-gray-500">{label}</p>
                          <p className={`font-semibold ${highlight ? 'text-primary' : ''}`}>₹{Math.round(val).toLocaleString('en-IN')}</p>
                        </div>
                      ))}
                    </div>

                    {isExpanded && (
                      <div className="p-4 bg-gray-50 border-t">
                        <SalaryBreakdownCard
                          structure={structure}
                          employee={emp}
                          onPrint={() => printSalaryStructure(structure, emp)}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredStructures.length === 0 && (
                <p className="text-center text-gray-400 py-10">No salary structures found</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Create / Edit Dialog */}
      <Dialog open={showDialog} onOpenChange={open => { if (!open) setShowDialog(false); }}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingStructure ? 'Revise Salary Structure' : 'Create Salary Structure'}</DialogTitle>
          </DialogHeader>

          <div className="space-y-5">
            {/* Employee & Meta */}
            <div className="grid md:grid-cols-3 gap-4 p-4 bg-blue-50 rounded-lg">
              <div>
                <Label>Employee *</Label>
                {editingStructure ? (
                  <div className="h-9 px-3 py-2 border border-input rounded-md bg-muted text-sm text-muted-foreground flex items-center">
                    {(() => { const e = employees.find(e => e.user_id === selectedEmployee); return e ? `${e.display_name || e.user?.full_name} (${e.employee_code})` : 'Selected'; })()}
                  </div>
                ) : (
                  <Popover open={empSelectOpen} onOpenChange={setEmpSelectOpen}>
                    <PopoverTrigger asChild>
                      <button type="button" className="flex w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm h-9 hover:bg-accent">
                        <span className={selectedEmployee ? 'text-foreground' : 'text-muted-foreground'}>
                          {selectedEmployee ? (() => { const e = employees.find(e => e.user_id === selectedEmployee); return e ? `${e.display_name || e.user?.full_name} (${e.employee_code})` : 'Select employee'; })() : 'Select employee'}
                        </span>
                        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[320px] p-0" align="start">
                      <Command>
                        <CommandInput placeholder="Search employee..." />
                        <CommandList>
                          <CommandEmpty>No employee found.</CommandEmpty>
                          <CommandGroup>
                            {employees.filter(e => e.status === 'active').map(emp => (
                              <CommandItem
                                key={emp.user_id}
                                value={`${emp.display_name || emp.user?.full_name || ''} ${emp.employee_code || ''} ${emp.department || ''}`}
                                onSelect={() => { setSelectedEmployee(emp.user_id); setEmpSelectOpen(false); }}
                              >
                                <Check className={`mr-2 h-4 w-4 ${selectedEmployee === emp.user_id ? 'opacity-100' : 'opacity-0'}`} />
                                <div>
                                  <p className="font-medium">{emp.display_name || emp.user?.full_name}</p>
                                  <p className="text-xs text-muted-foreground">{emp.employee_code} · {emp.department}</p>
                                </div>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                )}
              </div>
              <div>
                <Label>Effective From *</Label>
                <Input type="date" value={effectiveFrom} onChange={e => setEffectiveFrom(e.target.value)} />
              </div>
              <div>
                <Label>Annual CTC (₹) *</Label>
                <Input type="number" placeholder="e.g. 600000" value={ctc} onChange={e => setCtc(e.target.value)} className="font-semibold" />
              </div>
              {editingStructure && (
                <div className="md:col-span-3">
                  <Label>Reason for Revision</Label>
                  <Input value={revisionReason} onChange={e => setRevisionReason(e.target.value)} placeholder="e.g. Annual increment, promotion..." />
                </div>
              )}
              {selectedEmployee && (() => {
                const emp = employees.find(e => e.user_id === selectedEmployee);
                return emp ? (
                  <div className="md:col-span-3 grid grid-cols-3 gap-2 text-sm">
                    <div><span className="text-gray-500">Designation:</span> <strong>{emp.designation}</strong></div>
                    <div><span className="text-gray-500">Department:</span> <strong>{emp.department}</strong></div>
                    <div><span className="text-gray-500">DOJ:</span> <strong>{emp.date_of_joining ? new Date(emp.date_of_joining).toLocaleDateString('en-IN') : 'N/A'}</strong></div>
                  </div>
                ) : null;
              })()}
            </div>

            {/* Override toggle */}
            {ctc && (
              <div className="flex items-center gap-3 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
                <Switch checked={useOverrides} onCheckedChange={setUseOverrides} />
                <div>
                  <p className="text-sm font-medium">Manual Component Override</p>
                  <p className="text-xs text-gray-500">Override auto-calculated values with custom amounts</p>
                </div>
              </div>
            )}

            {/* Component tabs */}
            {ctc && (
              <Tabs defaultValue="earnings">
                <TabsList className="grid grid-cols-3 w-full">
                  <TabsTrigger value="earnings">Earnings</TabsTrigger>
                  <TabsTrigger value="deductions">Deductions</TabsTrigger>
                  <TabsTrigger value="contributions">Employer</TabsTrigger>
                </TabsList>

                <TabsContent value="earnings" className="space-y-4 pt-2">
                  {useOverrides ? (
                    <div className="grid md:grid-cols-3 gap-4">
                      {[
                        { key: 'basic_salary', label: 'Basic Salary / month' },
                        { key: 'hra', label: 'HRA / month' },
                        { key: 'conveyance', label: 'Conveyance Allowance / month' },
                        { key: 'performance_bonus', label: 'Bonus/VPP / month' },
                      ].map(({ key, label }) => (
                        <ComponentField key={key} label={label} value={overrides[key]}
                          onChange={v => setOverrides(p => ({ ...p, [key]: v }))} />
                      ))}
                    </div>
                  ) : computed ? (
                    <div className="grid md:grid-cols-3 gap-3">
                      {[
                        { label: 'Basic (50% of CTC)', val: computed.basic_salary, color: 'blue' },
                        { label: 'HRA (40% of Basic)', val: computed.hra, color: 'green' },
                        { label: 'Conveyance (Balance)', val: computed.conveyance, color: 'orange' },
                      ].map(({ label, val, color }) => (
                        <div key={label} className={`p-3 bg-${color}-50 rounded-lg border border-${color}-100`}>
                          <p className="text-xs text-gray-500">{label}</p>
                          <p className={`text-lg font-bold text-${color}-600`}>₹{fmt(val)}<span className="text-xs font-normal text-gray-400">/mo</span></p>
                          <p className="text-xs text-gray-400">₹{fmt(val * 12)}/yr</p>
                        </div>
                      ))}
                      <div className="md:col-span-3 p-3 bg-gray-50 rounded-lg border border-gray-200">
                        <p className="text-sm font-semibold text-gray-700 mb-1">Gross Monthly: <span className="text-primary">₹{fmt(computed.grossMonthly)}</span></p>
                        <p className="text-xs text-gray-500">
                          ✓ PF Applicable (All employees){computed.isESIApplicable ? ' · ✓ ESI Applicable (Basic ≤ ₹21,000)' : ''}
                        </p>
                      </div>
                    </div>
                  ) : null}
                </TabsContent>

                <TabsContent value="deductions" className="space-y-4 pt-2">
                  {/* Car lease deduction — only for employees who have one */}
                  <div className="p-4 border border-amber-200 bg-amber-50 rounded-lg space-y-3">
                    <div>
                      <p className="text-sm font-semibold">Car lease deduction</p>
                      <p className="text-xs text-gray-600">A fixed amount taken from net salary every month (not reduced for loss of pay). Leave the amount empty if this employee has no car lease.</p>
                    </div>
                    <div className="grid md:grid-cols-4 gap-3">
                      <div>
                        <label className="text-xs text-gray-600">Amount / month (₹)</label>
                        <input type="number" min="0" className="mt-1 h-9 w-full rounded-md border border-gray-300 bg-white px-2 text-sm" value={carLease.amount} onChange={e => setCarLease(c => ({ ...c, amount: e.target.value }))} placeholder="e.g. 25000" />
                      </div>
                      <div>
                        <label className="text-xs text-gray-600">From month (optional)</label>
                        <input type="month" className="mt-1 h-9 w-full rounded-md border border-gray-300 bg-white px-2 text-sm" value={carLease.from} onChange={e => setCarLease(c => ({ ...c, from: e.target.value }))} />
                      </div>
                      <div>
                        <label className="text-xs text-gray-600">Until month (optional)</label>
                        <input type="month" className="mt-1 h-9 w-full rounded-md border border-gray-300 bg-white px-2 text-sm" value={carLease.to} min={carLease.from || undefined} onChange={e => setCarLease(c => ({ ...c, to: e.target.value }))} />
                      </div>
                      <div>
                        <label className="text-xs text-gray-600">Vehicle / reference (optional)</label>
                        <input type="text" maxLength={80} className="mt-1 h-9 w-full rounded-md border border-gray-300 bg-white px-2 text-sm" value={carLease.note} onChange={e => setCarLease(c => ({ ...c, note: e.target.value }))} placeholder="e.g. Hyundai Creta, lease #123" />
                      </div>
                    </div>
                    {parseFloat(carLease.amount) > 0 && <p className="text-xs text-amber-800">₹{Number(carLease.amount).toLocaleString('en-IN')} will be deducted each month{carLease.from ? ` from ${carLease.from}` : ''}{carLease.to ? ` until ${carLease.to}` : ' with no end month'}.</p>}
                  </div>
                  {useOverrides ? (
                    <div className="grid md:grid-cols-3 gap-4">
                      <ComponentField label="PF (Employee 12%) / month" value={overrides.pf_contribution} onChange={v => setOverrides(p => ({ ...p, pf_contribution: v }))} />
                      <ComponentField label="ESI (Employee 0.75%) / month" value={overrides.esi_contribution} onChange={v => setOverrides(p => ({ ...p, esi_contribution: v }))} />
                    </div>
                  ) : computed ? (
                    <div className="space-y-3">
                      <div className="grid md:grid-cols-3 gap-3">
                        <div className="p-3 bg-red-50 rounded-lg border border-red-100">
                          <p className="text-xs text-gray-500">PF (12% on ≤₹{PF_CEILING.toLocaleString('en-IN')})</p>
                          <p className="text-lg font-bold text-red-600">₹{fmt(computed.pf_contribution)}/mo</p>
                        </div>
                        {computed.esi_contribution > 0 && (
                          <div className="p-3 bg-red-50 rounded-lg border border-red-100">
                            <p className="text-xs text-gray-500">ESI (0.75% – applicable &lt;₹21,000 gross)</p>
                            <p className="text-lg font-bold text-red-600">₹{fmt(computed.esi_contribution)}/mo</p>
                          </div>
                        )}
                      </div>
                      <div className="p-3 bg-red-100 rounded-lg flex justify-between items-center font-bold">
                        <span>Total Employee Deductions</span>
                        <span className="text-red-700">₹{fmt(computed.totalDeductions)}/mo</span>
                      </div>
                    </div>
                  ) : null}
                  <div className="p-3 bg-gray-50 rounded-lg text-sm text-gray-500">
                    <strong>Compliance Notes:</strong> PF (12% employee, 13% employer) on basic salary, capped at ₹25,000 — applicable to all employees. ESI (0.75% employee, 3.25% employer) on gross — applicable only when basic ≤ ₹21,000.
                  </div>
                </TabsContent>

                <TabsContent value="contributions" className="space-y-4 pt-2">
                  {/* Medical contribution input */}
                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-4">
                    <div className="flex-1">
                      <p className="text-sm font-medium">Medical Contribution (Employer) / month</p>
                      <p className="text-xs text-gray-500">Variable employer medical contribution</p>
                    </div>
                    <div className="w-36">
                      <ComponentField label="" value={medicalContrib} onChange={v => setMedicalContrib(v || 0)} />
                    </div>
                  </div>
                  {useOverrides ? (
                    <div className="grid md:grid-cols-2 gap-4">
                      <ComponentField label="Employer PF (13%) / month" value={overrides.employer_pf_contribution} onChange={v => setOverrides(p => ({ ...p, employer_pf_contribution: v }))} />
                      <ComponentField label="Employer ESI (3.25%) / month" value={overrides.employer_esi_contribution} onChange={v => setOverrides(p => ({ ...p, employer_esi_contribution: v }))} />
                    </div>
                  ) : computed ? (
                    <div className="grid md:grid-cols-3 gap-3">
                      {computed.employer_pf_contribution > 0 && (
                        <div className="p-3 bg-green-50 rounded-lg border border-green-100">
                          <p className="text-xs text-gray-500">Employer PF (13%)</p>
                          <p className="text-lg font-bold text-green-600">₹{fmt(computed.employer_pf_contribution)}/mo</p>
                        </div>
                      )}
                      {computed.isESIApplicable && computed.employer_esi_contribution > 0 && (
                        <div className="p-3 bg-green-50 rounded-lg border border-green-100">
                          <p className="text-xs text-gray-500">Employer ESI (3.25%)</p>
                          <p className="text-lg font-bold text-green-600">₹{fmt(computed.employer_esi_contribution)}/mo</p>
                        </div>
                      )}
                      <div className="p-3 bg-green-50 rounded-lg border border-green-100">
                        <p className="text-xs text-gray-500">Medical (Employer)</p>
                        <p className="text-lg font-bold text-green-600">₹{fmt(computed.medical_contribution)}/mo</p>
                      </div>
                      <div className="p-3 bg-yellow-50 rounded-lg border border-yellow-100">
                        <p className="text-xs text-gray-500">{computed.bonusVPPType}</p>
                        <p className="text-lg font-bold text-yellow-600">₹{fmt(computed.performance_bonus)}/mo</p>
                      </div>
                    </div>
                  ) : null}
                </TabsContent>
              </Tabs>
            )}

            {/* Summary */}
            {ctc && vals && (
              <div className="grid md:grid-cols-4 gap-3 p-4 bg-gradient-to-r from-blue-100 to-indigo-100 rounded-xl border border-blue-200">
                <div className="text-center">
                  <p className="text-xs text-gray-600">Gross Monthly</p>
                  <p className="text-xl font-bold text-blue-800">₹{fmt(vals.grossMonthly)}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs text-gray-600">Total Deductions</p>
                  <p className="text-xl font-bold text-red-700">₹{fmt((vals.pf_contribution || 0) + (vals.esi_contribution || 0) + formLease)}</p>
                  {formLease > 0 && <p className="text-[11px] text-gray-500">incl. car lease ₹{fmt(formLease)}</p>}
                </div>
                <div className="text-center">
                  <p className="text-xs text-gray-600">Net Take-Home / Month</p>
                  <p className="text-xl font-bold text-green-700">₹{fmt(vals.grossMonthly - (vals.pf_contribution || 0) - (vals.esi_contribution || 0) - formLease)}</p>
                  {formLease > 0 && <p className="text-[11px] text-gray-500">while the car lease runs</p>}
                </div>
                <div className="text-center">
                  <p className="text-xs text-gray-600">Annual CTC</p>
                  <p className="text-xl font-bold text-blue-900">₹{parseFloat(ctc).toLocaleString('en-IN')}</p>
                </div>
              </div>
            )}

            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => setShowDialog(false)}>Cancel</Button>
              <Button className="bg-green-600 hover:bg-green-600 hover:brightness-95 px-8" onClick={handleSave}>
                {editingStructure ? 'Save Revision' : 'Create Structure'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Import from Excel Dialog ── */}
      <Dialog open={showImportDialog} onOpenChange={setShowImportDialog}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-green-600" /> Import Salary Structures from Excel
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-800">
              <p className="font-medium mb-1">Expected Excel format:</p>
              <p>The file must have a header row containing <strong>EMPLOYEE ID</strong>, <strong>BASIC SALARY</strong>, <strong>HRA</strong>, <strong>CONVEYANCE</strong>, <strong>TOTALCTC</strong> and other columns. All salary values should be <strong>monthly</strong> amounts (the sheet titled "Monthly CTC" works directly).</p>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <Label className="text-sm font-medium">Effective From Date</Label>
                <Input type="date" value={importEffectiveFrom} onChange={e => setImportEffectiveFrom(e.target.value)} className="mt-1" />
              </div>
              <div>
                <Label className="text-sm font-medium">Select Excel File (.xlsx)</Label>
                <Input type="file" accept=".xlsx,.xls" onChange={handleFileUpload} className="mt-1 cursor-pointer" />
              </div>
            </div>

            {importRows.length > 0 && !importResult && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-gray-700">{importRows.length} employees parsed — preview (first 10):</p>
                </div>
                <div className="overflow-x-auto border rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-gray-50">
                      <tr>
                        {['Emp ID', 'Name', 'Basic', 'HRA', 'Conveyance', 'PF (Emp)', 'Bonus/VPP', 'ESI (Er)', 'Monthly CTC'].map(h => (
                          <th key={h} className="px-3 py-2 text-left font-medium text-gray-600 whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {importRows.slice(0, 10).map((r, i) => (
                        <tr key={i} className="border-t hover:bg-gray-50">
                          <td className="px-3 py-1.5 font-mono font-medium">{r.employee_id}</td>
                          <td className="px-3 py-1.5 truncate max-w-[120px]">{r.employee_name}</td>
                          <td className="px-3 py-1.5 text-right">₹{Number(r.basic_salary||0).toLocaleString('en-IN')}</td>
                          <td className="px-3 py-1.5 text-right">₹{Number(r.hra||0).toLocaleString('en-IN')}</td>
                          <td className="px-3 py-1.5 text-right">₹{Number(r.conveyance||0).toLocaleString('en-IN')}</td>
                          <td className="px-3 py-1.5 text-right">₹{Number(r.provident_fund||0).toLocaleString('en-IN')}</td>
                          <td className="px-3 py-1.5 text-right">₹{Number((r.ctc_bonus||0) || (r.vpp_deduction||0)).toLocaleString('en-IN')}</td>
                          <td className="px-3 py-1.5 text-right">₹{Number(r.esi_employer||0).toLocaleString('en-IN')}</td>
                          <td className="px-3 py-1.5 text-right font-semibold text-primary">₹{Number(r.total_ctc||0).toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {importRows.length > 10 && (
                  <p className="text-xs text-gray-500 text-center">... and {importRows.length - 10} more rows</p>
                )}
              </div>
            )}

            {importResult && (
              <div className={`rounded-lg p-4 border space-y-2 ${importResult.success && importResult.created > 0 ? 'bg-green-50 border-green-200' : 'bg-amber-50 border-amber-200'}`}>
                <div className="flex items-center gap-2">
                  {importResult.created > 0
                    ? <CheckCircle2 className="w-5 h-5 text-green-600" />
                    : <AlertCircle className="w-5 h-5 text-amber-600" />}
                  <p className="font-medium text-sm">{importResult.message}</p>
                </div>
                {importResult.errors?.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-medium text-gray-600 mb-1">Skipped ({importResult.errors.length}):</p>
                    <div className="max-h-32 overflow-y-auto space-y-0.5">
                      {importResult.errors.map((e, i) => (
                        <p key={i} className="text-xs text-amber-700 font-mono">{e}</p>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-3 justify-end pt-2 border-t">
              <Button variant="outline" onClick={() => setShowImportDialog(false)}>Close</Button>
              {importRows.length > 0 && !importResult && (
                <Button
                  className="bg-green-600 hover:bg-green-600 hover:brightness-95"
                  onClick={handleImport}
                  disabled={importing}
                >
                  {importing ? 'Importing…' : `Import ${importRows.length} Records`}
                </Button>
              )}
              {importResult && (
                <Button variant="outline" onClick={() => { setImportRows([]); setImportResult(null); }}>
                  Import Another File
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}