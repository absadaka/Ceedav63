import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Plan } from "./CreatePlanDialog";
import { resolveContent, sanitize, type PricingContent } from "@/lib/pricing-content";

export const CONTENT_KEY = ["admin-pricing-content"];
export const PLANS_KEY = ["admin-plans"];

async function errorOf(res: Response, fallback: string) {
  const body = await res.json().catch(() => ({}));
  return new Error(body?.error || `${fallback} (${res.status})`);
}

export async function fetchContent(): Promise<PricingContent> {
  const res = await fetch("/api/admin/pricing-content", { credentials: "include" });
  if (!res.ok) throw await errorOf(res, "Could not load pricing content");
  const j = await res.json();
  return {
    shared_features: Array.isArray(j?.shared_features) ? j.shared_features : null,
    plan_features: j?.plan_features && typeof j.plan_features === "object" ? j.plan_features : {},
  };
}

export function usePricingContent() {
  return useQuery({ queryKey: CONTENT_KEY, queryFn: fetchContent });
}

export async function updatePlan(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/admin/plans/${id}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(body),
  });
  if (!res.ok) throw await errorOf(res, "Plan save failed");
  return res.json();
}

/**
 * Saves content atomically. Re-reads the latest server content first so we never
 * overwrite keys changed elsewhere, materialises legacy fallbacks, applies `patch`.
 */
export function useSaveContent() {
  const qc = useQueryClient();
  return async (plans: Plan[], patch: (c: PricingContent) => PricingContent) => {
    const fresh = await qc.fetchQuery({ queryKey: CONTENT_KEY, queryFn: fetchContent, staleTime: 0 });
    const eff = resolveContent(plans, fresh);
    const base: PricingContent = {
      shared_features: eff.shared,
      plan_features: { ...fresh.plan_features, ...eff.perPlan },
    };
    const next = patch(base);
    const payload: PricingContent = {
      shared_features: sanitize(next.shared_features ?? []),
      plan_features: Object.fromEntries(Object.entries(next.plan_features).map(([k, v]) => [k, sanitize(v)])),
    };
    const res = await fetch("/api/admin/pricing-content", {
      method: "PUT", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(payload),
    });
    if (!res.ok) throw await errorOf(res, "Pricing content save failed");
    qc.setQueryData(CONTENT_KEY, payload);
    qc.invalidateQueries({ queryKey: CONTENT_KEY });
    return payload;
  };
}
