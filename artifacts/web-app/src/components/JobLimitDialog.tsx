import { useEffect, useState } from "react";
import { useLocation } from "wouter";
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

export type BillingUsage = {
  plan: string;
  limit: number | null;
  used: number;
  remaining: number | null;
  resets_at: string;
  timezone: string;
  can_create: boolean;
};

type LimitPayload = { error?: string; code?: string; usage?: BillingUsage };

function fmtDate(d?: string, timezone?: string) {
  if (!d) return null;
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-AE", { day: "numeric", month: "long", year: "numeric", timeZone: timezone });
}

/**
 * Globally mounted. Opens when the fetch wrapper reports a 402 job_limit_reached.
 * It only overlays the current screen; it never navigates or resets forms unless
 * the owner explicitly chooses to upgrade.
 */
export default function JobLimitDialog() {
  const [payload, setPayload] = useState<LimitPayload | null>(null);
  const [, setLocation] = useLocation();

  useEffect(() => {
    const handler = (e: Event) => setPayload(((e as CustomEvent).detail ?? {}) as LimitPayload);
    window.addEventListener("ceeda-job-limit", handler);
    return () => window.removeEventListener("ceeda-job-limit", handler);
  }, []);

  // Read role at open time so it reflects the current session.
  const session = getSession();
  const isOwner = session?.role === "owner";
  const slug = session?.tenantSlug ?? new URLSearchParams(window.location.search).get("tenant") ?? "";
  const usage = payload?.usage;
  const limit = usage?.limit ?? 30;
  const resets = fmtDate(usage?.resets_at, usage?.timezone);

  return (
    <Dialog open={!!payload} onOpenChange={(o) => !o && setPayload(null)}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-job-limit">
        <DialogHeader>
          <div className="w-9 h-9 rounded-md border border-border bg-muted/40 flex items-center justify-center mb-1">
            <Lock className="w-4 h-4 text-muted-foreground" />
          </div>
          <DialogTitle data-testid="text-job-limit-title">Monthly job limit reached</DialogTitle>
          <DialogDescription data-testid="text-job-limit-description">
            Your Starter plan includes {limit} new jobs per month and all {usage?.used ?? limit} have been used.
            Existing jobs, job cards and Express work remain fully accessible.
            {resets ? ` Your allowance resets on ${resets}.` : ""}
          </DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground" data-testid="text-job-limit-form-note">
          Nothing you entered has been discarded. Close this message to return to your form.
        </p>
        {!isOwner && (
          <p className="text-sm text-foreground" data-testid="text-job-limit-ask-owner">
            Ask your workshop owner to upgrade to Professional to keep creating new jobs this month.
          </p>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => setPayload(null)} data-testid="button-job-limit-close">
            {isOwner ? "Not now" : "Close"}
          </Button>
          {isOwner && (
            <Button
              data-testid="button-job-limit-upgrade"
              onClick={() => {
                setPayload(null);
                setLocation(`/settings/billing${slug ? `?tenant=${encodeURIComponent(slug)}` : ""}`);
              }}
            >
              Upgrade plan
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
