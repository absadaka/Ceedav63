/**
 * Explicitly authorized, single-workshop snapshot. No production writes, dumps,
 * credentials, or customer records on disk. Usage:
 * pnpm --filter @workspace/db exec tsx ../../scripts/src/copyWorkshopToDevelopment.mjs ACCOUNT_EMAIL --apply
 *
 * Refuses an existing target workshop; never deletes or overwrites tenant data.
 */
import { createRequire } from "node:module";
import { randomUUID, randomBytes, scryptSync, createHash } from "node:crypto";
import { developmentConnectionConfig } from "../../lib/db/src/connectionConfig.ts";

const requireDb = createRequire(new URL("../../lib/db/package.json", import.meta.url));
const requireApi = createRequire(new URL("../../artifacts/api-server/package.json", import.meta.url));
const { Client, types } = requireDb("pg");
const { Storage } = requireApi("@google-cloud/storage");
// Avoid rounding PostgreSQL microseconds in JSON-embedded signed snapshots.
types.setTypeParser(1184, value => value);
types.setTypeParser(1114, value => value);
const email = process.argv[2];
if (!email || !process.argv.includes("--apply")) throw new Error("An account email and explicit --apply are required.");
const connection = developmentConnectionConfig();
if (!process.env.DEVELOPMENT_WORKSHOP_PASSWORD || process.env.DEVELOPMENT_WORKSHOP_PASSWORD.length < 8) {
  throw new Error("Set a test-only DEVELOPMENT_WORKSHOP_PASSWORD of at least 8 characters through Secrets.");
}
const source = new Client({
  connectionString: process.env.SUPABASE_DATABASE_URL, ssl: connection.ssl,
  connectionTimeoutMillis: 10000, options: "-c default_transaction_read_only=on",
});
const target = new Client({ connectionString: connection.connectionString, ssl: connection.ssl, connectionTimeoutMillis: 10000 });
const quote = value => {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error("Unexpected SQL identifier.");
  return `"${value}"`;
};
const excludedTables = new Set(["sessions", "devices", "api_keys", "password_reset_tokens", "email_verification_tokens"]);
const isCredential = key => /password|token|secret|google_id|oauth|sso_|stripe_|payment_intent|provider_message_id|provider_id|session_id/i.test(key);
const snapshots = new Map(), ids = new Map(), files = new Map(), createdFiles = [];
let isolatedCustomerLinks = 0;
let committed = false, productionFinished = false;
let stage = "connecting";
try {
  await Promise.all([source.connect(), target.connect()]);
  await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await source.query("SET LOCAL statement_timeout='30s'");
  const match = await source.query(
    "SELECT t.id,t.slug,t.plan,u.id AS owner_id FROM public.users u JOIN public.tenants t ON t.id=u.tenant_id WHERE lower(u.email)=lower($1) AND u.deleted_at IS NULL AND t.deleted_at IS NULL", [email],
  );
  if (match.rowCount !== 1) throw new Error("The account must belong to exactly one active workshop.");
  const tenant = match.rows[0], newTenantId = randomUUID();
  stage = "reading isolated workshop snapshot";
  ids.set(tenant.id, newTenantId);
  const exists = await target.query("SELECT 1 FROM public.tenants WHERE slug=$1", [tenant.slug]);
  if (exists.rowCount) throw new Error("The workshop already exists in testing. Nothing was overwritten.");
  const { rows: columns } = await source.query("SELECT table_name,column_name,is_nullable,data_type,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position");
  const { rows: targetColumns } = await target.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'");
  const { rows: fk } = await source.query(`
    SELECT c.relname AS child,p.relname AS parent,
      ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY x(n,i) JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.n ORDER BY x.i) AS child_columns
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
    WHERE k.contype='f' AND k.connamespace='public'::regnamespace
  `);
  const tableColumns = table => columns.filter(c => c.table_name === table);
  const projection = table => tableColumns(table).filter(c => !isCredential(c.column_name) && !(table === "integrations" && c.column_name === "config")).map(c => quote(c.column_name)).join(",");
  const load = async (table, condition, params) => {
    if (snapshots.has(table)) return;
    const { rows } = await source.query(`SELECT ${projection(table)} FROM public.${quote(table)} WHERE ${condition}`, params);
    if (rows.length) snapshots.set(table, rows);
  };
  await load("tenants", "id=$1", [tenant.id]);
  for (const { table_name: table } of columns.filter(c => c.column_name === "tenant_id")) {
    if (!excludedTables.has(table)) await load(table, "tenant_id=$1", [tenant.id]);
  }
  // Children without tenant_id (line items/support messages), never global data.
  for (let changed = true; changed;) {
    changed = false;
    for (const relation of fk) {
      if (snapshots.has(relation.child) || excludedTables.has(relation.child) || !snapshots.has(relation.parent) || tableColumns(relation.child).some(c => c.column_name === "tenant_id")) continue;
      if (relation.child_columns.length !== 1) throw new Error("Composite child relationship needs explicit review.");
      // Follow ownership, not optional author/assignee links to platform staff.
      if (tableColumns(relation.child).find(c => c.column_name === relation.child_columns[0])?.is_nullable === "YES") continue;
      const ownedIds = snapshots.get(relation.parent).map(row => row.id);
      await load(relation.child, `${quote(relation.child_columns[0])}=ANY($1::uuid[])`, [ownedIds]);
      if (snapshots.has(relation.child)) changed = true;
    }
  }
  // Use the workshop's plan definition, without live product or price identities.
  await load("plan_catalog", "plan_key=$1", [tenant.plan]);
  // Some legacy vehicle rows reference a customer in another workshop.
  // Never traverse that link into another tenant's private records.
  for (const relation of fk.filter(r => r.parent === "clients" && snapshots.has(r.child))) {
    for (const column of relation.child_columns) {
      if (tableColumns(relation.child).find(c => c.column_name === column)?.is_nullable !== "NO") continue;
      for (const row of snapshots.get(relation.child)) {
        if (!row[column] || snapshots.get("clients")?.some(client => client.id === row[column])) continue;
        const clients = snapshots.get("clients") || [];
        clients.push({
          id: row[column], tenant_id: tenant.id,
          name: "Customer outside copied workshop (not imported)",
        });
        snapshots.set("clients", clients);
        isolatedCustomerLinks++;
      }
    }
  }
  for (const [table, rows] of snapshots) {
    for (const column of tableColumns(table)) {
      if (!targetColumns.some(c => c.table_name === table && c.column_name === column.column_name)) throw new Error("Development schema is missing a copied column.");
    }
    for (const row of rows) if (typeof row.id === "string" && !ids.has(row.id)) ids.set(row.id, randomUUID());
  }
  // Photos/logos/signatures get independent objects so tests cannot affect live files.
  const storage = new Storage({
    credentials: {
      audience: "replit", subject_token_type: "access_token", type: "external_account",
      token_url: "http://127.0.0.1:1106/token",
      credential_source: { url: "http://127.0.0.1:1106/credential", format: { type: "json", subject_token_field_name: "access_token" } },
      universe_domain: "googleapis.com",
    }, projectId: "",
  });
  const privateDir = process.env.PRIVATE_OBJECT_DIR?.replace(/\/$/, "");
  if (!privateDir) throw new Error("Private storage must be configured before copying attachments.");
  const storageFile = path => {
    const match = /^\/([^/]+)\/(.+)$/.exec(path);
    if (!match) throw new Error("Invalid private object path.");
    return storage.bucket(match[1]).file(match[2]);
  };
  const objectRegex = /(?:\/api\/storage)?\/objects\/uploads\/[a-zA-Z0-9_-]+/g;
  const discover = value => {
    if (typeof value === "string") {
      for (const found of value.matchAll(objectRegex)) files.set(found[0].replace(/^\/api\/storage/, ""), null);
      // Legacy notes sometimes encode attachments as JSON strings.
    } else if (value && typeof value === "object") for (const nested of Object.values(value)) discover(nested);
  };
  for (const rows of snapshots.values()) discover(rows);
  const logoPaths = new Set((snapshots.get("tenants")[0].logo_url || "").match(objectRegex)?.map(path => path.replace(/^\/api\/storage/, "")) || []);
  for (const path of files.keys()) {
    stage = "copying independent private attachments";
    const original = storageFile(`${privateDir}/${path.slice("/objects/".length)}`);
    const destinationPath = `/objects/uploads/${randomUUID()}`;
    const destination = storageFile(`${privateDir}/${destinationPath.slice("/objects/".length)}`);
    await original.copy(destination, { preconditionOpts: { ifGenerationMatch: 0 } });
    createdFiles.push(destination);
    const [metadata] = await original.getMetadata();
    const originalPolicy = JSON.parse(metadata.metadata?.["custom:aclPolicy"] || "{}");
    // Login logos are intentionally public; never apply this exception to
    // customer photos, signatures or documents.
    const visibility = logoPaths.has(path) && originalPolicy.visibility === "public" ? "public" : "private";
    await destination.setMetadata({ metadata: { "custom:aclPolicy": JSON.stringify({ owner: newTenantId, visibility }) }, cacheControl: visibility === "public" ? "public, max-age=3600" : "private, no-store" });
    files.set(path, destinationPath);
  }
  const mapped = value => {
    if (typeof value === "string") {
      if (ids.has(value)) return ids.get(value);
      let text = value.replace(objectRegex, found => {
        const prefix = found.startsWith("/api/storage") ? "/api/storage" : "";
        return prefix + files.get(found.replace(/^\/api\/storage/, ""));
      });
      text = text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, id => ids.get(id) || id);
      text = text.replace(/https?:\/\/(?:checkout\.stripe\.com|buy\.stripe\.com)\/[^\s<"']+/g, "[payment link disabled in testing]");
      text = text.replace(/([?&](?:doc_token|token|signature|access_token)=)[^&\s<"'\\]+/gi, "$1disabled-in-testing");
      return text;
    }
    if (Array.isArray(value)) return value.map(mapped);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([key]) => !isCredential(key)).map(([key, item]) => [key, mapped(item)]));
    return value;
  };
  const hash = (() => { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(process.env.DEVELOPMENT_WORKSHOP_PASSWORD, salt, 64).toString("hex")}`; })();
  const transformed = new Map();
  for (const [table, rows] of snapshots) transformed.set(table, rows.map(original => {
    const row = mapped(original);
    if (table === "users") {
      row.password_hash = original.id === tenant.owner_id ? hash : null;
      row.google_id = null; row.totp_secret = null; row.email_verified = true;
    }
    if (table === "tenants") { row.sso_enabled = false; row.stripe_cancel_at_period_end = false; }
    if (table === "tenant_settings") {
      row.notifications = Object.fromEntries(["booking_confirmation", "job_status", "invoice", "quote", "reminder"].map(event => [event, { email: false, sms: false, whatsapp: false }]));
    }
    if (table === "integrations") { row.enabled = false; row.config = {}; }
    if (table === "user_invites") {
      row.token_hash = createHash("sha256").update(randomBytes(32)).digest("hex");
      if (row.status === "pending") row.status = "cancelled";
    }
    return row;
  }));
  for (const [table, rows] of transformed) {
    for (const row of rows) for (const key of Object.keys(row)) {
      if (!targetColumns.some(c => c.table_name === table && c.column_name === key)) {
        throw new Error("A prepared record contains an unsupported development column.");
      }
    }
  }
  // End the consistent production snapshot before making any development writes.
  await source.query("ROLLBACK"); productionFinished = true;
  await target.query("BEGIN");
  stage = "inserting development records";
  await target.query("SELECT pg_advisory_xact_lock(742077)");
  if ((await target.query("SELECT 1 FROM public.tenants WHERE slug=$1", [tenant.slug])).rowCount) throw new Error("Target workshop appeared during import; aborting.");
  // Public platform-admin demo credentials must not expose copied real data.
  await target.query("UPDATE public.users SET is_active=false WHERE email='admin@preview.invalid' AND tenant_id IS NULL");
  await target.query("DELETE FROM public.sessions WHERE user_id IN (SELECT id FROM public.users WHERE email='admin@preview.invalid' AND tenant_id IS NULL)");
  const nullableFk = (table, column) => fk.some(r => r.child === table && r.child_columns.includes(column)) && tableColumns(table).find(c => c.column_name === column)?.is_nullable === "YES";
  const inserted = new Set();
  const pending = [...transformed.keys()];
  while (pending.length) {
    const index = pending.findIndex(table => fk.filter(r => r.child === table && r.child_columns.some(column => !nullableFk(table, column))).every(r => !transformed.has(r.parent) || inserted.has(r.parent)));
    if (index < 0) throw new Error("Required foreign-key cycle detected; import rolled back.");
    const [table] = pending.splice(index, 1);
    stage = `inserting ${table}`;
    const groups = new Map();
    for (const row of transformed.get(table)) {
      const key = JSON.stringify(Object.keys(row).sort());
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(Object.fromEntries(Object.entries(row).map(([column, value]) => [column, nullableFk(table, column) ? null : value])));
    }
    for (const [key, rows] of groups) {
      const keys = JSON.parse(key), names = keys.map(quote).join(",");
      const suffix = table === "plan_catalog" ? " ON CONFLICT (plan_key) DO NOTHING" : "";
      // PostgreSQL performs schema-aware JSON/array/date conversion. Batches
      // avoid one remote database round trip per individual historical row.
      for (let offset = 0; offset < rows.length; offset += 100) {
        await target.query(`INSERT INTO public.${quote(table)} (${names}) SELECT ${names} FROM jsonb_populate_recordset(NULL::public.${quote(table)},$1::jsonb)${suffix}`, [JSON.stringify(rows.slice(offset, offset + 100))]);
      }
    }
    inserted.add(table);
  }
  // Restore nullable links after every row exists, including self/circular links.
  for (const [table, rows] of transformed) {
    stage = `restoring ${table} relationships`;
    const columnsToRestore = tableColumns(table).map(column => column.column_name).filter(key => nullableFk(table, key));
    if (!columnsToRestore.length) continue;
    const originals = new Map(snapshots.get(table).map(row => [ids.get(row.id), row]));
    const updates = [];
    for (const row of rows) {
      const update = { id: row.id };
      for (const key of columnsToRestore) {
        // External platform staff or unrelated records are not imported.
        update[key] = row[key] != null && ids.has(originals.get(row.id)?.[key]) ? row[key] : null;
      }
      updates.push(update);
    }
    await target.query(`UPDATE public.${quote(table)} t SET ${columnsToRestore.map(key => `${quote(key)}=v.${quote(key)}`).join(",")} FROM jsonb_populate_recordset(NULL::public.${quote(table)},$1::jsonb) v WHERE t.id=v.id`, [JSON.stringify(updates)]);
  }
  for (const [table, rows] of transformed) {
    stage = `verifying ${table} counts`;
    if (table === "plan_catalog") continue;
    const count = await target.query(`SELECT count(*)::int AS n FROM public.${quote(table)} WHERE id=ANY($1::uuid[])`, [rows.map(row => row.id)]);
    if (count.rows[0].n !== rows.length) throw new Error("Copied record count mismatch.");
  }
  await target.query("COMMIT"); committed = true;
  console.log(JSON.stringify({ copied: Object.fromEntries([...transformed].map(([table, rows]) => [table, rows.length])), copiedFiles: createdFiles.length, isolatedCustomerLinks, productionReadOnly: true, liveCredentialsCopied: false, testPasswordSet: true }));
} catch (error) {
  await target.query("ROLLBACK").catch(() => {});
  if (!productionFinished) await source.query("ROLLBACK").catch(() => {});
  if (!committed) await Promise.allSettled(createdFiles.map(file => file.delete()));
  // Do not log PostgreSQL detail/query/row values; these can contain customer PII.
  console.error("Workshop copy failed; no workshop records committed.", { stage, code: error.code || error.name, constraint: error.constraint });
  process.exitCode = 1;
} finally {
  await Promise.all([source.end(), target.end()]);
}
