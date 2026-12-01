import React, { useState, useEffect } from 'react';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DollarSign, Users, TrendingUp, Play, Check, Download, FileText, Archive, Loader2, CheckSquare, Square, FileSpreadsheet, Search } from 'lucide-react';
import { Badge } from "@/components/ui/badge";
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import JSZip from 'jszip';
import { openPayslipPrintWindow, buildPayslipPageHtml } from '../utils/payslipPrint';

export default function PayrollManagement() {
  const [payrolls, setPayrolls] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [showProcessDialog, setShowProcessDialog] = useState(false);
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [bulkSelected, setBulkSelected] = useState(new Set());
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const [payrollRecords, empRecords, usersResp] = await Promise.all([
        base44.entities.Payroll.list('-year', 500),
        base44.entities.Employee.filter({ status: 'active' }, '-created_date', 500),
        base44.functions.invoke('getAllUsers', {}),
      ]);
      const users = usersResp.data?.users || [];
      // NOTE: payroll intentionally still includes HR/admin/recruiter — they
      // are operators of the app for org-chart/directory/headcount purposes,
      // but they are still paid employees of the company and must run
      // through payroll like anyone else.
      const enrichedEmps = empRecords.map(emp => ({
        ...emp,
        _user: users.find(u => u.id === emp.user_id),
      }));
      setPayrolls(payrollRecords);
      setEmployees(enrichedEmps);
      setLoading(false);
    } catch (error) {
      console.error('Error loading payroll:', error);
      setLoading(false);
    }
  };

  const handleProcessPayroll = async () => {
    try {
      setProcessing(true);
      const response = await base44.functions.invoke('processAdvancedPayroll', {
        month: selectedMonth,
        year: selectedYear
      });

      const pd = response?.data || response;
      if (pd.success) {
        toast.success(`Payroll processed for ${(pd.processed || []).length} employees`);
        loadData();
        setShowProcessDialog(false);
      } else {
        toast.error(pd.error || 'Failed to process payroll');
      }
    } catch (error) {
      toast.error('Error processing payroll: ' + error.message);
    } finally {
      setProcessing(false);
    }
  };

  const handleApprovePayroll = async (payrollId) => {
    try {
      await base44.entities.Payroll.update(payrollId, { status: 'processed' });
      toast.success('Payroll approved');
      loadData();
    } catch (error) {
      toast.error('Error approving payroll');
    }
  };

  const handleMarkAsPaid = async (payrollId) => {
    try {
      const paymentDate = new Date().toISOString().split('T')[0];
      await base44.entities.Payroll.update(payrollId, { 
        status: 'paid',
        payment_date: paymentDate
      });

      // Create Payslip record for employee portal
      const payroll = payrolls.find(p => p.id === payrollId);
      if (payroll) {
        const deductions = payroll.deductions || {};
        const allowances = payroll.allowances || {};
        const totalDeductions = Object.values(deductions).reduce((s, v) => s + (parseFloat(v) || 0), 0);
        await base44.entities.Payslip.create({
          user_id: payroll.user_id,
          month: payroll.month,
          year: payroll.year,
          basic_salary: payroll.basic_salary || 0,
          hra: payroll.hra || 0,
          conveyance: allowances.conveyance || 0,
          medical: allowances.medical || 0,
          special_allowance: allowances.special_allowance || 0,
          other_allowances: allowances.lta || 0,
          gross_salary: payroll.gross_salary || 0,
          pf_deduction: deductions.pf || 0,
          tds: deductions.tds || 0,
          other_deductions: (deductions.loan || deductions.loan_emi || 0) + (deductions.esi || 0) + (deductions.car_lease || 0),
          total_deductions: totalDeductions,
          net_salary: payroll.net_salary || 0,
          status: 'paid',
          payment_date: paymentDate,
          payment_method: 'bank_transfer',
          notes: `Payroll ID: ${payrollId}`
        });
      }

      toast.success('Marked as paid — payslip created for employee');
      loadData();
    } catch (error) {
      toast.error('Error updating status: ' + error.message);
    }
  };

  const toggleBulkSelect = (payrollId) => {
    setBulkSelected(prev => { const next = new Set(prev); if (next.has(payrollId)) next.delete(payrollId); else next.add(payrollId); return next; });
  };

  const selectAllDraft = () => {
    const drafts = filteredPayrolls.filter(p => p.status === 'draft');
    if (drafts.length === 0) { toast.error('No draft payrolls to select'); return; }
    const allSelected = drafts.every(p => bulkSelected.has(p.id));
    setBulkSelected(new Set(allSelected ? [] : drafts.map(p => p.id)));
  };

  const selectAllProcessed = () => {
    const processed = filteredPayrolls.filter(p => p.status === 'processed');
    if (processed.length === 0) { toast.error('No processed payrolls to select'); return; }
    const allSelected = processed.every(p => bulkSelected.has(p.id));
    setBulkSelected(new Set(allSelected ? [] : processed.map(p => p.id)));
  };

  const handleBulkApprove = async () => {
    const selected = filteredPayrolls.filter(p => bulkSelected.has(p.id) && p.status === 'draft');
    if (selected.length === 0) { toast.error('No draft payrolls selected'); return; }
    if (!confirm(`Approve payroll for ${selected.length} employee(s)?`)) return;
    setBulkProcessing(true);
    try {
      await Promise.all(selected.map(p => base44.entities.Payroll.update(p.id, { status: 'processed' })));
      toast.success(`${selected.length} payroll(s) approved`);
      setBulkSelected(new Set());
      loadData();
    } catch (err) { toast.error('Error approving payrolls'); }
    setBulkProcessing(false);
  };

  const handleBulkMarkPaid = async () => {
    const selected = filteredPayrolls.filter(p => bulkSelected.has(p.id) && p.status === 'processed');
    if (selected.length === 0) { toast.error('No processed payrolls selected'); return; }
    if (!confirm(`Mark ${selected.length} payroll(s) as paid?`)) return;
    setBulkProcessing(true);
    try {
      const paymentDate = new Date().toISOString().split('T')[0];
      await Promise.all(selected.map(async (payroll) => {
        await base44.entities.Payroll.update(payroll.id, { status: 'paid', payment_date: paymentDate });
        const deductions = payroll.deductions || {};
        const allowances = payroll.allowances || {};
        const totalDeductions = Object.values(deductions).reduce((s, v) => s + (parseFloat(v) || 0), 0);
        await base44.entities.Payslip.create({
          user_id: payroll.user_id, month: payroll.month, year: payroll.year,
          basic_salary: payroll.basic_salary || 0, hra: payroll.hra || 0,
          conveyance: allowances.conveyance || 0, medical: allowances.medical || 0,
          special_allowance: allowances.special_allowance || 0, other_allowances: allowances.lta || 0,
          gross_salary: payroll.gross_salary || 0, pf_deduction: deductions.pf || 0,
          tds: deductions.tds || 0, other_deductions: (deductions.loan || deductions.loan_emi || 0) + (deductions.esi || 0) + (deductions.car_lease || 0),
          total_deductions: totalDeductions, net_salary: payroll.net_salary || 0,
          status: 'paid', payment_date: paymentDate, payment_method: 'bank_transfer',
          notes: `Payroll ID: ${payroll.id}`
        });
      }));
      toast.success(`${selected.length} payroll(s) marked as paid`);
      setBulkSelected(new Set());
      loadData();
    } catch (err) { toast.error('Error updating payrolls: ' + err.message); }
    setBulkProcessing(false);
  };

  const handleDownloadPayslip = async (payrollId) => {
    try {
      const response = await base44.functions.invoke('generatePayslip', { payroll_id: payrollId });
      const rd = response?.data || response;
      if (rd?.success) {
        openPayslipPrintWindow(rd);
        toast.success('Payslip opened for printing');
      } else {
        toast.error(rd?.error || 'Failed to generate payslip');
      }
    } catch (error) {
      toast.error('Error generating payslip: ' + error.message);
    }
  };

  const handleBulkDownloadPayslips = async () => {
    const eligible = filteredPayrolls.filter(p => p.status === 'processed' || p.status === 'paid');
    if (eligible.length === 0) {
      toast.error('No processed/paid payrolls to download');
      return;
    }
    setBulkDownloading(true);
    const monthNames2 = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    try {
      const zip = new JSZip();
      let added = 0;
      const errors = [];
      for (const payroll of eligible) {
        try {
          const response = await base44.functions.invoke('generatePayslip', { payroll_id: payroll.id });
          const brd = response?.data || response;
          if (brd?.success) {
            const html = buildPayslipPageHtml(brd);
            const empName = (brd.employee?.display_name || brd.empUser?.full_name || 'Employee').replace(/[^a-zA-Z0-9 _-]/g, '_');
            const code = brd.employee?.employee_code || payroll.id.slice(0, 8);
            zip.file(`${code}_${empName}_${monthNames2[selectedMonth - 1]}_${selectedYear}.html`, html);
            added++;
          }
        } catch (e) {
          errors.push(payroll.id);
        }
      }
      if (added === 0) { toast.error('No payslips could be generated'); setBulkDownloading(false); return; }
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Payslips_${monthNames2[selectedMonth - 1]}_${selectedYear}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${added} payslip${added !== 1 ? 's' : ''} as ZIP${errors.length ? ` (${errors.length} failed)` : ''}`);
    } catch (error) {
      toast.error('Error generating payslips: ' + error.message);
    }
    setBulkDownloading(false);
  };

  const handleExportSalarySheet = async () => {
    try {
      toast.info('Generating salary sheet…');
      const response = await base44.functions.invoke('exportSalarySheet', { month: selectedMonth, year: selectedYear });
      const esd = response?.data || response;
      if (esd?.success) {
        let blob;
        if (esd.base64) {
          const byteChars = atob(esd.base64);
          const byteNums  = new Array(byteChars.length).fill(0).map((_, i) => byteChars.charCodeAt(i));
          blob = new Blob([new Uint8Array(byteNums)], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          });
        } else {
          blob = new Blob([esd.csv], { type: 'text/csv;charset=utf-8;' });
        }
        const url = window.URL.createObjectURL(blob);
        const a   = document.createElement('a');
        a.href = url; a.download = esd.filename; a.click();
        window.URL.revokeObjectURL(url);
        const t = esd.totals;
        toast.success(`Salary sheet exported — ${esd.total_employees} employees, Net ₹${(t?.net||0).toLocaleString('en-IN')}`);
      } else {
        toast.error(esd?.error || 'Failed to generate salary sheet');
      }
    } catch (error) {
      toast.error('Error: ' + error.message);
    }
  };

  const handleDownloadBankFile = async (bankFormat = 'generic') => {
    try {
      const response = await base44.functions.invoke('generateBankTransferFile', {
        month: selectedMonth,
        year: selectedYear,
        format: bankFormat,
      });
      const btd = response?.data || response;
      if (btd?.success) {
        const blob = new Blob([btd.csv], { type: 'text/csv;charset=utf-8;' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = btd.filename || `bank_transfer_${selectedMonth}_${selectedYear}.csv`;
        a.click();
        window.URL.revokeObjectURL(url);
        toast.success(`Bank transfer file downloaded — ${btd.count} employees, ₹${btd.total?.toLocaleString('en-IN')}`);
      } else {
        toast.error(btd?.error || 'No paid payroll records found');
      }
    } catch (error) {
      toast.error('Error downloading file: ' + error.message);
    }
  };

  if (loading) {
    return <div className="flex items-center justify-center h-screen">Loading...</div>;
  }

  const filteredPayrolls = payrolls.filter(p => {
    if (p.month !== selectedMonth || p.year !== selectedYear) return false;
    // DOJ filter: don't show payroll for months before the employee joined
    const emp = employees.find(e => e.user_id === p.user_id);
    if (emp?.date_of_joining) {
      const [dojY, dojM] = emp.date_of_joining.split('-').map(Number);
      if (selectedYear < dojY || (selectedYear === dojY && selectedMonth < dojM)) return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const name = (emp?.display_name || emp?._user?.full_name || '').toLowerCase();
    const code = (emp?.employee_code || '').toLowerCase();
    const dept = (emp?.department || '').toLowerCase();
    const desig = (emp?.designation || '').toLowerCase();
    return name.includes(q) || code.includes(q) || dept.includes(q) || desig.includes(q);
  });

  const totalGross    = filteredPayrolls.reduce((s, p) => s + (p.gross_salary || 0), 0);
  const totalNet      = filteredPayrolls.reduce((s, p) => s + (p.net_salary  || 0), 0);
  const totalLOP      = filteredPayrolls.reduce((s, p) => s + (p.deductions?.lop ?? p.loss_of_pay_amount ?? 0), 0);
  const totalPF       = filteredPayrolls.reduce((s, p) => s + (p.deductions?.pf  || 0), 0);
  const totalESI      = filteredPayrolls.reduce((s, p) => s + (p.deductions?.esi || 0), 0);
  const totalPayroll  = totalNet;   // alias used by existing cards
  const processedCount = filteredPayrolls.filter(p => p.status === 'processed' || p.status === 'paid').length;
  const paidCount = filteredPayrolls.filter(p => p.status === 'paid').length;

  const statusColors = {
    draft: 'bg-gray-100 text-gray-800',
    processed: 'bg-blue-100 text-blue-800',
    paid: 'bg-green-100 text-green-800',
    on_hold: 'bg-orange-100 text-orange-800'
  };

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const years = [2024, 2025, 2026, 2027];

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
          <div>
            <h1 className="text-3xl font-bold">Payroll Management</h1>
            <p className="text-gray-600 mt-1">Manage employee payroll and salary disbursement</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Dialog open={showProcessDialog} onOpenChange={setShowProcessDialog}>
              <DialogTrigger asChild>
                <Button className="bg-primary hover:bg-primary/90">
                  <Play className="w-4 h-4 mr-2" />
                  Process Payroll
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Process Payroll</DialogTitle>
                  <DialogDescription>
                    Select the month and year to process payroll for all active employees
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div>
                    <label className="text-sm font-medium">Month</label>
                    <Select value={selectedMonth.toString()} onValueChange={(v) => setSelectedMonth(parseInt(v))}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {monthNames.map((name, idx) => (
                          <SelectItem key={idx + 1} value={(idx + 1).toString()}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label className="text-sm font-medium">Year</label>
                    <Select value={selectedYear.toString()} onValueChange={(v) => setSelectedYear(parseInt(v))}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {years.map((year) => (
                          <SelectItem key={year} value={year.toString()}>
                            {year}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button 
                    onClick={handleProcessPayroll} 
                    disabled={processing}
                    className="w-full"
                  >
                    {processing ? 'Processing...' : 'Process Payroll'}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
            <Button 
              variant="outline" 
              onClick={handleBulkDownloadPayslips}
              disabled={processedCount === 0 || bulkDownloading}
            >
              {bulkDownloading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Archive className="w-4 h-4 mr-2" />}
              {bulkDownloading ? 'Building ZIP…' : 'Download Payslips (ZIP)'}
            </Button>
            <Button variant="outline" onClick={handleExportSalarySheet} title="Export complete salary sheet with attendance & components">
              <FileSpreadsheet className="w-4 h-4 mr-2" /> Salary Sheet
            </Button>
            <Select value="_none" onValueChange={(v) => { if (v !== '_none') handleDownloadBankFile(v); }}>
              <SelectTrigger className="w-44" disabled={processedCount === 0}>
                <Download className="w-4 h-4 mr-1" />
                <SelectValue placeholder="Bank Transfer File" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_none">Bank Transfer File</SelectItem>
                <SelectItem value="generic">📄 Standard Format</SelectItem>
                <SelectItem value="sbi">🏦 SBI Format</SelectItem>
                <SelectItem value="hdfc">🏦 HDFC Format</SelectItem>
                <SelectItem value="icici">🏦 ICICI Format</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: 'Total Gross', value: `₹${Math.round(totalGross).toLocaleString('en-IN')}`, color: 'text-primary', bg: 'bg-blue-50' },
            { label: 'Total Net (In-Hand)', value: `₹${Math.round(totalNet).toLocaleString('en-IN')}`, color: 'text-green-600', bg: 'bg-green-50' },
            { label: 'Total LOP Deduction', value: `₹${Math.round(totalLOP).toLocaleString('en-IN')}`, color: 'text-red-600', bg: 'bg-red-50' },
            { label: 'Total PF (Employee)', value: `₹${Math.round(totalPF).toLocaleString('en-IN')}`, color: 'text-primary', bg: 'bg-indigo-50' },
            { label: 'Total ESI (Employee)', value: `₹${Math.round(totalESI).toLocaleString('en-IN')}`, color: 'text-purple-600', bg: 'bg-purple-50' },
            { label: 'Employees Processed', value: `${processedCount} / ${filteredPayrolls.length}`, color: 'text-amber-600', bg: 'bg-amber-50' },
            { label: 'Employees Paid', value: `${paidCount} / ${filteredPayrolls.length}`, color: 'text-emerald-600', bg: 'bg-emerald-50' },
            { label: 'Active Employees', value: employees.filter(e => e.status === 'active').length, color: 'text-gray-700', bg: 'bg-gray-50' },
          ].map(c => (
            <Card key={c.label}>
              <CardContent className="p-4">
                <div className={`inline-flex items-center justify-center w-8 h-8 rounded-lg ${c.bg} mb-2`}>
                  <DollarSign className={`w-4 h-4 ${c.color}`} />
                </div>
                <p className="text-xs text-gray-500">{c.label}</p>
                <p className={`text-lg font-bold ${c.color} mt-0.5`}>{c.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap justify-between items-center gap-3">
              <CardTitle>Payroll Records</CardTitle>
              <div className="flex flex-wrap gap-3 items-center">
                {/* Search bar */}
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-gray-400 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Search employee, code, dept…"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    className="pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-md w-56 focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
                <Select value={selectedMonth.toString()} onValueChange={(v) => setSelectedMonth(parseInt(v))}>
                  <SelectTrigger className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {monthNames.map((name, idx) => (
                      <SelectItem key={idx + 1} value={(idx + 1).toString()}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={selectedYear.toString()} onValueChange={(v) => setSelectedYear(parseInt(v))}>
                  <SelectTrigger className="w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {years.map((year) => (
                      <SelectItem key={year} value={year.toString()}>
                        {year}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {/* Bulk Action Bar */}
            {bulkSelected.size > 0 && (
              <div className="flex flex-wrap items-center gap-3 mb-4 p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg">
                <span className="text-sm font-medium">{bulkSelected.size} selected</span>
                <Button size="sm" onClick={handleBulkApprove} disabled={bulkProcessing}>
                  <CheckSquare className="w-3 h-3 mr-1" /> Approve Draft
                </Button>
                <Button size="sm" variant="default" className="bg-green-600 hover:bg-green-600 hover:brightness-95" onClick={handleBulkMarkPaid} disabled={bulkProcessing}>
                  <Check className="w-3 h-3 mr-1" /> Mark Paid
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setBulkSelected(new Set())}>Cancel</Button>
              </div>
            )}
            {/* Quick Select Buttons */}
            {bulkSelected.size === 0 && (
              <div className="flex gap-2 mb-3">
                <Button size="xs" variant="outline" className="h-7 text-xs" onClick={selectAllDraft}>
                  <Square className="w-3 h-3 mr-1" /> Select Draft
                </Button>
                <Button size="xs" variant="outline" className="h-7 text-xs" onClick={selectAllProcessed}>
                  <Square className="w-3 h-3 mr-1" /> Select Processed
                </Button>
              </div>
            )}
            <div className="space-y-3">
              {filteredPayrolls.length > 0 ? (
                filteredPayrolls.map(payroll => {
                  const emp = employees.find(e => e.user_id === payroll.user_id);
                  const deductions = payroll.deductions || {};
                  const totalDeductions = payroll.total_deductions
                    ?? Object.values(deductions).reduce((sum, val) => sum + (typeof val === 'number' ? val : 0), 0);
                  
                  const empName = emp?.display_name || emp?._user?.full_name || '—';
                  return (
                    <div key={payroll.id} className="border rounded-lg p-4 hover:bg-gray-50 transition-colors">
                      <div className="flex justify-between items-start flex-wrap gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <input type="checkbox" className="w-4 h-4 rounded accent-blue-600 cursor-pointer mt-1 flex-shrink-0" checked={bulkSelected.has(payroll.id)} onChange={() => toggleBulkSelect(payroll.id)} />
                          <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                            <span className="text-primary font-semibold">
                              {empName.charAt(0).toUpperCase()}
                            </span>
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold break-words">{empName}</p>
                            <p className="text-sm text-gray-600 break-words">
                              {emp?.designation || '—'}
                              {emp?.department ? ` · ${emp.department}` : ''}
                            </p>
                            <p className="text-xs text-gray-500 break-words">
                              {emp?.employee_code ? `Code: ${emp.employee_code}` : ''}
                              {emp?.date_of_joining ? ` · DOJ: ${new Date(emp.date_of_joining).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' })}` : ''}
                            </p>
                            <p className="text-xs text-gray-400">
                              Days: {payroll.present_days}/{payroll.working_days}{payroll.overtime_hours > 0 ? ` · OT: ${payroll.overtime_hours}h` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-6 flex-wrap">
                          <div className="text-right">
                            <p className="text-sm text-gray-600">Gross</p>
                            <p className="font-semibold">₹{payroll.gross_salary?.toLocaleString()}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-sm text-gray-600">Deductions</p>
                            <p className="font-semibold text-red-600">-₹{totalDeductions.toLocaleString()}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-sm text-gray-600">Net Salary</p>
                            <p className="text-xl font-bold text-green-600">₹{payroll.net_salary?.toLocaleString()}</p>
                          </div>
                          <div className="flex flex-col gap-2">
                            <Badge className={statusColors[payroll.status]}>
                              {payroll.status.replace('_', ' ').toUpperCase()}
                            </Badge>
                            {payroll.status === 'draft' && (
                              <Button 
                                size="sm" 
                                onClick={() => handleApprovePayroll(payroll.id)}
                                className="bg-primary hover:bg-primary/90"
                              >
                                Approve
                              </Button>
                            )}
                            {payroll.status === 'processed' && (
                              <Button 
                                size="sm" 
                                onClick={() => handleMarkAsPaid(payroll.id)}
                                className="bg-green-600 hover:bg-green-600 hover:brightness-95"
                              >
                                Mark Paid
                              </Button>
                            )}
                            {(payroll.status === 'processed' || payroll.status === 'paid') && (
                              <Button 
                                size="sm" 
                                variant="outline"
                                onClick={() => handleDownloadPayslip(payroll.id)}
                              >
                                <FileText className="w-3 h-3 mr-1" />
                                Payslip
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-center text-gray-500 py-8">No payroll records for this period</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}