import React, { useState, useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { openLetterheadPrintWindow } from '../utils/letterhead';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import MobileSelect from '@/components/MobileSelect';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { mrf, statusOf as mrfStatusOf, PRIORITY_CLS as MRF_PRIORITY_CLS, fmt as mrfFmt } from '@/lib/mrf';
import { requisitionSheet } from '@/lib/requisitionExport';
import { format } from 'date-fns';
import useAutoRefresh from '@/lib/useAutoRefresh';
import {
  Plus, Briefcase, Check, X, Eye, Printer, Loader2,
  Clock, CheckCircle2, XCircle, ChevronRight, Globe, Copy,
  Sparkles, Edit3, FileCheck, Users, CalendarClock, XOctagon, Filter,
  Download, Upload, Search
} from 'lucide-react';

const STATUS_CONFIG = {
  draft:                    { label: 'Draft',                    color: 'bg-gray-100 text-gray-700' },
  pending_manager_approval: { label: 'Pending Manager Approval', color: 'bg-yellow-100 text-yellow-800' },
  pending_hr_approval:      { label: 'Pending HR Approval',      color: 'bg-blue-100 text-blue-800' },
  manager_rejected:         { label: 'Manager Rejected',         color: 'bg-red-100 text-red-800' },
  hr_rejected:              { label: 'HR Rejected',              color: 'bg-red-100 text-red-800' },
  approved:                 { label: 'Approved',                 color: 'bg-emerald-100 text-emerald-800' },
  published:                { label: 'Published',                color: 'bg-green-100 text-green-800' },
  on_hold:                  { label: 'On Hold',                  color: 'bg-orange-100 text-orange-800' },
  closed:                   { label: 'Closed',                   color: 'bg-gray-200 text-gray-700' },
  cancelled:                { label: 'Cancelled',                color: 'bg-red-200 text-red-900' },
};

const PRIORITY_COLORS = {
  low: 'bg-gray-100 text-gray-600',
  medium: 'bg-blue-100 text-blue-700',
  high: 'bg-orange-100 text-orange-700',
  urgent: 'bg-red-100 text-red-700',
};

const JD_STATUS_CONFIG = {
  not_generated: { label: 'JD Not Generated', color: 'bg-gray-100 text-gray-600' },
  draft:         { label: 'JD Draft',          color: 'bg-yellow-100 text-yellow-700' },
  approved:      { label: 'JD Approved',       color: 'bg-green-100 text-green-700' },
};

const EMPTY_FORM = {
  position_title: '', department: '', employment_type: 'full_time',
  number_of_positions: 1, job_description: '', required_skills: '',
  experience_required: '', salary_range_min: '', salary_range_max: '',
  location: '', target_hire_date: '', priority: 'medium', hiring_manager_id: ''
};

export default function JobRequisitions() {
  const [user, setUser] = useState(null);
  const [allUsers, setAllUsers] = useState([]);
  const [requisitions, setRequisitions] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [locations, setLocations] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [viewRequisition, setViewRequisition] = useState(null);
  const [generatingJD, setGeneratingJD] = useState(false);
  const [rejectDialog, setRejectDialog] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterDept, setFilterDept] = useState('all');
  const [search, setSearch] = useState('');
  const [extendDialog, setExtendDialog] = useState(null); // req to extend
  const [extendDate, setExtendDate] = useState('');
  const [publishDialog, setPublishDialog] = useState(null);
  const [applicationDeadline, setApplicationDeadline] = useState('');
  // JD workflow state
  const [jdDialog, setJdDialog] = useState(null); // req for JD editing
  const [editedJD, setEditedJD] = useState('');
  const [importing, setImporting] = useState(false);
  const importFileRef = useRef(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => { loadData(); }, []);


  useAutoRefresh(() => loadData(), '/JobRequisitions');
  const loadData = async () => {
    try {
      const [currentUser, allRequisitions, deptData, usersRes, locData] = await Promise.all([
        base44.auth.me(),
        base44.entities.JobRequisition.list('-created_date', 500),
        base44.entities.Department.list(),
        base44.functions.invoke('getAllUsers', {}),
        base44.entities.AppLocation.filter({ is_active: true })
      ]);
      setUser(currentUser);
      setRequisitions(allRequisitions);
      setDepartments(deptData);
      setLocations(locData);
      setAllUsers(usersRes?.data?.users || []);
      if (deptData.length > 0 && !formData.department) {
        setFormData(prev => ({ ...prev, department: deptData[0].name }));
      }
    } catch (error) {
      console.error('Error loading requisitions:', error);
    }
    setLoading(false);
  };

  const getUserName = (userId) => {
    if (!userId) return '—';
    const u = allUsers.find(u => u.id === userId);
    return u ? u.full_name : userId;
  };

  // Determine approval flow based on who created and who is assigned as manager
  const getApprovalFlow = (creatorRole, hiringManagerId) => {
    // If management created → HR must approve
    // If HR created → hiring manager must approve (if assigned), else auto-skip to approved
    if (creatorRole === 'management') {
      return {
        status: 'pending_hr_approval',
        manager_approval_status: 'approved', // skip manager
        hr_approval_status: 'pending'
      };
    }
    // HR or admin created
    if (hiringManagerId) {
      return {
        status: 'pending_manager_approval',
        manager_approval_status: 'pending',
        hr_approval_status: 'pending'
      };
    }
    return {
      status: 'pending_hr_approval',
      manager_approval_status: 'approved',
      hr_approval_status: 'pending'
    };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const skills = formData.required_skills.split(',').map(s => s.trim()).filter(Boolean);
      const hiringManagerId = formData.hiring_manager_id && formData.hiring_manager_id !== 'none' ? formData.hiring_manager_id : '';
      const creatorRole = user.custom_role || user.role;
      const flow = getApprovalFlow(creatorRole, hiringManagerId);

      await base44.entities.JobRequisition.create({
        ...formData,
        required_skills: skills,
        number_of_positions: parseInt(formData.number_of_positions) || 1,
        salary_range_min: parseFloat(formData.salary_range_min) || 0,
        salary_range_max: parseFloat(formData.salary_range_max) || 0,
        hiring_manager_id: hiringManagerId,
        requested_by: user.id,
        requested_by_role: creatorRole,
        jd_status: 'not_generated',
        ...flow
      });
      toast.success('Job requisition submitted for approval.');
      setShowForm(false);
      setFormData({ ...EMPTY_FORM, department: departments[0]?.name || '' });
      loadData();
    } catch (error) {
      toast.error('Failed to create requisition');
    }
  };

  const handleManagerApprove = async (req) => {
    await base44.entities.JobRequisition.update(req.id, {
      manager_approval_status: 'approved',
      manager_approved_by: user.id,
      manager_approved_date: new Date().toISOString(),
      status: 'pending_hr_approval'
    });
    toast.success('Approved — sent to HR for final approval');
    loadData();
  };

  const handleHrApprove = async (req) => {
    await base44.entities.JobRequisition.update(req.id, {
      hr_approval_status: 'approved',
      hr_approved_by: user.id,
      hr_approved_date: new Date().toISOString(),
      approved_by: user.id,
      approved_date: new Date().toISOString(),
      status: 'approved'
    });
    toast.success('Requisition approved! Generate & approve JD before publishing.');
    loadData();
  };

  const openRejectDialog = (req, role) => {
    setRejectDialog({ req, role });
    setRejectReason('');
  };

  const handleConfirmReject = async () => {
    const { req, role } = rejectDialog;
    if (role === 'manager') {
      await base44.entities.JobRequisition.update(req.id, {
        manager_approval_status: 'rejected',
        manager_approved_by: user.id,
        manager_approved_date: new Date().toISOString(),
        manager_rejection_reason: rejectReason,
        rejection_reason: rejectReason,
        status: 'manager_rejected'
      });
    } else {
      await base44.entities.JobRequisition.update(req.id, {
        hr_approval_status: 'rejected',
        hr_approved_by: user.id,
        hr_approved_date: new Date().toISOString(),
        rejection_reason: rejectReason,
        status: 'hr_rejected'
      });
    }
    setRejectDialog(null);
    toast.error('Requisition rejected');
    loadData();
  };

  const handlePublish = async () => {
    const req = publishDialog;
    if (!req.ai_job_description || req.jd_status !== 'approved') {
      toast.error('Please generate and approve the JD before publishing.');
      setPublishDialog(null);
      return;
    }
    await base44.entities.JobRequisition.update(req.id, {
      status: 'published',
      is_published: true,
      published_date: new Date().toISOString(),
      application_deadline: applicationDeadline ? new Date(applicationDeadline).toISOString() : null
    });
    toast.success('Job published! Share the link with candidates.');
    setPublishDialog(null);
    setApplicationDeadline('');
    loadData();
  };

  const getJobLink = (req) => `https://maxone.maxvoltenergy.com/career/${req.id}`;
  const copyLink = (req) => {
    navigator.clipboard.writeText(getJobLink(req));
    toast.success('Application link copied!');
  };

  // ---- JD Workflow ----
  const openJdDialog = async (req) => {
    setJdDialog(req);
    setEditedJD(req.ai_job_description || '');
  };

  const handleGenerateJD = async () => {
    setGeneratingJD(true);
    try {
      const req = jdDialog;
      const result = await base44.integrations.Core.InvokeLLM({
        prompt: `Generate a professional Job Description for the following position. Format it in a structured, formal manner. Include sections: About the Role, Key Responsibilities (bullet points), Required Qualifications (bullet points), Preferred Skills (bullet points), What We Offer. Keep it professional and concise.

Position: ${req.position_title}
Department: ${req.department}
Employment Type: ${req.employment_type?.replace('_', ' ')}
Experience Required: ${req.experience_required || 'Not specified'}
Location: ${req.location || 'Not specified'}
Number of Positions: ${req.number_of_positions}
Salary Range: ${req.salary_range_min > 0 ? `₹${req.salary_range_min.toLocaleString()} - ₹${req.salary_range_max.toLocaleString()} per annum` : 'Competitive'}
Required Skills: ${Array.isArray(req.required_skills) ? req.required_skills.join(', ') : req.required_skills || 'Not specified'}
Additional Notes: ${req.job_description || ''}

Return ONLY the job description content as plain text with clear section headers (no HTML tags). Use bullet points with • symbol.`,
        model: 'claude_sonnet_4_6'
      });
      const jdContent = typeof result === 'string' ? result : result?.content || JSON.stringify(result);
      setEditedJD(jdContent);
      // Save as draft
      await base44.entities.JobRequisition.update(req.id, {
        ai_job_description: jdContent,
        jd_status: 'draft'
      });
      setJdDialog(prev => ({ ...prev, ai_job_description: jdContent, jd_status: 'draft' }));
      setRequisitions(prev => prev.map(r => r.id === req.id ? { ...r, ai_job_description: jdContent, jd_status: 'draft' } : r));
      toast.success('JD generated! Review and edit, then approve.');
    } catch (error) {
      toast.error('Failed to generate JD: ' + error.message);
    }
    setGeneratingJD(false);
  };

  const handleSaveJDDraft = async () => {
    await base44.entities.JobRequisition.update(jdDialog.id, {
      ai_job_description: editedJD,
      jd_status: 'draft'
    });
    setRequisitions(prev => prev.map(r => r.id === jdDialog.id ? { ...r, ai_job_description: editedJD, jd_status: 'draft' } : r));
    toast.success('JD saved as draft');
  };

  const handleApproveJD = async () => {
    await base44.entities.JobRequisition.update(jdDialog.id, {
      ai_job_description: editedJD,
      jd_status: 'approved',
      jd_approved_by: user.id,
      jd_approved_date: new Date().toISOString()
    });
    setRequisitions(prev => prev.map(r => r.id === jdDialog.id ? { ...r, ai_job_description: editedJD, jd_status: 'approved' } : r));
    toast.success('JD approved! You can now publish the job.');
    setJdDialog(null);
    loadData();
  };

  const handlePrintJD = async (req) => {
    const jdContent = req.ai_job_description;
    if (!jdContent) {
      toast.error('Please generate and approve the JD first.');
      return;
    }
    const htmlContent = jdContent.replace(/\n/g, '<br/>');
    const contentHtml = `
      <div style="margin-bottom:10px;">
        <div style="font-size:12px;text-align:right;color:#888;">Date: ${format(new Date(), 'dd MMMM yyyy')} | Human Resources Department</div>
        <h2 style="font-size:20px;font-weight:bold;color:#e87722;margin:8px 0 4px;">${req.position_title}</h2>
        <div style="display:flex;gap:12px;flex-wrap:wrap;padding:9px 12px;background:#fff8f0;border-left:3px solid #e87722;border-radius:3px;margin-bottom:12px;">
          <span style="font-size:11px;color:#555;"><strong style="color:#e87722;">Department:</strong> ${req.department}</span>
          <span style="font-size:11px;color:#555;"><strong style="color:#e87722;">Type:</strong> ${req.employment_type?.replace('_', ' ').replace(/\b\w/g, c => c.toUpperCase())}</span>
          <span style="font-size:11px;color:#555;"><strong style="color:#e87722;">Experience:</strong> ${req.experience_required || 'Open'}</span>
          <span style="font-size:11px;color:#555;"><strong style="color:#e87722;">Location:</strong> ${req.location || 'As per company policy'}</span>
          <span style="font-size:11px;color:#555;"><strong style="color:#e87722;">Positions:</strong> ${req.number_of_positions}</span>
          ${req.salary_range_min > 0 ? `<span style="font-size:11px;color:#555;"><strong style="color:#e87722;">CTC:</strong> ₹${req.salary_range_min.toLocaleString()} – ₹${req.salary_range_max.toLocaleString()} p.a.</span>` : ''}
        </div>
        <div style="font-size:11px;line-height:1.8;">${htmlContent}</div>
        <div style="margin-top:36px;display:flex;justify-content:space-between;font-size:10px;color:#888;border-top:1px solid #f0e0d0;padding-top:10px;">
          <span>Maxvolt Energy Industries Limited | Confidential</span>
          <span>This document is generated for recruitment purposes only.</span>
        </div>
      </div>`;
    openLetterheadPrintWindow(`Job Description - ${req.position_title}`, contentHtml, '', false);
  };

  if (loading) return <div className="flex items-center justify-center h-screen"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;

  const userRole = user?.custom_role || user?.role;
  const isHR = userRole === 'hr' || userRole === 'admin';
  const isManagement = ['management', 'hr', 'admin'].includes(userRole);
  const isManagementOnly = userRole === 'management';
  const isAdmin = user?.role === 'admin' || user?.custom_role === 'admin';
  const isRecruiter = userRole === 'recruiter';

  // Can create: HR, admin, management, recruiter (recruiters raise
  // requisitions same as HR — still goes through manager/HR approval,
  // creating one doesn't grant approval authority).
  const canCreate = isManagement || isRecruiter;
  // JD authoring/publishing/scheduling is an operational recruiting task,
  // not an approval decision — recruiters get this without needing final
  // approve/reject authority on the requisition itself (canHRAct below
  // stays HR/admin-only).
  const canRecruiterOps = isHR || isRecruiter;

  const handleExtendDate = async () => {
    if (!extendDate || !extendDialog) return;
    try {
      await base44.entities.JobRequisition.update(extendDialog.id, { target_hire_date: extendDate });
      setRequisitions(prev => prev.map(r => r.id === extendDialog.id ? { ...r, target_hire_date: extendDate } : r));
      toast.success('Target hire date extended');
      setExtendDialog(null);
      setExtendDate('');
    } catch { toast.error('Failed to extend date'); }
  };

  const handleClosePosition = async (req) => {
    if (!confirm(`Close position "${req.position_title}"? This will remove it from the job board.`)) return;
    try {
      await base44.entities.JobRequisition.update(req.id, { status: 'closed', is_published: false });
      setRequisitions(prev => prev.map(r => r.id === req.id ? { ...r, status: 'closed', is_published: false } : r));
      if (viewRequisition?.id === req.id) setViewRequisition(prev => ({ ...prev, status: 'closed', is_published: false }));
      toast.success('Position closed');
    } catch { toast.error('Failed to close position'); }
  };

  // Admin-only: bulk-backfill existing job requisitions from a spreadsheet.
  const TEMPLATE_HEADERS = [
    'Position Title', 'Department', 'Employment Type', 'Number of Positions',
    'Experience Required', 'Location', 'Salary Range Min', 'Salary Range Max',
    'Target Hire Date', 'Priority', 'Status', 'Required Skills', 'Job Description / Notes',
  ];
  const downloadRequisitionTemplate = async () => {
    // Loaded on demand — xlsx is a ~430KB chunk this page shouldn't pay for
    // until someone actually clicks Template/Import.
    const XLSX = await import('xlsx');
    const sample = [
      'Senior Backend Engineer', departments[0]?.name || 'Engineering', 'full_time', 2,
      '3-5 years', locations[0]?.name || 'Ghaziabad', 800000, 1200000,
      '2026-09-30', 'high', 'published', 'Node.js, PostgreSQL, AWS', 'Backfilled from existing open position',
    ];
    const ws = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADERS, sample]);
    ws['!cols'] = TEMPLATE_HEADERS.map(() => ({ wch: 20 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Job Requisitions');
    XLSX.writeFile(wb, 'Job_Requisition_Import_Template.xlsx');
  };

  // Every requisition, whatever the search and filters on screen say.
  const downloadAllRequisitions = async () => {
    setExporting(true);
    try {
      const [XLSX, all, options] = await Promise.all([
        import('xlsx'),
        base44.entities.JobRequisition.list('-created_date', 10000),
        mrf('mrf_options').catch(() => null), // only for the dropdown labels
      ]);
      if (!all.length) { toast.error('There are no requisitions to download'); return; }
      const { headers, widths, rows } = requisitionSheet(all, {
        name: getUserName,
        statusLabel: (r) => (r.mrf_version === 2 ? mrfStatusOf(r).label : STATUS_CONFIG[r.status]?.label || r.status || ''),
        masters: options?.masters,
      });
      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      ws['!cols'] = widths.map((wch) => ({ wch }));
      ws['!autofilter'] = { ref: ws['!ref'] };
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Job Requisitions');
      XLSX.writeFile(wb, `Job_Requisitions_${new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)}.xlsx`);
      toast.success(`Downloaded ${rows.length} requisition(s)`);
    } catch (err) {
      toast.error('Download failed: ' + err.message);
    } finally {
      setExporting(false);
    }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const XLSX = await import('xlsx');
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const parsed = XLSX.utils.sheet_to_json(ws, { defval: '' });
      const rows = parsed.map(r => ({
        position_title: r['Position Title'],
        department: r['Department'],
        employment_type: String(r['Employment Type'] || '').trim().toLowerCase().replace(/\s+/g, '_'),
        number_of_positions: r['Number of Positions'],
        experience_required: r['Experience Required'],
        location: r['Location'],
        salary_range_min: r['Salary Range Min'],
        salary_range_max: r['Salary Range Max'],
        target_hire_date: r['Target Hire Date'],
        priority: String(r['Priority'] || '').trim().toLowerCase(),
        status: String(r['Status'] || '').trim().toLowerCase().replace(/\s+/g, '_'),
        required_skills: r['Required Skills'],
        job_description: r['Job Description / Notes'],
      })).filter(r => r.position_title && r.department);

      if (!rows.length) { toast.error('No valid rows found — check Position Title and Department columns'); setImporting(false); return; }

      const res = await base44.functions.invoke('importJobRequisitions', { rows });
      const d = res.data || res;
      if (d.success) {
        toast.success(d.message || `Imported ${d.created} requisition(s)`);
        if (d.errors?.length) toast.warning(`${d.errors.length} issue(s) — first: ${d.errors[0].error}`);
        loadData();
      } else toast.error(d.error || 'Import failed');
    } catch (err) {
      toast.error('Import failed: ' + err.message);
    }
    setImporting(false);
    e.target.value = '';
  };

  // Requisitions raised through the new Manpower Requisition (MRF) workflow live on their own page.
  const MRF_TO_FILTER = { pending_hm_approval: 'pending_manager_approval', pending_hr_publication: 'pending_hr_approval', rejected: 'manager_rejected', cancelled: 'closed' };
  const filterKey = (r) => (r.mrf_version === 2 ? (MRF_TO_FILTER[r.status] || r.status) : r.status);
  const filtered = requisitions.filter(r => {
    if (filterStatus !== 'all' && filterKey(r) !== filterStatus) return false;
    if (filterDept !== 'all' && r.department !== filterDept) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = [r.position_title, r.department, r.location, getUserName(r.requested_by), getUserName(r.hiring_manager_id)]
        .filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const stats = {
    total: requisitions.length,
    pendingManager: requisitions.filter(r => filterKey(r) === 'pending_manager_approval').length,
    pendingHR: requisitions.filter(r => filterKey(r) === 'pending_hr_approval').length,
    published: requisitions.filter(r => r.status === 'published').length,
  };

  // Hiring manager dropdown must include every manager/management user (not
  // just top-level management/hr/admin), same fix as Onboarding Approval's
  // reporting-manager dropdown — a requisition needs to name whoever will
  // actually manage the new hire, which is very often a 'manager', not just
  // top-level management.
  const managerOptions = allUsers.filter(u =>
    ['manager', 'management', 'hr', 'admin'].includes(u.role) || ['manager', 'management', 'hr', 'admin'].includes(u.custom_role)
  );

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-7xl mx-auto space-y-6">

        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Job Requisitions</h1>
            <p className="text-gray-500 text-sm mt-1">Manage hiring requests through an approval & JD workflow</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            {canCreate && (
              <Button variant="outline" disabled={exporting} onClick={downloadAllRequisitions} title="Download every job requisition as an Excel file">
                {exporting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
                {exporting ? 'Preparing…' : 'Download All'}
              </Button>
            )}
            {isAdmin && (
              <>
                <Button variant="outline" onClick={downloadRequisitionTemplate} title="Download an Excel template for bulk-importing existing job requisitions">
                  <Download className="w-4 h-4 mr-2" /> Download Template
                </Button>
                <input ref={importFileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportFile} />
                <Button variant="outline" disabled={importing} onClick={() => importFileRef.current?.click()}
                  className="border-emerald-300 text-emerald-700 hover:bg-emerald-50">
                  {importing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
                  {importing ? 'Importing…' : 'Import Requisitions'}
                </Button>
              </>
            )}
            {canCreate && (
              <Button asChild className="bg-primary hover:bg-primary/90">
                <Link to="/ManpowerRequisitions"><Plus className="w-4 h-4 mr-2" /> New Requisition (MRF)</Link>
              </Button>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Requisitions raised through the <Link to="/ManpowerRequisitions" className="underline font-medium">Manpower Requisition (MRF)</Link> workflow appear here too, marked <b>MRF</b>. Open one to approve the JD, publish it to the job portal or track its hiring pipeline; older requisitions keep their existing actions.</div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Total', value: stats.total, color: 'text-gray-700', bg: 'bg-gray-100', filter: 'all' },
            { label: 'Pending Manager', value: stats.pendingManager, color: 'text-yellow-700', bg: 'bg-yellow-100', filter: 'pending_manager_approval' },
            { label: 'Pending HR', value: stats.pendingHR, color: 'text-primary', bg: 'bg-blue-100', filter: 'pending_hr_approval' },
            { label: 'Published', value: stats.published, color: 'text-green-700', bg: 'bg-green-100', filter: 'published' },
          ].map(s => (
            <Card key={s.label} className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => setFilterStatus(s.filter)}>
              <CardContent className="p-4 flex items-center gap-3">
                <div className={`p-3 rounded-full ${s.bg}`}>
                  <Briefcase className={`w-5 h-5 ${s.color}`} />
                </div>
                <div>
                  <p className="text-xs text-gray-500">{s.label}</p>
                  <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Search */}
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <Input
            className="pl-9"
            placeholder="Search by position, department, location, or manager..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        {/* Filter */}
        <div className="flex flex-wrap gap-3 items-center">
          <div className="flex gap-2 flex-wrap">
          {['all', 'pending_manager_approval', 'pending_hr_approval', 'approved', 'published', 'manager_rejected', 'hr_rejected', 'closed'].map(s => (
            <Button key={s} size="sm" variant={filterStatus === s ? 'default' : 'outline'}
              onClick={() => setFilterStatus(s)}
              className={filterStatus === s ? 'bg-primary' : ''}>
              {s === 'all' ? 'All' : STATUS_CONFIG[s]?.label || s}
            </Button>
          ))}
          </div>
          {departments.length > 0 && (
            <div className="flex items-center gap-1.5 ml-auto">
              <Filter className="w-3.5 h-3.5 text-gray-400" />
              <MobileSelect value={filterDept} onValueChange={setFilterDept} label="Department" className="w-44"
                options={[{ value: 'all', label: 'All Departments' }, ...departments.map(d => ({ value: d.name, label: d.name }))]} />
            </div>
          )}
        </div>

        {/* Requisitions List */}
        <Card>
          <CardContent className="p-0">
            {filtered.length === 0 ? (
              <p className="text-center text-gray-400 py-12">No requisitions found</p>
            ) : (
              <div className="divide-y">
                {filtered.map(req => {
                  if (req.mrf_version === 2) {
                    const ms = mrfStatusOf(req);
                    const filled = Number(req.positions_filled) || 0;
                    return (
                      <div key={req.id} className="p-5 hover:bg-gray-50 transition-colors">
                        <div className="flex flex-col sm:flex-row justify-between items-start gap-4">
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 mb-2">
                              <h3 className="font-semibold text-gray-900">{req.position_title || req.designation}</h3>
                              <Badge className="bg-indigo-100 text-indigo-700">MRF</Badge>
                              <Badge className={ms.cls}>{ms.label}</Badge>
                              {req.priority && <Badge className={MRF_PRIORITY_CLS[req.priority] || 'bg-gray-100 text-gray-600'}>{String(req.priority).toUpperCase()}</Badge>}
                              {req.is_published && req.status === 'published' && <Badge className="bg-green-100 text-green-700">On job portal</Badge>}
                            </div>
                            <div className="text-sm text-gray-500 flex flex-wrap gap-x-4 gap-y-1">
                              <span className="font-mono text-xs text-gray-400">{req.id}</span>
                              <span>{req.department}</span>
                              <span>{String(req.employment_type || '').replace('_', ' ')}</span>
                              <span>{filled}/{req.number_of_positions || 1} filled</span>
                              {req.experience_required && <span>{req.experience_required}</span>}
                              {req.location && <span>📍 {req.location}</span>}
                            </div>
                            <div className="flex items-center gap-2 mt-3 text-xs flex-wrap">
                              <span className="text-gray-400">Raised by:</span><span className="font-medium text-gray-600">{getUserName(req.requested_by)}</span>
                              <ChevronRight className="w-3 h-3 text-gray-300" />
                              <span className="text-gray-400">JD approval (Hiring Manager):</span>
                              <span className={`font-medium ${req.hm_approved_at ? 'text-green-600' : 'text-yellow-600'}`}>{req.hm_approved_at ? `✓ ${getUserName(req.hiring_manager_id)} · ${mrfFmt(req.hm_approved_at)}` : `⏳ ${getUserName(req.hiring_manager_id) || 'Unassigned'}`}</span>
                              <ChevronRight className="w-3 h-3 text-gray-300" />
                              <span className="text-gray-400">Published by HR:</span>
                              <span className={`font-medium ${req.published_date ? 'text-green-600' : 'text-gray-400'}`}>{req.published_date ? `✓ ${mrfFmt(req.published_date)}` : '⏳ Pending'}</span>
                            </div>
                          </div>
                          <div className="flex gap-2 flex-shrink-0 flex-wrap justify-end">
                            <Link to={`/ManpowerRequisitions?open=${encodeURIComponent(req.id)}`}>
                              <Button size="sm" variant="outline" className="border-indigo-300 text-indigo-700 hover:bg-indigo-50"><Eye className="w-3 h-3 mr-1" /> Open MRF</Button>
                            </Link>
                            <Link to={`/Recruitment?requisition=${req.id}`}>
                              <Button size="sm" variant="outline" className="border-blue-300 text-blue-700 hover:bg-blue-50"><Users className="w-3 h-3 mr-1" /> View Pipeline</Button>
                            </Link>
                            {req.status === 'published' && (
                              <Button size="sm" variant="outline" onClick={() => copyLink(req)}><Copy className="w-3 h-3 mr-1" /> Copy Link</Button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  }
                  const sc = STATUS_CONFIG[req.status] || { label: req.status, color: 'bg-gray-100 text-gray-700' };
                  const jdSc = JD_STATUS_CONFIG[req.jd_status || 'not_generated'];
                  const isManagerForReq = req.hiring_manager_id === user?.id;
                  const canManagerAct = isManagerForReq && req.status === 'pending_manager_approval';
                  // Management-created → HR approves. HR-created → hiring manager approves
                  const canHRAct = isHR && req.status === 'pending_hr_approval';
                  const canPublish = canRecruiterOps && req.status === 'approved';
                  const canManageJD = (canRecruiterOps || isManagerForReq) && ['approved', 'published'].includes(req.status);

                  return (
                    <div key={req.id} className="p-5 hover:bg-gray-50 transition-colors">
                      {/* flex-col on mobile — at full flex-row width the fixed-size
                          action-button group refused to shrink, squeezing the title
                          block down to near-zero width instead of the buttons
                          dropping to their own row, so the two visually overlapped. */}
                      <div className="flex flex-col sm:flex-row justify-between items-start gap-4">
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-2">
                            <h3 className="font-semibold text-gray-900">{req.position_title}</h3>
                            <Badge className={sc.color}>{sc.label}</Badge>
                            <Badge className={PRIORITY_COLORS[req.priority] || 'bg-gray-100 text-gray-600'}>
                              {req.priority?.toUpperCase()}
                            </Badge>
                            <Badge className={jdSc.color}>{jdSc.label}</Badge>
                          </div>
                          <div className="text-sm text-gray-500 flex flex-wrap gap-x-4 gap-y-1">
                            <span>{req.department}</span>
                            <span>{req.employment_type?.replace('_', ' ')}</span>
                            <span>{req.number_of_positions} position(s)</span>
                            {req.experience_required && <span>{req.experience_required}</span>}
                            {req.location && <span>📍 {req.location}</span>}
                          </div>

                          {/* Approval Trail */}
                          <div className="flex items-center gap-2 mt-3 text-xs flex-wrap">
                            <span className="text-gray-400">Created by:</span>
                            <span className="font-medium text-gray-600">{getUserName(req.requested_by)}</span>
                            {req.requested_by_role && <span className="text-gray-400">({req.requested_by_role})</span>}
                            <ChevronRight className="w-3 h-3 text-gray-300" />
                            <span className="text-gray-400">Manager:</span>
                            <span className={`font-medium ${req.manager_approval_status === 'approved' ? 'text-green-600' : req.manager_approval_status === 'rejected' ? 'text-red-600' : 'text-yellow-600'}`}>
                              {req.manager_approval_status === 'approved' ? `✓ ${getUserName(req.manager_approved_by) || (req.hiring_manager_id ? getUserName(req.hiring_manager_id) : 'Skipped')}` :
                                req.manager_approval_status === 'rejected' ? `✗ Rejected` : `⏳ ${getUserName(req.hiring_manager_id) || 'Unassigned'}`}
                            </span>
                            <ChevronRight className="w-3 h-3 text-gray-300" />
                            <span className="text-gray-400">HR:</span>
                            <span className={`font-medium ${req.hr_approval_status === 'approved' ? 'text-green-600' : req.hr_approval_status === 'rejected' ? 'text-red-600' : 'text-gray-400'}`}>
                              {req.hr_approval_status === 'approved' ? `✓ ${getUserName(req.hr_approved_by)}` :
                                req.hr_approval_status === 'rejected' ? `✗ Rejected` : '⏳ Pending'}
                            </span>
                          </div>

                          {req.rejection_reason && (
                            <p className="mt-2 text-xs text-red-600 bg-red-50 px-2 py-1 rounded">
                              Rejection reason: {req.rejection_reason}
                            </p>
                          )}
                        </div>

                        <div className="flex gap-2 flex-shrink-0 flex-wrap justify-end">
                          <Button size="sm" variant="outline" onClick={() => setViewRequisition(req)}>
                            <Eye className="w-3 h-3 mr-1" /> View
                          </Button>
                          {canManagerAct && (
                            <>
                              <Button size="sm" className="bg-green-600 hover:bg-green-600 hover:brightness-95" onClick={() => handleManagerApprove(req)}>
                                <Check className="w-3 h-3 mr-1" /> Approve
                              </Button>
                              <Button size="sm" variant="destructive" onClick={() => openRejectDialog(req, 'manager')}>
                                <X className="w-3 h-3 mr-1" /> Reject
                              </Button>
                            </>
                          )}
                          {canHRAct && (
                            <>
                              <Button size="sm" className="bg-green-600 hover:bg-green-600 hover:brightness-95" onClick={() => handleHrApprove(req)}>
                                <Check className="w-3 h-3 mr-1" /> Approve
                              </Button>
                              <Button size="sm" variant="destructive" onClick={() => openRejectDialog(req, 'hr')}>
                                <X className="w-3 h-3 mr-1" /> Reject
                              </Button>
                            </>
                          )}
                          {/* Jumps straight into Recruitment.jsx pre-filtered to this
                              requisition's applicants and pre-selected for AI
                              scoring — previously "how's this role's hiring
                              going" meant manually finding and setting both
                              filters over there. */}
                          <Link to={`/Recruitment?requisition=${req.id}`}>
                            <Button size="sm" variant="outline" className="border-blue-300 text-blue-700 hover:bg-blue-50">
                              <Users className="w-3 h-3 mr-1" /> View Pipeline
                            </Button>
                          </Link>
                          {canManageJD && (
                            <Button size="sm" variant="outline" className="border-indigo-300 text-primary" onClick={() => openJdDialog(req)}>
                              <FileCheck className="w-3 h-3 mr-1" /> JD
                            </Button>
                          )}
                          {canPublish && (
                            <Button size="sm" className="bg-primary hover:bg-primary/90"
                              onClick={() => { setPublishDialog(req); setApplicationDeadline(''); }}>
                              <Globe className="w-3 h-3 mr-1" /> Publish
                            </Button>
                          )}
                          {req.status === 'published' && (
                            <Button size="sm" variant="outline" onClick={() => copyLink(req)}>
                              <Copy className="w-3 h-3 mr-1" /> Copy Link
                            </Button>
                          )}
                          {canRecruiterOps && ['approved', 'published'].includes(req.status) && (
                            <Button size="sm" variant="outline" className="border-amber-300 text-amber-700 hover:bg-amber-50"
                              onClick={() => { setExtendDialog(req); setExtendDate(req.target_hire_date || ''); }}>
                              <CalendarClock className="w-3 h-3 mr-1" /> Extend Date
                            </Button>
                          )}
                          {canRecruiterOps && ['approved', 'published', 'on_hold'].includes(req.status) && (
                            <Button size="sm" variant="outline" className="border-red-300 text-red-700 hover:bg-red-50"
                              onClick={() => handleClosePosition(req)}>
                              <XOctagon className="w-3 h-3 mr-1" /> Close
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Create Form Dialog */}
      <Dialog open={showForm} onOpenChange={(o) => { setShowForm(o); if (!o) setFormData({ ...EMPTY_FORM, department: departments[0]?.name || '' }); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Create Job Requisition</DialogTitle></DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <Label>Position Title *</Label>
                <Input value={formData.position_title} onChange={e => setFormData({ ...formData, position_title: e.target.value })} required />
              </div>
              <div>
                <Label>Department *</Label>
                <MobileSelect
                  value={formData.department}
                  onValueChange={v => setFormData({ ...formData, department: v })}
                  placeholder="Select department"
                  label="Select Department"
                  options={departments.map(d => ({ value: d.name, label: d.name }))}
                />
              </div>
              <div>
                <Label>Employment Type</Label>
                <MobileSelect
                  value={formData.employment_type}
                  onValueChange={v => setFormData({ ...formData, employment_type: v })}
                  placeholder="Employment Type"
                  label="Select Employment Type"
                  options={[
                    { value: 'full_time', label: 'Full Time' },
                    { value: 'part_time', label: 'Part Time' },
                    { value: 'contract', label: 'Contract' },
                    { value: 'intern', label: 'Intern' },
                  ]}
                />
              </div>
              <div>
                <Label>Number of Positions</Label>
                <Input type="number" min="1" value={formData.number_of_positions} onChange={e => setFormData({ ...formData, number_of_positions: e.target.value })} />
              </div>
              <div>
                <Label>Hiring Manager (optional)</Label>
                <MobileSelect
                  value={formData.hiring_manager_id}
                  onValueChange={v => setFormData({ ...formData, hiring_manager_id: v })}
                  placeholder="Select hiring manager"
                  label="Select Hiring Manager"
                  options={[
                    { value: 'none', label: 'None (skip to HR)' },
                    ...managerOptions.map(u => ({ value: u.id, label: u.full_name }))
                  ]}
                />
              </div>
              <div>
                <Label>Priority</Label>
                <MobileSelect
                  value={formData.priority}
                  onValueChange={v => setFormData({ ...formData, priority: v })}
                  placeholder="Priority"
                  label="Select Priority"
                  options={[
                    { value: 'low', label: 'Low' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                    { value: 'urgent', label: 'Urgent' },
                  ]}
                />
              </div>
              <div>
                <Label>Experience Required</Label>
                <Input placeholder="e.g., 2-5 years" value={formData.experience_required} onChange={e => setFormData({ ...formData, experience_required: e.target.value })} />
              </div>
              <div>
                <Label>Location</Label>
                <MobileSelect
                  value={formData.location || '_none'}
                  onValueChange={v => setFormData({ ...formData, location: v === '_none' ? '' : v })}
                  placeholder="Select location"
                  label="Select Location"
                  options={[
                    { value: '_none', label: 'Not specified' },
                    ...locations.map(l => ({ value: l.name, label: l.name }))
                  ]}
                />
              </div>
              <div>
                <Label>Salary Range Min (₹)</Label>
                <Input type="number" value={formData.salary_range_min} onChange={e => setFormData({ ...formData, salary_range_min: e.target.value })} />
              </div>
              <div>
                <Label>Salary Range Max (₹)</Label>
                <Input type="number" value={formData.salary_range_max} onChange={e => setFormData({ ...formData, salary_range_max: e.target.value })} />
              </div>
              <div>
                <Label>Target Hire Date</Label>
                <Input type="date" value={formData.target_hire_date} onChange={e => setFormData({ ...formData, target_hire_date: e.target.value })} />
              </div>
            </div>
            <div>
              <Label>Job Brief / Notes *</Label>
              <Textarea rows={4} placeholder="Describe the role, key expectations, or any specific requirements. AI will use this to generate a detailed JD." value={formData.job_description} onChange={e => setFormData({ ...formData, job_description: e.target.value })} required />
            </div>
            <div>
              <Label>Required Skills (comma separated)</Label>
              <Input placeholder="e.g., React, Node.js, Communication" value={formData.required_skills} onChange={e => setFormData({ ...formData, required_skills: e.target.value })} />
            </div>
            {isManagementOnly && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-700">
                <strong>Note:</strong> As Management, this requisition will go directly to HR for approval.
              </div>
            )}
            <div className="flex gap-3 justify-end pt-2">
              <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button type="submit" className="bg-primary hover:bg-primary/90">Submit for Approval</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* JD Workflow Dialog */}
      {jdDialog && (
        <Dialog open={!!jdDialog} onOpenChange={() => setJdDialog(null)}>
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Job Description — {jdDialog.position_title}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              {/* JD Status Badge */}
              <div className="flex items-center gap-3">
                <Badge className={JD_STATUS_CONFIG[jdDialog.jd_status || 'not_generated']?.color}>
                  {JD_STATUS_CONFIG[jdDialog.jd_status || 'not_generated']?.label}
                </Badge>
                {jdDialog.jd_status === 'approved' && (
                  <span className="text-xs text-gray-500">Approved by {getUserName(jdDialog.jd_approved_by)}</span>
                )}
              </div>

              {/* Workflow Steps */}
              <div className="flex items-center gap-2 text-xs text-gray-500 bg-gray-50 p-3 rounded-lg">
                <span className={`font-medium ${!jdDialog.jd_status || jdDialog.jd_status === 'not_generated' ? 'text-primary' : 'text-gray-400'}`}>1. Generate</span>
                <ChevronRight className="w-3 h-3" />
                <span className={`font-medium ${jdDialog.jd_status === 'draft' ? 'text-primary' : 'text-gray-400'}`}>2. Verify & Edit</span>
                <ChevronRight className="w-3 h-3" />
                <span className={`font-medium ${jdDialog.jd_status === 'approved' ? 'text-green-600' : 'text-gray-400'}`}>3. Approve</span>
                <ChevronRight className="w-3 h-3" />
                <span className="font-medium text-gray-400">4. Publish</span>
              </div>

              {/* Generate Button */}
              <Button
                onClick={handleGenerateJD}
                disabled={generatingJD}
                variant="outline"
                className="w-full border-indigo-300 text-indigo-700 hover:bg-indigo-50"
              >
                {generatingJD ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Generating JD...</>
                ) : (
                  <><Sparkles className="w-4 h-4 mr-2" />{editedJD ? 'Regenerate JD' : 'Generate JD with AI'}</>
                )}
              </Button>

              {/* Editable JD */}
              {editedJD && (
                <>
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <Label className="flex items-center gap-2"><Edit3 className="w-4 h-4" /> Job Description (editable)</Label>
                      <Button size="sm" variant="outline" onClick={handleSaveJDDraft}>Save Draft</Button>
                    </div>
                    <Textarea
                      rows={18}
                      value={editedJD}
                      onChange={e => setEditedJD(e.target.value)}
                      className="font-mono text-sm"
                      placeholder="Generated JD will appear here..."
                    />
                  </div>

                  <div className="flex gap-3 pt-2 border-t">
                    <Button
                      onClick={handleApproveJD}
                      className="bg-green-600 hover:bg-green-600 hover:brightness-95"
                      disabled={jdDialog.jd_status === 'approved' && editedJD === jdDialog.ai_job_description}
                    >
                      <FileCheck className="w-4 h-4 mr-2" />
                      {jdDialog.jd_status === 'approved' ? 'Re-Approve JD' : 'Approve JD'}
                    </Button>
                    <Button variant="outline" onClick={() => handlePrintJD({ ...jdDialog, ai_job_description: editedJD })}>
                      <Printer className="w-4 h-4 mr-2" /> Print JD
                    </Button>
                    <Button variant="outline" onClick={() => setJdDialog(null)}>Close</Button>
                  </div>
                </>
              )}

              {!editedJD && (
                <div className="text-center text-gray-400 py-6 text-sm">
                  Click "Generate JD with AI" to create a professional job description based on the requisition details.
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Reject Dialog */}
      <Dialog open={!!rejectDialog} onOpenChange={() => setRejectDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Reject Requisition</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-gray-600">Please provide a reason for rejection.</p>
            <div>
              <Label>Rejection Reason *</Label>
              <Textarea rows={3} value={rejectReason} onChange={e => setRejectReason(e.target.value)} placeholder="Enter reason..." />
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => setRejectDialog(null)}>Cancel</Button>
              <Button variant="destructive" disabled={!rejectReason.trim()} onClick={handleConfirmReject}>Confirm Reject</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Publish Dialog */}
      <Dialog open={!!publishDialog} onOpenChange={() => setPublishDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Publish Job Opening</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              This will make <strong>{publishDialog?.position_title}</strong> publicly visible to candidates.
            </p>
            {publishDialog && (!publishDialog.ai_job_description || publishDialog.jd_status !== 'approved') && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-700">
                ⚠️ JD has not been approved yet. Please generate and approve the JD before publishing.
              </div>
            )}
            <div>
              <Label>Application Deadline (optional)</Label>
              <Input type="date" value={applicationDeadline} onChange={e => setApplicationDeadline(e.target.value)} />
            </div>
            <div className="bg-blue-50 rounded-lg p-3 text-xs text-blue-700">
              <p className="font-semibold mb-1">Public Application Link:</p>
              <p className="break-all">{publishDialog ? getJobLink(publishDialog) : ''}</p>
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => setPublishDialog(null)}>Cancel</Button>
              <Button
                className="bg-primary hover:bg-primary/90"
                disabled={!publishDialog?.ai_job_description || publishDialog?.jd_status !== 'approved'}
                onClick={handlePublish}
              >
                <Globe className="w-4 h-4 mr-2" /> Publish & Get Link
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* View Detail Dialog */}
      {viewRequisition && (
        <Dialog open={!!viewRequisition} onOpenChange={() => setViewRequisition(null)}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{viewRequisition.position_title}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="flex gap-2 flex-wrap">
                <Badge className={STATUS_CONFIG[viewRequisition.status]?.color}>{STATUS_CONFIG[viewRequisition.status]?.label}</Badge>
                <Badge className={PRIORITY_COLORS[viewRequisition.priority]}>{viewRequisition.priority?.toUpperCase()}</Badge>
                <Badge className={JD_STATUS_CONFIG[viewRequisition.jd_status || 'not_generated']?.color}>
                  {JD_STATUS_CONFIG[viewRequisition.jd_status || 'not_generated']?.label}
                </Badge>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div><span className="text-gray-500">Department:</span> <span className="font-medium">{viewRequisition.department}</span></div>
                <div><span className="text-gray-500">Type:</span> <span className="font-medium">{viewRequisition.employment_type?.replace('_', ' ')}</span></div>
                <div><span className="text-gray-500">Experience:</span> <span className="font-medium">{viewRequisition.experience_required || '—'}</span></div>
                <div><span className="text-gray-500">Location:</span> <span className="font-medium">{viewRequisition.location || '—'}</span></div>
                <div><span className="text-gray-500">Positions:</span> <span className="font-medium">{viewRequisition.number_of_positions}</span></div>
                <div><span className="text-gray-500">Hiring Manager:</span> <span className="font-medium">{getUserName(viewRequisition.hiring_manager_id)}</span></div>
                {viewRequisition.target_hire_date && <div><span className="text-gray-500">Target Date:</span> <span className="font-medium">{viewRequisition.target_hire_date}</span></div>}
                {viewRequisition.salary_range_min > 0 && (
                  <div className="col-span-2"><span className="text-gray-500">Salary:</span> <span className="font-medium">₹{viewRequisition.salary_range_min.toLocaleString()} – ₹{viewRequisition.salary_range_max.toLocaleString()}</span></div>
                )}
              </div>
              <div className="bg-gray-50 rounded-lg p-4">
                <h4 className="text-sm font-semibold text-gray-700 mb-3">Approval Trail</h4>
                <div className="space-y-2 text-sm">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-primary" />
                    <span className="text-gray-500">Created by:</span>
                    <span className="font-medium">{getUserName(viewRequisition.requested_by)}</span>
                    {viewRequisition.requested_by_role && <Badge variant="outline" className="text-xs">{viewRequisition.requested_by_role}</Badge>}
                  </div>
                  <div className="flex items-center gap-2">
                    {viewRequisition.manager_approval_status === 'approved' ? <CheckCircle2 className="w-4 h-4 text-green-500" /> :
                      viewRequisition.manager_approval_status === 'rejected' ? <XCircle className="w-4 h-4 text-red-500" /> :
                        <Clock className="w-4 h-4 text-yellow-500" />}
                    <span className="text-gray-500">Manager approval:</span>
                    <span className="font-medium capitalize">{viewRequisition.manager_approval_status || 'pending'}</span>
                    {viewRequisition.manager_approved_by && <span className="text-gray-400 text-xs">by {getUserName(viewRequisition.manager_approved_by)}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    {viewRequisition.hr_approval_status === 'approved' ? <CheckCircle2 className="w-4 h-4 text-green-500" /> :
                      viewRequisition.hr_approval_status === 'rejected' ? <XCircle className="w-4 h-4 text-red-500" /> :
                        <Clock className="w-4 h-4 text-yellow-500" />}
                    <span className="text-gray-500">HR approval:</span>
                    <span className="font-medium capitalize">{viewRequisition.hr_approval_status || 'pending'}</span>
                    {viewRequisition.hr_approved_by && <span className="text-gray-400 text-xs">by {getUserName(viewRequisition.hr_approved_by)}</span>}
                  </div>
                </div>
                {viewRequisition.rejection_reason && (
                  <p className="mt-3 text-xs text-red-600 bg-red-50 px-2 py-1 rounded">Rejection: {viewRequisition.rejection_reason}</p>
                )}
              </div>
              <div>
                <Label>Job Brief / Notes</Label>
                <p className="text-sm text-gray-700 whitespace-pre-wrap mt-1 bg-gray-50 p-3 rounded-lg">{viewRequisition.job_description}</p>
              </div>
              {viewRequisition.ai_job_description && (
                <div>
                  <Label>Approved Job Description</Label>
                  <p className="text-sm text-gray-700 whitespace-pre-wrap mt-1 bg-indigo-50 p-3 rounded-lg border border-indigo-100">{viewRequisition.ai_job_description}</p>
                </div>
              )}
              {viewRequisition.required_skills?.length > 0 && (
                <div>
                  <Label>Required Skills</Label>
                  <div className="flex flex-wrap gap-2 mt-1">
                    {viewRequisition.required_skills.map((s, i) => <Badge key={i} variant="outline">{s}</Badge>)}
                  </div>
                </div>
              )}
              <div className="flex gap-3 pt-2 border-t flex-wrap">
                {viewRequisition.ai_job_description && (
                  <Button onClick={() => handlePrintJD(viewRequisition)} className="bg-primary hover:bg-primary/90">
                    <Printer className="w-4 h-4 mr-2" /> Print JD
                  </Button>
                )}
                <Button variant="outline" onClick={() => setViewRequisition(null)}>Close</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Extend Target Hire Date Dialog */}
      <Dialog open={!!extendDialog} onOpenChange={() => { setExtendDialog(null); setExtendDate(''); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Extend Target Hire Date</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-gray-500">
              Current date: <strong>{extendDialog?.target_hire_date || 'Not set'}</strong>
            </p>
            <div>
              <Label>New Target Hire Date *</Label>
              <Input type="date" value={extendDate} onChange={e => setExtendDate(e.target.value)}
                min={new Date().toISOString().split('T')[0]} />
            </div>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => { setExtendDialog(null); setExtendDate(''); }}>Cancel</Button>
              <Button onClick={handleExtendDate} disabled={!extendDate} className="bg-amber-600 hover:bg-amber-600 hover:brightness-95">
                <CalendarClock className="w-4 h-4 mr-2" /> Extend Date
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}