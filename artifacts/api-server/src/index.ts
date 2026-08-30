import app from "./app";
import { getStripeSync } from "./services/stripeClient.js";
import { runMigrations } from "stripe-replit-sync";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});

async function initializeStripeWebhook() {
  const databaseUrl = process.env.SUPABASE_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!databaseUrl) return;

  try {
    await runMigrations({
      databaseUrl,
      ...(process.env.SUPABASE_DATABASE_URL
        ? { ssl: { rejectUnauthorized: false } }
        : {}),
    });

    const sync = await getStripeSync();
    const baseUrl = process.env.APP_URL
      ?? (process.env.REPLIT_DEV_DOMAIN
        ? `https://${process.env.REPLIT_DEV_DOMAIN}`
        : "https://www.ceeda.me");
    await sync.findOrCreateManagedWebhook(`${baseUrl}/api/stripe/webhook`, {
      description: "CEEDA Stripe billing and payment webhooks",
    });
    console.log("[stripe] Managed webhook ready");
  } catch (err: any) {
    // Billing routes return an explicit error if Stripe is unavailable, while
    // the rest of the API remains healthy during connector or DB startup.
    console.error("[stripe] Managed webhook initialization failed:", err.message);
  }
}

void initializeStripeWebhook();
