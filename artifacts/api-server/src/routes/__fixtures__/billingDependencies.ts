// Only esbuild's integration-test worker aliases imports to this module.
// Production connection selection and Stripe credentials are never loaded.
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@workspace/db/schema";
import Stripe from "stripe";

export * from "@workspace/db/schema";

const url = new URL(process.env.BILLING_FIXTURE_DATABASE!);
if (url.hostname !== "127.0.0.1" || url.pathname !== "/billing_concurrency_test") {
  throw new Error("Billing fixture requires its disposable loopback database");
}
export const pool = new pg.Pool({
  connectionString: url.toString(),
  ssl: false,
  max: 2,
  application_name: process.env.BILLING_FIXTURE_PROCESS,
  options: "-c statement_timeout=10000 -c lock_timeout=8000",
});
export const db = drizzle(pool, { schema });

export async function getUncachableStripeClient() {
  const port = Number(process.env.BILLING_FIXTURE_STRIPE_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid fixture port");
  return new Stripe("sk_test_local_http_fixture_only", {
    host: "127.0.0.1", port, protocol: "http", maxNetworkRetries: 0, timeout: 10_000,
  });
}
