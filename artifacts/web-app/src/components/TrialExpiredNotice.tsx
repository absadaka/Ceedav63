import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Lock, RotateCw, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { getSession } from "@/hooks/useAuth";
import { getTenantSlug } from "@/lib/tenant";
import { fetchWithAuth } from "@/lib/api";
import { BillingRequestError, billingAccessError, retryBillingRequest } from "@/lib/billingStatus";
import { fetchPublicPlans, fetchPublicPricingContent } from "@/lib/public-pricing";
import { isPaid } from "@/lib/pricing-content";
import PricingPlans, { PRICING_BLUE, planCtaClass, customCtaClass } from "@/components/pricing/PricingPlans";
import { cn } from "@/lib/utils";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
const TENANT = getTenantSlug();

export type BillingAccess = {
  status: string;
  trial_ends_at: string | null;
  view_only: boolean;
};

export const billingAccessKey = (tenant = TENANT) => ["billing-access", tenant] as const;

/** Server's view_only is authoritative; fallback: anything not paid-active with an elapsed trial is expired. */
export function isExpired(a?: Partial<BillingAccess> | null, now = Date.now()) {
  if (!a) return false;
  if (typeof a.view_only === "boolean") return a.view_only;
  if (a.status === "active" || !a.trial_ends_at) return false;
  return new Date(a.trial_ends_at).getTime() <= now;
}

function tenantSlug() {
  return getSession()?.tenantSlug ?? TENANT;
}

export function billingHref(planKey?: string) {
  const q = new URLSearchParams();
  const slug = tenantSlug();
  if (slug) q.set("tenant", slug);
  if (planKey) q.set("plan", planKey);
  const s = q.toString();
  return `/settings/billing${s ? `?${s}` : ""}`;
}

/** Readable by every workshop role. Polls so expiry is noticed while the app stays open. */
export function useBillingAccess() {
  const slug = tenantSlug();
  const signedIn = !!getSession();
  return useQuery<BillingAccess>({
    queryKey: billingAccessKey(slug),
    queryFn: async () => {
      const response = await fetchWithAuth(`${API}/api/billing/access?tenant=${encodeURIComponent(slug ?? "")}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload?.status !== "string") {
        throw new BillingRequestError(response.status, payload?.error ?? "Unable to load your workshop access.");
      }
      return payload as BillingAccess;
    },
    enabled: signedIn && !!slug,
    staleTime: 30_000,
    retry: retryBillingRequest,
    refetchInterval: query => billingAccessError(query.state.error) ? false : 60_000,
    refetchOnWindowFocus: query => !billingAccessError(query.state.error),
  });
}

/** Banner shown on every workshop page while the trial has ended without payment. */
export function TrialExpiredBanner() {
  const [location] = useLocation();
  const { data } = useBillingAccess();
  if (!isExpired(data)) return null;
  const isOwner = getSession()?.role === "owner";
  const onBilling = location.startsWith("/settings/billing");

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-6 py-2.5 bg-amber-50 border-b border-amber-200 text-sm text-amber-900" role="status" data-testid="banner-trial-expired">
      <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span className="flex-1 min-w-[200px]">
        <strong className="font-semibold">Your free trial has ended.</strong>{" "}
        You can still view your data, but changes are paused until {isOwner ? "you choose a plan" : "your workshop owner chooses a plan"}.
      </span>
      {isOwner && !onBilling && (
        <Link href={billingHref()} className="font-semibold underline underline-offset-2 hover:text-amber-950" data-testid="link-trial-expired-billing">
          Choose a plan
        </Link>
      )}
    </div>
  );
}

const seenKey = (slug: string) => `ceeda_trial_expired_seen:${slug}`;
const HIDDEN_ON = ["/settings/billing", "/settings/support"];

/** Globally mounted. Opens once per tenant per browser session when expiry is read, and again on any blocked write. */
export default function TrialExpiredDialog() {
  const [open, setOpen] = useState(false);
  const [location, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const session = getSession();
  const slug = tenantSlug() ?? "";
  const { data: access } = useBillingAccess();
  const expired = isExpired(access);
  const hidden = HIDDEN_ON.some(p => location.startsWith(p));

  useEffect(() => {
    if (access && !expired) setOpen(false);
  }, [access, expired]);

  useEffect(() => {
    if (!expired || hidden || !slug) return;
    if (sessionStorage.getItem(seenKey(slug)) === "1") return;
    sessionStorage.setItem(seenKey(slug), "1");
    setOpen(true);
  }, [expired, hidden, slug]);

  useEffect(() => {
    const handler = () => {
      setOpen(true);
      queryClient.invalidateQueries({ queryKey: ["settings", TENANT] });
      queryClient.invalidateQueries({ queryKey: ["billing-access"] });
    };
    window.addEventListener("ceeda-trial-expired", handler);
    return () => window.removeEventListener("ceeda-trial-expired", handler);
  }, [queryClient]);

  const show = open && !hidden && !!session;
  const plansQ = useQuery({ queryKey: ["public-plans"], queryFn: () => fetchPublicPlans(`${API}/api/plans`), enabled: show, staleTime: 30_000 });
  const contentQ = useQuery({ queryKey: ["public-pricing-content"], queryFn: () => fetchPublicPricingContent(`${API}/api/pricing-content`), enabled: show, staleTime: 30_000 });
  const plans = plansQ.data?.plans ?? [];
  const isOwner = session?.role === "owner";

  const choose = (planKey: string) => { setOpen(false); setLocation(billingHref(planKey)); };

  return (
    <Dialog open={show} onOpenChange={setOpen}>
      <DialogContent
        className="max-w-[min(1000px,calc(100vw-1.5rem))] max-h-[92dvh] overflow-y-auto p-0 gap-0 bg-[#fbfbfd] text-[#151a2d] border-[#e4e6ee] [&>button:last-child]:hidden"
        data-testid="dialog-trial-expired"
      >
        <button type="button" onClick={() => setOpen(false)} aria-label="Close and keep viewing"
          className="absolute right-4 top-4 z-10 w-9 h-9 grid place-items-center rounded-full border border-[#e4e6ee] bg-white text-[#5b6274] hover:text-[#151a2d] hover:border-[#cfd3df]"
          data-testid="button-trial-expired-close">
          <X className="w-4 h-4" />
        </button>
        <section className="max-w-5xl mx-auto px-5 pt-12 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#161aff]/10 text-[#161aff] text-[11px] font-bold uppercase tracking-[.08em] px-3 py-1">
            <Lock className="w-3 h-3" aria-hidden="true" /> View-only
          </span>
          <DialogTitle asChild>
            <h1 className="mt-4 text-[32px] sm:text-[44px] font-bold leading-[1.04]" style={{ letterSpacing: "-0.04em" }}>
              Your free trial has ended.
            </h1>
          </DialogTitle>
          <DialogDescription className="mt-3 text-[15px] text-[#667085] max-w-xl mx-auto leading-relaxed">
            Your customers, jobs, quotes and invoices are still here to view. {isOwner
              ? "Choose a plan to start making changes again."
              : "Ask your workshop owner to choose a plan so the team can make changes again."}
          </DialogDescription>
        </section>

        {plansQ.isLoading || contentQ.isLoading ? (
          <section className="max-w-[740px] mx-auto px-5 pt-10 pb-12 grid md:grid-cols-2 gap-4">
            {[0, 1].map(i => <div key={i} className="h-[320px] rounded-2xl border border-[#e4e6ee] bg-white animate-pulse" />)}
          </section>
        ) : plansQ.isError || contentQ.isError || plans.filter(isPaid).length === 0 ? (
          <section className="max-w-[740px] mx-auto px-5 pt-10 pb-12">
            <div className="rounded-2xl border border-[#e4e6ee] bg-white p-8 text-center" data-testid="status-trial-plans-error">
              <p className="font-semibold">We couldn't load plans right now.</p>
              <button onClick={() => { plansQ.refetch(); contentQ.refetch(); }} data-testid="button-trial-plans-retry"
                className="mt-4 inline-flex items-center gap-2 h-10 px-5 rounded-lg border border-[#d9dce6] text-sm font-semibold hover:border-[#151a2d]">
                <RotateCw className={cn("w-4 h-4", (plansQ.isFetching || contentQ.isFetching) && "animate-spin")} /> Retry
              </button>
            </div>
          </section>
        ) : (
          <PricingPlans
            plans={plans} content={contentQ.data} showTrial={false}
            renderCta={(plan, featured) => isOwner ? (
              <button type="button" onClick={() => choose(plan.plan_key)} data-testid={`button-trial-choose-${plan.plan_key}`}
                className={planCtaClass(featured)} style={featured ? { background: PRICING_BLUE } : undefined}>
                Choose {plan.name}
              </button>
            ) : (
              <p className="h-11 grid place-items-center rounded-lg bg-[#f0f1f5] text-[12.5px] font-semibold text-[#5b6274]" data-testid={`text-trial-ask-owner-${plan.plan_key}`}>
                Ask your workshop owner
              </p>
            )}
            renderCustomCta={(enterprise) => isOwner ? (
              <a href="/demo" target="_blank" rel="noopener noreferrer" data-testid={`link-trial-contact-${enterprise.plan_key}`} className={customCtaClass}>
                Contact sales
              </a>
            ) : (
              <p className="text-[12.5px] font-semibold text-[#5b6274]">Ask your workshop owner</p>
            )}
          />
        )}
        <div className="sticky bottom-0 border-t border-[#e4e6ee] bg-[#fbfbfd]/95 backdrop-blur px-5 py-3 flex justify-center">
          <button type="button" onClick={() => setOpen(false)} className="text-[13px] font-semibold text-[#5b6274] hover:text-[#151a2d]" data-testid="button-trial-expired-view">
            Keep viewing my data
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
