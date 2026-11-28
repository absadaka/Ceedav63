import Stripe from 'stripe';

let connectionSettings: any;

async function getCredentials() {
  const isProduction = process.env.REPLIT_DEPLOYMENT === '1';
  // Replit Secrets may temporarily override the connector when a Stripe
  // account is replaced before the connector binding reflects the change.
  if (process.env.STRIPE_SECRET_KEY &&
      (isProduction || process.env.STRIPE_SECRET_KEY.startsWith('sk_test_') || process.env.STRIPE_SECRET_KEY.startsWith('rk_test_'))) {
    return {
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
      secretKey: process.env.STRIPE_SECRET_KEY,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    };
  }

  const hostname = process.env.REPLIT_CONNECTORS_HOSTNAME;
  const xReplitToken = process.env.REPL_IDENTITY
    ? 'repl ' + process.env.REPL_IDENTITY
    : process.env.WEB_REPL_RENEWAL
      ? 'depl ' + process.env.WEB_REPL_RENEWAL
      : null;

  if (!xReplitToken) {
    throw new Error('X-Replit-Token not found for repl/depl');
  }

  const connectorName = 'stripe';
  const targetEnvironment = isProduction ? 'production' : 'development';

  const url = new URL(`https://${hostname}/api/v2/connection`);
  url.searchParams.set('include_secrets', 'true');
  url.searchParams.set('connector_names', connectorName);
  url.searchParams.set('environment', targetEnvironment);

  const response = await fetch(url.toString(), {
    headers: {
      'Accept': 'application/json',
      'X-Replit-Token': xReplitToken
    }
  });

  const data = await response.json() as {
    items?: Array<{
      settings?: {
        publishable?: string;
        secret?: string;
        webhook_secret?: string;
        webhookSecret?: string;
      };
    }>;
  };

  connectionSettings = data.items?.[0];

  if (!connectionSettings || (!connectionSettings.settings.publishable || !connectionSettings.settings.secret)) {
    throw new Error(`Stripe ${targetEnvironment} connection not found`);
  }
  if (!isProduction && !/^(sk|rk)_test_/.test(connectionSettings.settings.secret)) {
    throw new Error('Stripe test-mode credentials are required in testing. Live payments are blocked.');
  }

  return {
    publishableKey: connectionSettings.settings.publishable,
    secretKey: connectionSettings.settings.secret,
    webhookSecret:
      connectionSettings.settings.webhook_secret ??
      connectionSettings.settings.webhookSecret ??
      undefined,
  };
}

export async function getUncachableStripeClient() {
  const { secretKey } = await getCredentials();

  return new Stripe(secretKey, {
    apiVersion: '2025-08-27.basil' as any,
  });
}

export async function getStripePublishableKey() {
  const { publishableKey } = await getCredentials();
  return publishableKey;
}

export async function getStripeSecretKey() {
  const { secretKey } = await getCredentials();
  return secretKey;
}

export async function getStripeWebhookSecret(): Promise<string | undefined> {
  if (process.env.STRIPE_WEBHOOK_SECRET) return process.env.STRIPE_WEBHOOK_SECRET;

  const credentials = await getCredentials();
  if (credentials.webhookSecret) return credentials.webhookSecret;

  // Managed webhooks store their signing secret in stripe-replit-sync's
  // metadata table. This keeps webhook verification key-free in the app.
  try {
    const { db } = await import("@workspace/db");
    const { sql } = await import("drizzle-orm");
    const result = await db.execute(
      sql`SELECT secret FROM stripe._managed_webhooks WHERE enabled = true LIMIT 1`,
    );
    return (result.rows[0] as { secret?: string } | undefined)?.secret;
  } catch {
    return undefined;
  }
}

let stripeSync: any = null;

export async function getStripeSync() {
  if (!stripeSync) {
    const { StripeSync } = await import('stripe-replit-sync');
    const secretKey = await getStripeSecretKey();

    stripeSync = new StripeSync({
      poolConfig: {
        connectionString: process.env.DATABASE_URL!,
        max: 2,
      },
      stripeSecretKey: secretKey,
    });
  }
  return stripeSync;
}
