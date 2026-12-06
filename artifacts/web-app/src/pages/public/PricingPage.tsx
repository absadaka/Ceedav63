import { useMemo } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { RotateCw, ArrowRight } from "lucide-react";
import { isPaid } from "@/lib/pricing-content";
import PricingPlans, { PRICING_BLUE, planCtaClass, customCtaClass } from "@/components/pricing/PricingPlans";
import { fetchPublicPlans, fetchPublicPricingContent, readInitialPricing } from "@/lib/public-pricing";
import { cn } from "@/lib/utils";
import { trackEvent } from "@/lib/analytics";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

export default function PricingPage() {
  const initial = useMemo(readInitialPricing, []);
  const plansQ = useQuery({ queryKey: ["public-plans"], queryFn: () => fetchPublicPlans(`${API}/api/plans`), initialData: initial?.plans, staleTime: 30_000, refetchInterval: 30_000 });
  const contentQ = useQuery({ queryKey: ["public-pricing-content"], queryFn: () => fetchPublicPricingContent(`${API}/api/pricing-content`), initialData: initial?.content, staleTime: 30_000, refetchInterval: 30_000 });
  const data = plansQ.data;
  const isLoading = plansQ.isLoading || contentQ.isLoading;
  const isError = plansQ.isError || contentQ.isError;
  const isFetching = plansQ.isFetching || contentQ.isFetching;
  const refetch = () => { plansQ.refetch(); contentQ.refetch(); };

  const plans = data?.plans ?? [];
  const paid = plans.filter(isPaid);
  return (
    <div className="bg-[#fbfbfd] text-[#151a2d]">
      <section className="max-w-5xl mx-auto px-5 pt-16 sm:pt-20 text-center">
        <h1 className="text-[40px] sm:text-[56px] font-bold leading-[1.02]" style={{ letterSpacing: "-0.04em" }} data-testid="text-pricing-title">
          One platform. Simple pricing.
        </h1>
        <p className="mt-4 text-[15px] sm:text-base text-[#667085] max-w-xl mx-auto leading-relaxed">
          Everything your workshop needs to run smoothly. Choose the monthly job volume that works for your business.
        </p>
      </section>

      {isLoading ? (
        <section className="max-w-[740px] mx-auto px-5 pt-10">
          <div className="grid md:grid-cols-2 gap-4">
            {[0, 1].map((i) => <div key={i} className="h-[320px] rounded-2xl border border-[#e4e6ee] bg-white animate-pulse" />)}
          </div>
        </section>
      ) : isError ? (
        <section className="max-w-[740px] mx-auto px-5 pt-10">
          <div className="rounded-2xl border border-[#e4e6ee] bg-white p-10 text-center" data-testid="status-plans-error">
            <p className="font-semibold">We couldn't load pricing right now.</p>
            <p className="text-sm text-[#667085] mt-1">Check your connection and try again.</p>
            <button onClick={() => refetch()} data-testid="button-retry-plans"
              className="mt-5 inline-flex items-center gap-2 h-10 px-5 rounded-lg border border-[#d9dce6] text-sm font-semibold hover:border-[#151a2d] transition-colors">
              <RotateCw className={cn("w-4 h-4", isFetching && "animate-spin")} /> Retry
            </button>
          </div>
        </section>
      ) : paid.length === 0 ? (
        <section className="max-w-[740px] mx-auto px-5 pt-10 pb-16">
          <div className="rounded-2xl border border-dashed border-[#d9dce6] bg-white p-10 text-center" data-testid="status-plans-empty">
            <p className="font-semibold">Plans are being updated.</p>
            <p className="text-sm text-[#667085] mt-1">Talk to our team and we'll find the right fit for your workshop.</p>
            <Link href="/demo" className="mt-5 inline-flex items-center gap-2 h-10 px-5 rounded-lg text-white text-sm font-semibold" style={{ background: PRICING_BLUE }}>
              Contact sales <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>
      ) : (
        <PricingPlans
          plans={plans} content={contentQ.data} showTrial
          renderCta={(plan, featured) => (
            <Link href={`/register?plan=${encodeURIComponent(plan.plan_key)}`} data-testid={`link-plan-cta-${plan.plan_key}`}
              onClick={() => trackEvent("pricing_cta_clicked", { plan_key: plan.plan_key, billing: "monthly", cta: "start_free_trial" })}
              className={planCtaClass(featured)} style={featured ? { background: PRICING_BLUE } : undefined}>
              {featured ? `Choose ${plan.name}` : `Start with ${plan.name}`}
            </Link>
          )}
          renderCustomCta={(enterprise) => (
            <Link href="/demo" data-testid={`link-contact-${enterprise.plan_key}`}
              onClick={() => trackEvent("pricing_cta_clicked", { plan_key: enterprise.plan_key, billing: "monthly", cta: "talk_to_sales" })}
              className={customCtaClass}>
              Contact sales
            </Link>
          )}
        />
      )}
    </div>
  );
}
