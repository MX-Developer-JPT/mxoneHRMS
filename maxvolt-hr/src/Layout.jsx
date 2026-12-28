import { TAGLINE } from '@/lib/brand';
import React, { useState, useEffect, useRef, useCallback, lazy } from 'react';
import { useTheme } from 'next-themes';
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { base44 } from '@/api/base44Client';
import { useLocation, useNavigate } from 'react-router-dom';
import { Cake, Shirt,
  LayoutDashboard, Clock, Calendar, FileText, Users, CreditCard,
  Target, HelpCircle, Settings, LogOut, Menu, X, Briefcase,
  DollarSign, FolderOpen, Bell, UserPlus, TrendingDown, BarChart3,
  UserCog, Building2, ShieldOff, PieChart, Shield, GraduationCap, ClipboardCheck,
  ShieldCheck, Sparkles, AlertTriangle, QrCode, IdCard, ArrowLeft, User2, ShieldAlert, Award, Landmark, FileSignature, Receipt, ClipboardList, ScanSearch,
  Sun, Moon, BookOpen, SlidersHorizontal, MapPin, Laptop, ChevronRight,
  Home, Zap, Star, HeartHandshake, Timer, Download, MessageSquare, Search, UserCheck,
  Network, Grid3x3, CalendarPlus, GitBranch, Route, Radar, Camera, Loader2, LayoutGrid, Archive,
  UploadCloud, Fingerprint,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import NotificationBell from '@/components/NotificationBell';
import ErrorBoundary from '@/components/ErrorBoundary';
import AppTour from '@/components/tour/AppTour';
// Lazy, not static — these previously loaded their full component tree (and,
// for Dashboard, every role-specific dashboard variant plus its data-fetch
// burst) into the main bundle for every user on every page, regardless of
// which page they actually landed on first. Still kept mounted-but-hidden
// once visited (see mountedTabs below) so switching back is instant; only
// the FIRST visit now pays a lazy-chunk fetch instead of it being paid
// upfront by the whole app.
const DashboardPage = lazy(() => import('./pages/Dashboard'));
const MarkAttendancePage = lazy(() => import('./pages/MarkAttendance'));
const LeavePage = lazy(() => import('./pages/Leave'));
const ProfilePage = lazy(() => import('./pages/Profile'));
import { startTracking as startFieldTripTracking } from '@/lib/fieldTripTracker';
import { armFieldDutyWake, disarmFieldDutyWake } from '@/lib/fieldDutyWake';
import { revokeGeoDeviceToken } from '@/lib/geoDeviceToken';
import { startFieldSessionWatcher, stopFieldSessionWatcher } from '@/lib/fieldSessionWatcher';
import LocationGate from '@/components/LocationGate';
import { initNativePush, clearNativePushToken } from '@/lib/nativePush';
import { startBackgroundGeofence, stopBackgroundGeofence, checkGeofenceEligibility, requestBatteryOptimizationExemption, isBackgroundGeofenceAvailable, resumeGeofence } from '@/lib/geofenceBackground';
import { syncStatusBarTheme, initKeyboardAvoidance } from '@/lib/nativeChrome';
import { startHeartbeat, logPageView } from '@/lib/adoptionTracking';

const PERSISTENT_TABS = new Set(['Dashboard', 'MarkAttendance', 'Leave', 'Profile']);

/* ── Menu definitions (grouped) ────────────────────────────── */
const employeeMenuGroups = [
  { label: 'Overview', items: [
    { name: 'Dashboard',       icon: LayoutDashboard, page: 'Dashboard' },
  ]},
  { label: 'Attendance', items: [
    { name: 'Mark Attendance', icon: Clock,           page: 'MarkAttendance' },
    { name: 'My Attendance',   icon: Calendar,        page: 'AttendanceHistory' },
    { name: 'Regularisation',  icon: Clock,           page: 'AttendanceRegularisation' },
    { name: 'Field Duty',      icon: Route,           page: 'FieldDuty' },
  ]},
  { label: 'Leave', items: [
    { name: 'Apply Leave',     icon: FileText,        page: 'Leave' },
    { name: 'Comp-Off',        icon: CalendarPlus,    page: 'CompOff' },
    { name: 'Holiday Calendar', icon: Calendar,       page: 'HolidayCalendar' },
  ]},
  { label: 'Payroll', items: [
    { name: 'My Payslips',     icon: CreditCard,      page: 'Payslips' },
    { name: 'My Tax',          icon: Receipt,         page: 'MyTax' },
    { name: 'Tax Declaration', icon: FileText,        page: 'TaxDeclaration' },
  ]},
  { label: 'Documents & Expenses', items: [
    { name: 'My Documents',    icon: FolderOpen,      page: 'Documents' },
    { name: 'Expenses',        icon: DollarSign,      page: 'Reimbursements' },
  ]},
  { label: 'Career & Learning', items: [
    { name: 'My Performance',  icon: Target,          page: 'PerformanceManagement' },
    { name: 'KRA Management', icon: Target, page: 'KRAManagement' },
    { name: 'Appraisal', icon: ClipboardCheck, page: 'Appraisal' },
    { name: 'My Training',     icon: GraduationCap,   page: 'MyTraining' },
    { name: 'My Learning',   icon: GraduationCap,   page: 'MyLearning' },
    { name: 'My Skills',       icon: Zap,             page: 'SkillMatrix' },
    { name: 'My Feedback',     icon: MessageSquare,   page: 'FeedbackSystem' },
  ]},
  { label: 'Benefits', items: [
    { name: 'My Insurance',    icon: Shield,          page: 'MyInsurance' },
    { name: 'My Assets',       icon: Laptop,          page: 'MyAssets' },
  ]},
  { label: 'Engagement', items: [
    { name: 'Announcements',   icon: Bell,            page: 'Announcements' },
    { name: 'Helpdesk',        icon: HelpCircle,      page: 'Helpdesk' },
    { name: 'Recognition',     icon: Award,           page: 'Recognition' },
    { name: 'Pulse Surveys',   icon: ClipboardList,   page: 'PulseSurveys' },
    { name: 'Employee Portal', icon: Users,           page: 'EmployeeEngagementPortal' },
    { name: 'Org Chart',       icon: Network,         page: 'OrgChart' },
  ]},
  { label: 'AI', items: [
    { name: 'AskMax AI',       icon: Sparkles,        page: 'AskMax' },
  ]},
  { label: 'Account', items: [
    { name: 'Gate Pass',       icon: ShieldCheck,     page: 'GatePassRequest' },
    { name: 'My Visitors',     icon: Users,           page: 'MyVisitors' },
    { name: 'My Exit',         icon: LogOut,          page: 'MyExit' },
    { name: 'My Profile',      icon: User2,           page: 'Profile' },
    { name: 'App Settings',    icon: SlidersHorizontal, page: 'AppSettings' },
  ]},
];

const managementMenuGroups = [
  { label: 'Overview', items: [
    { name: 'Dashboard',                icon: LayoutDashboard, page: 'Dashboard' },
    { name: 'MIS Analytics',            icon: PieChart,        page: 'MISDashboard' },
    { name: 'Intelligent MIS',          icon: BarChart3,       page: 'MISIntelligence' },
  ]},
  { label: 'My Team', items: [
    { name: 'My Team',                  icon: Users,           page: 'Employees' },
    { name: 'Team Attendance',          icon: BarChart3,       page: 'AllAttendance' },
    { name: 'Visitor Records',          icon: Users,           page: 'VisitorRecords' },
    { name: 'Leave Approvals',          icon: FileText,        page: 'LeaveManagement' },
    { name: 'Leave Dashboard',          icon: PieChart,        page: 'LeaveDashboard' },
    { name: 'Regularisation Approvals', icon: Clock,           page: 'RegularisationApproval' },
    { name: 'Expense Approvals',        icon: DollarSign,      page: 'Approvals' },
    { name: 'Gate Pass Approvals',      icon: ShieldCheck,     page: 'GatePassApproval' },
    { name: 'Comp-Off Approvals',       icon: CalendarPlus,    page: 'CompOff' },
    { name: 'Confirmation',             icon: UserCheck,       page: 'ConfirmationManagement' },
    { name: 'Team Calendar',            icon: Calendar,        page: 'TeamCalendar' },
    { name: 'Org Chart',                icon: Network,         page: 'OrgChart' },
    { name: 'Talent Grid (9-Box)',      icon: Grid3x3,         page: 'TalentGrid' },
    { name: 'Skill Grid',               icon: LayoutGrid,      page: 'SkillGrid' },
  ]},
  // "My Team"/"Team Attendance" above are scoped to the management viewer's
  // own downstream hierarchy (direct + indirect reports) — these two are the
  // same pages with ?scope=org, giving an explicit, separately-labeled
  // org-wide view alongside the team-scoped default.
  { label: 'Organisation', items: [
    { name: 'All Employees',            icon: Users,           page: 'Employees?scope=org' },
    { name: 'All Attendance',           icon: BarChart3,       page: 'AllAttendance?scope=org' },
  ]},
  { label: 'AI Insights', items: [
    { name: 'Attrition Risk (AI)',      icon: ShieldAlert,     page: 'AttritionRisk' },
    { name: 'AskMax AI',                icon: Sparkles,        page: 'AskMax' },
    { name: 'Recruitment Analytics',    icon: BarChart3,       page: 'RecruitmentAnalytics' },
  ]},
  { label: 'Recruitment', items: [
    { name: 'Manpower Requisition (MRF)', icon: Briefcase, page: 'ManpowerRequisitions' },
    { name: 'Job Requisitions',         icon: Briefcase,       page: 'JobRequisitions' },
    { name: 'Interviews',               icon: Calendar,        page: 'InterviewManagement' },
  ]},
  { label: 'My Attendance', items: [
    { name: 'Mark Attendance',          icon: Clock,           page: 'MarkAttendance' },
    { name: 'My Attendance',            icon: Calendar,        page: 'AttendanceHistory' },
    { name: 'Regularisation',           icon: Clock,           page: 'AttendanceRegularisation' },
    { name: 'Field Duty',               icon: Route,           page: 'FieldDuty' },
  ]},
  { label: 'My Work', items: [
    { name: 'Apply Leave',              icon: FileText,        page: 'Leave' },
    { name: 'Holiday Calendar',         icon: Calendar,        page: 'HolidayCalendar' },
    { name: 'My Visitors',              icon: Users,           page: 'MyVisitors' },
    { name: 'My Payslips',              icon: CreditCard,      page: 'Payslips' },
    { name: 'My Documents',             icon: FolderOpen,      page: 'Documents' },
    { name: 'Expenses',                 icon: DollarSign,      page: 'Reimbursements' },
    { name: 'My Performance',           icon: Target,          page: 'PerformanceManagement' },
    { name: 'KRA Management', icon: Target, page: 'KRAManagement' },
    { name: 'Appraisal', icon: ClipboardCheck, page: 'Appraisal' },
    { name: 'My Training',              icon: GraduationCap,   page: 'MyTraining' },
    { name: 'My Learning',   icon: GraduationCap,   page: 'MyLearning' },
    { name: 'Team Learning', icon: Users,          page: 'LdTeamLearning' },
    { name: 'My Insurance',             icon: Shield,          page: 'MyInsurance' },
    { name: 'My Assets',                icon: Laptop,          page: 'MyAssets' },
    { name: 'My Exit',                  icon: LogOut,          page: 'MyExit' },
  ]},
  { label: 'Exit Management', items: [
    { name: 'Exit Management',          icon: LogOut,          page: 'ExitManagement' },
  ]},
  { label: 'Engagement', items: [
    { name: 'Announcements',            icon: Bell,            page: 'Announcements' },
    { name: 'Helpdesk',                 icon: HelpCircle,      page: 'Helpdesk' },
    { name: 'Recognition',              icon: Award,           page: 'Recognition' },
    { name: 'Pulse Surveys',            icon: ClipboardList,   page: 'PulseSurveys' },
    { name: 'Employee Portal',          icon: Users,           page: 'EmployeeEngagementPortal' },
  ]},
  { label: 'Account', items: [
    { name: 'My Profile',               icon: User2,           page: 'Profile' },
    { name: 'App Settings',             icon: SlidersHorizontal, page: 'AppSettings' },
  ]},
];

// Middle management — scoped to their own team (Employee.reporting_manager_id
// === them, plus their downstream hierarchy where a page supports it — see
// src/lib/hierarchy.js). Deliberately a trimmed-down version of
// managementMenuGroups: drops org-wide-only sections (full Recruitment
// pipeline, org-wide Talent Grid / Skill Grid, Recruitment Analytics) that a
// line manager has no authorization for and that the backend doesn't
// team-scope. AskMax AI is included (every role except gate_admin gets it —
// it answers from the asking user's own scoped data, same as every other
// page here). Every item kept here is backed by real reporting_manager_id-
// based enforcement server-side, not just hidden in the UI.
const managerMenuGroups = [
  { label: 'Overview', items: [
    { name: 'Dashboard',                icon: LayoutDashboard, page: 'Dashboard' },
    { name: 'Team MIS',                 icon: PieChart,        page: 'MISDashboard' },
    { name: 'Intelligent Team MIS',     icon: BarChart3,       page: 'MISIntelligence' },
  ]},
  { label: 'My Team', items: [
    { name: 'My Team',                  icon: Users,           page: 'Employees' },
    { name: 'Manpower Requisition (MRF)', icon: Briefcase,    page: 'ManpowerRequisitions' },
    { name: 'Team Attendance',          icon: BarChart3,       page: 'AllAttendance' },
    { name: 'Leave Approvals',          icon: FileText,        page: 'LeaveManagement' },
    { name: 'Regularisation Approvals', icon: Clock,           page: 'RegularisationApproval' },
    { name: 'Expense Approvals',        icon: DollarSign,      page: 'Approvals' },
    { name: 'Gate Pass Approvals',      icon: ShieldCheck,     page: 'GatePassApproval' },
    { name: 'Comp-Off Approvals',       icon: CalendarPlus,    page: 'CompOff' },
    { name: 'Confirmation',             icon: UserCheck,       page: 'ConfirmationManagement' },
    { name: 'Team Calendar',            icon: Calendar,        page: 'TeamCalendar' },
    { name: 'Org Chart',                icon: Network,         page: 'OrgChart' },
  ]},
  { label: 'Team Insights', items: [
    { name: 'Attrition Risk (AI)',      icon: ShieldAlert,     page: 'AttritionRisk' },
    { name: 'AskMax AI',                icon: Sparkles,        page: 'AskMax' },
  ]},
  { label: 'My Attendance', items: [
    { name: 'Mark Attendance',          icon: Clock,           page: 'MarkAttendance' },
    { name: 'My Attendance',            icon: Calendar,        page: 'AttendanceHistory' },
    { name: 'Regularisation',           icon: Clock,           page: 'AttendanceRegularisation' },
    { name: 'Field Duty',               icon: Route,           page: 'FieldDuty' },
  ]},
  { label: 'My Work', items: [
    { name: 'Apply Leave',              icon: FileText,        page: 'Leave' },
    { name: 'Holiday Calendar',         icon: Calendar,        page: 'HolidayCalendar' },
    { name: 'Gate Pass',                icon: ShieldCheck,     page: 'GatePassRequest' },
    { name: 'My Visitors',              icon: Users,           page: 'MyVisitors' },
    { name: 'My Payslips',              icon: CreditCard,      page: 'Payslips' },
    { name: 'My Documents',             icon: FolderOpen,      page: 'Documents' },
    { name: 'Expenses',                 icon: DollarSign,      page: 'Reimbursements' },
    { name: 'My Performance',           icon: Target,          page: 'PerformanceManagement' },
    { name: 'KRA Management', icon: Target, page: 'KRAManagement' },
    { name: 'Appraisal', icon: ClipboardCheck, page: 'Appraisal' },
    { name: 'My Training',              icon: GraduationCap,   page: 'MyTraining' },
    { name: 'My Learning',   icon: GraduationCap,   page: 'MyLearning' },
    { name: 'Team Learning', icon: Users,          page: 'LdTeamLearning' },
    { name: 'My Insurance',             icon: Shield,          page: 'MyInsurance' },
    { name: 'My Assets',                icon: Laptop,          page: 'MyAssets' },
    { name: 'My Exit',                  icon: LogOut,          page: 'MyExit' },
  ]},
  { label: 'Exit Management', items: [
    { name: 'Exit Management',          icon: LogOut,          page: 'ExitManagement' },
  ]},
  { label: 'Engagement', items: [
    { name: 'Announcements',            icon: Bell,            page: 'Announcements' },
    { name: 'Helpdesk',                 icon: HelpCircle,      page: 'Helpdesk' },
    { name: 'Recognition',              icon: Award,           page: 'Recognition' },
    { name: 'Pulse Surveys',            icon: ClipboardList,   page: 'PulseSurveys' },
    { name: 'Employee Portal',          icon: Users,           page: 'EmployeeEngagementPortal' },
  ]},
  { label: 'Account', items: [
    { name: 'My Profile',               icon: User2,           page: 'Profile' },
    { name: 'App Settings',             icon: SlidersHorizontal, page: 'AppSettings' },
  ]},
];

const hrMenuGroups = [
  { label: 'Overview', items: [
    { name: 'Dashboard',               icon: LayoutDashboard, page: 'Dashboard' },
    { name: 'MIS Analytics',           icon: PieChart,        page: 'MISDashboard' },
    { name: 'Intelligent MIS',         icon: BarChart3,       page: 'MISIntelligence' },
  ]},
  { label: 'AI & Intelligence', items: [
    { name: 'Attrition Risk (AI)',     icon: ShieldAlert,     page: 'AttritionRisk' },
    { name: 'Anomaly Detection (AI)',  icon: ScanSearch,      page: 'AnomalyDetection' },
    { name: 'AskMax AI',              icon: Sparkles,         page: 'AskMax' },
    { name: 'Attendance Insights',    icon: Sparkles,         page: 'AttendanceNarrative' },
    { name: 'HR Digest',              icon: BookOpen,         page: 'HRDigest' },
  ]},
  { label: 'Employees', items: [
    { name: 'Employees',               icon: Users,           page: 'Employees' },
    { name: 'Org Chart',               icon: Network,         page: 'OrgChart' },
    { name: 'Celebrations',            icon: Cake,            page: 'CelebrationList' },
    { name: 'Onboarding',              icon: UserPlus,        page: 'OnboardingHR' },
    { name: 'Older Sign-up Approvals', icon: UserPlus,        page: 'OnboardingApproval' },
    { name: 'Employee Documents',      icon: FolderOpen,      page: 'EmployeeDocuments' },
    { name: 'Letter Generator (AI)',   icon: FileSignature,   page: 'LetterGenerator' },
  ]},
  { label: 'Attendance', items: [
    { name: 'All Attendance',          icon: Clock,           page: 'AllAttendance' },
    { name: 'Regularisation Approvals',icon: Clock,           page: 'RegularisationApproval' },
    { name: 'Attendance Reports',      icon: BarChart3,       page: 'AttendanceReports' },
    { name: 'WFH Tracking',           icon: Home,             page: 'WFHTracking' },
    { name: 'Overtime Management',    icon: Timer,            page: 'OvertimeManagement' },
    { name: 'Biometric Logs',          icon: Clock,           page: 'AttendanceLogDashboard' },
    { name: 'Off role attendance',      icon: Fingerprint,     page: 'OffRoleAttendance' },
    { name: 'Field Duty Tracking',     icon: Route,           page: 'FieldDuty' },
    { name: 'Shift Management',        icon: UserCog,         page: 'ShiftManagement' },
    { name: 'Night Shift Management',  icon: Moon,            page: 'NightShiftManagement' },
    { name: 'Attendance Exemption',    icon: ShieldOff,       page: 'AttendanceExemption' },
    { name: 'Geofence Eligibility',    icon: Radar,           page: 'GeofenceEligibility' },
    { name: 'Field Duty Eligibility',  icon: Route,           page: 'FieldDutyEligibility' },
  ]},
  { label: 'Leave', items: [
    { name: 'Leave Management',        icon: FileText,        page: 'LeaveManagement' },
    { name: 'Leave Dashboard',         icon: PieChart,        page: 'LeaveDashboard' },
    { name: 'Comp-Off',                icon: CalendarPlus,    page: 'CompOff' },
    { name: 'Approvals',               icon: Bell,            page: 'Approvals' },
  ]},
  { label: 'Payroll', items: [
    { name: 'Payroll',                 icon: CreditCard,      page: 'PayrollManagement' },
    { name: 'Payslip Upload',          icon: UploadCloud,     page: 'PayslipUpload' },
    { name: 'Payroll Analytics',       icon: PieChart,        page: 'PayrollAnalytics' },
    { name: 'Salary Structure',        icon: DollarSign,      page: 'SalaryStructureManagement' },
    { name: 'Salary Revision Letters', icon: FileSignature,   page: 'SalaryRevisionLetters' },
    { name: 'Loans',                   icon: DollarSign,      page: 'LoanManagement' },
    { name: 'Off-Cycle Payments',      icon: DollarSign,      page: 'OffCyclePayments' },
    { name: 'Tally Export',           icon: Download,         page: 'TallyExport' },
    { name: 'LOP Configuration',       icon: TrendingDown,    page: 'LOPConfiguration' },
  ]},
  { label: 'Tax & Statutory', items: [
    { name: 'Tax Declarations',        icon: FileText,        page: 'TaxDeclaration' },
    { name: 'Form 16 & TDS',           icon: Receipt,         page: 'Form16' },
    { name: 'PF & ESI Registers',      icon: ShieldCheck,     page: 'StatutoryRegisters' },
    { name: 'Gratuity Report',         icon: Landmark,        page: 'GratuityReport' },
    { name: 'Compliance Reports',      icon: FileText,        page: 'ComplianceReports' },
    { name: 'Min Wages Check',        icon: AlertTriangle,    page: 'MinimumWages' },
    { name: 'Payroll Settings',        icon: Settings,        page: 'PayrollSettings' },
  ]},
  { label: 'Recruitment', items: [
    { name: 'Manpower Requisition (MRF)', icon: Briefcase, page: 'ManpowerRequisitions' },
    { name: 'Job Requisitions',        icon: Briefcase,       page: 'JobRequisitions' },
    { name: 'Candidates',              icon: UserPlus,        page: 'Recruitment' },
    { name: 'Add Candidates',          icon: UserPlus,        page: 'CandidateIntake' },
    { name: 'Interviews',              icon: Calendar,        page: 'InterviewManagement' },
    { name: 'Offer Letters',           icon: FileSignature,   page: 'OfferLetters' },
    { name: 'Joining Forms',           icon: ClipboardList,   page: 'JoiningArrangements' },
    { name: 'Recruitment Analytics',   icon: BarChart3,       page: 'RecruitmentAnalytics' },
  ]},
  { label: 'Performance', items: [
    { name: 'Performance',             icon: Target,          page: 'PerformanceManagement' },
    { name: 'KRA Management', icon: Target, page: 'KRAManagement' },
    { name: 'Appraisal', icon: ClipboardCheck, page: 'Appraisal' },
    { name: 'Talent Grid (9-Box)',     icon: Grid3x3,         page: 'TalentGrid' },
    { name: 'PIP Management',          icon: AlertTriangle,   page: 'PIPManagement' },
    { name: 'Confirmation',            icon: UserCheck,       page: 'ConfirmationManagement' },
    { name: '360° Feedback',           icon: MessageSquare,   page: 'FeedbackSystem' },
    { name: 'Skill Matrix',            icon: Zap,             page: 'SkillMatrix' },
    { name: 'Skill Grid',              icon: LayoutGrid,      page: 'SkillGrid' },
    { name: 'PMS Settings',            icon: Settings,        page: 'PMSConfiguration' },
  ]},
  { label: 'Learning & Development', items: [
    { name: 'Training Programs',       icon: GraduationCap,   page: 'TrainingManagement' },
    { name: 'Training Needs',          icon: GraduationCap,   page: 'TrainingNeeds' },
    { name: 'My Training',             icon: GraduationCap,   page: 'MyTraining' },
    { name: 'My Learning',   icon: GraduationCap,   page: 'MyLearning' },
    { name: 'Team Learning', icon: Users,          page: 'LdTeamLearning' },
    { name: 'L&D Control Centre', icon: GraduationCap, page: 'LdControlCentre' },
  ]},
  { label: 'Engagement', items: [
    { name: 'Announcements',           icon: Bell,            page: 'AnnouncementManagement' },
    { name: 'Helpdesk',                icon: HelpCircle,      page: 'Helpdesk' },
    { name: 'Helpdesk Categories',     icon: Settings,        page: 'HelpdeskCategoryManagement' },
    { name: 'Recognition',             icon: Award,           page: 'Recognition' },
    { name: 'Pulse Surveys & eNPS',    icon: ClipboardList,   page: 'PulseSurveys' },
    { name: 'Employee Portal',         icon: Users,           page: 'EmployeeEngagementPortal' },
  ]},
  { label: 'Benefits & Exit', items: [
    { name: 'Insurance Management',    icon: Shield,          page: 'InsuranceManagement' },
    { name: 'My Insurance',            icon: Shield,          page: 'MyInsurance' },
    { name: 'Exit Management',         icon: LogOut,          page: 'ExitManagement' },
    { name: 'Left Employees',          icon: Archive,         page: 'LeftEmployees' },
  ]},
  { label: 'Operations', items: [
    { name: 'Departments',             icon: Building2,       page: 'DepartmentManagement' },
    { name: 'Asset Tracking',          icon: Laptop,          page: 'AssetTracking' },
    { name: 'ID Cards',                icon: IdCard,          page: 'IdCardGenerator' },
    { name: 'Holiday Calendar',        icon: Calendar,        page: 'HolidayCalendar' },
    { name: 'Gate Pass Management',    icon: ShieldCheck,     page: 'GatePassManagement' },
    { name: 'Visitor Records',          icon: Users,           page: 'VisitorRecords' },
    { name: 'My Visitors',             icon: UserPlus,        page: 'MyVisitors' },
    { name: 'Team Calendar',           icon: Calendar,        page: 'TeamCalendar' },
  ]},
  { label: 'Analytics & Planning', items: [
    { name: 'D&I Metrics',             icon: HeartHandshake,  page: 'DIMetrics' },
    { name: 'Workforce Planning',      icon: Users,           page: 'WorkforcePlanning' },
  ]},
  { label: 'Compliance', items: [
    { name: 'Compliance',              icon: Shield,          page: 'ComplianceDashboard' },
    { name: 'POSH Compliance',         icon: ShieldCheck,     page: 'POSHCompliance' },
  ]},
  { label: 'HR Settings', items: [
    { name: 'App Settings',            icon: SlidersHorizontal, page: 'AppSettings' },
  ]},
];

// Recruiter — scoped to the recruitment pipeline (job requisitions,
// candidates, interviews, offer letters, recruitment analytics) plus the
// standard employee self-service sections every role gets (attendance,
// leave, payslips, profile). No employee-management, payroll, or other
// HR-only sections — those stay HR/admin/management-only.
// L&D Trainer — an operator role (like HR / admin), strictly for Learning & Development: no attendance, leave or payroll.
// Self-service links for the desk roles, whose menus otherwise hold only their desk.
const selfServiceGroup = (extra = []) => ({ label: 'My Work', items: [
    { name: 'Mark Attendance',  icon: Clock,        page: 'MarkAttendance' },
    { name: 'My Attendance',    icon: Calendar,     page: 'AttendanceHistory' },
    { name: 'Regularisation',   icon: Clock,        page: 'AttendanceRegularisation' },
    { name: 'Apply Leave',      icon: FileText,     page: 'Leave' },
    { name: 'Comp-Off',         icon: CalendarPlus, page: 'CompOff' },
    { name: 'My Payslips',      icon: CreditCard,   page: 'Payslips' },
    { name: 'Expenses',         icon: DollarSign,   page: 'Reimbursements' },
    { name: 'Helpdesk',         icon: HelpCircle,   page: 'Helpdesk' },
    { name: 'KRA Management',   icon: Target,       page: 'KRAManagement' },
    ...extra,
  ] });

const ldTrainerMenuGroups = [
  { label: 'Overview', items: [
    { name: 'Dashboard',            icon: LayoutDashboard, page: 'Dashboard' },
  ]},
  { label: 'Learning & Development', items: [
    { name: 'L&D Control Centre',   icon: GraduationCap,   page: 'LdControlCentre' },
    { name: 'Trainer Workbench',    icon: ClipboardCheck,  page: 'LdTrainerWorkbench' },
    { name: 'Team Learning',        icon: Users,           page: 'LdTeamLearning' },
  ]},
  selfServiceGroup(),
];

const recruiterMenuGroups = [
  { label: 'Overview', items: [
    { name: 'Dashboard',                icon: LayoutDashboard, page: 'Dashboard' },
    { name: 'Pulse Surveys',            icon: ClipboardList,   page: 'PulseSurveys' },
  ]},
  { label: 'Recruitment', items: [
    { name: 'Manpower Requisition (MRF)', icon: Briefcase, page: 'ManpowerRequisitions' },
    { name: 'Job Requisitions',         icon: Briefcase,       page: 'JobRequisitions' },
    { name: 'Candidates',               icon: UserPlus,        page: 'Recruitment' },
    { name: 'Add Candidates',          icon: UserPlus,        page: 'CandidateIntake' },
    { name: 'Interviews',               icon: Calendar,        page: 'InterviewManagement' },
    { name: 'Offer Letters',            icon: FileSignature,   page: 'OfferLetters' },
    { name: 'Joining Forms',            icon: ClipboardList,   page: 'JoiningArrangements' },
    { name: 'Recruitment Analytics',    icon: BarChart3,       page: 'RecruitmentAnalytics' },
    // A recruiter owns the hire all the way through inviteJoinerToApp
    // (Recruitment.jsx/OfferLetters.jsx) — the new joiner then registers
    // and submits the onboarding form, which used to land somewhere only
    // HR could see or act on, breaking the recruiter's own pipeline at the
    // very last step.
    { name: 'Onboarding Approval',      icon: UserPlus,        page: 'OnboardingApproval' },
  ]},
  { label: 'My Attendance', items: [
    { name: 'Mark Attendance',          icon: Clock,           page: 'MarkAttendance' },
    { name: 'My Attendance',            icon: Calendar,        page: 'AttendanceHistory' },
    { name: 'Regularisation',           icon: Clock,           page: 'AttendanceRegularisation' },
  ]},
  { label: 'My Work', items: [
    { name: 'Apply Leave',              icon: FileText,        page: 'Leave' },
    { name: 'My Visitors',              icon: Users,           page: 'MyVisitors' },
    { name: 'My Payslips',              icon: CreditCard,      page: 'Payslips' },
    { name: 'My Documents',             icon: FolderOpen,      page: 'Documents' },
    { name: 'Expenses',                 icon: DollarSign,      page: 'Reimbursements' },
    { name: 'My Performance',           icon: Target,          page: 'PerformanceManagement' },
    { name: 'KRA Management', icon: Target, page: 'KRAManagement' },
    { name: 'Appraisal', icon: ClipboardCheck, page: 'Appraisal' },
    { name: 'My Insurance',             icon: Shield,          page: 'MyInsurance' },
    { name: 'My Assets',                icon: Laptop,          page: 'MyAssets' },
    { name: 'My Exit',                  icon: LogOut,          page: 'MyExit' },
  ]},
  { label: 'Engagement', items: [
    { name: 'Announcements',            icon: Bell,            page: 'Announcements' },
    { name: 'Helpdesk',                 icon: HelpCircle,      page: 'Helpdesk' },
    { name: 'Employee Portal',          icon: Users,           page: 'EmployeeEngagementPortal' },
    { name: 'Org Chart',                icon: Network,         page: 'OrgChart' },
    { name: 'AskMax AI',                icon: Sparkles,        page: 'AskMax' },
  ]},
  { label: 'Account', items: [
    { name: 'My Profile',               icon: User2,           page: 'Profile' },
    { name: 'App Settings',             icon: SlidersHorizontal, page: 'AppSettings' },
  ]},
];

const gateAdminMenuGroups = [
  { label: '', items: [
    { name: 'Dashboard', icon: LayoutDashboard, page: 'Dashboard' },
    { name: 'Gate Admin', icon: ShieldCheck, page: 'GateAdminDashboard' },
    { name: 'Visitor Management', icon: Users, page: 'VisitorManagement' },
    { name: 'Pulse Surveys', icon: ClipboardList, page: 'PulseSurveys' },
    { name: 'My Profile', icon: User2,       page: 'GateAdminProfile' },
  ]},
  selfServiceGroup([{ name: 'Gate Pass', icon: ShieldCheck, page: 'GatePassRequest' }]),
];

// Front Desk Admin: gate pass approvals + gate out/in, visitor management and digital business cards — nothing else.
const frontDeskMenuGroups = [
  { label: '', items: [
    { name: 'Dashboard',           icon: LayoutDashboard, page: 'Dashboard' },
    { name: 'Visitor Management',  icon: Users,       page: 'VisitorManagement' },
    { name: 'Visitor Records',     icon: Users,       page: 'VisitorRecords' },
    { name: 'Asset Tracking',      icon: Laptop,      page: 'AssetTracking' },
    { name: 'Item Distribution',   icon: Shirt,       page: 'ItemDistribution' },
    { name: 'ID Cards',            icon: IdCard,      page: 'IdCardGenerator' },
    { name: 'Business Cards',      icon: QrCode,      page: 'BusinessCardAdmin' },
    { name: 'Celebrations',        icon: Cake,        page: 'CelebrationList' },
    { name: 'Pulse Surveys',       icon: ClipboardList, page: 'PulseSurveys' },
    { name: 'My Profile',          icon: User2,       page: 'GateAdminProfile' },
  ]},
  selfServiceGroup(),
];

/* ── Avatar ────────────────────────────────────────────────── */
function Avatar({ name, size = 'md' }) {
  const initial = (name || '?').charAt(0).toUpperCase();
  const dims  = size === 'sm' ? 'w-8 h-8 text-xs' : 'w-10 h-10 text-sm';
  return (
    <div className={`${dims} gold-fill rounded-xl flex items-center justify-center font-display font-extrabold flex-shrink-0 shadow-gold`}>
      {initial}
    </div>
  );
}

/* ── Section label ─────────────────────────────────────────── */
function NavSectionLabel({ label }) {
  if (!label) return null;
  return (
    <p className="px-3 pt-5 pb-1.5 text-[10px] font-bold tracking-[0.18em] uppercase text-gold-700/80 dark:text-gold-300/60 select-none">
      {label}
    </p>
  );
}

/* ── Sidebar nav item ──────────────────────────────────────── */
function NavItem({ item, isActive, onClick }) {
  const Icon = item.icon;
  return (
    <Link
      to={createPageUrl(item.page)}
      onClick={onClick}
      data-tour-page={item.page}
      aria-current={isActive ? 'page' : undefined}
      className={`
        relative flex items-center gap-3 px-3 py-[9px] rounded-xl text-[13px] font-medium
        transition-all duration-150 select-none group
        ${isActive
          ? 'bg-gradient-to-r from-gold-400/25 via-gold-300/10 to-transparent text-gold-800 dark:text-gold-200 ring-1 ring-inset ring-gold-400/40 dark:ring-gold-400/20'
          : 'text-muted-foreground hover:bg-gold-400/10 hover:text-foreground dark:text-white/60 dark:hover:bg-white/[0.06] dark:hover:text-white'
        }
      `}
    >
      {isActive && <span aria-hidden className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-gradient-to-b from-gold-200 to-gold-500" />}
      <Icon className={`w-4 h-4 flex-shrink-0 transition-colors ${isActive ? 'text-gold-700 dark:text-gold-300' : 'text-muted-foreground/70 group-hover:text-gold-700 dark:text-white/40 dark:group-hover:text-gold-300'}`} />
      <span className="flex-1 truncate">{item.name}</span>
    </Link>
  );
}

/* ── Layout ─────────────────────────────────────────────────── */
function LayoutInner({ children, currentPageName }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { theme, setTheme, resolvedTheme } = useTheme();

  const [user,                setUser]               = useState(null);
  const [showGeoDisclosure,   setShowGeoDisclosure]  = useState(false);
  const [photoRequiredEmpId,  setPhotoRequiredEmpId] = useState(null);
  const [photoFile,           setPhotoFile]          = useState(null);
  const [photoPreview,        setPhotoPreview]       = useState('');
  const [photoUploading,      setPhotoUploading]     = useState(false);
  const [employeeDisplayName, setEmployeeDisplayName]= useState('');
  const [employeeDepartment,  setEmployeeDepartment] = useState('');
  const [myClearanceDepts,    setMyClearanceDepts]   = useState([]);
  const [hasExitCases,        setHasExitCases]       = useState(false);   // reporting manager or department head of an open exit
  const [ldRoles, setLdRoles] = useState(null); // Learning & Development roles (trainer / L&D admin / HOD / buddy)
  const [isShiftManager,      setIsShiftManager]     = useState(false);
  const [moreSheetOpen,       setMoreSheetOpen]      = useState(false);
  const [pullDistance,        setPullDistance]       = useState(0);
  const [isRefreshing,        setIsRefreshing]       = useState(false);
  const [menuSearch,          setMenuSearch]         = useState('');
  const [sheetSearch,         setSheetSearch]        = useState('');

  const touchStartY = useRef(0);
  const contentRef  = useRef(null);
  // NOTE: the bottom tab bar used to be position:fixed, which needed its
  // rendered height measured (ResizeObserver) so a same-sized spacer could
  // be guessed into the content below it — that measurement is gone now
  // that the bar is a real in-flow flex sibling of the content pane (see
  // the wrapper around it further down), which makes overlap structurally
  // impossible instead of relying on a matched guess.

  const handleTouchStart = useCallback((e) => {
    if (contentRef.current?.scrollTop === 0)
      touchStartY.current = e.touches[0].clientY;
  }, []);

  const handleTouchMove = useCallback((e) => {
    if (!touchStartY.current) return;
    const delta = e.touches[0].clientY - touchStartY.current;
    if (delta > 0 && contentRef.current?.scrollTop === 0)
      setPullDistance(Math.min(delta * 0.4, 60));
  }, []);

  const handleTouchEnd = useCallback(() => {
    if (pullDistance > 48) {
      setIsRefreshing(true);
      setTimeout(() => window.location.reload(), 600);
    } else {
      setPullDistance(0);
    }
    touchStartY.current = 0;
  }, [pullDistance]);

  const [mountedTabs, setMountedTabs] = useState(() =>
    currentPageName && PERSISTENT_TABS.has(currentPageName) ? new Set([currentPageName]) : new Set()
  );
  useEffect(() => {
    if (PERSISTENT_TABS.has(currentPageName))
      setMountedTabs(prev => new Set([...prev, currentPageName]));
  }, [currentPageName]);

  useEffect(() => { loadUser(); }, []);

  // Adoption-analytics: heartbeat while the app is open (drives the "time
  // spent" estimate) and a page-view event per navigation (drives feature
  // adoption). Fire-and-forget — see lib/adoptionTracking.js.
  useEffect(() => { const stop = startHeartbeat(); return stop; }, []);
  useEffect(() => { logPageView(currentPageName); }, [currentPageName]);

  // Native chrome: keep the status bar in sync with the in-app theme toggle,
  // and scroll a focused input clear of the on-screen keyboard. Both are
  // no-ops on web/PWA (guarded inside nativeChrome.js) — only native builds
  // have the underlying Capacitor plugins to act on.
  useEffect(() => { initKeyboardAvoidance(); }, []);
  useEffect(() => { syncStatusBarTheme(resolvedTheme); }, [resolvedTheme]);

  // Starts the geofence engine for an eligible employee. First-time setup on
  // the native app shows the disclosure and lets the OS ask for location
  // permission ONCE; every later start (cold launch, resume) is silent — the
  // engine just probes the existing grant, so the employee is never asked to
  // "enable location" again unless the permission was actually revoked (in
  // which case Mark Attendance shows an Enable Location button).
  // startBackgroundGeofence() is idempotent, so calling this liberally is safe.
  const ensureBackgroundGeofence = useCallback(async (userId) => {
    try {
      const geo = await checkGeofenceEligibility();
      if (!geo.eligible) return;
      const native = await isBackgroundGeofenceAvailable();
      const disclosedKey = `bg_geo_disclosed_${userId}`;
      const firstTime = native && !localStorage.getItem(disclosedKey);
      if (firstTime) {
        localStorage.setItem(disclosedKey, '1');
        setShowGeoDisclosure(true);
        requestBatteryOptimizationExemption().catch(() => {});
      }
      const res = await startBackgroundGeofence({ interactive: firstTime, userId });
      if (!res.started && res.reason !== 'permission_required' && res.reason !== 'fetch_failed') {
        console.warn('[geofence] start attempt did not succeed:', res.reason);
        if (!sessionStorage.getItem('bg_geo_fail_shown')) {
          sessionStorage.setItem('bg_geo_fail_shown', '1');
          toast.error(`Automatic attendance tracking failed to start (${res.reason}${res.error ? ': ' + res.error : ''})`, { duration: 10000 });
        }
      }
    } catch (e) {
      console.warn('ensureBackgroundGeofence:', e.message);
    }
  }, []);

  // Retries on every app resume (unlocking the phone, switching back from
  // another app) — not just once at cold launch — so a first attempt that
  // silently failed for any reason gets a genuine second chance without the
  // employee needing to do anything, let alone specifically open Mark
  // Attendance. No-op outside the native shell (import throws, caught below).
  useEffect(() => {
    if (!user) return;
    let handle;
    (async () => {
      try {
        const { App } = await import('@capacitor/app');
        handle = await App.addListener('resume', () => {
          ensureBackgroundGeofence(user.id);
          resumeGeofence().catch(() => {});
        });
      } catch { /* not running inside the native shell */ }
    })();
    return () => { handle?.remove(); };
  }, [user, ensureBackgroundGeofence]);

  // Android hardware back button / edge gesture — previously unhandled
  // entirely, so it either did nothing or exited the app outright depending
  // on the device, instead of navigating back through the app the way every
  // native Android app is expected to. Priority order matches what a user
  // actually expects pressing back: close whatever's on top first, THEN
  // fall back to page navigation, THEN exit only once there's truly nowhere
  // left to go.
  //   1. The "More" bottom sheet (Layout's own custom overlay, not a Radix
  //      primitive, so it needs its own explicit check).
  //   2. Any open Radix dialog/sheet/popover/dropdown (every one of them —
  //      DialogContent, Select, Popover, DropdownMenu — closes itself on an
  //      Escape keydown by Radix's own built-in handling, so dispatching one
  //      synthetic Escape event closes whichever is actually on top without
  //      this needing to know about each individual dialog in the app).
  //   3. Otherwise, real browser history — same navigate(-1) the header's
  //      visible Back button already uses, so hardware back and the on-screen
  //      Back button always agree.
  //   4. Only exit the app when there's nowhere left to go back to.
  useEffect(() => {
    let handle;
    (async () => {
      try {
        const { App } = await import('@capacitor/app');
        handle = await App.addListener('backButton', ({ canGoBack }) => {
          if (moreSheetOpen) { setMoreSheetOpen(false); return; }
          const openOverlay = document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [data-radix-popper-content-wrapper]');
          if (openOverlay) {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
            return;
          }
          if (canGoBack) navigate(-1);
          else App.exitApp();
        });
      } catch { /* not running inside the native shell */ }
    })();
    return () => { handle?.remove(); };
  }, [moreSheetOpen, navigate]);

  const loadUser = async () => {
    try {
      const currentUser = await base44.auth.me();
      setUser(currentUser);
      // These calls don't depend on each other — start them together instead of one after another,
      // so the cost of each round trip to the server isn't paid in sequence on every page load.
      const clearancePromise = base44.functions.invoke('getMyExitClearanceRoles').catch(() => null);
      const ldRolesPromise = base44.functions.invoke('ld_getMyRoles', {}).catch(() => null);
      const fieldTripsPromise = base44.functions.invoke('getFieldTrips', { scope: 'mine' }).catch(() => null);
      try {
        const empRecords = await base44.entities.Employee.filter({ user_id: currentUser.id });
        if (empRecords.length > 0) {
          if (empRecords[0].display_name) setEmployeeDisplayName(empRecords[0].display_name);
          if (empRecords[0].department)   setEmployeeDepartment(empRecords[0].department);
          setIsShiftManager(!!empRecords[0].is_shift_manager);
          // Mandatory profile photo — covers both employees imported via
          // Import Employees (which never sets this field at all) and anyone
          // else missing one, regardless of how their record was created.
          // Skipped for employees still mid-onboarding — OnboardingForm.jsx
          // itself now requires a photo as one of its own mandatory fields,
          // no need to double-gate them here too.
          if (!empRecords[0].profile_picture_url && empRecords[0].employee_status !== 'pending_onboarding' && !empRecords[0].is_test) {
            setPhotoRequiredEmpId(empRecords[0].id);
          }
        }
        const isDefaultRole = currentUser.role === 'user' && !currentUser.custom_role;
        if (isDefaultRole && empRecords.length === 0) {
          try {
            await base44.functions.invoke('initNewUser', {
              user_id: currentUser.id, email: currentUser.email, full_name: currentUser.full_name
            });
            navigate('/OnboardingForm', { replace: true });
            return;
          } catch (e) { console.error('initNewUser:', e); }
        }
      } catch (_) {}

      // Any non-HR user configured as a department clearance owner (Admin
      // Panel → Exit Clearance Owners) needs a nav path to Exit Management —
      // otherwise they have no way to act on cases assigned to them.
      try {
        const clr = await clearancePromise;
        const clrData = clr?.data || clr;
        if (clrData?.success) { setMyClearanceDepts(clrData.dept_keys || []); setHasExitCases(!!clrData.has_cases); }
      } catch (_) {}

      ldRolesPromise.then(r => { if (r) setLdRoles(r?.data || r); });

      // Resume GPS tracking for an already-active Field Duty trip (e.g. one auto-started
      // from a Gate Pass request, or one left running from before a page reload) — the
      // tracker itself lives outside any single page, so this is what makes it survive
      // a full reload/relogin rather than only surviving in-app navigation.
      (async () => {
        try {
          const res = await fieldTripsPromise;
          const d = res?.data || res;
          const active = d?.success && (d.trips || []).find(t => t.status === 'active');
          if (active) startFieldTripTracking(active.id, active.distance_km || 0);
          startFieldSessionWatcher();   // a session the server opens later (OD check-in, HR) is picked up within 45 s, no restart needed
          armFieldDutyWake();   // lets a silent push start native recording later, with the app closed (Android app only)
        } catch { /* Field Duty not applicable for this role, or offline — non-fatal */ }
      })();

      // No-ops in a plain browser tab; inside the Capacitor shell, registers this
      // device for real native push (FCM on Android, APNs on iOS).
      initNativePush().catch((e) => console.warn('initNativePush:', e.message));

      // Start Background Geofence automatically for eligible employees — HR
      // decides eligibility (Employee.geofence_eligible), employees get no
      // on/off control. No-ops internally (via getMyGeofence's
      // geofence_eligible flag) for anyone HR hasn't marked eligible.
      //
      // A cold app launch calling straight into a native permission-request
      // dialog is a known Android footgun: if the request fires before the
      // Activity has fully reached RESUMED, the OS can silently drop it —
      // no error, no callback, the watcher just never starts. A short delay
      // here gives the Activity time to settle before the very first
      // attempt, and ensureBackgroundGeofence is re-run on every app resume
      // (below) as a self-healing retry regardless of why an earlier
      // attempt didn't take — not relying on the employee happening to
      // open Mark Attendance (whose own effect was, until now, the only
      // thing that reliably retried this).
      setTimeout(() => ensureBackgroundGeofence(currentUser.id), 1500);
    } catch (err) {
      console.error('loadUser:', err);
    }
  };

  useEffect(() => {
    const onPushTap = (e) => { if (e.detail?.link) navigate(e.detail.link); };
    window.addEventListener('push-notification-tap', onPushTap);
    return () => window.removeEventListener('push-notification-tap', onPushTap);
  }, [navigate]);

  const handleLogout = async () => {
    await clearNativePushToken().catch(() => {});
    stopFieldSessionWatcher();
    await revokeGeoDeviceToken();   // cancel this phone's background-tracking token on the server before forgetting it
    await stopBackgroundGeofence().catch(() => {});
    await disarmFieldDutyWake();   // this phone must not start field-duty recording for the next person
    await base44.auth.logout();
  };

  // Tracking, the battery-exemption prompt, and the disclosed flag are all
  // already set the moment the modal is shown (see loadUser) — this just
  // dismisses it, since it's informational, not a gate.
  const acknowledgeGeoDisclosure = () => setShowGeoDisclosure(false);

  const handleMandatoryPhotoSelect = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  };

  const submitMandatoryPhoto = async () => {
    if (!photoFile || !photoRequiredEmpId) return;
    setPhotoUploading(true);
    try {
      const { file_url } = await base44.integrations.Core.UploadFile({ file: photoFile });
      await base44.entities.Employee.update(photoRequiredEmpId, { profile_picture_url: file_url });
      setPhotoRequiredEmpId(null);
      setPhotoFile(null);
      setPhotoPreview('');
    } catch (e) {
      console.error('Mandatory photo upload failed:', e.message);
      toast.error('Failed to upload photo — please try again');
    }
    setPhotoUploading(false);
  };

  if (!user) {
    return (
      <div className="flex items-center justify-center h-dvh bg-background">
        <div className="w-8 h-8 border-[3px] border-gold-400/25 border-t-gold-500 rounded-full animate-spin" />
      </div>
    );
  }

  const userRole = user.custom_role || user.role;

  if (userRole === 'onboarding_pending') {
    if (!window.location.pathname.includes('OnboardingForm'))
      navigate('/OnboardingForm', { replace: true });
    return null;
  }

  const isHR         = userRole === 'hr'         || userRole === 'admin'      || user.role === 'hr'    || user.role === 'admin';
  // Top-level management (director/CEO/MD) — org-wide, unchanged. Kept as a
  // distinct flag from isManager below: 'manager' is scoped middle
  // management (their own team only), never lumped in with this anymore.
  const isTopManagement = userRole === 'management' || user.role === 'management';
  const isManager     = userRole === 'manager'    || user.role === 'manager';
  const isGateAdmin  = userRole === 'gate_admin'  || user.role === 'gate_admin';
  const isFrontDesk  = userRole === 'front_desk_admin' || user.role === 'front_desk_admin';
  const isRecruiter  = userRole === 'recruiter'   || user.role === 'recruiter';
  const isLdTrainerRole = userRole === 'ld_trainer' || user.role === 'ld_trainer';
  // Matches the "IT" department however HR spelled it out in Department
  // Management — exact 'it', or any variant of "Information Technology"
  // (with or without the "Information Technology" wording, hyphenated or
  // not) — not just a literal 2-letter "it" match, which silently excluded
  // anyone whose department was actually named "Information Technology".
  const itDeptLower  = employeeDepartment?.toLowerCase().trim() || '';
  const isITDept     = itDeptLower === 'it' || itDeptLower.includes('information technology');
  const isAdminDept  = employeeDepartment?.toLowerCase().includes('admin');

  const isAdmin = user.role === 'admin';

  let menuGroups = employeeMenuGroups;
  if (isHR)                 menuGroups = hrMenuGroups;
  else if (isTopManagement) menuGroups = managementMenuGroups;
  else if (isManager)       menuGroups = managerMenuGroups;
  else if (isRecruiter)     menuGroups = recruiterMenuGroups;
  else if (isLdTrainerRole) menuGroups = ldTrainerMenuGroups;
  else if (isGateAdmin)     menuGroups = gateAdminMenuGroups;
  else if (isFrontDesk)     menuGroups = frontDeskMenuGroups;
  // Learning & Development — everyone gets My Learning; recruiters / gate admins aren't in the lists above,
  // and trainers / L&D admins / HODs / buddies get the extra entries their role needs.
  {
    const have = new Set(menuGroups.flatMap(g => g.items.map(i => i.page)));
    const extra = [];
    if (!isLdTrainerRole && !have.has('MyLearning')) extra.push({ name: 'My Learning', icon: GraduationCap, page: 'MyLearning' });
    if (ldRoles?.is_ld_admin && !have.has('LdControlCentre')) extra.push({ name: 'L&D Control Centre', icon: GraduationCap, page: 'LdControlCentre' });
    if ((ldRoles?.is_manager || ldRoles?.is_hod || ldRoles?.is_trainer) && !have.has('LdTeamLearning')) extra.push({ name: 'Team Learning', icon: Users, page: 'LdTeamLearning' });
    if (extra.length) menuGroups = [...menuGroups, { label: 'Learning', items: extra }];
  }
  // 360° Feedback: any role that is also an employee can give and read feedback, but only the Employee and HR menus listed it —
  // managers, top management, recruiters, L&D trainers and front desk had no way to reach it. (Gate admins keep their gate-only menu.)
  if (!isGateAdmin && !menuGroups.some(g => g.items.some(i => i.page === 'FeedbackSystem'))) {
    menuGroups = [...menuGroups, { label: 'Feedback', items: [{ name: '360° Feedback', icon: MessageSquare, page: 'FeedbackSystem' }] }];
  }
  // New joiners' IT and Front Desk arrangements (filled by the reporting manager after an offer letter is sent)
  if ((isITDept || isFrontDesk) && !menuGroups.some(g => g.items.some(i => i.page === 'JoiningArrangements'))) {
    menuGroups = [...menuGroups, { label: 'New Joiners', items: [{ name: 'Joining Arrangements', icon: ClipboardList, page: 'JoiningArrangements' }] }];
  }
  // Policy Center: every role (gate admins and front desk included) can read all published company policies; HR and admin upload them there.
  if (!menuGroups.some(g => g.items.some(i => i.page === 'PolicyCenter'))) {
    menuGroups = [...menuGroups, { label: 'Policies', items: [{ name: 'Policy Center', icon: BookOpen, page: 'PolicyCenter' }] }];
  }
  // Items handed out by the front desk (jackets, T-shirts, raincoats…): the front desk gives them, HR / admin / management see the register, everyone sees their own
  {
    const have = new Set(menuGroups.flatMap(g => g.items.map(i => i.page)));
    const items = [];
    if ((isHR || isTopManagement) && !have.has('ItemDistribution')) items.push({ name: 'Item Distribution', icon: Shirt, page: 'ItemDistribution' });
    if (!isGateAdmin && !have.has('MyItems')) items.push({ name: 'My Items', icon: Shirt, page: 'MyItems' });
    if (items.length) menuGroups = [...menuGroups, { label: 'Items', items }];
  }
  if ((isITDept || isAdminDept || isFrontDesk) && !isHR) {
    menuGroups = [...menuGroups, { label: isITDept ? 'IT' : 'Assets', items: [{ name: 'Asset Tracking', icon: Laptop, page: 'AssetTracking' }] }];
  }
  // Managers, top management, and HR already have 'Exit Management' baked
  // into their base menu above — this only adds it for everyone else (plain
  // employees, recruiters, gate admins) who happens to own a configured
  // clearance department, so it's never duplicated in the nav.
  if ((myClearanceDepts.length > 0 || hasExitCases) && !isHR && !isManager && !isTopManagement) {
    menuGroups = [...menuGroups, { label: 'Clearance', items: [{ name: 'Exit Management', icon: LogOut, page: 'ExitManagement' }] }];
  }
  // Unlike Exit Management, Shift Management isn't already in every role's
  // base menu — only HR/admin's (line ~262 above) has it. Add it for
  // anyone else (plain employee, manager, top management, recruiter, gate
  // admin) HR has specifically granted Employee.is_shift_manager, scoped
  // server-side to their own department (see assignEmployeeShift in
  // functions.js).
  if (isShiftManager && !isHR) {
    menuGroups = [...menuGroups, { label: 'Shift', items: [
      { name: 'Shift Management', icon: Clock, page: 'ShiftManagement' },
      { name: 'Night Shift Management', icon: Moon, page: 'NightShiftManagement' },
    ] }];
  }
  // User Roles is available to HR too, not just admin — isHR already
  // includes admin, so this one condition covers both; the rest of
  // Administration (Workflow Builder, Admin Panel, etc.) stays admin-only.
  if (isHR) {
    const adminItems = [
      { name: 'User Roles', icon: UserCog, page: 'UserRoleManagement' },
      { name: 'Account Reactivation', icon: UserCheck, page: 'AccountReactivation' },
    ];
    if (isAdmin) {
      adminItems.push(
        { name: 'Workflow Builder',  icon: GitBranch,         page: 'WorkflowBuilder' },
        { name: 'Admin Panel',       icon: Shield,            page: 'AdminPanel' },
        { name: 'Import Employees',  icon: UserPlus,          page: 'ImportEmployees' },
        { name: 'Company Policies',  icon: BookOpen,          page: 'CompanyPolicies' },
        { name: 'Business Cards',    icon: QrCode,            page: 'BusinessCardAdmin' },
        { name: 'Location Master',   icon: MapPin,            page: 'LocationMaster' },
      );
    }
    menuGroups = [...menuGroups, { label: 'Administration', items: adminItems }];
  }
  const menuItems = menuGroups.flatMap(g => g.items);

  // Filter menu groups based on search
  const filteredMenuGroups = (query) => {
    if (!query.trim()) return menuGroups;
    const q = query.toLowerCase();
    return menuGroups
      .map(g => ({ ...g, items: g.items.filter(i => i.name.toLowerCase().includes(q)) }))
      .filter(g => g.items.length > 0);
  };

  const displayName = employeeDisplayName || user.display_name || user.full_name || user.email;

  // Role-aware primary bottom tabs (max 4, plus "More")
  const primaryTabs = isHR
    ? [
        { label: 'Home',      icon: LayoutDashboard, page: 'Dashboard',    path: '/Dashboard' },
        { label: 'Employees', icon: Users,            page: 'Employees',    path: '/Employees' },
        { label: 'Attendance',icon: Clock,            page: 'AllAttendance',path: '/AllAttendance' },
        { label: 'Leaves',    icon: FileText,         page: 'LeaveManagement', path: '/LeaveManagement' },
      ]
    : (isTopManagement || isManager)
    ? [
        { label: 'Home',      icon: LayoutDashboard, page: 'Dashboard',    path: '/Dashboard' },
        { label: 'My Team',   icon: Users,            page: 'Employees',    path: '/Employees' },
        { label: 'Attendance',icon: Clock,            page: 'MarkAttendance',path: '/MarkAttendance' },
        { label: 'Leave',     icon: FileText,         page: 'Leave',        path: '/Leave' },
      ]
    : isRecruiter
    ? [
        { label: 'Home',       icon: LayoutDashboard, page: 'Dashboard',          path: '/Dashboard' },
        { label: 'Requisitions', icon: Briefcase,     page: 'JobRequisitions',    path: '/JobRequisitions' },
        { label: 'Candidates', icon: UserPlus,        page: 'Recruitment',        path: '/Recruitment' },
        { label: 'Interviews', icon: Calendar,        page: 'InterviewManagement',path: '/InterviewManagement' },
      ]
    : isFrontDesk
    ? [
        { label: 'Home',       icon: LayoutDashboard, page: 'Dashboard',         path: '/Dashboard' },
        { label: 'Visitors',   icon: Users,            page: 'VisitorManagement', path: '/VisitorManagement' },
        { label: 'Assets',     icon: Laptop,           page: 'AssetTracking',     path: '/AssetTracking' },
        { label: 'Profile',    icon: User2,            page: 'GateAdminProfile',  path: '/GateAdminProfile' },
      ]
    : isGateAdmin
    ? [
        { label: 'Home',       icon: LayoutDashboard, page: 'Dashboard',          path: '/Dashboard' },
        { label: 'Gate Admin', icon: ShieldCheck,     page: 'GateAdminDashboard', path: '/GateAdminDashboard' },
        { label: 'Visitors',   icon: Users,            page: 'VisitorManagement', path: '/VisitorManagement' },
        { label: 'Profile',    icon: User2,            page: 'GateAdminProfile',  path: '/GateAdminProfile' },
      ]
    : [
        { label: 'Home',      icon: LayoutDashboard, page: 'Dashboard',    path: '/Dashboard' },
        { label: 'Attendance',icon: Clock,            page: 'MarkAttendance',path: '/MarkAttendance' },
        { label: 'Leave',     icon: FileText,         page: 'Leave',        path: '/Leave' },
        { label: 'Profile',   icon: User2,            page: 'Profile',      path: '/Profile' },
      ];

  const currentTabActive = primaryTabs.some(t => t.page === currentPageName);

  return (
    // flex-col on mobile / flex-row on desktop: the mobile bottom tab bar
    // (below) is now a real flex sibling that occupies actual layout space
    // instead of a position:fixed overlay guessed-around with a spacer div.
    // The previous fixed+spacer approach needed the spacer's height to
    // exactly match the bar's rendered height on every device/browser, and
    // in practice it kept coming up short (buttons at the end of a page
    // staying covered, with no more scroll room to reveal them) — this
    // restructure removes that whole category of bug: the browser itself
    // computes the split between scrollable content and the bar, the same
    // way it already does for the desktop sidebar layout.
    <div className="flex flex-col lg:flex-row h-dvh bg-background overflow-hidden">

      {/* ── Mobile header — iOS Navigation Bar ──────────────── */}
      {/* Background/border were hardcoded to the light-mode iOS system
          color via inline style, which — unlike a Tailwind class — has no
          dark: variant to respond to, so this bar stayed light gray no
          matter what theme was active. Driven off resolvedTheme instead,
          matching the dark surface color (#1C1C1E) used elsewhere in this
          file (e.g. the bottom nav bar's dark:bg-[#1C1C1E]). */}
      <div
        className="lg:hidden fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4"
        style={{
          paddingTop: 'env(safe-area-inset-top)',
          height: 'calc(3rem + env(safe-area-inset-top))',
          background: resolvedTheme === 'dark' ? 'rgba(12,15,23,0.88)' : 'rgba(247,245,240,0.88)',
          backdropFilter: 'saturate(180%) blur(20px)',
          WebkitBackdropFilter: 'saturate(180%) blur(20px)',
          borderBottom: resolvedTheme === 'dark' ? '1px solid rgba(224,174,69,0.18)' : '1px solid rgba(169,116,32,0.18)',
        }}
      >
        {/* Left: Back button or Logo */}
        <div className="flex items-center gap-1 w-24">
          {location.pathname !== '/' && location.pathname !== '/Dashboard' ? (
            <button
              onClick={() => navigate(-1)}
              style={{ minWidth: 44, minHeight: 44 }}
              className="flex items-center gap-0.5 -ml-2 text-gold-700 dark:text-gold-300 font-medium text-[17px]"
              aria-label="Go back"
            >
              <ArrowLeft className="w-5 h-5" strokeWidth={2.5} />
            </button>
          ) : (
            <Link to="/Dashboard">
              <img src="/favicon.svg?v=7" alt="MaxVolt" className="h-6 w-auto object-contain rounded-lg" />
            </Link>
          )}
        </div>

        {/* Center: Page title */}
        <span className="font-display font-bold text-[17px] text-foreground tracking-[-0.02em] truncate max-w-[40vw] text-center">
          {currentPageName?.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2') || 'Home'}
        </span>

        {/* Right: Notifications */}
        <div className="flex items-center justify-end gap-1 w-24" data-tour="notif-bell">
          <NotificationBell />
        </div>
      </div>

      {/* ── Desktop Sidebar — Apple macOS style ─────────────── */}
      <aside
        className="brand-panel hidden lg:flex flex-col flex-shrink-0 w-64 border-r border-border dark:border-white/[0.06]"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        {/* Brand */}
        <div className="flex items-center gap-3 px-5 pt-5 pb-4">
          <div className="w-11 h-11 rounded-xl overflow-hidden flex-shrink-0 bg-white p-0.5 ring-1 ring-gold-400/50 shadow-gold">
            <img src="/favicon.svg?v=7" alt="MaxVolt" className="w-full h-full object-contain" />
          </div>
          <div className="min-w-0">
            <p className="font-display font-extrabold text-[17px] text-foreground dark:text-white truncate leading-none">Maxvolt <span className="gold-text">One</span></p>
            <p className="text-[10px] text-muted-foreground dark:text-white/45 mt-1.5 leading-tight">{TAGLINE}</p>
          </div>
        </div>

        {/* User card */}
        <div className="px-3 pb-2">
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-2xl bg-card/80 ring-1 ring-inset ring-gold-400/30 shadow-sm dark:bg-white/[0.05] dark:ring-white/10">
            <Avatar name={displayName} role={userRole} />
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-[13px] text-foreground dark:text-white truncate leading-tight">{displayName}</p>
              <p className="text-[11px] text-gold-700 dark:text-gold-300/80 capitalize mt-1 leading-none">
                {userRole?.replace(/_/g, ' ')}
              </p>
            </div>
          </div>
        </div>

        {/* Search */}
        <div className="px-3 py-2 border-b border-border dark:border-white/[0.07]">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground dark:text-white/35" />
            <input
              type="text"
              value={menuSearch}
              onChange={e => setMenuSearch(e.target.value)}
              placeholder="Search menu…"
              className="w-full pl-9 pr-3 py-2 text-[12.5px] rounded-xl bg-card border border-border outline-none text-foreground placeholder:text-muted-foreground dark:bg-white/[0.06] dark:border-transparent dark:text-white dark:placeholder:text-white/35 focus:ring-2 focus:ring-gold-400/40"
            />
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-2">
          {filteredMenuGroups(menuSearch).map((group, gi) => (
            <div key={gi}>
              <NavSectionLabel label={group.label} />
              <div className="space-y-0.5">
                {group.items.map((item, idx) => (
                  <NavItem
                    key={`${item.page}-${idx}`}
                    item={item}
                    isActive={currentPageName === item.page}
                    onClick={() => { if (menuSearch) setMenuSearch(''); }}
                  />
                ))}
              </div>
            </div>
          ))}
          {menuSearch && filteredMenuGroups(menuSearch).length === 0 && (
            <p className="px-3 py-4 text-xs text-muted-foreground dark:text-white/40 text-center">No results for "{menuSearch}"</p>
          )}
        </nav>

        {/* Footer */}
        <div
          className="px-3 py-2 border-t border-border dark:border-white/[0.07] space-y-0.5"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.5rem)' }}
        >
          <div className="px-1 flex justify-end mb-1" data-tour="notif-bell">
            <NotificationBell placement="sidebar" />
          </div>
          <button
            data-tour="theme-toggle"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="w-full flex items-center gap-3 px-3 py-[9px] rounded-xl text-[13px] font-medium text-muted-foreground hover:bg-gold-400/10 hover:text-foreground dark:text-white/60 dark:hover:bg-white/[0.06] dark:hover:text-white transition-colors"
          >
            {theme === 'dark'
              ? <><Sun  className="w-4 h-4 flex-shrink-0 text-gold-600 dark:text-gold-300" /><span>Light Mode</span></>
              : <><Moon className="w-4 h-4 flex-shrink-0 text-gold-600 dark:text-gold-300" /><span>Dark Mode</span></>
            }
          </button>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-[9px] rounded-xl text-[13px] font-medium text-red-600 dark:text-red-300 hover:bg-red-500/10 transition-colors"
          >
            <LogOut className="w-4 h-4 flex-shrink-0" />
            <span>Sign out</span>
          </button>
          <div className="px-3 pt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-muted-foreground dark:text-white/35">
            <a href="/PrivacyPolicy" target="_blank" rel="noreferrer" className="hover:underline">Privacy</a>
            <span>·</span>
            <a href="/TermsOfService" target="_blank" rel="noreferrer" className="hover:underline">Terms</a>
            <span>·</span>
            <a href="/DeleteAccountRequest" className="hover:underline">Delete Account</a>
          </div>
        </div>
      </aside>

      {/* ── Main content + mobile bottom tab bar ────────────────
          `lg:contents` makes this wrapper disappear from layout on desktop
          (its two children — the content pane and the nav — become direct
          flex items of the row above, exactly like before this restructure),
          while on mobile it's a real flex column: the content pane is
          flex-1/min-h-0 (fills whatever height the tab bar doesn't use) and
          the tab bar is a normal in-flow row after it. This is what
          guarantees the tab bar can never cover the last bit of scrollable
          content — there is no fixed height to out-guess any more. */}
      <div className="flex-1 min-h-0 flex flex-col lg:contents">
      <div
        ref={contentRef}
        className="app-canvas flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain"
        style={{ WebkitOverflowScrolling: 'touch' }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        {/* Mobile top spacer */}
        <div className="lg:hidden flex-shrink-0" style={{ height: 'calc(3rem + env(safe-area-inset-top))' }} />

        {/* Pull-to-refresh indicator */}
        <div
          className="lg:hidden overflow-hidden flex items-center justify-center gap-2 transition-all duration-200"
          style={{ height: isRefreshing ? 36 : pullDistance > 0 ? pullDistance : 0 }}
        >
          <svg className={`w-4 h-4 text-gold-600 ${isRefreshing ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          <span className="text-xs font-medium text-[#6E6E73]">
            {isRefreshing ? 'Refreshing…' : pullDistance > 48 ? 'Release to refresh' : 'Pull to refresh'}
          </span>
        </div>

        {/* Page content */}
        {/* These four tabs are mounted directly by Layout (kept alive across
            nav so they don't lose scroll/state), not by the router's
            <Outlet>/children — so unlike every other page, they sit outside
            App.jsx's ErrorBoundary+Suspense wrapper. An uncaught render
            error in any of them (e.g. MarkAttendance) used to blank the
            entire app instead of just that tab. Each gets its own boundary
            here so a crash is contained to the one tab. */}
        {!PERSISTENT_TABS.has(currentPageName) && children}
        {mountedTabs.has('Dashboard')      && <div style={{ display: currentPageName === 'Dashboard'      ? 'block' : 'none' }}><ErrorBoundary><DashboardPage /></ErrorBoundary></div>}
        {mountedTabs.has('MarkAttendance') && <div style={{ display: currentPageName === 'MarkAttendance' ? 'block' : 'none' }}><ErrorBoundary><MarkAttendancePage /></ErrorBoundary></div>}
        {mountedTabs.has('Leave')          && <div style={{ display: currentPageName === 'Leave'          ? 'block' : 'none' }}><ErrorBoundary><LeavePage /></ErrorBoundary></div>}
        {mountedTabs.has('Profile')        && <div style={{ display: currentPageName === 'Profile'        ? 'block' : 'none' }}><ErrorBoundary><ProfilePage /></ErrorBoundary></div>}

        {/* Small flat clearance below the last item — purely cosmetic
            breathing room now, not load-bearing: the tab bar below is a
            real in-flow sibling (see the wrapper comment above), so it can
            never overlap scrollable content regardless of its own height. */}
        <div className="lg:hidden h-4" />
      </div>

      {/* ── "More" bottom sheet (iOS style) ─────────────────── */}
      {moreSheetOpen && (
        <>
          {/* Scrim */}
          <div
            className="lg:hidden fixed inset-0 z-50 bg-black/40"
            style={{ backdropFilter: 'blur(2px)', WebkitBackdropFilter: 'blur(2px)' }}
            onClick={() => { setMoreSheetOpen(false); setSheetSearch(''); }}
          />
          {/* Sheet — flex column so the footer (sign out + policy links) is always
              pinned and visible; the menu list takes the remaining space and
              scrolls. Avoids the earlier bug where fixed header/footer heights
              plus a calc()-sized list overflowed 78dvh and pushed Sign out
              off-screen on smaller phones. */}
          <div
            className="lg:hidden fixed left-0 right-0 z-50 rounded-t-[28px] overflow-hidden animate-slide-up flex flex-col"
            style={{
              // bottom:0 alone leaves a gap on iOS Safari (see main.jsx
              // trackVisualViewportInset comment) — offset by the tracked
              // visual-viewport inset so the sheet sits flush to the true
              // bottom of the screen.
              bottom: 'var(--vv-bottom-inset, 0px)',
              background: theme === 'dark' ? 'rgba(15,18,27,0.97)' : 'rgba(249,247,242,0.97)',
              backdropFilter: 'saturate(180%) blur(40px)',
              WebkitBackdropFilter: 'saturate(180%) blur(40px)',
              maxHeight: '85dvh',
              paddingBottom: 'env(safe-area-inset-bottom)',
            }}
          >
            {/* Drag handle */}
            <div className="flex-shrink-0 flex justify-center pt-3 pb-1">
              <div className="w-9 h-1 rounded-full bg-muted-foreground/35" />
            </div>

            {/* Sheet header */}
            <div className="flex-shrink-0 flex items-center justify-between px-5 py-2 border-b border-border">
              <div className="flex items-center gap-2.5">
                <Avatar name={displayName} role={userRole} size="sm" />
                <div>
                  <p className="font-semibold text-[14px] text-foreground leading-tight">{displayName}</p>
                  <p className="text-[11px] text-muted-foreground capitalize">{userRole?.replace(/_/g, ' ')}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                  className="w-9 h-9 rounded-full bg-muted flex items-center justify-center"
                  aria-label="Toggle theme"
                >
                  {theme === 'dark'
                    ? <Sun className="w-4 h-4 text-gold-500" />
                    : <Moon className="w-4 h-4 text-gold-600" />
                  }
                </button>
                <button
                  onClick={() => { setMoreSheetOpen(false); setSheetSearch(''); }}
                  className="w-9 h-9 rounded-full bg-muted flex items-center justify-center"
                  aria-label="Close"
                >
                  <X className="w-4 h-4 text-muted-foreground" />
                </button>
              </div>
            </div>

            {/* Sheet search */}
            <div className="flex-shrink-0 px-4 py-2 border-b border-border">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <input
                  type="text"
                  value={sheetSearch}
                  onChange={e => setSheetSearch(e.target.value)}
                  placeholder="Search menu…"
                  className="w-full pl-9 pr-3 py-2 text-[14px] rounded-xl bg-muted border-none outline-none text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-gold-400/40"
                />
              </div>
            </div>

            {/* Menu list — flex-1 + min-h-0 lets it shrink and scroll within the sheet */}
            <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-2">
              {filteredMenuGroups(sheetSearch).map((group, gi) => (
                <div key={gi}>
                  {group.label ? (
                    <p className="px-3 pt-4 pb-1 text-[11px] font-semibold tracking-widest uppercase text-muted-foreground select-none">
                      {group.label}
                    </p>
                  ) : null}
                  <div className="space-y-0.5">
                    {group.items.map((item, idx) => {
                      const Icon = item.icon;
                      const isActive = currentPageName === item.page;
                      return (
                        <Link
                          key={`sheet-${item.page}-${idx}`}
                          to={createPageUrl(item.page)}
                          onClick={() => { setMoreSheetOpen(false); setSheetSearch(''); }}
                          className={`
                            flex items-center gap-3 px-3.5 py-3 rounded-xl text-[15px] font-medium select-none
                            transition-colors duration-150
                            ${isActive
                              ? 'bg-accent text-accent-foreground'
                              : 'text-foreground hover:bg-muted'
                            }
                          `}
                          style={{ minHeight: 48 }}
                        >
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${isActive ? 'gold-fill' : 'bg-muted'}`}>
                            <Icon className={`w-4 h-4 ${isActive ? 'text-ink-950' : 'text-muted-foreground'}`} />
                          </div>
                          <span className="flex-1">{item.name}</span>
                          {isActive && <div className="w-2 h-2 rounded-full bg-gold-500" />}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
              {sheetSearch && filteredMenuGroups(sheetSearch).length === 0 && (
                <p className="py-6 text-sm text-muted-foreground text-center">No results for "{sheetSearch}"</p>
              )}
            </nav>

            {/* Sheet footer — flex-shrink-0 keeps Sign out + policy links pinned */}
            <div className="flex-shrink-0 px-3 py-2 border-t border-border">
              <button
                onClick={handleLogout}
                className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-[15px] font-medium text-[#FF3B30] hover:bg-[#FF3B30]/8 transition-colors"
                style={{ minHeight: 48 }}
              >
                <div className="w-8 h-8 rounded-xl flex items-center justify-center bg-[#FF3B30]/10 flex-shrink-0">
                  <LogOut className="w-4 h-4 text-[#FF3B30]" />
                </div>
                Sign out
              </button>
              <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pt-2 text-[11px] text-muted-foreground">
                <a href="/PrivacyPolicy" target="_blank" rel="noreferrer" className="hover:underline">Privacy Policy</a>
                <span>·</span>
                <a href="/TermsOfService" target="_blank" rel="noreferrer" className="hover:underline">Terms of Service</a>
                <span>·</span>
                <a href="/DeleteAccountRequest" className="hover:underline">Delete Account</a>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ── Mobile bottom tab bar — iOS style ───────────────── */}
      {/* Solid, theme-aware background that fills through the safe-area inset so
          the whole bar reads as one unit flush to the bottom of the screen.
          No longer position:fixed — it's a real in-flow flex sibling of the
          content pane now (see the wrapper comment above), so it always sits
          exactly at the true bottom of the flex column and content can never
          be trapped behind it. That also retires the old `bottom:
          var(--vv-bottom-inset)` iOS-toolbar workaround — an in-flow element
          at the end of a `height: 100dvh` column already tracks the real
          visible bottom edge without needing a manual offset. */}
      <nav
        className="lg:hidden flex-shrink-0 bg-card border-t border-border shadow-[0_-8px_24px_-16px_rgba(17,20,33,0.25)]"
        style={{
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <div className="flex items-center pt-1 pb-1">
          {/* Primary tabs */}
          {primaryTabs.map(item => {
            const Icon     = item.icon;
            const isActive = currentPageName === item.page;
            return (
              <Link
                key={item.page}
                to={item.path}
                onClick={(e) => {
                  if (isActive) {
                    e.preventDefault();
                    contentRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                className="flex-1 flex flex-col items-center gap-0.5 py-1 select-none"
                style={{ minHeight: 44 }}
              >
                <span className={`flex items-center justify-center h-7 w-12 rounded-full transition-all ${isActive ? 'gold-fill shadow-gold' : 'text-muted-foreground'}`}>
                  <Icon className="w-5 h-5" strokeWidth={isActive ? 2.2 : 1.75} />
                </span>
                <span className={`text-[10px] font-semibold leading-none ${isActive ? 'text-foreground' : 'text-muted-foreground'}`}>
                  {item.label}
                </span>
              </Link>
            );
          })}

          {/* More tab */}
          <button
            onClick={() => setMoreSheetOpen(true)}
            className="flex-1 flex flex-col items-center gap-0.5 py-1 select-none"
            style={{ minHeight: 44 }}
            aria-label="More"
          >
            <span className={`flex items-center justify-center h-7 w-12 rounded-full transition-all ${moreSheetOpen || (!currentTabActive && currentPageName !== 'Dashboard') ? 'gold-fill shadow-gold' : 'text-muted-foreground'}`}>
              <Menu className="w-5 h-5" strokeWidth={1.9} />
            </span>
            <span className={`text-[10px] font-semibold leading-none ${moreSheetOpen || (!currentTabActive && currentPageName !== 'Dashboard') ? 'text-foreground' : 'text-muted-foreground'}`}>
              More
            </span>
          </button>
        </div>
      </nav>
      </div>

      {/* One-time, acknowledgment-only background-location disclosure — shown
          before the OS permission dialog for eligible employees, per Google
          Play's background-location policy. Not an opt-out: HR still
          controls eligibility, this is purely informational. */}
      <Dialog open={showGeoDisclosure} onOpenChange={() => {}}>
        <DialogContent
          className="max-w-[95vw] sm:max-w-md"
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MapPin className="w-5 h-5 text-blue-600" />
              Background Location Access
            </DialogTitle>
          </DialogHeader>
          <div className="text-sm text-gray-600 dark:text-gray-300 space-y-2 leading-relaxed">
            <p>
              Your employer has enabled automatic attendance tracking for your account.
              This app collects your device's location — including while the app is
              closed or not in use — to automatically mark your attendance when you
              arrive at or leave a configured office/site location.
            </p>
            <p>
              This location data is used only for attendance and is not shared with
              third parties or used for any other form of tracking. See our{' '}
              <a href="/PrivacyPolicy" target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                Privacy Policy
              </a>{' '}
              for details.
            </p>
            <p>
              After tapping "Got it", your device may show one or two system prompts —
              for location access and to allow this app to run in the background. Please
              allow both so attendance is captured reliably, even with your phone locked.
            </p>
          </div>
          <Button onClick={acknowledgeGeoDisclosure} className="w-full mt-2">Got it</Button>
        </DialogContent>
      </Dialog>

      {/* Mandatory profile photo — blocks the app until resolved. Covers both
          brand-new onboarding (as a backstop; OnboardingForm.jsx already
          requires this itself) and employees created via Import Employees,
          which never sets this field at all. Not dismissible. */}
      <Dialog open={!!photoRequiredEmpId} onOpenChange={() => {}}>
        <DialogContent
          className="max-w-[95vw] sm:max-w-sm [&>button]:hidden"
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Camera className="w-5 h-5 text-blue-600" />
              Profile Photo Required
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Please upload a profile photo to continue. This is used to identify you across the app.
          </p>
          <div className="flex flex-col items-center gap-3 py-2">
            <label className="relative w-24 h-24 rounded-full border-2 border-dashed border-gray-300 hover:border-blue-400 flex items-center justify-center cursor-pointer overflow-hidden bg-gray-50 group">
              {photoPreview ? (
                <img src={photoPreview} alt="Profile preview" className="w-full h-full object-cover" />
              ) : (
                <Camera className="w-7 h-7 text-gray-400 group-hover:text-blue-500" />
              )}
              <input type="file" accept="image/*" className="hidden" onChange={handleMandatoryPhotoSelect} disabled={photoUploading} />
            </label>
            <Button onClick={submitMandatoryPhoto} disabled={!photoFile || photoUploading} className="w-full">
              {photoUploading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Uploading...</> : 'Save Photo'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* recheckKey: photoRequiredEmpId goes null the instant the forced
          profile-photo dialog below resolves — AppTour re-checks its
          onboarding gate (must_change_password cleared + photo uploaded)
          whenever this changes, on top of `user` itself changing after a
          forced password change, so a brand-new user's walkthrough starts
          the moment both are actually done instead of waiting for a
          later reload. */}
      <AppTour user={user} recheckKey={photoRequiredEmpId} />
    </div>
  );
}

// The location-access gate sits above the whole app: an employee who must grant location (see the tracking rules) and has not cannot use anything.
export default function Layout(props) {
  return (<><LocationGate /><LayoutInner {...props} /></>);
}
