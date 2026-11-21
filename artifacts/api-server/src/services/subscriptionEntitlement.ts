import { db, tenantsTable, planCatalogTable } from "@workspace/db";
import { eq, or } from "drizzle-orm";
import { invalidateTenantSlug } from "../lib/authCache";

export function invoiceLinePrice(line: any): string | undefined {
  const price = line.price ?? line.pricing?.price_details?.price;
  return typeof price === "string" ? price : price?.id;
}

export function hasPaidPrice(subscription: any, invoice: any, lines: any[]): boolean {
  const current = subscription.items?.data?.[0]?.price?.id;
  return subscription.status === "active" && !subscription.pending_update &&
    invoice?.status === "paid" && !!current &&
    lines.some(line => invoiceLinePrice(line) === current && Number(line.amount ?? 0) >= 0);
}

/** Read current Stripe state so delayed/replayed events cannot grant stale entitlements.
 * Neither checkout metadata, subscription metadata nor a success redirect proves payment. */
export async function syncSubscriptionEntitlement(stripe: any, subscriptionId: string, tenantHint?: string) {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
  const customerId = typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id;
  const hint = tenantHint ?? subscription.metadata?.tenant_id;
  const [tenant] = await db.select().from(tenantsTable)
    .where(hint ? eq(tenantsTable.id, hint) : eq(tenantsTable.stripe_subscription_id, subscriptionId)).limit(1);
  if (!tenant || (tenant.stripe_customer_id && tenant.stripe_customer_id !== customerId)) return;
  if (tenant.stripe_subscription_id && tenant.stripe_subscription_id !== subscriptionId &&
      !["canceled", "incomplete_expired", "unpaid"].includes(tenant.stripe_subscription_status ?? "")) return;

  let invoice = subscription.latest_invoice;
  if (typeof invoice === "string") invoice = await stripe.invoices.retrieve(invoice);
  const lines = invoice?.id ? (await stripe.invoices.listLineItems(invoice.id, { limit: 100 })).data : [];
  const currentPrice = subscription.items?.data?.[0]?.price?.id;
  const [plan] = currentPrice ? await db.select().from(planCatalogTable)
    .where(or(eq(planCatalogTable.stripe_monthly_price_id, currentPrice), eq(planCatalogTable.stripe_annual_price_id, currentPrice))).limit(1) : [];
  const paid = hasPaidPrice(subscription, invoice, lines);
  const status = subscription.status;
  const periodEnd = subscription.current_period_end ?? subscription.items?.data?.[0]?.current_period_end;
  await db.update(tenantsTable).set({
    ...(paid && plan ? { plan: plan.plan_key } : {}),
    ...(!paid && tenant.plan === "professional" ? { plan: "starter" } : {}),
    stripe_customer_id: customerId,
    stripe_subscription_id: subscriptionId,
    stripe_subscription_status: status,
    stripe_cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
    stripe_current_period_end: periodEnd ? new Date(periodEnd * 1000) : null,
    status: status === "active" ? "active" : status === "trialing" ? "trial" : status === "canceled" ? "cancelled" : "past_due",
    ...(paid ? { trial_ends_at: null } : {}),
    updated_at: new Date(),
  }).where(eq(tenantsTable.id, tenant.id));
  invalidateTenantSlug(tenant.slug);
}
