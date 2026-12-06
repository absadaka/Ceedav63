import { useMemo, type ReactNode } from "react";
import { Check, Infinity as InfinityIcon } from "lucide-react";
import { iconFor, isPaid, resolveContent, type PricingContent } from "@/lib/pricing-content";
import type { Plan } from "@/lib/public-pricing";
import { cn } from "@/lib/utils";

export const PRICING_BLUE = "#161aff";

export function formatPlanPrice(amount: number, currency?: string | null) {
  const code = (currency || "usd").toUpperCase();
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency", currency: code,
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${code} ${amount}`;
  }
}

const ALLOWANCE_RE = /jobs?\s+per\s+month/i;
const findAllowance = (p: Plan) => (p.features ?? []).find((f) => ALLOWANCE_RE.test(f))?.trim();

function allowanceFigure(text: string) {
  if (/unlimited/i.test(text)) return <InfinityIcon className="w-4 h-4" />;
  const n = text.match(/\d[\d,]*/);
  return n ? <span>{n[0]}</span> : <Check className="w-4 h-4" />;
}

export const planCtaClass = (featured: boolean) => cn(
  "h-11 w-full grid place-items-center rounded-lg text-[13.5px] font-bold transition-all disabled:opacity-60",
  featured ? "text-white hover:brightness-90" : "border border-[#d9dce6] hover:border-[#151a2d] hover:bg-[#f6f7fb]",
);
export const customCtaClass = "h-11 px-5 grid place-items-center rounded-lg border border-[#d9dce6] text-[13.5px] font-bold hover:border-[#151a2d] hover:bg-[#f6f7fb] transition-colors shrink-0";

/** The public pricing catalog body. Used verbatim by /pricing and the expired-trial upgrade popup. */
export default function PricingPlans({
  plans, content, showTrial, renderCta, renderCustomCta,
}: {
  plans: Plan[];
  content: PricingContent | undefined;
  /** Acquisition trial line. Off for tenants whose trial has already been used. */
  showTrial: boolean;
  renderCta: (plan: Plan, featured: boolean) => ReactNode;
  renderCustomCta: (plan: Plan) => ReactNode;
}) {
  const paid = plans.filter(isPaid);
  const custom = plans.filter((p) => !isPaid(p));
  const { shared, perPlan } = useMemo(() => {
    const r = resolveContent(plans, content);
    return { shared: r.shared, perPlan: r.perPlan };
  }, [plans, content]);
  const unequal = paid.length > 1 && paid.some((p) => (perPlan[p.plan_key] ?? []).length > 0);
  const names = paid.map((p) => p.name);
  const joinedNames = names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

  return (
    <>
      <section className="max-w-[740px] mx-auto px-5 pt-10">
        <div className={cn("grid gap-4", paid.length === 1 ? "max-w-sm mx-auto" : paid.length === 2 ? "md:grid-cols-2" : "md:grid-cols-2 lg:grid-cols-3")}>
          {paid.map((plan, idx) => {
            const featured = paid.length > 1 && (paid.some((p) => p.plan_key === "professional") ? plan.plan_key === "professional" : idx === paid.length - 1);
            const price = Number(plan.monthly_price);
            const allowance = findAllowance(plan);
            const extras = perPlan[plan.plan_key] ?? [];
            return (
              <article key={plan.plan_key} data-testid={`card-plan-${plan.plan_key}`}
                className={cn("group relative flex flex-col rounded-2xl bg-white p-6 transition-all duration-300 hover:-translate-y-1 text-left",
                  featured ? "border border-[#161aff]/70 shadow-[0_18px_50px_-24px_rgba(22,26,255,.45)]" : "border border-[#e4e6ee] hover:shadow-[0_18px_40px_-28px_rgba(21,26,45,.35)] hover:border-[#cfd3df]")}>
                {plan.badge && (
                  <span className={cn("self-start text-[10px] font-bold uppercase tracking-[.08em] px-2.5 py-1 rounded-md",
                    featured ? "bg-[#161aff]/10 text-[#161aff]" : "bg-[#f0f1f5] text-[#5b6274]")}>{plan.badge}</span>
                )}
                <h2 className="mt-3 text-[21px] font-bold" data-testid={`text-plan-name-${plan.plan_key}`}>{plan.name}</h2>
                {plan.description && <p className="mt-1 text-[13px] text-[#667085] leading-relaxed">{plan.description}</p>}
                {showTrial && (
                  <p className="mt-2 text-[13px] font-semibold text-[#161aff]" data-testid={`text-trial-${plan.plan_key}`}>7-day free trial</p>
                )}
                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className="text-[38px] font-bold tabular-nums leading-none" style={{ letterSpacing: "-0.04em" }} data-testid={`text-price-${plan.plan_key}`}>
                    {formatPlanPrice(price, plan.stripe_currency)}
                  </span>
                  <span className="text-[13px] text-[#667085]">/ month</span>
                </div>
                {allowance && (
                  <div className="mt-3 flex items-center gap-3 rounded-xl border border-[#eceef4] bg-[#f6f7fb] px-3.5 py-3" data-testid={`text-allowance-${plan.plan_key}`}>
                    <span className="grid place-items-center w-8 h-8 rounded-lg bg-[#161aff]/10 text-[#161aff] text-[13px] font-bold shrink-0">{allowanceFigure(allowance)}</span>
                    <p className="text-[14px] font-bold leading-tight">{allowance}</p>
                  </div>
                )}
                {extras.length > 0 && (
                  <ul className="mt-4 space-y-2">
                    {extras.map((f, i) => { const I = iconFor(f.icon); return (
                      <li key={i} className="flex gap-2 text-[13px]" data-testid={`text-extra-${plan.plan_key}-${i}`}><I className="w-4 h-4 text-[#161aff] shrink-0 mt-px" />{f.text}</li>
                    ); })}
                  </ul>
                )}
                <div className="flex-1 min-h-5" />
                {renderCta(plan, featured)}
                <p className="mt-3 text-center text-[11.5px] text-[#667085]">One workshop location</p>
              </article>
            );
          })}
        </div>
      </section>

      <section className="max-w-[920px] mx-auto px-5 mt-10">
        <div className="rounded-3xl border border-[#e6e8f0] bg-[#f4f5fa] px-6 sm:px-10 py-8">
          <h2 className="text-center text-[21px] font-bold">Everything you need is included</h2>
          <p className="text-center text-[13px] text-[#667085] mt-1">
            {paid.length === 1 ? `Included with ${paid[0].name}.` : unequal ? `Included on ${joinedNames}. Plan-specific extras are listed on each card.` : `${joinedNames} include the same features. Only the monthly job limit changes.`}
          </p>
          {shared.length === 0 ? (
            <p className="text-center text-[13px] text-[#8a91a3] mt-8" data-testid="status-shared-empty">Each plan's features are listed on its card above.</p>
          ) : (
            <ul className="mt-7 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4 text-left" data-testid="list-shared-features">
              {shared.map((f, i) => { const I = iconFor(f.icon); return (
                <li key={i} className="group flex items-center gap-3 text-[13px] text-[#3b4255]" data-testid={`text-shared-feature-${i}`}>
                  <span className="grid place-items-center w-7 h-7 rounded-lg bg-[#161aff]/[.08] text-[#161aff] shrink-0 transition-transform group-hover:scale-110"><I className="w-3.5 h-3.5" /></span>
                  {f.text}
                </li>
              ); })}
            </ul>
          )}
          {paid.length > 1 && !unequal && shared.length > 0 && (
            <p className="text-center text-[11.5px] text-[#8a91a3] mt-7">No feature differences between {joinedNames} beyond the job allowance.</p>
          )}
        </div>
      </section>

      {custom.length > 0 && (
        <section className="max-w-[920px] mx-auto px-5 mt-4 space-y-4">
          {custom.map((enterprise) => (
            <div className="rounded-2xl border border-[#e6e8f0] bg-white px-6 py-6 flex flex-col md:flex-row md:items-center gap-5 hover:border-[#cfd3df] transition-colors text-left" key={enterprise.plan_key} data-testid={`card-custom-${enterprise.plan_key}`}>
              <div className="md:w-[30%] shrink-0">
                {enterprise.badge && <p className="text-[10px] font-bold uppercase tracking-[.1em] text-[#161aff]">{enterprise.badge}</p>}
                <h3 className="text-[19px] font-bold mt-1">{enterprise.name}</h3>
                <p className="text-[12.5px] text-[#667085] mt-1 leading-relaxed">{enterprise.description}</p>
                {enterprise.monthly_price !== null && enterprise.monthly_price !== undefined && Number.isFinite(Number(enterprise.monthly_price)) && (
                  <p className="mt-2 text-[15px] font-bold tabular-nums" data-testid={`text-price-${enterprise.plan_key}`}>
                    {formatPlanPrice(Number(enterprise.monthly_price), enterprise.stripe_currency)} <span className="text-[12px] font-normal text-[#667085]">/ month</span>
                  </p>
                )}
              </div>
              <ul className="flex-1 flex flex-wrap gap-2">
                {(perPlan[enterprise.plan_key] ?? []).map((f, i) => { const I = iconFor(f.icon); return (
                  <li key={i} className="inline-flex items-center gap-1.5 rounded-full border border-[#e6e8f0] px-3 py-1 text-[11.5px] text-[#4a5164]" data-testid={`text-enterprise-feature-${enterprise.plan_key}-${i}`}>
                    <I className="w-3 h-3 text-[#161aff]" />{f.text}
                  </li>
                ); })}
              </ul>
              {renderCustomCta(enterprise)}
            </div>
          ))}
        </section>
      )}

      <p className="max-w-[920px] mx-auto px-5 pt-6 pb-16 text-center text-[11.5px] text-[#8a91a3]">
        {paid[0]?.stripe_currency ? `Prices shown in ${paid[0].stripe_currency.toUpperCase()}. ` : ""}Plans are priced per workshop location.
      </p>
    </>
  );
}
