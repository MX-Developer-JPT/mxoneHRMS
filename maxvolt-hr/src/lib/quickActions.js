// The dashboard's Quick Actions for each role, most used first. `queue` ties a tile to an approval queue so waiting
// work shows as a badge and, for roles that approve, moves to the front. Only pages the role already has are listed.
import { Target, Clock, Calendar, FileText, ClipboardList, ShieldCheck, Users, CalendarPlus, CreditCard, DollarSign, HelpCircle, BarChart3, UserPlus, Briefcase, Megaphone, Shield, UserCog, GitBranch, MapPin, FileSignature, GraduationCap, Laptop, IdCard, Cake, QrCode, PieChart, LayoutDashboard, CheckSquare } from 'lucide-react';

const A = (label, icon, to, tone, queue) => ({ label, icon, to, tone, queue });

const SELF = {
  mark: A('Mark Attendance', Clock, '/MarkAttendance', 'emerald'),
  attendance: A('My Attendance', Calendar, '/AttendanceHistory', 'blue'),
  leave: A('Apply Leave', FileText, '/Leave?apply=1', 'violet'),
  regularise: A('Apply Regularisation', ClipboardList, '/AttendanceRegularisation?new=1', 'amber'),
  gatePass: A('Gate Pass', ShieldCheck, '/GatePassRequest', 'orange'),
  visitors: A('My Visitors', Users, '/MyVisitors', 'cyan'),
  compOff: A('Comp Off', CalendarPlus, '/CompOff', 'indigo'),
  kra: A('My KRAs', Target, '/KRAManagement', 'violet'),
  payslips: A('Payslips', CreditCard, '/Payslips', 'pink'),
  expenses: A('Expenses', DollarSign, '/Reimbursements', 'teal'),
  helpdesk: A('Helpdesk', HelpCircle, '/Helpdesk', 'rose'),
};
const EMPLOYEE = [SELF.mark, SELF.attendance, SELF.leave, SELF.regularise, SELF.gatePass, SELF.visitors, SELF.compOff, SELF.payslips, SELF.expenses, SELF.helpdesk, SELF.kra];
const MINE = [SELF.mark, SELF.attendance, SELF.leave, SELF.regularise, SELF.compOff, SELF.payslips, SELF.kra];

const APPROVE = {
  leave: A('Leave Approvals', FileText, '/LeaveManagement', 'violet', 'leave'),
  regularisation: A('Regularisation Approvals', ClipboardList, '/RegularisationApproval', 'amber', 'regularisation'),
  compOff: A('Comp Off Approvals', CalendarPlus, '/CompOff?tab=approvals', 'indigo', 'comp_off'),
  gatePass: A('Gate Pass Approvals', ShieldCheck, '/GatePassApproval', 'orange', 'gate_pass'),
  expense: A('Expense Approvals', CheckSquare, '/Approvals', 'teal', 'expense'),
};
const APPROVALS = Object.values(APPROVE);

const HR = [
  APPROVE.leave, APPROVE.regularisation, APPROVE.compOff,
  A('Employees', Users, '/Employees', 'blue'), A('All Attendance', BarChart3, '/AllAttendance', 'emerald'), A('Onboarding', UserPlus, '/OnboardingHR', 'cyan'),
  A('Payroll', CreditCard, '/PayrollManagement', 'pink'), A('Recruitment', Briefcase, '/Recruitment', 'rose'), A('Announcements', Megaphone, '/Announcements', 'orange'),
  APPROVE.gatePass, APPROVE.expense, A('MIS Analytics', PieChart, '/MISDashboard', 'indigo'), A('Helpdesk', HelpCircle, '/Helpdesk', 'teal'),
];

const BY_ROLE = {
  employee: EMPLOYEE,
  manager: [...APPROVALS, A('Team Attendance', BarChart3, '/AllAttendance', 'emerald'), A('My Team', Users, '/Employees', 'blue'), ...MINE, SELF.gatePass],
  management: [...APPROVALS, A('MIS Analytics', PieChart, '/MISDashboard', 'indigo'), A('All Employees', Users, '/Employees?scope=org', 'blue'), A('All Attendance', BarChart3, '/AllAttendance?scope=org', 'emerald'), A('Requisitions', Briefcase, '/ManpowerRequisitions', 'rose'), ...MINE],
  hr: [...HR, ...MINE],
  admin: [A('Admin Panel', Shield, '/AdminPanel', 'rose'), A('User Roles', UserCog, '/UserRoleManagement', 'blue'), ...HR, A('Workflow Builder', GitBranch, '/WorkflowBuilder', 'cyan'), A('Location Master', MapPin, '/LocationMaster', 'emerald'), ...MINE],
  gate_admin: [A('Gate Pass Desk', ShieldCheck, '/GateAdminDashboard', 'orange'), A('Visitor Management', Users, '/VisitorManagement', 'cyan'), ...EMPLOYEE.filter((a) => a !== SELF.visitors)],
  front_desk_admin: [A('Visitor Management', Users, '/VisitorManagement', 'cyan'), A('Visitor Records', ClipboardList, '/VisitorRecords', 'blue'), A('ID Cards', IdCard, '/IdCardGenerator', 'violet'), A('Business Cards', QrCode, '/BusinessCardAdmin', 'indigo'), A('Asset Tracking', Laptop, '/AssetTracking', 'teal'), A('Celebrations', Cake, '/CelebrationList', 'pink'), ...MINE],
  recruiter: [A('Candidates', UserPlus, '/Recruitment', 'pink'), A('Add Candidates', UserPlus, '/CandidateIntake', 'rose'), A('Requisitions', Briefcase, '/ManpowerRequisitions', 'blue'), A('Interviews', Calendar, '/InterviewManagement', 'indigo'), A('Offer Letters', FileSignature, '/OfferLetters', 'amber'), A('Analytics', BarChart3, '/RecruitmentAnalytics', 'violet'), ...MINE],
  ld_trainer: [A('L&D Control Centre', LayoutDashboard, '/LdControlCentre', 'blue'), A('Trainer Workbench', GraduationCap, '/LdTrainerWorkbench', 'violet'), A('Team Learning', Users, '/LdTeamLearning', 'teal'), ...MINE, SELF.helpdesk],
};

/** The tiles for a role; approvers see queues that have waiting items first. `extra` adds queues a person has beyond their role. */
export function quickActionsFor(role, approvals = []) {
  const base = BY_ROLE[role] || EMPLOYEE;
  const waiting = Object.fromEntries(approvals.map((a) => [a.key, a.count]));
  const added = role === 'employee' || !BY_ROLE[role] ? APPROVALS.filter((a) => waiting[a.queue]) : [];
  const list = [...base, ...added].map((a) => ({ ...a, count: a.queue ? waiting[a.queue] || 0 : 0 }));
  if (role === 'employee' || !BY_ROLE[role]) return list;
  return [...list.filter((a) => a.count), ...list.filter((a) => !a.count)];
}
