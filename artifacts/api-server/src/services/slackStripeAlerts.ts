import { db, tenantsTable, invoicesTable, quotationsTable, clientsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { queueSlackAlert, slackAlertsEnabled, type AlertFields } from "./slackAlerts.js";

const objectId = (value: any): string | undefined => typeof value === "string" ? value : value?.id;
const subscriptionId = (invoice: any) => objectId(invoice.subscription)
  ?? objectId(invoice.parent?.subscription_details?.subscription);

export function stripeAmount(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  const formatter = new Intl.NumberFormat("en-GB", { style: "currency", currency: code });
  const decimals = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return `${formatter.format(amount / 10 ** decimals)} (${code})`;
}

async function context(object: any) {
  const metadata = object.metadata ?? {};
  let tenantId = metadata.tenant_id ?? object.parent?.subscription_details?.metadata?.tenant_id;
  let record: any;
  let path: string | undefined;
  let client: any;
  if (metadata.invoice_id) {
    [record] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, metadata.invoice_id)).limit(1);
  } else if (metadata.quotation_id) {
    [record] = await db.select().from(quotationsTable).where(eq(quotationsTable.id, metadata.quotation_id)).limit(1);
  }
  if (record) tenantId = record.tenant_id;
  const customerId = objectId(object.customer);
  const subId = subscriptionId(object);
  const [tenant] = tenantId
    ? await db.select().from(tenantsTable).where(eq(tenantsTable.id, tenantId)).limit(1)
    : subId
      ? await db.select().from(tenantsTable).where(eq(tenantsTable.stripe_subscription_id, subId)).limit(1)
      : customerId
        ? await db.select().from(tenantsTable).where(eq(tenantsTable.stripe_customer_id, customerId)).limit(1)
        : [];
  if (record?.client_id) {
    [client] = await db.select({ name: clientsTable.name, email: clientsTable.email, phone: clientsTable.phone })
      .from(clientsTable).where(eq(clientsTable.id, record.client_id)).limit(1);
  }
  if (tenant) path = record
    ? `/${tenant.slug}/${metadata.invoice_id ? "invoices" : "quotations"}/${record.id}`
    : `/${tenant.slug}/settings/billing`;
  const fields: AlertFields = {
    Workshop: tenant?.name,
    "Workshop ID": tenant?.id,
    Customer: object.customer_details?.name ?? object.customer_name ?? client?.name ?? tenant?.name,
    Email: object.customer_details?.email ?? object.customer_email ?? client?.email ?? tenant?.email,
    Phone: object.customer_details?.phone ?? object.customer_phone ?? client?.phone ?? tenant?.phone,
    "Customer ID": customerId,
    Plan: metadata.plan_key ?? tenant?.plan,
    Reference: record?.ref,
  };
  return { tenant, fields, path };
}

/**
 * Canonical billing alerts come from Stripe invoices, workshop payments from
 * Checkout. This avoids paired invoice/PaymentIntent events producing duplicates.
 * This runs only AFTER webhook signature verification and requires livemode.
 */
export async function queueStripeAlerts(event: any, stripe: any): Promise<void> {
  if (!slackAlertsEnabled() || event.livemode !== true) return;
  const object = event.data.object;
  const occurredAt = new Date(event.created * 1000).toISOString();
  const subscriptionEvent = ["customer.subscription.created", "customer.subscription.updated"].includes(event.type);
  const previousStatus = event.data.previous_attributes?.status;
  const newSubscription = subscriptionEvent && ["active", "trialing"].includes(object.status)
    && (event.type.endsWith(".created") || ["incomplete", "incomplete_expired"].includes(previousStatus));
  const subscriptionCheckout = event.type === "checkout.session.completed" && object.mode === "subscription"
    && ["paid", "no_payment_required"].includes(object.payment_status);
  if (newSubscription || subscriptionCheckout) {
    const subId = subscriptionCheckout ? objectId(object.subscription) : object.id;
    if (!subId) return;
    const { tenant, fields, path } = await context(object);
    if (!tenant) return;
    const price = object.items?.data?.[0]?.price;
    await queueSlackAlert("subscription", `subscription:${subId}`, {
      title: "CEEDA production — New subscription", occurredAt, path,
      fields: {
        ...fields, "Subscription ID": subId,
        Status: object.status ?? object.payment_status,
        Amount: price?.unit_amount != null
          ? stripeAmount(price.unit_amount, price.currency)
          : object.amount_total != null ? stripeAmount(object.amount_total, object.currency) : undefined,
        Interval: price?.recurring?.interval,
        "Stripe event": event.id,
      },
    });
    return;
  }
  if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    const successful = event.type === "invoice.paid";
    if (successful && !object.amount_paid) return; // Trial/zero-value invoices are not payments.
    const { tenant, fields, path } = await context(object);
    if (!tenant) return;
    // Failed invoices don't always include a PaymentIntent in newer Stripe API versions.
    let intent = typeof object.payment_intent === "object" ? object.payment_intent : undefined;
    if (typeof object.payment_intent === "string") {
      intent = await stripe.paymentIntents.retrieve(object.payment_intent);
    }
    await queueSlackAlert(successful ? "payment_success" : "payment_failed",
      successful ? `stripe-invoice-paid:${object.id}` : `stripe-invoice-failed:${object.id}:${object.attempt_count ?? 0}`, {
        title: `CEEDA production — Payment ${successful ? "successful" : "failed"}`, occurredAt, path,
        fields: {
          ...fields, Type: subscriptionId(object) ? "Subscription billing" : "Stripe invoice",
          Amount: stripeAmount(successful ? object.amount_paid : object.amount_due, object.currency),
          Invoice: object.number ?? object.id, "Invoice ID": object.id,
          "Subscription ID": subscriptionId(object), Attempt: object.attempt_count,
          Reason: successful ? undefined : intent?.last_payment_error?.decline_code
            ?? intent?.last_payment_error?.code ?? object.last_finalization_error?.code ?? "Stripe could not collect payment",
          Status: object.status, "Stripe event": event.id,
        },
      });
    return;
  }
  let session = object;
  if (event.type === "payment_intent.payment_failed") {
    // Billing invoices have their own canonical failure alert. Only use this
    // trigger for workshop Checkout, including immediate card declines.
    const result = await stripe.checkout.sessions.list({ payment_intent: object.id, limit: 1 });
    session = result.data?.[0];
    if (!session || session.mode !== "payment") return;
  } else if (!["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed"].includes(event.type)) {
    return;
  }
  if (session.mode !== "payment") return;
  const successful = ["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type);
  if (successful && session.payment_status !== "paid") return;
  const { tenant, fields, path } = await context(session);
  if (!tenant) return; // Don't forward unrelated Stripe business/account payments.
  await queueSlackAlert(successful ? "payment_success" : "payment_failed",
    `stripe-checkout-${successful ? "paid" : "failed"}:${objectId(session.payment_intent) ?? session.id}`, {
      title: `CEEDA production — Payment ${successful ? "successful" : "failed"}`, occurredAt, path,
      fields: {
        ...fields, Type: session.metadata?.type === "advance_payment" ? "Quotation advance" : "Workshop invoice",
        Amount: stripeAmount(session.amount_total ?? object.amount ?? 0, session.currency ?? object.currency),
        "Checkout ID": session.id, "Payment ID": objectId(session.payment_intent),
        Status: successful ? "paid" : "failed",
        Reason: successful ? undefined : object.last_payment_error?.decline_code ?? object.last_payment_error?.code ?? "Checkout payment failed",
        "Stripe event": event.id,
      },
    });
}