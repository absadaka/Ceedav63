import { lazy, Suspense, useEffect } from "react";
import { Switch, Route, Router as WouterRouter, useLocation, useParams } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Loader2 } from "lucide-react";

import PublicLayout from "@/layouts/PublicLayout";
import TenantLayout from "@/layouts/TenantLayout";
import { getSession } from "@/hooks/useAuth";
import TechnicianWorkspace from "@/components/TechnicianWorkspace";
import { canAccess, type ModuleKey } from "@/lib/permissions";
import { recordPublicWebsiteVisit } from "@/lib/websiteVisitor";
import TrialExpiredDialog from "@/components/TrialExpiredNotice";
import JobLimitDialog from "@/components/JobLimitDialog";

/* ─── Lazy page imports ───────────────────────────────────────────────────────
   Every page is its own dynamic chunk. The browser only downloads what the
   current route needs — critical path goes from ~2 MB to ~80 KB.
─────────────────────────────────────────────────────────────────────────── */

// Public site
const LandingPage   = lazy(() => import("@/pages/public/LandingPage"));
const ContactPage   = lazy(() => import("@/pages/public/ContactPage"));
const PricingPage   = lazy(() => import("@/pages/public/PricingPage"));
const FeaturesPage  = lazy(() => import("@/pages/public/FeaturesPage"));
const SolutionsPage = lazy(() => import("@/pages/public/SolutionsPage"));
const DocsPage      = lazy(() => import("@/pages/public/DocsPage"));
const LegalPage     = lazy(() => import("@/pages/public/LegalPage"));
const AboutPage     = lazy(() => import("@/pages/public/AboutPage"));
const AuthPage      = lazy(() => import("@/pages/public/AuthPage"));
const RegisterPage  = lazy(() => import("@/pages/public/RegisterPage"));
const DemoPage      = lazy(() => import("@/pages/public/DemoPage"));
const BlogPage      = lazy(() => import("@/pages/public/BlogPage"));

// Tenant auth pages (/:tenant/*)
const TenantLoginPage    = lazy(() => import("@/pages/auth/TenantLoginPage"));
const ForgotPasswordPage = lazy(() => import("@/pages/auth/ForgotPasswordPage"));
const ResetPasswordPage  = lazy(() => import("@/pages/auth/ResetPasswordPage"));
const VerifyEmailPage    = lazy(() => import("@/pages/auth/VerifyEmailPage"));
const ReAuthPage         = lazy(() => import("@/pages/auth/ReAuthPage"));
const LogoutPage         = lazy(() => import("@/pages/auth/LogoutPage"));
const GoogleCallbackPage = lazy(() => import("@/pages/auth/GoogleCallbackPage"));

// Tenant app — core
const DashboardPage      = lazy(() => import("@/pages/tenant/DashboardPage"));
const ClientsPage        = lazy(() => import("@/pages/tenant/ClientsPage"));
const CustomerDetailPage = lazy(() => import("@/pages/tenant/CustomerDetailPage"));
const VehicleDetailPage  = lazy(() => import("@/pages/tenant/VehicleDetailPage"));

// Bookings
const BookingsPage      = lazy(() => import("@/pages/tenant/BookingsPage"));
const BookingDetailPage = lazy(() => import("@/pages/tenant/BookingDetailPage"));

// Quotations (contains @react-pdf/renderer — stays out of initial bundle)
const QuotationsPage      = lazy(() => import("@/pages/tenant/QuotationsPage"));
const QuotationDetailPage = lazy(() => import("@/pages/tenant/QuotationDetailPage"));

// Jobs
const InspectionsPage      = lazy(() => import("@/pages/tenant/InspectionsPage"));
const InspectionDetailPage = lazy(() => import("@/pages/tenant/InspectionDetailPage"));
const JobsPage             = lazy(() => import("@/pages/tenant/JobsPage"));
const JobDetailPage        = lazy(() => import("@/pages/tenant/JobDetailPage"));
const ExpressHistoryPage = lazy(() => import("@/pages/tenant/ExpressHistoryPage"));

// Invoices
const InvoicesPage      = lazy(() => import("@/pages/tenant/InvoicesPage"));
const InvoiceDetailPage = lazy(() => import("@/pages/tenant/InvoiceDetailPage"));

// Customer satisfaction
const CustomerSatisfactionPage = lazy(() => import("@/pages/tenant/CustomerSatisfactionPage"));

// Team
const TeamPage = lazy(() => import("@/pages/tenant/TeamPage"));

// Settings
const SettingsPage          = lazy(() => import("@/pages/tenant/SettingsPage"));
const SettingsBusinessPage  = lazy(() => import("@/pages/tenant/settings/BusinessPage"));
const SettingsHoursPage     = lazy(() => import("@/pages/tenant/settings/HoursPage"));
const SettingsServicesPage  = lazy(() => import("@/pages/tenant/settings/ServicesPage"));
const SettingsSalesPage     = lazy(() => import("@/pages/tenant/settings/SalesPage"));
const SettingsReportingPage = lazy(() => import("@/pages/tenant/settings/ReportingPage"));
const SettingsBillingPage   = lazy(() => import("@/pages/tenant/settings/BillingPage"));
const SettingsCommsPage     = lazy(() => import("@/pages/tenant/settings/CommsPage"));
const SettingsSupportPage   = lazy(() => import("@/pages/tenant/settings/SupportPage"));

// Account
const AccountSecurityPage = lazy(() => import("@/pages/tenant/account/SecurityPage"));
const AccountSessionsPage = lazy(() => import("@/pages/tenant/account/SessionsPage"));
const AccountDevicesPage  = lazy(() => import("@/pages/tenant/account/DevicesPage"));

// Admin
const AdminUsersPage = lazy(() => import("@/pages/tenant/admin/UsersPage"));

// 404
const NotFoundPage = lazy(() => import("@/pages/NotFoundPage"));

/* ─── Loading fallback ────────────────────────────────────────────────────── */

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
    </div>
  );
}

function LegacyExpressRedirect() {
  const { id } = useParams<{ id?: string }>();
  const [, navigate] = useLocation();
  useEffect(() => {
    navigate(`/express-jobs/history${id ? `/${encodeURIComponent(id)}` : ""}${window.location.search}`, { replace: true });
  }, [id, navigate]);
  return <PageLoader />;
}

/* ─── React Query client ─────────────────────────────────────────────────── */

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});
window.addEventListener("ceeda:auth-changed", () => queryClient.clear());

/* ─── Route zone detection ───────────────────────────────────────────────── */

const PUBLIC_PATHS = ["/", "/pricing", "/features", "/solutions", "/legal", "/about", "/docs", "/auth", "/register", "/demo", "/blog", "/contact"];

const LEGACY_APP_PREFIXES = [
  "dashboard", "customers", "clients", "vehicles", "bookings", "inspections", "quotations", "jobs",
  "quick-repairs", "express-jobs", "invoices", "customer-satisfaction", "team", "settings", "account", "logout",
];

const TENANT_AUTH_ACTIONS = [
  "login", "logout", "forgot-password", "reset-password", "verify-email", "accept-invite", "re-auth",
];

const TENANT_SLUG_PREFIXES = ["account", "admin", "customer-satisfaction"];

type RouteZone =
  | "public"
  | "full-screen-auth"
  | "legacy-tenant-app"
  | "tenant-auth"
  | "tenant-slug-app";

function detectZone(path: string): RouteZone {
  const segments = path.split("/").filter(Boolean);
  const first = segments[0] ?? "";
  const second = segments[1] ?? "";

  if (path === "/auth" || path.startsWith("/auth/") || path === "/register") {
    return "full-screen-auth";
  }

  if (PUBLIC_PATHS.some((p) => path === p || path.startsWith(p + "/"))) {
    return "public";
  }

  if (LEGACY_APP_PREFIXES.includes(first)) return "legacy-tenant-app";

  if (segments.length >= 2 && TENANT_AUTH_ACTIONS.includes(second)) {
    return "tenant-auth";
  }

  if (segments.length >= 2 && TENANT_SLUG_PREFIXES.includes(second)) {
    return "tenant-slug-app";
  }

  return "public";
}

/* ─── Tenant slug app router ─────────────────────────────────────────────── */

function TenantSlugApp() {
  const [location] = useLocation();
  const segments = location.split("/").filter(Boolean);
  const tenantSlug = segments[0] ?? "";
  const session = getSession();

  return (
    <TenantLayout tenantSlug={tenantSlug} tenantName={session?.tenantName} showAdmin>
      <Suspense fallback={<PageLoader />}>
        <Switch>
          <Route path="/:tenant/customer-satisfaction">{() => <ManagerOnly role={session?.role} tenantSlug={tenantSlug}><CustomerSatisfactionPage /></ManagerOnly>}</Route>
          <Route path="/:tenant/account/security" component={AccountSecurityPage} />
          <Route path="/:tenant/account/sessions" component={AccountSessionsPage} />
          <Route path="/:tenant/account/devices" component={AccountDevicesPage} />
          <Route component={NotFoundPage} />
        </Switch>
      </Suspense>
    </TenantLayout>
  );
}

/* ─── Main router ─────────────────────────────────────────────────────────── */

function AppRouter() {
  const [location] = useLocation();
  const zone = detectZone(location);
  useEffect(() => {
    if (zone === "public" || location === "/auth" || location === "/register") {
      void recordPublicWebsiteVisit();
    }
  }, [zone, location]);

  if (zone === "full-screen-auth") {
    return (
      <Suspense fallback={<PageLoader />}>
        <Switch>
          <Route path="/auth/google/callback" component={GoogleCallbackPage} />
          <Route path="/auth" component={AuthPage} />
          <Route path="/auth/:rest*" component={AuthPage} />
          <Route path="/register" component={RegisterPage} />
        </Switch>
      </Suspense>
    );
  }

  if (zone === "tenant-auth") {
    return (
      <Suspense fallback={<PageLoader />}>
        <Switch>
          <Route path="/:tenant/login" component={TenantLoginPage} />
          <Route path="/:tenant/logout" component={LogoutPage} />
          <Route path="/:tenant/forgot-password" component={ForgotPasswordPage} />
          <Route path="/:tenant/reset-password" component={ResetPasswordPage} />
          <Route path="/:tenant/accept-invite" component={ResetPasswordPage} />
          <Route path="/:tenant/verify-email" component={VerifyEmailPage} />
          <Route path="/:tenant/re-auth" component={ReAuthPage} />
        </Switch>
      </Suspense>
    );
  }

  if (zone === "tenant-slug-app") {
    return <TenantSlugApp />;
  }

  if (zone === "legacy-tenant-app") {
    const tenantSlug = new URLSearchParams(window.location.search).get("tenant") ?? undefined;
    const session = getSession();

    const first = location.split("/").filter(Boolean)[0] ?? "";
    const PATH_TO_MODULE: Record<string, ModuleKey> = {
      dashboard: "dashboard",
      customers: "customers",
      clients: "customers",
      vehicles: "customers",
      bookings: "bookings",
      quotations: "quotations",
      inspections: "jobs",
      jobs: "jobs",
      "quick-repairs": "jobs",
      "express-jobs": "jobs",
      invoices: "invoices",
      "customer-satisfaction": "customer_satisfaction",
      team: "team",
      settings: "settings",
    };
    const needed = PATH_TO_MODULE[first];
    if (needed && session && !canAccess(session.role, needed)) {
      return <RoleRedirect tenantSlug={tenantSlug} role={session.role} />;
    }
    if (session?.role === "technician" && needed === "jobs" &&
        first !== "quick-repairs" && !location.startsWith("/express-jobs/history")) {
      return <TenantLayout tenantSlug={tenantSlug} tenantName={session.tenantName} tenantLogoUrl={session.tenantLogoUrl}>
        <TechnicianWorkspace />
      </TenantLayout>;
    }

    return (
      <TenantLayout tenantSlug={tenantSlug} tenantName={session?.tenantName} tenantLogoUrl={session?.tenantLogoUrl}>
        <Suspense fallback={<PageLoader />}>
          <Switch>
            <Route path="/dashboard" component={DashboardPage} />
            {/* Customers */}
            <Route path="/customers/:id" component={CustomerDetailPage} />
            <Route path="/customers"     component={ClientsPage} />
            <Route path="/clients"       component={ClientsPage} />
            {/* Vehicles */}
            <Route path="/vehicles/:id"  component={VehicleDetailPage} />
            {/* Bookings */}
            <Route path="/bookings/:id" component={BookingDetailPage} />
            <Route path="/bookings"     component={BookingsPage} />
            {/* Quotations */}
            <Route path="/quotations/:id" component={QuotationDetailPage} />
            <Route path="/quotations"     component={QuotationsPage} />
            {/* Inspections */}
            <Route path="/inspections/:id" component={InspectionDetailPage} />
            <Route path="/inspections"     component={InspectionsPage} />
            {/* Jobs */}
            <Route path="/jobs/:id">{() => <JobDetailPage />}</Route>
            <Route path="/jobs">{() => <JobsPage />}</Route>
            <Route path="/express-jobs/history/:id" component={ExpressHistoryPage} />
            <Route path="/express-jobs/history" component={ExpressHistoryPage} />
            <Route path="/express-jobs/:id">{() => <JobDetailPage moduleType="express_job" backPath="/express-jobs" backLabel="Express" />}</Route>
            <Route path="/express-jobs">{() => <JobsPage jobType="express_job" />}</Route>
            {/* Quick repairs */}
            <Route path="/quick-repairs/:id" component={LegacyExpressRedirect} />
            <Route path="/quick-repairs" component={LegacyExpressRedirect} />
            {/* Invoices */}
            <Route path="/invoices/:id" component={InvoiceDetailPage} />
            <Route path="/invoices"     component={InvoicesPage} />
            {/* Customer satisfaction */}
            <Route path="/customer-satisfaction" component={CustomerSatisfactionPage} />
            {/* Team */}
            <Route path="/team" component={TeamPage} />
            {/* Settings */}
            <Route path="/settings"           component={SettingsPage} />
            <Route path="/settings/business"  component={SettingsBusinessPage} />
            <Route path="/settings/hours"     component={SettingsHoursPage} />
            <Route path="/settings/services"  component={SettingsServicesPage} />
            <Route path="/settings/team"      component={AdminUsersPage} />
            <Route path="/settings/sales"     component={SettingsSalesPage} />
            <Route path="/settings/reporting" component={SettingsReportingPage} />
            <Route path="/settings/billing"   component={SettingsBillingPage} />
            <Route path="/settings/comms"     component={SettingsCommsPage} />
            <Route path="/settings/support"   component={SettingsSupportPage} />
            {/* Logout */}
            <Route path="/logout" component={LogoutPage} />
            {/* Account sub-pages */}
            <Route path="/account/security" component={AccountSecurityPage} />
            <Route path="/account/sessions" component={AccountSessionsPage} />
            <Route path="/account/devices"  component={AccountDevicesPage} />
            <Route component={NotFoundPage} />
          </Switch>
        </Suspense>
      </TenantLayout>
    );
  }

  return (
    <PublicLayout>
      <Suspense fallback={<PageLoader />}>
        <Switch>
          <Route path="/" component={LandingPage} />
          <Route path="/pricing"   component={PricingPage} />
          <Route path="/features"  component={FeaturesPage} />
          <Route path="/solutions" component={SolutionsPage} />
          <Route path="/docs"      component={DocsPage} />
          <Route path="/contact"   component={ContactPage} />
          <Route path="/legal"     component={LegalPage} />
          <Route path="/about"     component={AboutPage} />
          <Route path="/blog"      component={BlogPage} />
          <Route path="/blog/:rest*" component={BlogPage} />
          <Route path="/demo"      component={DemoPage} />
          <Route component={NotFoundPage} />
        </Switch>
      </Suspense>
    </PublicLayout>
  );
}

/** Redirect a user to their role's default landing page. */
function RoleRedirect({ tenantSlug, role }: { tenantSlug?: string; role?: string }) {
  const [, setLocation] = useLocation();
  useEffect(() => {
    const q = tenantSlug ? `?tenant=${tenantSlug}` : "";
    const target = role === "technician" ? `/jobs${q}` : `/dashboard${q}`;
    setLocation(target, { replace: true });
  }, [tenantSlug, role, setLocation]);
  return null;
}

/** Owner/admin gate for tenant-slug routes; others go to their role landing. */
function ManagerOnly({ role, tenantSlug, children }: { role?: SessionRole; tenantSlug?: string; children: React.ReactNode }) {
  if (!canAccess(role, "customer_satisfaction")) return <RoleRedirect tenantSlug={tenantSlug} role={role} />;
  return <>{children}</>;
}
type SessionRole = NonNullable<ReturnType<typeof getSession>>["role"];

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <AppRouter />
          <JobLimitDialog />
          <TrialExpiredDialog />
        </WouterRouter>
        <Toaster position="bottom-right" richColors />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
