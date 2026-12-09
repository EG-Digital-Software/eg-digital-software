import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useParams, useLocation } from 'react-router-dom';
import { useSessionInit } from '@/hooks/useSession';
import { ProtectedRoute } from '@/routes/ProtectedRoute';
import { RequireTab, AdminHome } from '@/routes/RequireTab';
import { AdminLayout } from '@/layouts/AdminLayout';
import { ClientLayout } from '@/layouts/ClientLayout';
import { ClientPreviewGate } from '@/components/layout/ClientPreviewGate';
import { ClientSuspendedGate } from '@/components/layout/ClientSuspendedGate';
import { EmployeeLayout } from '@/layouts/EmployeeLayout';
import { TooltipProvider } from '@/components/ui/misc';
import { LoadingBlock } from '@/components/shared/states';

const PortalPage = lazy(() => import('@/pages/auth/PortalPage'));
const LoginPage = lazy(() => import('@/pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('@/pages/auth/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('@/pages/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('@/pages/auth/ResetPasswordPage'));
const DashboardPage = lazy(() => import('@/pages/dashboard/DashboardPage'));
const CustomersPage = lazy(() => import('@/pages/customers/CustomersPage'));
const CustomerFormPage = lazy(() => import('@/pages/customers/CustomerFormPage'));
const CustomerDetailPage = lazy(() => import('@/pages/customers/CustomerDetailPage'));
const AdminTasksPage = lazy(() => import('@/pages/admin/AdminTasksPage'));
const TeamDashboardPage = lazy(() => import('@/pages/admin/TeamDashboardPage'));
const ReportPage = lazy(() => import('@/pages/admin/ReportPage'));
const PreviewPage = lazy(() => import('@/pages/admin/PreviewPage'));
const LauncherPage = lazy(() => import('@/pages/admin/LauncherPage'));
const ProductsPage = lazy(() => import('@/pages/products/ProductsPage'));
const BulkUploadPage = lazy(() => import('@/pages/products/BulkUploadPage'));
const BillingPage = lazy(() => import('@/pages/billing/BillingPage'));
const CreateInvoicePage = lazy(() => import('@/pages/billing/CreateInvoicePage'));
const EditInvoicePage = lazy(() => import('@/pages/billing/EditInvoicePage'));
const InvoiceDetailPage = lazy(() => import('@/pages/billing/InvoiceDetailPage'));
const ProfilePage = lazy(() => import('@/pages/profile/ProfilePage'));
const SettingsPage = lazy(() => import('@/pages/misc/SettingsPage'));
const ApprovalsPage = lazy(() => import('@/pages/admin/ApprovalsPage'));
const PaymentsPage = lazy(() => import('@/pages/admin/PaymentsPage'));
const CompanyReportPage = lazy(() => import('@/pages/admin/CompanyReportPage'));
const PayPage = lazy(() => import('@/pages/pay/PayPage'));
const InvoicePdfPage = lazy(() => import('@/pages/pay/InvoicePdfPage'));
const ClientDashboard = lazy(() => import('@/pages/client/ClientDashboard'));
const ClientInvoicesPage = lazy(() => import('@/pages/client/ClientInvoicesPage'));
const ClientInvoiceDetail = lazy(() => import('@/pages/client/ClientInvoiceDetail'));
const ClientLicencesPage = lazy(() => import('@/pages/client/ClientLicencesPage'));
const ClientDetailsPage = lazy(() => import('@/pages/client/ClientDetailsPage'));
const AdminVaultPage = lazy(() => import('@/pages/vault/VaultPages').then((m) => ({ default: m.AdminVaultPage })));
const HrHomePage = lazy(() => import('@/pages/employee/hr/HomePage'));
const HrAttendancePage = lazy(() => import('@/pages/employee/hr/AttendancePage'));
const HrPerformancePage = lazy(() => import('@/pages/employee/hr/PerformancePage'));
const HrPayslipsPage = lazy(() => import('@/pages/employee/hr/PayslipsPage'));
const HrOnboardingPage = lazy(() => import('@/pages/employee/hr/OnboardingPage'));
const HrLettersPage = lazy(() => import('@/pages/employee/hr/LettersPage'));
const HrPoliciesPage = lazy(() => import('@/pages/employee/hr/PoliciesPage'));
const TeamVaultPage = lazy(() => import('@/pages/vault/VaultPages').then((m) => ({ default: m.TeamVaultPage })));
const AdminUploadsPage = lazy(() => import('@/pages/uploads/ClientUploadsPage').then((m) => ({ default: m.AdminUploadsPage })));
const TeamUploadsPage = lazy(() => import('@/pages/uploads/ClientUploadsPage').then((m) => ({ default: m.TeamUploadsPage })));
const ClientFeedbackPage = lazy(() => import('@/pages/feedback/ClientFeedbackPage'));
const ShareTestimonialPage = lazy(() => import('@/pages/feedback/ShareTestimonialPage'));
const AdminFeedbackPage = lazy(() => import('@/pages/feedback/AdminFeedbackPage'));
const ClientVaultPage = lazy(() => import('@/pages/vault/VaultPages').then((m) => ({ default: m.ClientVaultPage })));
const ClientAgreementPage = lazy(() => import('@/pages/client/ClientAgreementPage'));
const ClientTasksPage = lazy(() => import('@/pages/client/ClientTasksPage'));
const AccountPage = lazy(() => import('@/pages/account/AccountPage'));
const EmployeeTasksPage = lazy(() => import('@/pages/employee/EmployeeTasksPage'));

function Fallback() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <LoadingBlock />
    </div>
  );
}

export default function App() {
  useSessionInit();

  return (
    <TooltipProvider>
      <BrowserRouter>
        <Suspense fallback={<Fallback />}>
          <Routes>
            {/* Public — each portal owns its own auth URLs (/client/login, …) */}
            <Route path="/" element={<PortalPage />} />
            <Route path="/:portal/login" element={<LoginPage />} />
            <Route path="/:portal/register" element={<RegisterPage />} />
            <Route path="/:portal/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/:portal/reset-password" element={<ResetPasswordPage />} />
            <Route path="/pay/:id" element={<PayPage />} />
            <Route path="/invoice/:id/pdf" element={<InvoicePdfPage />} />
            {/* Public legal pages (linked from the Meta and TikTok developer apps) */}
            <Route path="/privacy" element={<PrivacyLazy />} />
            <Route path="/terms" element={<TermsLazy />} />
            <Route path="/data-deletion" element={<DataDeletionLazy />} />

            {/* Back-compat redirects from the old flat auth URLs (query preserved) */}
            <Route path="/login" element={<LegacyAuthRedirect kind="login" />} />
            <Route path="/login/:role" element={<LegacyAuthRedirect kind="login" />} />
            <Route path="/register/:role" element={<LegacyAuthRedirect kind="register" />} />
            <Route path="/forgot-password" element={<LegacyAuthRedirect kind="forgot-password" />} />
            <Route path="/forgot-password/:role" element={<LegacyAuthRedirect kind="forgot-password" />} />
            <Route path="/reset-password" element={<LegacyAuthRedirect kind="reset-password" />} />
            <Route path="/reset-password/:role" element={<LegacyAuthRedirect kind="reset-password" />} />

            {/* Protected client portal */}
            <Route element={<ProtectedRoute roles={['CLIENT']} />}>
              <Route path="/client" element={<ClientLayout />}>
                <Route index element={<Navigate to="/client/dashboard" replace />} />
                <Route path="dashboard" element={<ClientDashboard />} />
                {/* Suspended for an overdue payment: Invoices stay open so the client can pay. */}
                <Route element={<ClientSuspendedGate invoices />}>
                  <Route path="invoices" element={<ClientInvoicesPage />} />
                  <Route path="invoices/:id" element={<ClientInvoiceDetail />} />
                </Route>
                {/* Suspended account: everything but the Overview is locked. */}
                <Route element={<ClientSuspendedGate />}>
                  <Route path="tasks" element={<ClientTasksPage />} />
                  <Route path="licences" element={<ClientLicencesPage />} />
                  <Route path="details" element={<ClientDetailsPage />} />
                  <Route path="agreement" element={<ClientAgreementPage />} />
                  <Route element={<ClientPreviewGate />}>
                    <Route path="vault" element={<ClientVaultPage />} />
                    <Route path="feedback" element={<ClientFeedbackPage />} />
                    <Route path="feedback/testimonial" element={<ShareTestimonialPage />} />
                  </Route>
                </Route>
                <Route path="account" element={<AccountPage />} />
              </Route>
            </Route>

            {/* Protected employee portal */}
            <Route element={<ProtectedRoute roles={['EMPLOYEE']} />}>
              <Route path="/employee" element={<EmployeeLayout />}>
                <Route index element={<Navigate to="/employee/home" replace />} />
                <Route path="home" element={<HrHomePage />} />
                <Route path="tasks" element={<EmployeeTasksPage />} />
                <Route path="attendance" element={<HrAttendancePage />} />
                <Route path="performance" element={<HrPerformancePage />} />
                <Route path="payslips" element={<HrPayslipsPage />} />
                <Route path="onboarding" element={<HrOnboardingPage />} />
                <Route path="letters" element={<HrLettersPage />} />
                <Route path="policies" element={<HrPoliciesPage />} />
                {/* Assigned Customers tab removed — old links land on Tasks. */}
                <Route path="customers" element={<Navigate to="/employee/tasks" replace />} />
                <Route path="vault" element={<TeamVaultPage />} />
                <Route path="downloads" element={<TeamUploadsPage />} />
                {/* Team tab was "Upload" — old links land on Download. */}
                <Route path="uploads" element={<Navigate to="/employee/downloads" replace />} />
                <Route path="account" element={<AccountPage />} />
              </Route>
            </Route>

            {/* Admin launcher (Super Admin only): search a client, Live or Demo */}
            <Route element={<ProtectedRoute roles={['SUPER_ADMIN']} />}>
              <Route path="/admin/start" element={<LauncherPage />} />
            </Route>

            {/* Protected admin — team members reach the sections their roles grant */}
            <Route element={<ProtectedRoute roles={['SUPER_ADMIN', 'EMPLOYEE']} />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminHome />} />
                <Route element={<RequireTab tab="dashboard" />}>
                  <Route path="dashboard" element={<DashboardPage />} />
                </Route>
                <Route element={<RequireTab tab="reports" />}>
                  <Route path="reports" element={<ReportPage />} />
                </Route>
                <Route element={<RequireTab tab="preview" />}>
                  <Route path="preview" element={<PreviewPage />} />
                </Route>
                <Route element={<RequireTab tab="customers" />}>
                  <Route path="customers" element={<CustomersPage />} />
                  <Route path="customers/:clientId" element={<CustomerDetailPage />} />
                </Route>
                <Route element={<RequireTab tab="customers.overview" edit />}>
                  <Route path="customers/new" element={<CustomerFormPage />} />
                  <Route path="customers/:clientId/edit" element={<CustomerFormPage />} />
                </Route>
                <Route element={<RequireTab tab="tasks" />}>
                  <Route path="tasks" element={<AdminTasksPage />} />
                </Route>
                <Route element={<RequireTab tab="products" />}>
                  <Route path="products" element={<ProductsPage />} />
                </Route>
                <Route element={<RequireTab tab="products" edit />}>
                  <Route path="products/bulk-upload" element={<BulkUploadPage />} />
                </Route>
                <Route element={<RequireTab tab="billing" />}>
                  <Route path="billing" element={<BillingPage />} />
                  <Route path="billing/:id" element={<InvoiceDetailPage />} />
                </Route>
                <Route element={<RequireTab tab="billing" edit />}>
                  <Route path="billing/new" element={<CreateInvoicePage />} />
                  <Route path="billing/:id/edit" element={<EditInvoicePage />} />
                </Route>
                <Route element={<RequireTab tab="payments" />}>
                  <Route path="payments" element={<PaymentsPage />} />
                </Route>
                {/* Admin-only */}
                <Route element={<RequireTab />}>
                  <Route path="team" element={<TeamDashboardPage />} />
                  <Route path="approvals" element={<ApprovalsPage />} />
                  <Route path="vault" element={<AdminVaultPage />} />
                  <Route path="uploads" element={<AdminUploadsPage />} />
                  <Route path="feedback" element={<AdminFeedbackPage />} />
                  <Route path="marketing" element={<CompanyReportPage view="mkt" />} />
                  <Route path="cloud" element={<CompanyReportPage view="azure" />} />
                  <Route path="profile" element={<ProfilePage />} />
                  <Route path="settings" element={<SettingsPage />} />
                </Route>
              </Route>
            </Route>

            <Route path="/forbidden" element={<ForbiddenLazy />} />
            <Route path="*" element={<NotFoundLazy />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </TooltipProvider>
  );
}

/** Redirect the old flat auth URLs (/login/client, …) to the portal-prefixed ones. */
function LegacyAuthRedirect({
  kind,
}: {
  kind: 'login' | 'register' | 'forgot-password' | 'reset-password';
}) {
  const { role } = useParams();
  const location = useLocation();
  const portal = role === 'super-admin' ? 'admin' : (role ?? 'admin');
  return <Navigate to={`/${portal}/${kind}${location.search}`} replace />;
}

const PrivacyLazy = lazy(() => import('@/pages/misc/LegalPages').then((m) => ({ default: m.PrivacyPage })));
const TermsLazy = lazy(() => import('@/pages/misc/LegalPages').then((m) => ({ default: m.TermsPage })));
const DataDeletionLazy = lazy(() => import('@/pages/misc/LegalPages').then((m) => ({ default: m.DataDeletionPage })));
const ForbiddenLazy = lazy(() =>
  import('@/pages/misc/ErrorPages').then((m) => ({ default: m.ForbiddenPage }))
);
const NotFoundLazy = lazy(() =>
  import('@/pages/misc/ErrorPages').then((m) => ({ default: m.NotFoundPage }))
);
