import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const fake = vi.hoisted(() => {
  type Row = Record<string, any>;
  type State = { tenants: Row[]; users: Row[]; catalog: Row[]; categories: Row[] };
  const tables = {
    tenants: { key: "tenants", id: "id", slug: "slug" },
    users: { key: "users", id: "id", email: "email" },
    catalog: { key: "catalog" },
    categories: { key: "categories" },
    plans: { key: "plans", plan_key: "plan_key" },
  };
  const state = {
    saved: { tenants: [], users: [], catalog: [], categories: [] } as State,
    fail: "" as string,
    committed: false,
    nextId: 0,
    tail: Promise.resolve(),
    emailGate: null as null | { remaining: number; ready: Promise<void>; release: () => void },
    plans: [{ plan_key: "professional" }, { plan_key: "custom-plan" }],
  };
  function selectFrom(getState: () => State) {
    return () => ({
      from: (table: { key: string }) => ({
        where: (predicate: { column: string; value: unknown }) => ({
          limit: async () => {
            const rows = table.key === "plans"
              ? state.plans
              : getState()[table.key as keyof State];
            const matches = rows.filter((row: Row) => row[predicate.column] === predicate.value);
            // Force both preflight lookups to finish before either can create
            // an account; otherwise the test may only cover the easy 409 path.
            const gate = table.key === "users" ? state.emailGate : null;
            if (gate) {
              if (--gate.remaining === 0) {
                state.emailGate = null;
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
    // Serialize commits like conflicting PostgreSQL inserts, but keep separate
    // transaction handles so using the global db for writes fails the test.
    const previous = state.tail;
    let release!: () => void;
    state.tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    const pending = structuredClone(state.saved);
    try {
      const result = await fn({
        select: selectFrom(() => pending),
        insert: (table: { key: keyof State }) => ({
          values: (values: Row | Row[]) => {
            const write = async () => {
              if (state.fail === table.key) throw new Error(`Failed ${table.key}`);
              const rows = (Array.isArray(values) ? values : [values])
                .map((value) => ({ id: `new-${++state.nextId}`, ...value }));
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
      });
      if (state.fail === "commit") throw new Error("Commit failed");
      state.saved = pending;
      state.committed = true;
      return result;
    } finally {
      release();
    }
  });
  return {
    tables, state, transaction, outsideInsert,
    select: selectFrom(() => state.saved),
    notify: vi.fn(),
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
}));
vi.mock("drizzle-orm", () => ({
  eq: (column: string, value: unknown) => ({ column, value }),
  sql: vi.fn(),
}));
vi.mock("./auth.js", () => ({ sendEmailVerification: fake.notify }));
vi.mock("../middleware/rateLimit.js", () => ({
  onboardingLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import onboardingRouter from "./onboarding.js";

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
let original: typeof fake.state.saved;

beforeEach(() => {
  vi.clearAllMocks();
  fake.state.saved = {
    tenants: [{ id: "existing-shop", slug: "existing-shop", name: "Untouched" }],
    users: [{ id: "existing-owner", tenant_id: "existing-shop", email: "existing@example.test" }],
    catalog: [{ id: "existing-service", tenant_id: "existing-shop", name: "Untouched" }],
    categories: [{ tenant_id: "existing-shop", category_key: "mobile_mechanics" }],
  };
  original = structuredClone(fake.state.saved);
  fake.state.fail = "";
  fake.state.committed = false;
  fake.state.nextId = 0;
  fake.state.tail = Promise.resolve();
  fake.state.emailGate = null;
  fake.notify.mockImplementation(async () => {
    expect(fake.state.committed).toBe(true);
    expect(fake.state.saved.tenants).toHaveLength(2);
    expect(fake.state.saved.users).toHaveLength(2);
  });
});

describe("POST /api/onboarding atomic creation", () => {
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

  it("commits tenant, owner and catalog before sending verification", async () => {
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
      owner.id, owner.email, owner.name, tenant.id, tenant.name, tenant.slug,
    );
    expect(fake.outsideInsert).not.toHaveBeenCalled();
    expect(fake.state.saved.tenants[0]).toEqual(original.tenants[0]);
    expect(fake.state.saved.users[0]).toEqual(original.users[0]);
    expect(fake.state.saved.catalog[0]).toEqual(original.catalog[0]);
  });

  it.each(["tenants", "users", "catalog", "commit"])(
    "rolls back on %s failure, leaves existing records untouched, and allows retry",
    async (failure) => {
      fake.state.fail = failure;
      expect((await signup()).status).toBe(500);
      expect(fake.state.saved).toEqual(original);
      expect(fake.notify).not.toHaveBeenCalled();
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

  it("does not undo successful signup when the email provider fails", async () => {
    fake.notify.mockRejectedValueOnce(new Error("Provider unavailable"));
    expect((await signup()).status).toBe(201);
    expect(fake.state.saved.tenants).toHaveLength(2);
    expect(fake.state.saved.users).toHaveLength(2);
    expect(fake.warn).toHaveBeenCalledOnce();
  });
});
