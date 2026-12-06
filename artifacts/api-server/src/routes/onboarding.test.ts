import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const fake = vi.hoisted(() => {
  type Row = Record<string, any>;
  type State = { tenants: Row[]; users: Row[]; catalog: Row[]; categories: Row[]; audit: Row[]; deliveries: Row[] };
  const tables = {
    tenants: { key: "tenants", id: "id", slug: "slug" },
    users: { key: "users", id: "id", email: "email" },
    catalog: { key: "catalog" },
    categories: { key: "categories" },
    audit: { key: "audit" },
    deliveries: { key: "deliveries" },
    plans: { key: "plans", plan_key: "plan_key", is_active: "is_active" },
  };
  const state = {
    saved: { tenants: [], users: [], catalog: [], categories: [], audit: [], deliveries: [] } as State,
    fail: "" as string,
    nextId: 0,
    tail: Promise.resolve(),
    emailGate: null as null | { remaining: number; ready: Promise<void>; release: () => void },
    slugGate: null as null | { remaining: number; ready: Promise<void>; release: () => void },
    slugConflicts: 0,
    uniqueFailure: null as null | { table: string; error: unknown },
    plans: [
      { plan_key: "professional", is_active: true, monthly_price: "49", monthly_job_limit: null as number | null, sort_order: 1 },
      { plan_key: "custom-plan", is_active: true, monthly_price: "19", monthly_job_limit: 30 as number | null, sort_order: 0 },
    ],
  };
  function selectFrom(getState: () => State) {
    return () => ({
      from: (table: { key: string }) => ({
        where: (predicate: { column: string; value: unknown }) => ({
          then: (resolve: any, reject: any) => Promise.resolve(
            (table.key === "plans" ? state.plans : getState()[table.key as keyof State])
              .filter((row: Row) => row[predicate.column] === predicate.value),
          ).then(resolve, reject),
          limit: async () => {
            const rows = table.key === "plans"
              ? state.plans
              : getState()[table.key as keyof State];
            const matches = rows.filter((row: Row) => row[predicate.column] === predicate.value);
            // Force both preflight lookups to finish before either can create
            // an account; otherwise the test may only cover the easy 409 path.
            const gate = table.key === "users" ? state.emailGate
              : table.key === "tenants" ? state.slugGate : null;
            if (gate) {
              if (--gate.remaining === 0) {
                if (table.key === "users") state.emailGate = null;
                else state.slugGate = null;
                gate.release();
              }
              await gate.ready;
            }
            return matches;
          },
        }),
      }),
    });
  }
  const outsideInsert = vi.fn(() => { throw new Error("Write escaped the transaction"); });
  const transaction = vi.fn(async (fn: (tx: any) => Promise<any>) => {
    // Reads can race. Serialize only once writes begin, like PostgreSQL's
    // conflicting unique-index inserts, checking against the latest commit.
    let release: (() => void) | undefined;
    let pending: State | undefined;
    async function writeState() {
      if (!pending) {
        const previous = state.tail;
        state.tail = new Promise<void>((resolve) => { release = resolve; });
        await previous;
        pending = structuredClone(state.saved);
      }
      return pending;
    }
    const tx = {
        committed: false,
        select: selectFrom(() => pending ?? state.saved),
        insert: (table: { key: keyof State }) => ({
          values: (values: Row | Row[]) => {
            const write = async () => {
              const pending = await writeState();
              if (state.fail === table.key) throw new Error(`Failed ${table.key}`);
              if (state.uniqueFailure?.table === table.key) throw state.uniqueFailure.error;
              const rows = (Array.isArray(values) ? values : [values])
                .map((value) => ({ id: `new-${++state.nextId}`, ...value }));
              if (table.key === "tenants" && rows.some((row) =>
                pending.tenants.some((tenant) => tenant.slug === row.slug))) {
                state.slugConflicts++;
                throw Object.assign(new Error("Failed query"), {
                  cause: { code: "23505", constraint: "tenants_slug_unique" },
                });
              }
              if (table.key === "users" && rows.some((row) =>
                pending.users.some((user) => user.email === row.email))) {
                throw Object.assign(new Error("Failed query"), {
                  cause: { code: "23505", constraint: "users_email_unique" },
                });
              }
              pending[table.key].push(...rows);
              return rows;
            };
            // Drizzle inserts are lazy/thenable, with or without returning().
            return { returning: write, then: (resolve: any, reject: any) => write().then(resolve, reject) };
          },
        }),
    };
    try {
      const result = await fn(tx);
      if (state.fail === "commit") throw new Error("Commit failed");
      if (pending) state.saved = pending;
      tx.committed = true;
      return result;
    } finally {
      release?.();
    }
  });
  return {
    tables, state, transaction, outsideInsert,
    select: selectFrom(() => state.saved),
    notify: vi.fn(),
    kick: vi.fn(),
    warn: vi.fn(),
  };
});

vi.mock("@workspace/db", () => ({
  db: { select: fake.select, insert: fake.outsideInsert, transaction: fake.transaction },
  tenantsTable: fake.tables.tenants,
  usersTable: fake.tables.users,
  catalogItemsTable: fake.tables.catalog,
  planCatalogTable: fake.tables.plans,
  tenantShopCategoriesTable: fake.tables.categories,
  auditLogsTable: fake.tables.audit,
}));
vi.mock("drizzle-orm", () => ({
  eq: (column: string, value: unknown) => ({ column, value }),
  sql: vi.fn(),
}));
vi.mock("../services/verificationEmails.js", () => ({
  queueVerificationEmail: fake.notify,
  kickVerificationEmailDelivery: fake.kick,
}));
vi.mock("../middleware/rateLimit.js", () => ({
  onboardingLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import onboardingRouter from "./onboarding.js";
import { starterCatalog } from "@workspace/api-zod/starter-catalog";

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.log = { warn: fake.warn } as unknown as typeof req.log;
  next();
});
app.use("/api", onboardingRouter);
app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(500).json({ error: "Internal server error." });
});

const payload = () => ({
  owner: { name: " Test Owner ", email: " OWNER@example.test ", password: "test-password" },
  shop: { name: "Test Workshop", type: "auto_mechanical", country: "AE" },
  locale: { timezone: "Asia/Dubai", currency: "AED", locale: "en" },
  plan: "custom-plan",
  services: [{ name: "Oil change", type: "labour", unit_price: "75.00" }],
});
const signup = (body: Record<string, any> = payload()) => request(app).post("/api/onboarding").send(body);
function barrier() {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  return { remaining: 2, ready, release };
}
let original: typeof fake.state.saved;

describe("specialty catalogue creation", () => {
  it("seeds omitted catalogues with specialty defaults in the selected currency", async () => {
    const body: Record<string, any> = payload();
    body.shop = { ...body.shop, categories: ["car_care_detailing"] };
    body.locale.currency = "GBP";
    delete body.services;
    expect((await signup(body)).status).toBe(201);
    expect(fake.state.saved.catalog.slice(1)).toHaveLength(30);
    expect(fake.state.saved.catalog[1]).toMatchObject({
      name: "Exterior hand wash", unit_price: "11.85", type: "labour",
    });
    expect(fake.state.saved.catalog.filter(row => row.type === "part")).toHaveLength(15);
  });
  it("keeps owner edits, removes duplicate submitted items, and respects an explicit empty catalogue", async () => {
    const body = payload();
    body.services = [{ ...body.services[0], name: "My own service", unit_price: "88.00" },
      { ...body.services[0], name: "My own service", unit_price: "88.00" }];
    expect((await signup(body)).status).toBe(201);
    expect(fake.state.saved.catalog.slice(1)).toHaveLength(1);
    expect(fake.state.saved.catalog[1].unit_price).toBe("88.00");
  });
  it("does not replace an explicitly empty catalogue with defaults", async () => {
    expect((await signup({ ...payload(), services: [] })).status).toBe(201);
    expect(fake.state.saved.catalog).toEqual(original.catalog);
  });
  it("combines multiple specialties without duplicate stock or services", async () => {
    const categories = ["general_auto_repair", "auto_mechanical"] as const;
    const body: Record<string, any> = payload();
    body.shop.categories = categories;
    delete body.services;
    expect((await signup(body)).status).toBe(201);
    expect(fake.state.saved.catalog.slice(1)).toHaveLength(starterCatalog(categories, "AED").length);
    expect(fake.state.saved.catalog.slice(1).length).toBeLessThan(40);
  });
  it.each(["-1", "NaN", "Infinity", "1.234", "10000000000.00"])("rejects unsafe price %s before creating a tenant", async price => {
    const body = payload(); body.services[0].unit_price = price;
    expect((await signup(body)).status).toBe(400);
    expect(fake.transaction).not.toHaveBeenCalled();
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  fake.state.saved = {
    tenants: [{ id: "existing-shop", slug: "existing-shop", name: "Untouched" }],
    users: [{ id: "existing-owner", tenant_id: "existing-shop", email: "existing@example.test" }],
    catalog: [{ id: "existing-service", tenant_id: "existing-shop", name: "Untouched" }],
    categories: [{ tenant_id: "existing-shop", category_key: "mobile_mechanics" }],
    audit: [],
    deliveries: [],
  };
  original = structuredClone(fake.state.saved);
  fake.state.fail = "";
  fake.state.nextId = 0;
  fake.state.tail = Promise.resolve();
  fake.state.emailGate = null;
  fake.state.slugGate = null;
  fake.state.slugConflicts = 0;
  fake.state.uniqueFailure = null;
  fake.state.plans = [
    { plan_key: "professional", is_active: true, monthly_price: "49", monthly_job_limit: null, sort_order: 1 },
    { plan_key: "custom-plan", is_active: true, monthly_price: "19", monthly_job_limit: 30, sort_order: 0 },
  ];
  fake.notify.mockImplementation(async (tx, userId) => {
    expect(tx.committed).toBe(false);
    await tx.insert(fake.tables.deliveries).values({ user_id: userId });
  });
  fake.kick.mockImplementation((userId) => {
    const queueCall = fake.notify.mock.calls.find(call => call[1] === userId);
    expect(queueCall?.[0].committed).toBe(true);
    expect(fake.state.saved.users.some(user => user.id === userId)).toBe(true);
    expect(fake.state.saved.deliveries.some(delivery => delivery.user_id === userId)).toBe(true);
  });
});

describe("POST /api/onboarding atomic creation", () => {
  it.each([
    ["Test Workshop", "Test Workshop", "test-workshop"],
    ["Test Workshop!", "test-workshop", "test-workshop"],
    ["维修", "تصليح", "workshop"],
    ["Existing Shop", "Existing Shop", "existing-shop-1"],
  ])("retries a forced slug race between %s and %s", async (firstName, secondName, firstSlug) => {
    fake.state.slugGate = barrier();
    const first = payload();
    first.shop.name = firstName;
    const second = payload();
    second.shop.name = secondName;
    second.owner.email = "other@example.test";

    const responses = await Promise.all([signup(first), signup(second)]);
    expect(responses.map(response => response.status)).toEqual([201, 201]);
    expect(fake.state.slugConflicts).toBe(1);
    expect(fake.transaction).toHaveBeenCalledTimes(3);
    const slugs = responses.map(response => response.body.slug);
    expect(new Set(slugs).size).toBe(2);
    expect(slugs).toContain(firstSlug);
    expect(slugs).toContain(firstSlug === "existing-shop-1" ? "existing-shop-2" : `${firstSlug}-1`);
    expect(fake.state.saved.tenants).toHaveLength(3);
    expect(fake.state.saved.users).toHaveLength(3);
    expect(fake.state.saved.catalog).toHaveLength(3);
    expect(fake.state.saved.categories).toHaveLength(3);
    expect(fake.state.saved.deliveries).toHaveLength(2);
    for (const response of responses) {
      const { tenantId, userId, slug } = response.body;
      expect(response.body.redirectTo).toBe(`/dashboard?tenant=${slug}`);
      expect(fake.state.saved.users.find(user => user.id === userId)?.tenant_id).toBe(tenantId);
      expect(fake.state.saved.catalog.find(item => item.tenant_id === tenantId)?.created_by).toBe(userId);
      expect(fake.notify).toHaveBeenCalledWith(
        expect.any(Object), userId, expect.any(String), "Test Owner", tenantId, expect.any(String), slug,
      );
      expect(fake.kick).toHaveBeenCalledWith(userId);
    }
    expect(fake.notify).toHaveBeenCalledTimes(2);
    expect(fake.kick).toHaveBeenCalledTimes(2);
    for (const key of ["tenants", "users", "catalog", "categories"] as const) {
      expect(fake.state.saved[key][0]).toEqual(original[key][0]);
    }
    expect(fake.outsideInsert).not.toHaveBeenCalled();
  });

  it("still returns the email conflict after a same-name, same-email race", async () => {
    fake.state.emailGate = barrier();
    fake.state.slugGate = barrier();
    const responses = await Promise.all([signup(), signup()]);
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    expect(responses.find(response => response.status === 409)?.body).toEqual({
      error: "An account with this email already exists",
    });
    expect(fake.state.slugConflicts).toBe(1);
    expect(fake.transaction).toHaveBeenCalledTimes(3);
    expect(fake.state.saved.tenants).toHaveLength(2);
    expect(fake.state.saved.users).toHaveLength(2);
    expect(fake.state.saved.catalog).toHaveLength(2);
    expect(fake.state.saved.categories).toHaveLength(2);
    expect(fake.state.saved.deliveries).toHaveLength(1);
    expect(fake.notify).toHaveBeenCalledOnce();
    expect(fake.kick).toHaveBeenCalledOnce();
  });

  it.each([false, true])("bounds slug retries with a wrapped error: %s", async wrapped => {
    const error = Object.assign(new Error("Duplicate slug"), {
      code: "23505", constraint: "tenants_slug_unique",
    });
    fake.state.uniqueFailure = { table: "tenants", error: wrapped ? new Error("Failed query", { cause: error }) : error };
    expect((await signup()).status).toBe(500);
    expect(fake.transaction).toHaveBeenCalledTimes(5);
    expect(fake.state.saved).toEqual(original);
    expect(fake.notify).not.toHaveBeenCalled();
  });

  it.each([
    ["tenants", "23505", "tenants_other_unique"],
    ["users", "23505", "users_other_unique"],
    ["catalog", "23505", "catalog_items_tenant_sku_unique"],
    ["tenants", "23503", "tenants_slug_unique"],
  ])("does not retry unrelated %s errors (%s, %s)", async (table, code, constraint) => {
    fake.state.uniqueFailure = {
      table, error: new Error("Failed query", { cause: { code, constraint } }),
    };
    expect((await signup()).status).toBe(500);
    expect(fake.transaction).toHaveBeenCalledOnce();
    expect(fake.state.saved).toEqual(original);
    expect(fake.notify).not.toHaveBeenCalled();
  });

  it.each(["independent", "2_5", "6_10", "11_20", "20_plus"])("saves %s without prices, invented headcounts or changes to existing trials", async team_size => {
    fake.state.saved.tenants[0].trial_ends_at = new Date("2027-01-01T00:00:00Z");
    const existing = structuredClone(fake.state.saved.tenants[0]);
    const body: Record<string, any> = payload();
    delete body.plan;
    body.shop.team_size = team_size;
    const before = Date.now();
    const response = await signup(body);
    expect(response.status).toBe(201);
    const tenant = fake.state.saved.tenants[1];
    expect(tenant.plan).toBe("professional");
    expect(tenant.trial_ends_at.getTime()).toBeGreaterThanOrEqual(before + 7 * 86400000);
    expect(tenant.trial_ends_at.getTime()).toBeLessThanOrEqual(Date.now() + 7 * 86400000);
    expect(fake.state.saved.audit[0]).toMatchObject({
      tenant_id: tenant.id, user_id: response.body.userId, action: "workshop.signup", meta: { team_size },
    });
    expect(fake.state.saved.tenants[0]).toEqual(existing);
    expect(fake.state.saved.audit[0].meta).not.toHaveProperty("workers");
  });

  it("selects a catalog capability, not a hard-coded plan key", async () => {
    fake.state.plans[0].plan_key = "full-workshop-access";
    const body: Record<string, any> = payload();
    delete body.plan;
    expect((await signup(body)).status).toBe(201);
    expect(fake.state.saved.tenants[1].plan).toBe("full-workshop-access");
  });

  it("fails explicitly when no active trial plan is available", async () => {
    fake.state.plans.forEach(plan => { plan.is_active = false; });
    const body: Record<string, any> = payload();
    delete body.plan;
    expect((await signup(body)).status).toBe(503);
    expect(fake.state.saved).toEqual(original);
  });

  it.each(["", "100", "2-5", 4, null])("rejects an invalid team size %s without any writes", async team_size => {
    const body = payload();
    expect((await signup({ ...body, shop: { ...body.shop, team_size } })).status).toBe(400);
    expect(fake.transaction).not.toHaveBeenCalled();
  });

  it("rolls back signup if saving the team-size selection fails", async () => {
    fake.state.fail = "audit";
    const body = payload();
    expect((await signup({ ...body, shop: { ...body.shop, team_size: "2_5" } })).status).toBe(500);
    expect(fake.state.saved).toEqual(original);
    expect(fake.notify).not.toHaveBeenCalled();
  });

  it.each([
    { categories: ["auto_mechanical"] },
    { categories: ["general_auto_repair", "ev_hybrid_specialists", "mobile_mechanics"] },
  ])("saves selected categories on the newly created tenant", async ({ categories }) => {
    const body = payload();
    const response = await signup({ ...body, shop: { name: body.shop.name, categories, country: "AE" } });
    expect(response.status).toBe(201);
    expect(fake.state.saved.categories.filter(row => row.tenant_id === response.body.tenantId)
      .map(row => row.category_key)).toEqual(categories);
    expect(fake.state.saved.categories[0]).toEqual(original.categories[0]);
    expect(fake.state.saved.tenants).toHaveLength(2);
  });

  it.each([[], ["unknown"], ["auto_mechanical", "auto_mechanical"], "auto_mechanical", null].map(categories => ({ categories })))(
    "rejects invalid category selections without creating anything", async ({ categories }) => {
      const body = payload();
      const response = await signup({ ...body, shop: { ...body.shop, categories } });
      expect(response.status).toBe(400);
      expect(fake.state.saved).toEqual(original);
      expect(fake.transaction).not.toHaveBeenCalled();
    },
  );

  it("rolls back tenant creation if category persistence fails", async () => {
    fake.state.fail = "categories";
    expect((await signup()).status).toBe(500);
    expect(fake.state.saved).toEqual(original);
    expect(fake.notify).not.toHaveBeenCalled();
  });

  it("commits tenant, owner, catalog and delivery intent before starting delivery", async () => {
    const response = await signup();
    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      success: true, slug: "test-workshop", tenantId: expect.any(String),
      userId: expect.any(String), redirectTo: "/dashboard?tenant=test-workshop",
    });
    const tenant = fake.state.saved.tenants[1];
    const owner = fake.state.saved.users[1];
    expect(tenant).toMatchObject({ plan: "custom-plan", status: "trial", email: "owner@example.test" });
    expect(owner).toMatchObject({
      tenant_id: tenant.id, email: "owner@example.test", name: "Test Owner",
      role: "owner", email_verified: false, is_active: true,
    });
    expect(owner.password_hash).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);
    expect(fake.state.saved.catalog[1]).toMatchObject({ tenant_id: tenant.id, created_by: owner.id });
    expect(fake.notify).toHaveBeenCalledExactlyOnceWith(
      expect.any(Object), owner.id, owner.email, owner.name, tenant.id, tenant.name, tenant.slug,
    );
    expect(fake.kick).toHaveBeenCalledExactlyOnceWith(owner.id);
    expect(fake.state.saved.deliveries).toHaveLength(1);
    expect(fake.outsideInsert).not.toHaveBeenCalled();
    expect(fake.state.saved.tenants[0]).toEqual(original.tenants[0]);
    expect(fake.state.saved.users[0]).toEqual(original.users[0]);
    expect(fake.state.saved.catalog[0]).toEqual(original.catalog[0]);
  });

  it.each(["tenants", "users", "catalog", "deliveries", "commit"])(
    "rolls back on %s failure, leaves existing records untouched, and allows retry",
    async (failure) => {
      fake.state.fail = failure;
      expect((await signup()).status).toBe(500);
      expect(fake.state.saved).toEqual(original);
      expect(fake.kick).not.toHaveBeenCalled();
      expect(fake.outsideInsert).not.toHaveBeenCalled();
      fake.state.fail = "";
      expect((await signup()).status).toBe(201);
      expect(fake.state.saved.tenants).toHaveLength(2);
    },
  );

  it("returns 409 for concurrent normalized-email signups without an orphan tenant", async () => {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    fake.state.emailGate = { remaining: 2, ready, release };
    const other = payload();
    other.owner.email = "owner@example.test";
    other.shop.name = "Another Workshop";
    const responses = await Promise.all([signup(), signup(other)]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(responses.find((response) => response.status === 409)?.body).toEqual({
      error: "An account with this email already exists",
    });
    expect(fake.transaction).toHaveBeenCalledTimes(2);
    expect(fake.state.saved.tenants).toHaveLength(2);
    expect(fake.state.saved.users).toHaveLength(2);
    expect(fake.state.saved.catalog).toHaveLength(2);
    expect(fake.notify).toHaveBeenCalledOnce();
  });

  it("rejects an existing email before opening a transaction", async () => {
    const body = payload();
    body.owner.email = " EXISTING@example.test ";
    const response = await signup(body);
    expect(response.status).toBe(409);
    expect(fake.transaction).not.toHaveBeenCalled();
    expect(fake.state.saved).toEqual(original);
    expect(fake.notify).not.toHaveBeenCalled();
  });

  it("preserves plan validation before opening a transaction", async () => {
    const response = await signup({ ...payload(), plan: "unknown" });
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Unknown plan: unknown" });
    expect(fake.transaction).not.toHaveBeenCalled();
    expect(fake.state.saved).toEqual(original);
  });

  it("preserves required-field and password validation", async () => {
    const body = payload();
    body.owner.password = "short";
    expect((await signup(body)).status).toBe(400);
    expect((await signup({ ...payload(), shop: { ...body.shop, name: "" } })).status).toBe(400);
    expect((await signup({ ...payload(), owner: { ...body.owner, name: "" } })).status).toBe(400);
    expect(fake.transaction).not.toHaveBeenCalled();
  });

  it("allows signup without catalog items and keeps the default plan", async () => {
    const response = await signup({ ...payload(), services: [], plan: "" });
    expect(response.status).toBe(201);
    expect(fake.state.saved.tenants[1].plan).toBe("professional");
    expect(fake.state.saved.catalog).toEqual(original.catalog);
    expect(fake.notify).toHaveBeenCalledOnce();
  });

  it("rolls back signup when verification cannot be queued", async () => {
    fake.notify.mockRejectedValueOnce(new Error("Queue unavailable"));
    expect((await signup()).status).toBe(500);
    expect(fake.state.saved).toEqual(original);
    expect(fake.kick).not.toHaveBeenCalled();
  });
});
