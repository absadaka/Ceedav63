import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Lock } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { getSession } from "@/hooks/useAuth";
import { getTenantSlug } from "@/lib/tenant";
import { fetchWithAuth } from "@/lib/api";
import { BillingRequestError, billingAccessError, retryBillingRequest } from "@/lib/billingStatus";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
const TENANT = getTenantSlug();

type TenantBilling = {
  status: string;
  trial_ends_at: string | null;
  stripe_subscription_status: string | null;
};

/** Mirrors the server rule: an ended trial with no open subscription is read-only. */
function isExpired(t?: TenantBilling) {
  if (!t || t.status !== "trial" || !t.trial_ends_at) return false;
  if (t.stripe_subscription_status === "active" || t.stripe_subscription_status === "trialing") return false;
  return new Date(t.trial_ends_at).getTime() <= Date.now();
}

function billingHref() {
  const slug = getSession()?.tenantSlug ?? TENANT;
  return `/settings/billing${slug ? `?tenant=${encodeURIComponent(slug)}` : ""}`;
}

/** Banner shown on every workshop page while the trial has ended without payment. */
export function TrialExpiredBanner() {
  const [location] = useLocation();
  const { data } = useQuery({
    queryKey: ["settings", TENANT],
    queryFn: async () => {
      const response = await fetchWithAuth(`${API}/api/settings?tenant=${TENANT}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.tenant) throw new BillingRequestError(response.status, payload.error ?? "Unable to load your billing status.");
      return payload;
    },
    staleTime: 60_000,
    retry: retryBillingRequest,
    refetchOnWindowFocus: query => !billingAccessError(query.state.error),
  });
  if (!isExpired(data?.tenant)) return null;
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

/** Globally mounted. Opens when the fetch wrapper reports a 402 trial_expired. */
export default function TrialExpiredDialog() {
  const [open, setOpen] = useState(false);
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();

  useEffect(() => {
    const handler = () => {
      setOpen(true);
      // Make the banner appear even if the cached status predates expiry.
      queryClient.invalidateQueries({ queryKey: ["settings", TENANT] });
    };
    window.addEventListener("ceeda-trial-expired", handler);
    return () => window.removeEventListener("ceeda-trial-expired", handler);
  }, [queryClient]);

  const isOwner = getSession()?.role === "owner";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-trial-expired">
        <DialogHeader>
          <div className="w-9 h-9 rounded-md border border-border bg-muted/40 flex items-center justify-center mb-1">
            <Lock className="w-4 h-4 text-muted-foreground" />
          </div>
          <DialogTitle>Your free trial has ended</DialogTitle>
          <DialogDescription>
            This change wasn't saved. Your customers, jobs, quotes and invoices are still available to view.
            {isOwner ? " Choose a plan to continue working." : " Ask your workshop owner to choose a plan to continue working."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => setOpen(false)} data-testid="button-trial-expired-close">
            {isOwner ? "Not now" : "Close"}
          </Button>
          {isOwner && (
            <Button data-testid="button-trial-expired-billing" onClick={() => { setOpen(false); setLocation(billingHref()); }}>
              Choose a plan
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
