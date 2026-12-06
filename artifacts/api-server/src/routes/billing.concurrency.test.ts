import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createRequire, isBuiltin } from "node:module";
import { build } from "esbuild";
import { getTableConfig } from "drizzle-orm/pg-core";
import { planCatalogTable, tenantsTable } from "@workspace/db/schema";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { disposablePostgres } from "./__fixtures__/disposablePostgres";

const tenantA = "00000000-0000-4000-8000-000000000001";
const tenantB = "00000000-0000-4000-8000-000000000002";
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
};
type Gate = ReturnType<typeof deferred>;
type Session = {
  id: string; customer: string; status: string; url: string; mode: string;
  client_reference_id: string; metadata: Record<string, string>;
  success_url: string; cancel_url: string; expires_at: number;
  line_items: { data: { price: { id: string } }[] };
};

describe("checkout concurrency across independent API processes and real PostgreSQL", () => {
  let postgres: Awaited<ReturnType<typeof disposablePostgres>>;
  const workers: { child: ChildProcess; port: number; pid: number }[] = [];
  const pending: Promise<unknown>[] = [];
  let sessions: Session[] = [];
  let customerCreates: string[] = [];
  let sessionCreates: string[] = [];
  let unexpected: string[] = [];
  let blockedCustomer: string | undefined;
  let gate: Gate;
  let failCreate = false;
  let stripePort: number;

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  // Real Stripe SDK traffic goes only to this HTTP fixture. No Stripe objects,
  // transaction methods, locks, or database connections are mocked.
  const stripe = createServer(async (req, res) => {
    try {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const params = new URLSearchParams(raw);
      const url = new URL(req.url!, "http://127.0.0.1");
      const customer = params.get("customer") ?? url.searchParams.get("customer") ?? "";
      if (req.method === "POST" && url.pathname === "/v1/customers") {
        const tenant = params.get("metadata[tenant_id]")!;
        customerCreates.push(tenant);
        return json(res, 200, { id: `cus_${tenant}`, object: "customer" });
      }
      if (req.method === "GET" && url.pathname === "/v1/checkout/sessions") {
        return json(res, 200, { object: "list", has_more: false, data: sessions.filter(s => s.customer === customer) });
      }
      if (req.method === "GET" && url.pathname === "/v1/subscriptions") {
        return json(res, 200, { object: "list", has_more: false, data: [] });
      }
      if (req.method === "POST" && url.pathname === "/v1/checkout/sessions") {
        sessionCreates.push(customer);
        if (customer === blockedCustomer) {
          await gate.promise;
        }
        if (failCreate && customer === blockedCustomer) {
          failCreate = false;
          return json(res, 400, { error: { type: "invalid_request_error", message: "Injected fixture failure" } });
        }
        const id = `cs_fixture_${sessions.length}`;
        const session: Session = {
          id, customer, status: "open", mode: params.get("mode")!,
          url: `https://checkout.example.invalid/${id}`,
          client_reference_id: params.get("client_reference_id")!,
          metadata: {
            tenant_id: params.get("metadata[tenant_id]")!,
            plan_key: params.get("metadata[plan_key]")!,
            billing_interval: params.get("metadata[billing_interval]")!,
          },
          success_url: params.get("success_url")!, cancel_url: params.get("cancel_url")!,
          expires_at: Math.floor(Date.now() / 1000) + 86400,
          line_items: { data: [{ price: { id: params.get("line_items[0][price]")! } }] },
        };
        sessions.unshift(session);
        return json(res, 200, session);
      }
      unexpected.push(`${req.method} ${url.pathname}`);
      json(res, 500, { error: { message: "Unexpected fixture request" } });
    } catch (error) {
      unexpected.push(String(error));
      json(res, 500, { error: { message: "Fixture handler failed" } });
    }
  });

  function checkout(worker: number, tenant: string, route = "checkout") {
    const response = (async () => {
      const res = await fetch(`http://127.0.0.1:${workers[worker].port}/api/billing/${route}`, {
        method: "POST", headers: { "content-type": "application/json", "x-fixture-tenant": tenant },
        body: JSON.stringify({ plan_key: "professional" }), signal: AbortSignal.timeout(12_000),
      });
      return { status: res.status, body: await res.json() as { url?: string; error?: string } };
    })();
    // Also observe failures while an assertion is waiting for PostgreSQL.
    pending.push(response.catch(() => {}));
    return response;
  }

  async function locks() {
    return (await postgres.pool.query<{ pid: number; granted: boolean; application_name: string }>(`
      SELECT l.pid, l.granted, a.application_name
      FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory' AND a.application_name LIKE 'billing-fixture-%'
    `)).rows;
  }

  beforeAll(async () => {
    postgres = await disposablePostgres();
    // Generate the two read/write table shapes from the real Drizzle columns.
    // Constraints unrelated to checkout are intentionally omitted: this is not
    // a migration test and must never seed the full application database.
    for (const table of [tenantsTable, planCatalogTable]) {
      const config = getTableConfig(table);
      const columns = config.columns.map(column => {
        const type = column.enumValues?.length ? "text" : column.getSQLType();
        return `"${column.name}" ${type}${column.primary ? " PRIMARY KEY" : ""}`;
      });
      await postgres.pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    await postgres.pool.query(`INSERT INTO plan_catalog
      (id, plan_key, is_active, monthly_job_limit, stripe_monthly_price_id, stripe_annual_price_id)
      VALUES ('00000000-0000-4000-8000-000000000003', 'professional', true, NULL, 'price_fixture_monthly', 'price_fixture_annual')`);
    await new Promise<void>(resolve => stripe.listen(0, "127.0.0.1", resolve));
    stripePort = (stripe.address() as { port: number }).port;

    const outfile = join(postgres.directory, "billing-worker.mjs");
    const fixtures = fileURLToPath(new URL("./__fixtures__/", import.meta.url));
    await build({
      entryPoints: [join(fixtures, "billingProcess.ts")], outfile, bundle: true,
      platform: "node", format: "esm", packages: "external",
      plugins: [{
        name: "isolated-billing-dependencies",
        setup(builder) {
          builder.onResolve({ filter: /^@workspace\/db\/schema$/ }, () => ({
            path: fileURLToPath(import.meta.resolve("@workspace/db/schema")),
          }));
          builder.onResolve({ filter: /^@workspace\/db$|\/stripeClient\.js$/ }, () => ({
            path: join(fixtures, "billingDependencies.ts"),
          }));
          // Resolve packages from each source file's workspace, not from /tmp.
          builder.onResolve({ filter: /^[^./]/ }, args => ({
            path: isBuiltin(args.path) ? args.path : createRequire(args.importer).resolve(args.path),
            external: true,
          }));
        },
      }],
    });
    for (let index = 0; index < 2; index++) {
      const child = fork(outfile, [], {
        execArgv: [], silent: true,
        env: {
          PATH: process.env.PATH, NODE_ENV: "test",
          BILLING_FIXTURE_DATABASE: postgres.connectionString,
          BILLING_FIXTURE_PROCESS: `billing-fixture-${index}`,
          BILLING_FIXTURE_STRIPE_PORT: String(stripePort),
        },
      });
      let output = "";
      child.stdout!.on("data", chunk => { output += chunk; });
      child.stderr!.on("data", chunk => { output += chunk; });
      const worker = { child, port: 0, pid: child.pid! };
      workers.push(worker);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Worker startup timed out: ${output}`)), 15_000);
        child.once("exit", code => { clearTimeout(timer); reject(new Error(`Worker exited ${code}: ${output}`)); });
        child.once("message", (message: { port: number; pid: number }) => {
          clearTimeout(timer);
          worker.port = message.port;
          worker.pid = message.pid;
          resolve();
        });
      });
    }
    expect(workers[0].pid).not.toBe(workers[1].pid);
  }, 45_000);

  beforeEach(async () => {
    sessions = []; customerCreates = []; sessionCreates = []; unexpected = [];
    gate = deferred(); failCreate = false;
    blockedCustomer = `cus_${tenantA}`;
    await postgres.pool.query("TRUNCATE tenants");
    await postgres.pool.query(`INSERT INTO tenants (id, slug, name, plan, status)
      VALUES ($1, 'fixture-a', 'Synthetic A', 'starter', 'trial'),
             ($2, 'fixture-b', 'Synthetic B', 'starter', 'trial')`, [tenantA, tenantB]);
  });

  afterEach(async () => {
    gate?.resolve();
    // Do not truncate/reseed while a failed assertion's requests are still running.
    await Promise.all(pending.splice(0));
  }, 15_000);

  afterAll(async () => {
    gate?.resolve();
    for (const { child } of workers) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const exited = once(child, "exit");
      const timer = setTimeout(() => child.kill("SIGKILL"), 2_000);
      if (child.connected) child.send("stop");
      else child.kill("SIGTERM");
      await exited;
      clearTimeout(timer);
    }
    stripe.closeAllConnections();
    if (stripe.listening) await new Promise<void>(resolve => stripe.close(() => resolve()));
    await postgres?.stop();
  }, 20_000);

  it("serializes the same tenant across both routes and creates only one customer and payable session", async () => {
    const first = checkout(0, tenantA);
    try {
      await expect.poll(() => sessionCreates).toEqual([`cus_${tenantA}`]);
      const second = checkout(1, tenantA, "upgrade");
      await expect.poll(async () => (await locks()).filter(l => !l.granted).length).toBe(1);
      const rows = await locks();
      expect(rows.filter(l => l.granted)).toHaveLength(1);
      expect(new Set(rows.map(l => l.pid)).size).toBe(2);
      expect(new Set(rows.map(l => l.application_name)).size).toBe(2);
      expect(customerCreates).toEqual([tenantA]);
      gate.resolve();
      const results = await Promise.all([first, second]);
      expect(results.map(r => r.status)).toEqual([200, 200]);
      expect(results[1].body).toEqual(results[0].body);
      expect(sessionCreates).toEqual([`cus_${tenantA}`]);
      expect(sessions.filter(s => s.status === "open")).toHaveLength(1);
      expect(customerCreates).toEqual([tenantA]);
      const tenant = await postgres.pool.query("SELECT stripe_customer_id FROM tenants WHERE id = $1", [tenantA]);
      expect(tenant.rows[0].stripe_customer_id).toBe(`cus_${tenantA}`);
      await expect.poll(locks).toEqual([]);
      expect(unexpected).toEqual([]);
    } finally { gate.resolve(); await first; }
  }, 20_000);

  it("lets a different tenant finish while the first tenant is still holding its lock", async () => {
    const first = checkout(0, tenantA);
    try {
      await expect.poll(() => sessionCreates).toEqual([`cus_${tenantA}`]);
      const second = await checkout(1, tenantB, "upgrade");
      expect(second.status).toBe(200);
      expect(sessions.map(s => s.customer)).toEqual([`cus_${tenantB}`]);
      expect((await locks()).filter(l => l.granted)).toHaveLength(1);
      gate.resolve();
      expect((await first).status).toBe(200);
      expect(sessions.filter(s => s.status === "open")).toHaveLength(2);
      expect(new Set(sessions.map(s => s.customer)).size).toBe(2);
      await expect.poll(locks).toEqual([]);
      expect(unexpected).toEqual([]);
    } finally { gate.resolve(); await first; }
  }, 20_000);

  it("rolls back a failed transaction and releases its lock so the other process can retry", async () => {
    failCreate = true;
    const first = checkout(0, tenantA);
    try {
      await expect.poll(() => sessionCreates).toEqual([`cus_${tenantA}`]);
      const second = checkout(1, tenantA, "upgrade");
      await expect.poll(async () => (await locks()).filter(l => !l.granted).length).toBe(1);
      // Customer creation has happened but its database write is uncommitted.
      expect((await postgres.pool.query("SELECT stripe_customer_id FROM tenants WHERE id = $1", [tenantA])).rows[0].stripe_customer_id).toBeNull();
      gate.resolve();
      const results = await Promise.all([first, second]);
      expect(results.map(r => r.status)).toEqual([502, 200]);
      expect(results[0].body.error).toBeTruthy();
      // The waiter re-read the rolled-back tenant, rather than seeing a stale
      // customer id. Stripe customer idempotency is covered by the unit suite.
      expect(customerCreates).toEqual([tenantA, tenantA]);
      expect(sessionCreates).toHaveLength(2);
      expect(sessions.filter(s => s.status === "open")).toHaveLength(1);
      expect((await postgres.pool.query("SELECT stripe_customer_id FROM tenants WHERE id = $1", [tenantA])).rows[0].stripe_customer_id).toBe(`cus_${tenantA}`);
      await expect.poll(locks).toEqual([]);
      const retry = await checkout(0, tenantA);
      expect(retry).toEqual(results[1]);
      expect(sessions).toHaveLength(1);
      expect(unexpected).toEqual([]);
    } finally { gate.resolve(); await first; }
  }, 20_000);
});
