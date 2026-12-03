/**
 * Explicit, development-only catalog setup for the requested pricing redesign.
 * Not called at startup or deployment: later Admin Console edits stay authoritative.
 * Run with --apply only when intentionally resetting these preview offers.
 * Does not touch subscriptions, Stripe prices, tenant plans, or annual pricing.
 */
import { pool } from "@workspace/db";
import { developmentConnectionConfig } from "../../../../lib/db/src/connectionConfig";

developmentConnectionConfig();
if (!process.argv.includes("--apply")) throw new Error("Pass --apply to configure preview pricing.");

const common = [
  "Unlimited users",
  "Unlimited bookings and appointment management",
  "Express Jobs (3 stages)",
  "Job Cards (8 stages)",
  "Customer and vehicle CRM",
  "Quotations and invoices",
  "Technician reports",
  "Team management",
  "Inventory and parts management",
  "WhatsApp notifications",
  "Customer notifications and retention tools",
  "Advanced reporting and dashboards",
  "Online support tickets",
  "Email support",
  "Priority support",
];
const plans = [
  { key: "starter", name: "Starter", price: 99, description: "A complete workshop management solution for businesses getting started with CEEDA.", features: ["Up to 30 jobs per month", ...common], badge: "For small workshops", limit: 30 },
  { key: "professional", name: "Professional", price: 199, description: "Run your workshop without job-volume limits, with the same complete set of features.", features: ["Unlimited jobs per month", ...common], badge: "For busy workshops", limit: null },
  { key: "enterprise", name: "Enterprise", price: null, description: "For automotive groups managing multiple locations and complex operations.", features: ["Unlimited locations", "Dedicated account manager", "Custom integrations", "SLA guarantee", "24/7 support", "Advanced reporting", "Marketing"], badge: "For larger businesses", limit: null },
];
const client = await pool.connect();
try {
  await client.query("BEGIN");
  for (const [index, plan] of plans.entries()) {
    await client.query(
      `INSERT INTO plan_catalog (plan_key,name,monthly_price,description,features,badge,sort_order,is_active,stripe_currency,monthly_job_limit)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,true,'usd',$8)
       ON CONFLICT (plan_key) DO UPDATE SET name=EXCLUDED.name,monthly_price=EXCLUDED.monthly_price,
       description=EXCLUDED.description,features=EXCLUDED.features,badge=EXCLUDED.badge,
       sort_order=EXCLUDED.sort_order,is_active=true,monthly_job_limit=EXCLUDED.monthly_job_limit,updated_at=now()`,
      [plan.key, plan.name, plan.price, plan.description, JSON.stringify(plan.features), plan.badge, index + 1, plan.limit],
    );
  }
  // Keep the fictional test plan and its tenants intact, but don't advertise it.
  await client.query("UPDATE plan_catalog SET is_active=false,updated_at=now() WHERE plan_key='development'");
  await client.query("COMMIT");
  console.log("Configured preview Starter 99, Professional 199 and Enterprise; annual prices and subscriptions unchanged.");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
