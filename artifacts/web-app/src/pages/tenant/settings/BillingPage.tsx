import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { CreditCard, Check, ArrowRight, Receipt, CalendarClock, Loader2, Gauge, Clock, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

import { getTenantSlug } from "@/lib/tenant";
import { useAuth } from "@/hooks/useAuth";
import { fetchWithAuth } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import type { BillingUsage } from "@/components/JobLimitDialog";
import { billingStatus, BillingRequestError, billingAccessError, retryBillingRequest } from "@/lib/billingStatus";
import type { StartProfessionalUpgrade200 } from "@workspace/api-client-react";

const TENANT = getTenantSlug();
const PENDING_KEY = `ceeda_upgrade_pending:${TENANT}`;
const PENDING_PLAN_KEY = `${PENDING_KEY}:plan`;
const API = import.meta.env.BASE_URL.replace(/\/$/, "");

type PlanData = {
  plan_key: string;
  name: string;
  monthly_price: number | null;
  annual_price: number | null;
  description: string;
  features: string[];
  badge: string | null;
  stripe_currency: string;
  has_monthly_price: boolean;
  has_annual_price: boolean;
  monthly_job_limit: number | null;
};

function fmtDate(d?: string | null, timezone?: string) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-AE", { day: "numeric", month: "long", year: "numeric", timeZone: timezone });
}

export default function BillingPage() {
  const { user } = useAuth();
  if (user && user.role !== "owner") {
    return (
      <div className="max-w-xl py-16 text-center">
        <h2 className="text-lg font-semibold text-foreground mb-2">Owner access required</h2>
        <p className="text-sm text-muted-foreground">
          Only the workspace owner can view or manage the Ceeda plan and billing.
        </p>
      </div>
    );
  }
  return <BillingPageInner />;
}

function BillingPageInner() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [interval, setInterval] = useState<"monthly" | "annual">("monthly");
  const [pendingPlan, setPendingPlan] = useState(() => sessionStorage.getItem(PENDING_PLAN_KEY));
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);
  // Plan chosen from the expired-trial popup (?plan=key). Highlighted and confirmable here.
  const [selectedPlan, setSelectedPlan] = useState(() => new URLSearchParams(window.location.search).get("plan"));

  // Pending checkout return: never trust the redirect, wait for server-confirmed plan.
  const [pending, setPending] = useState<boolean>(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("checkout") === "cancelled") {
      sessionStorage.removeItem(PENDING_KEY);
      sessionStorage.removeItem(PENDING_PLAN_KEY);
      return false;
    }
    return q.has("session_id") || q.get("checkout") === "success" || q.get("upgrade") === "pending"
      || sessionStorage.getItem(PENDING_KEY) === "1";
  });

  const { data, isLoading, isError, error: statusError, refetch: refreshStatus } = useQuery({
    queryKey: ["billing-status", TENANT],
    queryFn: async () => {
      const response = await fetchWithAuth(`${API}/api/settings?tenant=${TENANT}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.tenant) throw new BillingRequestError(response.status, payload.error ?? "Unable to load your billing status.");
      return payload;
    },
    staleTime: 0,
    retry: retryBillingRequest,
    refetchInterval: query => billingAccessError(query.state.error) ? false : pending ? 2_000 : 15_000,
    refetchOnWindowFocus: query => !billingAccessError(query.state.error),
  });

  const usageQuery = useQuery<BillingUsage>({
    queryKey: ["billing-usage", TENANT],
    queryFn: async () => {
      const response = await fetchWithAuth(`${API}/api/billing/usage?tenant=${TENANT}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new BillingRequestError(response.status, payload.error ?? `Unable to load usage (HTTP ${response.status}).`);
      return payload as BillingUsage;
    },
    retry: retryBillingRequest,
    enabled: !billingAccessError(statusError),
    refetchInterval: query => billingAccessError(query.state.error) ? false : pending ? 5_000 : 30_000,
    refetchOnWindowFocus: query => !billingAccessError(query.state.error),
  });
  const usage = usageQuery.data;

  const { data: plansData, isLoading: plansLoading } = useQuery<{ plans: PlanData[] }>({
    queryKey: ["public-plans"],
    queryFn: () => fetch(`${API}/api/plans`).then((r) => r.json()),
    staleTime: 300_000,
  });
  // The catalog marks unlimited plans with a null monthly job limit.
  const upgradePlanKey = (plansData?.plans ?? []).find(p => p.monthly_job_limit === null && (p.has_monthly_price || p.has_annual_price))?.plan_key;
  useEffect(() => {
    if (pending && !isError && !!data?.tenant?.plan && (!pendingPlan || data.tenant.plan === pendingPlan) && data.tenant.stripe_subscription_status === "active") {
      sessionStorage.removeItem(PENDING_KEY);
      sessionStorage.removeItem(PENDING_PLAN_KEY);
      setPending(false);
      // Remove the untrusted redirect flag so a reload does not restart polling.
      const url = new URL(window.location.href);
      for (const key of ["checkout", "session_id", "upgrade"]) url.searchParams.delete(key);
      window.history.replaceState(null, "", url);
      queryClient.invalidateQueries({ queryKey: ["billing-invoices", TENANT] });
      queryClient.invalidateQueries({ queryKey: ["billing-usage", TENANT] });
      queryClient.invalidateQueries({ queryKey: ["settings", TENANT] });
      queryClient.invalidateQueries({ queryKey: ["billing-access"] });
    }
  }, [pending, pendingPlan, isError, data?.tenant?.plan, data?.tenant?.stripe_subscription_status, queryClient]);

  const upgradeMutation = useMutation({
    onMutate: () => setUpgradeNotice(null),
    mutationFn: async () => {
      if (!upgradePlanKey) throw new Error("No unlimited plan is available for upgrade yet.");
      const response = await fetchWithAuth(`${API}/api/billing/upgrade?tenant=${TENANT}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_key: upgradePlanKey, interval }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error ?? `Upgrade failed (HTTP ${response.status}).`);
      if (!payload.url && !payload.unchanged) throw new Error("The server did not return a payment confirmation link.");
      return payload as StartProfessionalUpgrade200;
    },
    onSuccess: ({ url, unchanged, message }) => {
      if (unchanged) {
        sessionStorage.removeItem(PENDING_KEY);
        sessionStorage.removeItem(PENDING_PLAN_KEY);
        setPending(false);
        setPendingPlan(null);
        const address = new URL(window.location.href);
        for (const key of ["checkout", "session_id", "upgrade"]) address.searchParams.delete(key);
        window.history.replaceState(null, "", address);
        setUpgradeNotice(message ?? "Your billing status has been refreshed.");
        queryClient.invalidateQueries({ queryKey: ["billing-access"] });
        for (const key of ["billing-status", "settings", "billing-usage", "billing-invoices"]) {
          queryClient.invalidateQueries({ queryKey: [key, TENANT] });
        }
        return;
      }
      if (!url) return;
      sessionStorage.setItem(PENDING_KEY, "1");
      if (upgradePlanKey) sessionStorage.setItem(PENDING_PLAN_KEY, upgradePlanKey);
      window.location.assign(url);
    },
  });


  const plan     = data?.tenant?.plan;
  const billing = billingStatus(data?.tenant ?? {});
  const status = billing.status;
  const trialEnd = billing.trialEnd;
  const plans    = plansData?.plans ?? [];
  const customerId = data?.tenant?.stripe_customer_id;

  const billingMutation = useMutation({
    mutationFn: async ({ action, planKey, paymentMethod }: { action: "checkout" | "portal"; planKey?: string; paymentMethod?: boolean }) => {
      const response = await fetchWithAuth(`${API}/api/billing/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenant: TENANT,
          ...(paymentMethod ? { action: "payment_method_update" } : {}),
          ...(planKey ? { plan_key: planKey, interval } : {}),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error ?? "Billing request failed.");
      return payload as { url?: string };
    },
    onSuccess: (payload, { action, planKey }) => {
      if (payload.url) {
        if (action === "checkout") {
          sessionStorage.setItem(PENDING_KEY, "1");
          if (planKey) { sessionStorage.setItem(PENDING_PLAN_KEY, planKey); setPendingPlan(planKey); }
        }
        window.location.assign(payload.url);
      }
      else queryClient.invalidateQueries({ queryKey: ["billing-status", TENANT] });
    },
    onError: (error: Error) => {
      toast({
        title: "Billing unavailable",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const { data: invoicesData } = useQuery<{ invoices: Array<{
    id: string;
    number: string | null;
    status: string | null;
    amount_due: number;
    currency: string;
    hosted_invoice_url: string | null;
    invoice_pdf: string | null;
    created_at: number;
  }> }>({
    queryKey: ["billing-invoices", TENANT],
    queryFn: async () => {
      const response = await fetchWithAuth(`${API}/api/billing/invoices?tenant=${TENANT}`);
      if (!response.ok) throw new Error("Unable to load invoices.");
      return response.json();
    },
    enabled: Boolean(customerId),
    staleTime: 60_000,
  });

  const selectedPlanData = plans.find(p => p.plan_key === selectedPlan && (p.has_monthly_price || p.has_annual_price));
  const clearSelectedPlan = () => {
    setSelectedPlan(null);
    const url = new URL(window.location.href); url.searchParams.delete("plan");
    window.history.replaceState(null, "", url);
  };
  const payFor = (planKey: string) => planKey === upgradePlanKey
    ? upgradeMutation.mutate()
    : billingMutation.mutate({ action: "checkout", planKey });
  const selectedDisabled = !selectedPlanData || billingMutation.isPending || upgradeMutation.isPending || pending || !plan || isError
    || (interval === "annual" ? !selectedPlanData.has_annual_price : !selectedPlanData.has_monthly_price)
    || (selectedPlanData.plan_key === plan && Boolean(data?.tenant?.stripe_subscription_id));

  const formatAmount = (amount: number, currency: string) =>
    new Intl.NumberFormat("en-AE", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100);

  return (
      <div className="space-y-6 max-w-3xl">
        <div>
          <h1 className="page-title">Billing & plan</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Manage your subscription, payment methods and billing history.
          </p>
        </div>
        {billingMutation.isError && (
          <div role="alert" data-testid="error-billing-action" className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
            {billingMutation.error.message}
          </div>
        )}

        {isLoading ? (
          <div className="border border-border rounded-lg p-5 space-y-3">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-8 w-28" />
          </div>
        ) : isError && !data?.tenant ? (
          <p role="alert" className="text-sm text-destructive" data-testid="error-billing-status">
            {billingAccessError(statusError) ? "Your billing session needs attention. Sign in again to load your current plan." : "Unable to load your billing status. Please try again."}
            {billingAccessError(statusError)
              ? <a className="ml-2 underline" href={`/${encodeURIComponent(TENANT)}/login`}>Sign in again</a>
              : <Button variant="link" size="sm" onClick={() => refreshStatus()}>Retry</Button>}
          </p>
        ) : (
          <div className="bg-background border border-border rounded-lg p-5 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold text-foreground capitalize" data-testid="text-current-plan">{plans.find(p => p.plan_key === plan)?.name ?? plan} plan</p>
                <Badge
                  data-testid="text-billing-status"
                  variant="outline"
                  className={cn(
                    "text-[10px] font-medium capitalize",
                    status === "active"   && "text-emerald-600 border-emerald-200 bg-emerald-50",
                    status === "trial"    && "text-blue-600 border-blue-200 bg-blue-50",
                    status === "past_due" && "text-amber-600 border-amber-200 bg-amber-50",
                    status === "suspended"&& "text-destructive border-destructive/20 bg-destructive/5",
                  )}
                >
                  {billing.label}
                </Badge>
              </div>
              {status === "trial" && trialEnd && (
                <p className="text-xs text-muted-foreground flex items-center gap-1">
                  <CalendarClock className="w-3.5 h-3.5" />
                  Trial ends {fmtDate(trialEnd, data?.tenant?.timezone)}
                </p>
              )}
              {billing.periodEnd && (
                <p className="text-xs text-muted-foreground" data-testid="text-billing-renewal">
                  {billing.periodLabel} {fmtDate(billing.periodEnd, data?.tenant?.timezone)}
                </p>
              )}
              {status === "past_due" && (
                <p className="text-xs text-amber-600">Payment overdue — please update your payment method.</p>
              )}
            </div>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 shrink-0"
              disabled={billingMutation.isPending}
              onClick={() => billingMutation.mutate({ action: "portal" })}
              data-testid="button-manage-billing"
            >
              <CreditCard className="w-3.5 h-3.5" />Manage billing
            </Button>
          </div>
        )}
        {isError && data?.tenant && <div role="alert" data-testid="warning-billing-refresh" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Showing your last confirmed billing status. {billingAccessError(statusError)
            ? <a className="underline" href={`/${encodeURIComponent(TENANT)}/login`}>Sign in again to refresh it.</a>
            : <Button variant="link" size="sm" onClick={() => refreshStatus()}>Retry update</Button>}
        </div>}

        {pending && !billingAccessError(statusError) && (
          <div className="border border-amber-200 bg-amber-50 rounded-lg p-4 flex items-start gap-3" role="status" data-testid="status-upgrade-pending">
            <Clock className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-amber-800">Waiting for payment confirmation</p>
              <p className="text-xs text-amber-700 mt-0.5">
                Your plan changes once Stripe confirms the payment with our server. This page checks automatically every few seconds.
              </p>
            </div>
            <Button size="sm" variant="ghost" className="shrink-0 text-amber-800" data-testid="button-dismiss-pending"
              onClick={() => { sessionStorage.removeItem(PENDING_KEY); sessionStorage.removeItem(PENDING_PLAN_KEY); setPendingPlan(null); setPending(false); }}>
              Dismiss
            </Button>
          </div>
        )}

        {upgradeMutation.isError && (
          <p className="text-xs text-destructive flex items-center gap-1.5" role="alert" data-testid="error-upgrade">
            <AlertCircle className="w-3.5 h-3.5" />{(upgradeMutation.error as Error).message}
          </p>
        )}
        {upgradeNotice && (
          <p role="status" data-testid="notice-upgrade" className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
            {upgradeNotice}
          </p>
        )}

        <div className="bg-background border border-border rounded-lg p-5 space-y-4" data-testid="card-job-usage">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold text-foreground">Jobs this month</h2>
          </div>
          {usageQuery.isLoading ? (
            <div className="space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-2 w-full" /></div>
          ) : usageQuery.isError ? (
            <div className="flex items-center justify-between gap-3" data-testid="error-job-usage">
              <p className="text-xs text-destructive flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5" />Usage unavailable. You can still manage billing below.
              </p>
              <Button size="sm" variant="outline" onClick={() => usageQuery.refetch()} data-testid="button-retry-usage">Retry</Button>
            </div>
          ) : usage ? (
            usage.limit === null ? (
              <p className="text-sm text-muted-foreground" data-testid="text-usage-unlimited">
                <span className="font-semibold text-foreground">{usage.used}</span> jobs created. Your plan has no monthly job limit.
              </p>
            ) : (
              <>
                <div className="flex items-baseline justify-between">
                  <p className="text-sm text-foreground" data-testid="text-usage-count">
                    <span className="text-xl font-bold tabular-nums">{usage.used}</span>
                    <span className="text-muted-foreground"> / {usage.limit} jobs</span>
                  </p>
                  <p className="text-xs text-muted-foreground" data-testid="text-usage-remaining">
                    {usage.remaining ?? Math.max(0, usage.limit - usage.used)} remaining
                  </p>
                </div>
                <div
                  className="h-2 rounded-full bg-muted overflow-hidden"
                  role="progressbar" aria-label="Monthly jobs used"
                  aria-valuemin={0} aria-valuemax={usage.limit} aria-valuenow={usage.used}
                  data-testid="meter-job-usage"
                >
                  <div
                    className={cn("h-full rounded-full transition-all",
                      !usage.can_create ? "bg-destructive" : usage.used / usage.limit >= 0.8 ? "bg-amber-500" : "bg-primary")}
                    style={{ width: `${Math.min(100, (usage.used / usage.limit) * 100)}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground flex items-center gap-1" data-testid="text-usage-resets">
                  <CalendarClock className="w-3.5 h-3.5" />Allowance resets on {fmtDate(usage.resets_at, usage.timezone)}
                </p>
                {!usage.can_create && (
                  <p className="text-xs text-destructive" data-testid="text-usage-limit-reached">
                    Monthly limit reached. Existing jobs and Express work remain accessible; new jobs need an upgrade or the next reset.
                  </p>
                )}
              </>
            )
          ) : null}

          {plan && upgradePlanKey && plan !== upgradePlanKey && (usage?.limit != null || status === "trial" || status === "trial_expired") && (
            <div className="border-t border-border pt-4 space-y-2">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">Upgrade to {plans.find(p => p.plan_key === upgradePlanKey)?.name ?? "an unlimited plan"}</p>
                  <p className="text-xs text-muted-foreground">Remove the monthly job limit. Billed {interval}.</p>
                </div>
                <Button
                  size="sm" className="gap-1.5 shrink-0"
                  disabled={upgradeMutation.isPending || pending}
                  onClick={() => upgradeMutation.mutate()}
                  data-testid="button-upgrade-professional"
                >
                  {upgradeMutation.isPending ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />Opening…</> : <>Upgrade<ArrowRight className="w-3.5 h-3.5" /></>}
                </Button>
              </div>
            </div>
          )}
        </div>

        {selectedPlanData && (
          <div className="border border-primary/40 bg-primary/5 rounded-lg p-4 flex flex-wrap items-center gap-3" role="status" data-testid="notice-selected-plan">
            <div className="flex-1 min-w-[200px]">
              <p className="text-sm font-medium text-foreground">You chose {selectedPlanData.name}</p>
              <p className="text-xs text-muted-foreground">Continue to secure checkout, billed {interval}. Your data is kept as it is.</p>
            </div>
            <Button size="sm" variant="ghost" onClick={clearSelectedPlan} data-testid="button-clear-selected-plan">Not now</Button>
            <Button size="sm" className="gap-1.5" disabled={selectedDisabled} onClick={() => payFor(selectedPlanData.plan_key)} data-testid="button-confirm-selected-plan">
              {billingMutation.isPending || upgradeMutation.isPending ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />Opening…</> : <>Continue to payment<ArrowRight className="w-3.5 h-3.5" /></>}
            </Button>
          </div>
        )}

        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60 mb-3">
            Available plans
          </p>
          <div className="flex items-center gap-1 rounded-lg border border-border p-1 w-fit mb-4">
            {(["monthly", "annual"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setInterval(value)}
                data-testid={`button-interval-${value}`}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors",
                  interval === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {value}
              </button>
            ))}
          </div>
          {plansLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div
              className={cn(
                "grid gap-4",
                plans.length === 1
                  ? "max-w-sm mx-auto"
                  : "sm:grid-cols-3"
              )}
            >
              {plans.map((p) => {
                const isCurrent = p.plan_key === plan;
                return (
                  <div
                    key={p.plan_key}
                    className={cn(
                      "relative rounded-lg border p-5 flex flex-col gap-4 bg-background",
                      p.badge ? "border-primary" : "border-border",
                      isCurrent && "ring-2 ring-primary/20",
                      p.plan_key === selectedPlan && "ring-2 ring-primary",
                    )}
                  >
                    {p.badge && (
                      <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 bg-primary text-primary-foreground text-[10px] font-semibold px-2.5 py-0.5 rounded-full">
                        {p.badge}
                      </span>
                    )}
                    {isCurrent && (
                      <span className="absolute top-3 right-3 text-[10px] font-medium text-primary">Current</span>
                    )}

                    <div>
                      <p className="text-sm font-semibold text-foreground">{p.name}</p>
                      <div className="flex items-baseline gap-0.5 mt-1">
                        {(interval === "annual" ? p.annual_price : p.monthly_price) !== null ? (
                          <>
                            <span className="text-xl font-bold text-foreground">
                              {p.stripe_currency.toUpperCase()} {interval === "annual" ? p.annual_price : p.monthly_price}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              /month, billed {interval === "annual" ? "annually" : "monthly"}
                            </span>
                          </>
                        ) : (
                          <span className="text-xl font-bold text-foreground">Custom</span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">{p.description}</p>
                    </div>

                    <ul className="space-y-1.5 flex-1">
                      {p.features.map((f) => (
                        <li key={f} className="flex items-start gap-2 text-xs text-muted-foreground">
                          <Check className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                          {f}
                        </li>
                      ))}
                    </ul>

                    <Button
                      size="sm"
                      variant={isCurrent ? "outline" : p.badge ? "default" : "outline"}
                      disabled={
                        (isCurrent && Boolean(data?.tenant?.stripe_subscription_id))
                        || p.plan_key === "enterprise"
                        || billingMutation.isPending || upgradeMutation.isPending || pending || !plan || isError
                        || (interval === "annual" ? !p.has_annual_price : !p.has_monthly_price)
                      }
                      onClick={() => payFor(p.plan_key)}
                      data-testid={`button-subscribe-${p.plan_key}`}
                      className="w-full gap-1.5"
                    >
                      {isCurrent && data?.tenant?.stripe_subscription_id ? "Current plan" : p.plan_key === "enterprise" ? "Contact sales" : (
                        <>{billingMutation.isPending || upgradeMutation.isPending ? "Opening checkout…" : p.plan_key === upgradePlanKey ? "Upgrade" : "Subscribe"}<ArrowRight className="w-3.5 h-3.5" /></>
                      )}
                    </Button>
                    {p.plan_key !== "enterprise" && !(interval === "annual" ? p.has_annual_price : p.has_monthly_price) && (
                      <p className="text-xs text-muted-foreground">Payments for this plan are not configured yet.</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-background border border-border rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-border">
            <h2 className="text-sm font-semibold text-foreground">Payment method</h2>
          </div>
          <div className="p-6 flex items-center gap-4">
            <div className="w-12 h-8 rounded border border-border bg-muted/30 flex items-center justify-center shrink-0">
              <CreditCard className="w-5 h-5 text-muted-foreground/40" />
            </div>
            <div className="flex-1">
              <p className="text-sm text-muted-foreground">
                {customerId ? "Manage your payment method in Stripe" : "No payment method on file"}
              </p>
              <p className="text-xs text-muted-foreground/60">
                Stripe securely stores your card details.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              disabled={billingMutation.isPending}
              onClick={() => billingMutation.mutate({ action: "portal", paymentMethod: true })}
            >
              {customerId ? "Update card" : "Add card"}
            </Button>
          </div>
        </div>

        <div className="bg-background border border-border rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-border">
            <h2 className="text-sm font-semibold text-foreground">Invoice history</h2>
          </div>
          {invoicesData?.invoices?.length ? (
            <div className="divide-y divide-border">
              {invoicesData.invoices.map((invoice) => (
                <div key={invoice.id} className="px-6 py-4 flex items-center gap-4">
                  <Receipt className="w-4 h-4 text-muted-foreground/50 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground">{invoice.number ?? invoice.id}</p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(invoice.created_at * 1000).toLocaleDateString("en-AE")} · {invoice.status ?? "open"}
                    </p>
                  </div>
                  <span className="text-sm font-medium">{formatAmount(invoice.amount_due, invoice.currency)}</span>
                  {invoice.hosted_invoice_url && (
                    <a href={invoice.hosted_invoice_url} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">
                      View
                    </a>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
              <Receipt className="w-8 h-8 text-muted-foreground/30 mb-3" />
              <p className="text-sm text-muted-foreground">No invoices yet</p>
              <p className="text-xs text-muted-foreground/60 mt-0.5">Billing invoices will appear here after your first payment.</p>
            </div>
          )}
        </div>
      </div>
  );
}
