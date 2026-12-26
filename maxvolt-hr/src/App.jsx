import { Suspense, lazy, useState, useEffect } from 'react'
import NewYearTheme from '@/components/NewYearTheme';
import ErrorBoundary from '@/components/ErrorBoundary'
import { Toaster } from "@/components/ui/toaster"
import { Toaster as SonnerToaster } from 'sonner'
import AiStatusBanner from '@/components/AiStatusBanner'
import { ThemeProvider } from 'next-themes'
import { motion } from 'framer-motion'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { pagesConfig } from './pages.config'
import { BrowserRouter as Router, Route, Routes, Navigate } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import ProtectedRoute from '@/components/ProtectedRoute';
import { base44 } from '@/api/base44Client';
import Login from '@/pages/Login';
import AcceptInvite from '@/pages/AcceptInvite';
import ForgotPassword from '@/pages/ForgotPassword';
import ResetPassword from '@/pages/ResetPassword';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import AiConsentModal from '@/components/AiConsentModal';
import UpdateGate from '@/components/UpdateGate';
const AttendanceReports = lazy(() => import('./pages/AttendanceReports'));
const AttendanceRegularisation = lazy(() => import('./pages/AttendanceRegularisation'));
const AttendanceExemption = lazy(() => import('./pages/AttendanceExemption'));
const RegularisationApproval = lazy(() => import('./pages/RegularisationApproval'));
const ConfirmationManagement = lazy(() => import('./pages/ConfirmationManagement'));
const EmployeeDocuments = lazy(() => import('./pages/EmployeeDocuments'));
// Lazy — these are public/rarely-visited pages (careers site, onboarding
// wizard, legal pages, gate-admin dashboards) that most users never open in
// a session; bundling them eagerly here put ~4,200 lines of unrelated page
// code into the main entry chunk that loads before ANY page renders,
// including the login screen, for every single user.
const OnboardingForm = lazy(() => import('./pages/OnboardingForm'));
const HelpdeskCategoryManagement = lazy(() => import('./pages/HelpdeskCategoryManagement'));
const ShiftManagement = lazy(() => import('./pages/ShiftManagement'));
const VisitorManagement = lazy(() => import('./pages/VisitorManagement'));
const VisitorRecords = lazy(() => import('./pages/VisitorRecords'));
const OffRoleAttendance = lazy(() => import('./pages/OffRoleAttendance'));
const MyVisitors = lazy(() => import('./pages/MyVisitors'));
const NightShiftManagement = lazy(() => import('./pages/NightShiftManagement'));
const DepartmentManagement = lazy(() => import('./pages/DepartmentManagement'));
const HolidayCalendar = lazy(() => import('./pages/HolidayCalendar'));
const AnnouncementManagement = lazy(() => import('./pages/AnnouncementManagement'));
const MISDashboard = lazy(() => import('./pages/MISDashboard'));
const MISIntelligence = lazy(() => import('./pages/MISIntelligence'));
const InsuranceManagement = lazy(() => import('./pages/InsuranceManagement'));
const MyInsurance = lazy(() => import('./pages/MyInsurance'));
const OnboardingApproval = lazy(() => import('./pages/OnboardingApproval'));
const PublicJobBoard = lazy(() => import('./pages/PublicJobBoard'));
const ApplyForJob = lazy(() => import('./pages/ApplyForJob'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const DeleteAccountRequest = lazy(() => import('./pages/DeleteAccountRequest'));
const Support = lazy(() => import('./pages/Support'));
const CareersPage = lazy(() => import('./pages/CareersPage'));
const KioskApp = lazy(() => import('./pages/KioskApp'));   // visitor kiosk: own sign-in, no app shell
const OfferAcceptPage = lazy(() => import('./pages/OfferAcceptPage'));
const JoiningForm = lazy(() => import('./pages/JoiningForm'));
const JoiningArrangements = lazy(() => import('./pages/JoiningArrangements'));
const ItemDistribution = lazy(() => import('./pages/ItemDistribution'));
const MyItems = lazy(() => import('./pages/MyItems'));
const CandidateDocumentPortal = lazy(() => import('./pages/CandidateDocumentPortal'));
const ApplicationStatusPage = lazy(() => import('./pages/ApplicationStatusPage'));
const PayslipView = lazy(() => import('./pages/PayslipView'));
const LOPConfiguration = lazy(() => import('./pages/LOPConfiguration'));
const MyExit = lazy(() => import('./pages/MyExit'));
const ExitManagement = lazy(() => import('./pages/ExitManagement'));
const LeftEmployees = lazy(() => import('./pages/LeftEmployees'));
const LeftEmployeeProfile = lazy(() => import('./pages/LeftEmployeeProfile'));
const TrainingManagement = lazy(() => import('./pages/TrainingManagement'));
const TrainingDetail = lazy(() => import('./pages/TrainingDetail'));
const TrainingCalendar = lazy(() => import('./pages/TrainingCalendar'));
const TrainingNeeds = lazy(() => import('./pages/TrainingNeeds'));
const MyTraining = lazy(() => import('./pages/MyTraining'));
const MyLearning = lazy(() => import('./pages/MyLearning'));
const LdInductionDetail = lazy(() => import('./pages/LdInductionDetail'));
const LdWebsiteTour = lazy(() => import('./pages/LdWebsiteTour'));
const LdPolicyReader = lazy(() => import('./pages/LdPolicyReader'));
const LdDeptIntro = lazy(() => import('./pages/LdDeptIntro'));
const LdProductTraining = lazy(() => import('./pages/LdProductTraining'));
const LdInductionCourse = lazy(() => import('./pages/LdInductionCourse'));
const PulseSurveyResults = lazy(() => import('./pages/PulseSurveyResults'));
const LdAssessment = lazy(() => import('./pages/LdAssessment'));
const LdCertificate = lazy(() => import('./pages/LdCertificate'));
const LdControlCentre = lazy(() => import('./pages/LdControlCentre'));
const LdTeamLearning = lazy(() => import('./pages/LdTeamLearning'));
const LdTrainerWorkbench = lazy(() => import('./pages/LdTrainerWorkbench'));
const EmployeeEngagementPortal = lazy(() => import('./pages/EmployeeEngagementPortal'));
const GatePassRequest = lazy(() => import('./pages/GatePassRequest'));
const GatePassApproval = lazy(() => import('./pages/GatePassApproval'));
const GateAdminDashboard = lazy(() => import('./pages/GateAdminDashboard'));
const GatePassManagement = lazy(() => import('./pages/GatePassManagement'));
const GateAdminProfile = lazy(() => import('./pages/GateAdminProfile'));
import RoleBasedRedirect from './components/RoleBasedRedirect';
const AskMax = lazy(() => import('./pages/AskMax'));
import { pushSupported, getPushState, enablePush } from '@/utils/pwa';
const ComplianceDashboard = lazy(() => import('./pages/ComplianceDashboard'));
const PerformanceManagement = lazy(() => import('./pages/PerformanceManagement'));
const Appraisal = lazy(() => import('./pages/Appraisal'));
const KRAManagement = lazy(() => import('./pages/KRAManagement'));
const ImportEmployees = lazy(() => import('./pages/ImportEmployees'));
const PIPManagement = lazy(() => import('./pages/PIPManagement'));
const PMSConfiguration = lazy(() => import('./pages/PMSConfiguration'));
const BusinessCardAdmin = lazy(() => import('./pages/BusinessCardAdmin'));
const CelebrationList = lazy(() => import('./pages/CelebrationList'));
const IdCardGenerator = lazy(() => import('./pages/IdCardGenerator'));
const PublicBusinessCard = lazy(() => import('./pages/PublicBusinessCard'));
const AttendanceLogDashboard = lazy(() => import('./pages/AttendanceLogDashboard'));
const CompanyPolicies = lazy(() => import('./pages/CompanyPolicies'));
const PolicyCenter = lazy(() => import('./pages/PolicyCenter'));
const AccountReactivation = lazy(() => import('./pages/AccountReactivation'));
const AppSettings = lazy(() => import('./pages/AppSettings'));
const AdminPanel = lazy(() => import('./pages/AdminPanel'));
const LeaveDashboard = lazy(() => import('./pages/LeaveDashboard'));
const LocationMaster = lazy(() => import('./pages/LocationMaster'));
const AssetTracking = lazy(() => import('./pages/AssetTracking'));
const ManpowerRequisitions = lazy(() => import('./pages/ManpowerRequisitions'));
const CandidateIntake = lazy(() => import('./pages/CandidateIntake'));
const MyAssets = lazy(() => import('./pages/MyAssets'));
const TeamCalendar = lazy(() => import('./pages/TeamCalendar'));
const TaxDeclaration = lazy(() => import('./pages/TaxDeclaration'));


const { Pages, Layout, mainPage } = pagesConfig;
const mainPageKey = mainPage ?? Object.keys(Pages)[0];
const MainPage = mainPageKey ? Pages[mainPageKey] : <></>;

const pageVariants = {
  initial: { opacity: 0, x: 20 },
  animate: { opacity: 1, x: 0, transition: { duration: 0.22, ease: 'easeOut' } },
  exit: { opacity: 0, x: -20, transition: { duration: 0.15 } },
};

const tabVariants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.18 } },
  exit: { opacity: 0, transition: { duration: 0.12 } },
};

const TAB_PAGES = ['Dashboard', 'MarkAttendance', 'Leave', 'Profile', 'MISDashboard', 'AllAttendance'];

const PageLoader = () => (
  <div className="flex items-center justify-center min-h-[60vh]">
    <div className="w-6 h-6 border-2 border-slate-200 border-t-slate-600 rounded-full animate-spin" />
  </div>
);

const AnimatedPage = ({ children, pageName }) => {
  const variants = TAB_PAGES.includes(pageName) ? tabVariants : pageVariants;
  return (
    <motion.div
      key={pageName}
      variants={variants}
      initial="initial"
      animate="animate"
      style={{ width: '100%', height: '100%' }}
    >
      {children}
    </motion.div>
  );
};

const LayoutWrapper = ({ children, currentPageName }) => {
  const content = (
    <ErrorBoundary key={currentPageName}>
      <Suspense fallback={<PageLoader />}>
        <AnimatedPage pageName={currentPageName}>{children}</AnimatedPage>
      </Suspense>
    </ErrorBoundary>
  );
  return Layout ? <Layout currentPageName={currentPageName}>{content}</Layout> : content;
};

// ── Forced password change screen (shown to bulk-imported employees on first login) ──
const ForceChangePassword = ({ onDone }) => {
  const [pwd, setPwd] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (pwd.length < 6) { setError('Password must be at least 6 characters'); return; }
    if (pwd !== confirm) { setError('Passwords do not match'); return; }
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('base44_access_token');
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ new_password: pwd }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to change password');
      onDone();
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 p-8">
        <div className="text-center mb-6">
          <div className="w-14 h-14 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-3">
            <svg className="w-7 h-7 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          </div>
          <h2 className="text-xl font-bold text-slate-900">Set Your Password</h2>
          <p className="text-sm text-slate-500 mt-1">You are using a default password. Please set a new personal password to continue.</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">New Password</label>
            <input
              type="password" value={pwd} onChange={e => setPwd(e.target.value)} required minLength={6}
              placeholder="Min. 6 characters"
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Confirm Password</label>
            <input
              type="password" value={confirm} onChange={e => setConfirm(e.target.value)} required
              placeholder="Re-enter password"
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          {error && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}
          <button
            type="submit" disabled={loading}
            className="w-full bg-primary hover:bg-primary/90 disabled:opacity-60 text-primary-foreground font-semibold py-2.5 rounded-lg text-sm transition-colors"
          >
            {loading ? 'Saving...' : 'Set Password & Continue'}
          </button>
        </form>
      </div>
    </div>
  );
};

const PUBLIC_PATHS = ['/PublicJobBoard', '/ApplyForJob', '/PublicBusinessCard', '/careers', '/career', '/offer-accept', '/joining-form', '/candidate-documents', '/application-status', '/payslip-view', '/onboarding-invite'];

// Guards the login/register/forgot-password/reset-password routes against an
// already-authenticated session. Without this, pressing the browser/hardware
// back button from inside the app could land back on /login (it's still in
// history from before signing in) and the Login page would render right on
// top of a perfectly valid session — indistinguishable from actually being
// logged out, even though the token in localStorage was never touched. The
// token is the only source of truth for auth state (see AuthContext); this
// just stops the login FORM from being shown over an active session.
const PublicOnlyRoute = ({ children }) => {
  const { isAuthenticated, isLoadingAuth } = useAuth();
  if (isLoadingAuth) return null;
  if (isAuthenticated) return <Navigate to="/" replace />;
  return children;
};

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, user, checkAppState } = useAuth();
  const isPublicPath = PUBLIC_PATHS.some(p => window.location.pathname.startsWith(p));

  // Auto-request push notification permission after login (production only, after 4s delay)
  useEffect(() => {
    if (!user || isPublicPath || !pushSupported()) return;
    const timer = setTimeout(async () => {
      try {
        const state = await getPushState();
        if (state === 'default') await enablePush();
      } catch { /* user denied or push not configured — silent */ }
    }, 4000);
    return () => clearTimeout(timer);
  }, [!!user]); // eslint-disable-line react-hooks/exhaustive-deps

  if ((isLoadingPublicSettings || isLoadingAuth) && !isPublicPath) {
    return (
      <div className="fixed inset-0 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
      </div>
    );
  }

  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    }
  }

  return (
    <>
    {user?.must_change_password && (
      // A full reload (not just checkAppState()) — Layout.jsx fetches its
      // own local `user`/Employee state once on its own mount
      // (`useEffect(() => { loadUser(); }, [])`) with no wiring back to
      // AuthContext's `user` this component reads, so that local copy
      // (which is what AppTour.jsx's onboarding-gate re-check actually
      // watches) would otherwise stay stuck on must_change_password:true
      // even after the change succeeds. A reload re-runs everything fresh
      // — including AppTour's own mount check — which is what actually
      // lets the walkthrough start the moment this step (the other being
      // uploading a profile photo) is done, per explicit requirement.
      <ForceChangePassword onDone={() => window.location.reload()} />
    )}
    {user && !user?.must_change_password && !isPublicPath && <AiConsentModal />}
    <Routes>
      {/* Public auth routes — guarded so an active session never sees the login form again */}
      <Route path="/login" element={<PublicOnlyRoute><Login /></PublicOnlyRoute>} />
      {/* Sign-up is closed: accounts are created only by an HR invitation. The invite link opens here. */}
      <Route path="/register" element={<Navigate to="/login" replace />} />
      <Route path="/onboarding-invite" element={<AcceptInvite />} />
      <Route path="/forgot-password" element={<PublicOnlyRoute><ForgotPassword /></PublicOnlyRoute>} />
      <Route path="/reset-password" element={<PublicOnlyRoute><ResetPassword /></PublicOnlyRoute>} />

      {/* All protected app routes */}
      <Route element={<ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
      <Route path="/" element={<RoleBasedRedirect />} />
      {Object.entries(Pages).map(([path, Page]) => (
        <Route
          key={path}
          path={`/${path}`}
          element={
            <LayoutWrapper currentPageName={path}>
              <Page />
            </LayoutWrapper>
          }
        />
      ))}
      <Route path="/AttendanceReports" element={
        <LayoutWrapper currentPageName="AttendanceReports">
          <AttendanceReports />
        </LayoutWrapper>
      } />
      <Route path="/ShiftManagement" element={
        <LayoutWrapper currentPageName="ShiftManagement">
          <ShiftManagement />
        </LayoutWrapper>
      } />
      <Route path="/NightShiftManagement" element={
        <LayoutWrapper currentPageName="NightShiftManagement">
          <NightShiftManagement />
        </LayoutWrapper>
      } />
      <Route path="/VisitorManagement" element={
        <LayoutWrapper currentPageName="VisitorManagement">
          <VisitorManagement />
        </LayoutWrapper>
      } />
      <Route path="/OffRoleAttendance" element={
        <LayoutWrapper currentPageName="OffRoleAttendance">
          <OffRoleAttendance />
        </LayoutWrapper>
      } />
      <Route path="/VisitorRecords" element={
        <LayoutWrapper currentPageName="VisitorRecords">
          <VisitorRecords />
        </LayoutWrapper>
      } />
      <Route path="/MyVisitors" element={
        <LayoutWrapper currentPageName="MyVisitors">
          <MyVisitors />
        </LayoutWrapper>
      } />
      <Route path="/DepartmentManagement" element={
        <LayoutWrapper currentPageName="DepartmentManagement">
          <DepartmentManagement />
        </LayoutWrapper>
      } />
      <Route path="/HolidayCalendar" element={
        <LayoutWrapper currentPageName="HolidayCalendar">
          <HolidayCalendar />
        </LayoutWrapper>
      } />
      <Route path="/AnnouncementManagement" element={
        <LayoutWrapper currentPageName="AnnouncementManagement">
          <AnnouncementManagement />
        </LayoutWrapper>
      } />
      <Route path="/OnboardingForm" element={<Suspense fallback={<PageLoader />}><OnboardingForm /></Suspense>} />
      <Route path="/OnboardingApproval" element={
        <LayoutWrapper currentPageName="OnboardingApproval">
          <OnboardingApproval />
        </LayoutWrapper>
      } />
      <Route path="/HelpdeskCategoryManagement" element={
        <LayoutWrapper currentPageName="HelpdeskCategoryManagement">
          <HelpdeskCategoryManagement />
        </LayoutWrapper>
      } />
      <Route path="/EmployeeDocuments" element={
        <LayoutWrapper currentPageName="EmployeeDocuments">
          <EmployeeDocuments />
        </LayoutWrapper>
      } />
      <Route path="/AttendanceRegularisation" element={
        <LayoutWrapper currentPageName="AttendanceRegularisation">
          <AttendanceRegularisation />
        </LayoutWrapper>
      } />
      <Route path="/RegularisationApproval" element={
        <LayoutWrapper currentPageName="RegularisationApproval">
          <RegularisationApproval />
        </LayoutWrapper>
      } />
      <Route path="/ConfirmationManagement" element={
        <LayoutWrapper currentPageName="ConfirmationManagement">
          <ConfirmationManagement />
        </LayoutWrapper>
      } />
      <Route path="/AttendanceExemption" element={
        <LayoutWrapper currentPageName="AttendanceExemption">
          <AttendanceExemption />
        </LayoutWrapper>
      } />
      <Route path="/MISIntelligence" element={
        <LayoutWrapper currentPageName="MISIntelligence">
          <MISIntelligence />
        </LayoutWrapper>
      } />
      <Route path="/MISDashboard" element={
        <LayoutWrapper currentPageName="MISDashboard">
          <MISDashboard />
        </LayoutWrapper>
      } />
      <Route path="/InsuranceManagement" element={
        <LayoutWrapper currentPageName="InsuranceManagement">
          <InsuranceManagement />
        </LayoutWrapper>
      } />
      <Route path="/MyInsurance" element={
        <LayoutWrapper currentPageName="MyInsurance">
          <MyInsurance />
        </LayoutWrapper>
      } />
      <Route path="/LOPConfiguration" element={
        <LayoutWrapper currentPageName="LOPConfiguration">
          <LOPConfiguration />
        </LayoutWrapper>
      } />

      <Route path="/MyExit" element={
        <LayoutWrapper currentPageName="MyExit">
          <MyExit />
        </LayoutWrapper>
      } />
      <Route path="/ExitManagement" element={
        <LayoutWrapper currentPageName="ExitManagement">
          <ExitManagement />
        </LayoutWrapper>
      } />
      <Route path="/LeftEmployees" element={
        <LayoutWrapper currentPageName="LeftEmployees">
          <LeftEmployees />
        </LayoutWrapper>
      } />
      <Route path="/LeftEmployeeProfile" element={
        <LayoutWrapper currentPageName="LeftEmployeeProfile">
          <LeftEmployeeProfile />
        </LayoutWrapper>
      } />
      <Route path="/TrainingManagement" element={
        <LayoutWrapper currentPageName="TrainingManagement">
          <TrainingManagement />
        </LayoutWrapper>
      } />
      <Route path="/TrainingDetail" element={
        <LayoutWrapper currentPageName="TrainingDetail">
          <TrainingDetail />
        </LayoutWrapper>
      } />
      <Route path="/TrainingCalendar" element={
        <LayoutWrapper currentPageName="TrainingCalendar">
          <TrainingCalendar />
        </LayoutWrapper>
      } />
      <Route path="/TrainingNeeds" element={
        <LayoutWrapper currentPageName="TrainingNeeds">
          <TrainingNeeds />
        </LayoutWrapper>
      } />
      <Route path="/MyTraining" element={
        <LayoutWrapper currentPageName="MyTraining">
          <MyTraining />
        </LayoutWrapper>
      } />
      <Route path="/MyLearning" element={
        <LayoutWrapper currentPageName="MyLearning">
          <MyLearning />
        </LayoutWrapper>
      } />
      <Route path="/PulseSurveyResults" element={
        <LayoutWrapper currentPageName="PulseSurveys">
          <PulseSurveyResults />
        </LayoutWrapper>
      } />
      <Route path="/LdWebsiteTour" element={
        <LayoutWrapper currentPageName="LdWebsiteTour">
          <LdWebsiteTour />
        </LayoutWrapper>
      } />
      <Route path="/LdInductionCourse" element={
        <LayoutWrapper currentPageName="LdInductionCourse">
          <LdInductionCourse />
        </LayoutWrapper>
      } />
      <Route path="/LdProductTraining" element={
        <LayoutWrapper currentPageName="LdProductTraining">
          <LdProductTraining />
        </LayoutWrapper>
      } />
      <Route path="/LdPolicyReader" element={
        <LayoutWrapper currentPageName="LdPolicyReader">
          <LdPolicyReader />
        </LayoutWrapper>
      } />
      <Route path="/LdDeptIntro" element={
        <LayoutWrapper currentPageName="LdDeptIntro">
          <LdDeptIntro />
        </LayoutWrapper>
      } />
      <Route path="/LdInductionDetail" element={
        <LayoutWrapper currentPageName="LdInductionDetail">
          <LdInductionDetail />
        </LayoutWrapper>
      } />
      <Route path="/LdAssessment" element={
        <LayoutWrapper currentPageName="LdAssessment">
          <LdAssessment />
        </LayoutWrapper>
      } />
      <Route path="/LdCertificate" element={
        <LayoutWrapper currentPageName="LdCertificate">
          <LdCertificate />
        </LayoutWrapper>
      } />
      <Route path="/LdControlCentre" element={
        <LayoutWrapper currentPageName="LdControlCentre">
          <LdControlCentre />
        </LayoutWrapper>
      } />
      <Route path="/LdTrainerWorkbench" element={
        <LayoutWrapper currentPageName="LdTrainerWorkbench">
          <LdTrainerWorkbench />
        </LayoutWrapper>
      } />
      <Route path="/LdTeamLearning" element={
        <LayoutWrapper currentPageName="LdTeamLearning">
          <LdTeamLearning />
        </LayoutWrapper>
      } />
      <Route path="/EmployeeEngagementPortal" element={
        <LayoutWrapper currentPageName="EmployeeEngagementPortal">
          <EmployeeEngagementPortal />
        </LayoutWrapper>
      } />
      <Route path="/GatePassRequest" element={
        <LayoutWrapper currentPageName="GatePassRequest">
          <GatePassRequest />
        </LayoutWrapper>
      } />
      <Route path="/GatePassApproval" element={
        <LayoutWrapper currentPageName="GatePassApproval">
          <GatePassApproval />
        </LayoutWrapper>
      } />
      <Route path="/GateAdminDashboard" element={
        <LayoutWrapper currentPageName="GateAdminDashboard">
          <GateAdminDashboard />
        </LayoutWrapper>
      } />
      <Route path="/GatePassManagement" element={
        <LayoutWrapper currentPageName="GatePassManagement">
          <GatePassManagement />
        </LayoutWrapper>
      } />
      <Route path="/GateAdminProfile" element={
        <LayoutWrapper currentPageName="GateAdminProfile">
          <GateAdminProfile />
        </LayoutWrapper>
      } />
      <Route path="/KRAManagement" element={
        <LayoutWrapper currentPageName="KRAManagement">
          <KRAManagement />
        </LayoutWrapper>
      } />
      <Route path="/Appraisal" element={
        <LayoutWrapper currentPageName="Appraisal">
          <Appraisal />
        </LayoutWrapper>
      } />
      <Route path="/PerformanceManagement" element={
        <LayoutWrapper currentPageName="PerformanceManagement">
          <PerformanceManagement />
        </LayoutWrapper>
      } />
      <Route path="/PIPManagement" element={
        <LayoutWrapper currentPageName="PIPManagement">
          <PIPManagement />
        </LayoutWrapper>
      } />
      <Route path="/PMSConfiguration" element={
        <LayoutWrapper currentPageName="PMSConfiguration">
          <PMSConfiguration />
        </LayoutWrapper>
      } />
      <Route path="/ComplianceDashboard" element={
        <LayoutWrapper currentPageName="ComplianceDashboard">
          <ComplianceDashboard />
        </LayoutWrapper>
      } />
      <Route path="/AskMax" element={
        <LayoutWrapper currentPageName="AskMax">
          <AskMax />
        </LayoutWrapper>
      } />
      <Route path="/ImportEmployees" element={
        <LayoutWrapper currentPageName="ImportEmployees">
          <ImportEmployees />
        </LayoutWrapper>
      } />
      <Route path="/IdCardGenerator" element={
        <LayoutWrapper currentPageName="IdCardGenerator">
          <IdCardGenerator />
        </LayoutWrapper>
      } />
      <Route path="/BusinessCardAdmin" element={
        <LayoutWrapper currentPageName="BusinessCardAdmin">
          <BusinessCardAdmin />
        </LayoutWrapper>
      } />
      <Route path="/CelebrationList" element={
        <LayoutWrapper currentPageName="CelebrationList">
          <CelebrationList />
        </LayoutWrapper>
      } />
      <Route path="/AttendanceLogDashboard" element={
        <LayoutWrapper currentPageName="AttendanceLogDashboard">
          <AttendanceLogDashboard />
        </LayoutWrapper>
      } />
      <Route path="/AccountReactivation" element={
        <LayoutWrapper currentPageName="AccountReactivation">
          <AccountReactivation />
        </LayoutWrapper>
      } />
      <Route path="/PolicyCenter" element={
        <LayoutWrapper currentPageName="PolicyCenter">
          <PolicyCenter />
        </LayoutWrapper>
      } />
      <Route path="/CompanyPolicies" element={
        <LayoutWrapper currentPageName="CompanyPolicies">
          <CompanyPolicies />
        </LayoutWrapper>
      } />
      <Route path="/AppSettings" element={
        <LayoutWrapper currentPageName="AppSettings">
          <AppSettings />
        </LayoutWrapper>
      } />
      <Route path="/AdminPanel" element={
        <LayoutWrapper currentPageName="AdminPanel">
          <AdminPanel />
        </LayoutWrapper>
      } />
      <Route path="/LeaveDashboard" element={
        <LayoutWrapper currentPageName="LeaveDashboard">
          <LeaveDashboard />
        </LayoutWrapper>
      } />
      <Route path="/LocationMaster" element={
        <LayoutWrapper currentPageName="LocationMaster">
          <LocationMaster />
        </LayoutWrapper>
      } />
      <Route path="/ItemDistribution" element={
        <LayoutWrapper currentPageName="ItemDistribution">
          <ItemDistribution />
        </LayoutWrapper>
      } />
      <Route path="/MyItems" element={
        <LayoutWrapper currentPageName="MyItems">
          <MyItems />
        </LayoutWrapper>
      } />
      <Route path="/JoiningArrangements" element={
        <LayoutWrapper currentPageName="JoiningArrangements">
          <JoiningArrangements />
        </LayoutWrapper>
      } />
      <Route path="/AssetTracking" element={
        <LayoutWrapper currentPageName="AssetTracking">
          <AssetTracking />
        </LayoutWrapper>
      } />
      <Route path="/CandidateIntake" element={
        <LayoutWrapper currentPageName="CandidateIntake">
          <CandidateIntake />
        </LayoutWrapper>
      } />
      <Route path="/ManpowerRequisitions" element={
        <LayoutWrapper currentPageName="ManpowerRequisitions">
          <ManpowerRequisitions />
        </LayoutWrapper>
      } />
      <Route path="/MyAssets" element={
        <LayoutWrapper currentPageName="MyAssets">
          <MyAssets />
        </LayoutWrapper>
      } />
      <Route path="/TeamCalendar" element={
        <LayoutWrapper currentPageName="TeamCalendar">
          <TeamCalendar />
        </LayoutWrapper>
      } />
      <Route path="/TaxDeclaration" element={
        <LayoutWrapper currentPageName="TaxDeclaration">
          <TaxDeclaration />
        </LayoutWrapper>
      } />
      {/* addresses used by notifications and e-mails that are not page names */}
      {[['/exit-management', '/ExitManagement'], ['/my-exit', '/MyExit'], ['/leave-management', '/LeaveManagement'], ['/Attendance', '/MarkAttendance'], ['/MyTeam', '/Employees']].map(([from, to]) => (
        <Route key={from} path={from} element={<Navigate to={to} replace />} />
      ))}
      </Route>{/* end ProtectedRoute */}
      <Route path="*" element={<PageNotFound />} />
    </Routes>
    </>
  );
};


function App() {
  // defaultTheme="light" (not "system") — a fresh install/first login must
  // always start in light mode regardless of the device's OS theme setting,
  // per explicit product decision. enableSystem stays on so the explicit
  // "System" option in AppSettings.jsx's theme picker keeps working for
  // anyone who deliberately chooses it afterward.
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
    <QueryClientProvider client={queryClientInstance}>
      <Router>
        <Routes>
          {/* Public routes - no login required. Shared Suspense boundary —
              these are lazy-loaded (see the imports above) since most users
              never visit any of them in a session. */}
          <Route path="/kiosk" element={<Suspense fallback={<PageLoader />}><KioskApp /></Suspense>} />
          <Route path="/PrivacyPolicy" element={<Suspense fallback={<PageLoader />}><PrivacyPolicy /></Suspense>} />
          <Route path="/TermsOfService" element={<Suspense fallback={<PageLoader />}><TermsOfService /></Suspense>} />
          <Route path="/DeleteAccountRequest" element={<Suspense fallback={<PageLoader />}><DeleteAccountRequest /></Suspense>} />
          <Route path="/Support" element={<Suspense fallback={<PageLoader />}><Support /></Suspense>} />
          <Route path="/PublicJobBoard" element={<Suspense fallback={<PageLoader />}><PublicJobBoard /></Suspense>} />
          <Route path="/ApplyForJob" element={<Suspense fallback={<PageLoader />}><ApplyForJob /></Suspense>} />
          <Route path="/PublicBusinessCard" element={<Suspense fallback={<PageLoader />}><PublicBusinessCard /></Suspense>} />
          <Route path="/careers" element={<Suspense fallback={<PageLoader />}><CareersPage /></Suspense>} />
          <Route path="/careers/:jobId" element={<Suspense fallback={<PageLoader />}><CareersPage /></Suspense>} />
          <Route path="/career" element={<Suspense fallback={<PageLoader />}><CareersPage /></Suspense>} />
          <Route path="/career/:jobId" element={<Suspense fallback={<PageLoader />}><CareersPage /></Suspense>} />
          <Route path="/offer-accept/:token" element={<Suspense fallback={<PageLoader />}><OfferAcceptPage /></Suspense>} />
          <Route path="/joining-form/:token" element={<Suspense fallback={<PageLoader />}><JoiningForm /></Suspense>} />
          <Route path="/candidate-documents/:token" element={<Suspense fallback={<PageLoader />}><CandidateDocumentPortal /></Suspense>} />
          <Route path="/application-status/:token" element={<Suspense fallback={<PageLoader />}><ApplicationStatusPage /></Suspense>} />
          <Route path="/payslip-view/:token" element={<Suspense fallback={<PageLoader />}><PayslipView /></Suspense>} />
          {/* All other routes go through auth */}
          <Route path="*" element={
            <AuthProvider>
              <AuthenticatedApp />
            </AuthProvider>
          } />
        </Routes>
      </Router>
      <Toaster />
      <NewYearTheme />
      <SonnerToaster richColors position="top-right" />
      <AiStatusBanner />
      <UpdateGate />   {/* Android app only: blocks while a mandatory update is pending, sign-in screen included */}
    </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App