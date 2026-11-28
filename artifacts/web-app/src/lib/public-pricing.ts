import type { PricingContent } from "./pricing-content";

export type Plan = {
  plan_key: string;
  name: string;
  monthly_price: number | null;
  annual_price: number | null;
  description: string;
  features: string[];
  badge: string | null;
  stripe_currency?: string | null;
};

export type PublicPricing = {
  plans: { plans: Plan[] };
  content: PricingContent;
};

/** Both SSR and browser requests use the same public catalog and content contract. */
export async function fetchPublicPlans(url: string): Promise<PublicPricing["plans"]> {
  const response = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`Plans request failed (${response.status})`);
  const data = await response.json();
  if (!Array.isArray(data?.plans)) throw new Error("Invalid public plan catalog");
  return { plans: data.plans };
}

export async function fetchPublicPricingContent(url: string): Promise<PricingContent> {
  const response = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`Pricing content request failed (${response.status})`);
  const data = await response.json();
  return {
    shared_features: Array.isArray(data?.shared_features) ? data.shared_features : null,
    plan_features: data?.plan_features && typeof data.plan_features === "object" ? data.plan_features : {},
  };
}

export function readInitialPricing(): PublicPricing | undefined {
  if (typeof document === "undefined") return undefined;
  const text = document.getElementById("public-pricing-data")?.textContent;
  return text ? JSON.parse(text) as PublicPricing : undefined;
}
