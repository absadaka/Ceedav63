/**
 * Deployment identity, not NODE_ENV, selects the database: preview builds and
 * one-off scripts can use NODE_ENV=production without being a live deployment.
 * Never fall back to a live or managed database when a secret is missing.
 */
type DatabaseEnvironment = Record<string, string | undefined>;

function parseConnection(value: string, key: string): URL {
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) {
      throw new Error();
    }
    return url;
  } catch {
    // URL parser errors can contain the input (including credentials).
    throw new Error(`${key} must contain a valid PostgreSQL connection string.`);
  }
}

function projectIdentity(url: URL): string {
  // Direct Supabase hosts and pooler usernames identify the same project.
  const direct = /^db\.([a-z0-9-]+)\.supabase\.co$/i.exec(url.hostname);
  if (direct) return `supabase:${direct[1].toLowerCase()}`;
  // Custom DB roles use the same role.project-ref pooler convention.
  const pooled = /\.([a-z0-9-]+)$/i.exec(url.username);
  if (url.hostname.endsWith(".pooler.supabase.com") && pooled) {
    return `supabase:${pooled[1].toLowerCase()}`;
  }
  if (url.hostname.endsWith(".pooler.supabase.com")) {
    throw new Error("Supabase pooler connections must include the project reference in the username.");
  }
  return `${url.hostname.toLowerCase()}${url.pathname || "/postgres"}`;
}

export function databaseConnectionConfig(env: DatabaseEnvironment = process.env) {
  const production = env.REPLIT_DEPLOYMENT === "1";
  const source = production ? "SUPABASE_DATABASE_URL" : "SUPABASE_DEVELOPMENT_DATABASE_URL";
  const connectionString = env[source];
  if (!connectionString) {
    throw new Error(`${source} is required. Database fallback is disabled to protect customer data.`);
  }
  const selected = parseConnection(connectionString, source);
  if (!production) {
    if (!env.SUPABASE_DATABASE_URL) {
      throw new Error("SUPABASE_DATABASE_URL is required to verify development database isolation.");
    }
    const live = parseConnection(env.SUPABASE_DATABASE_URL, "SUPABASE_DATABASE_URL");
    if (projectIdentity(selected) === projectIdentity(live)) {
      throw new Error("Development and production must use separate database projects.");
    }
  }
  return {
    environment: production ? "production" as const : "development" as const,
    source,
    connectionString,
    ssl: { rejectUnauthorized: false },
  };
}

export function developmentConnectionConfig(env: DatabaseEnvironment = process.env) {
  if (env.REPLIT_DEPLOYMENT === "1") {
    throw new Error("Development data tools cannot run in a production deployment.");
  }
  return databaseConnectionConfig(env);
}
