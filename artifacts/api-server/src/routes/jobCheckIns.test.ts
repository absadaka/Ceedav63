import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const mock = vi.hoisted(() => ({
  rows: [] as unknown[][],
  upload: vi.fn(),
  normalize: vi.fn(),
}));
vi.mock("@workspace/db", () => ({
  db: { select: () => ({
    from: () => ({ where: () => ({ limit: async () => mock.rows.shift() ?? [] }) }),
  }) },
  jobsTable: {}, jobNotesTable: {}, jobStatusHistoryTable: {},
  clientsTable: {}, vehiclesTable: {}, usersTable: {},
  bookingsTable: {}, bookingActivityTable: {},
}));
vi.mock("drizzle-orm", () => ({ and: vi.fn(), eq: vi.fn(), inArray: vi.fn() }));
vi.mock("../lib/objectStorage.js", () => ({
  ObjectStorageService: class {
    getObjectEntityUploadURL = mock.upload;
    normalizeObjectEntityPath = mock.normalize;
  },
}));
vi.mock("../lib/jobMileage.js", () => ({ applyJobMileage: vi.fn(), MileageError: class extends Error {} }));
import router from "./jobCheckIns";

const app = express();
app.use(express.json());
app.use((req: any, _res, next) => {
  req.user = { id: "fixture-user", tenantId: "fixture-tenant" };
  req.log = { error: vi.fn(), warn: vi.fn() };
  next();
});
app.use("/jobs/:id/check-in", router);
const path = "/jobs/11111111-1111-4111-8111-111111111111/check-in/uploads";

describe("initial check-in photo and signature upload eligibility", () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    mock.rows = [];
    mock.upload.mockReset().mockResolvedValue("https://example.invalid/fictional-upload");
    mock.normalize.mockReset().mockReturnValue("/objects/uploads/11111111-1111-4111-8111-111111111111");
    vi.stubEnv("SESSION_SECRET", "fictional-test-signing-key");
  });
  it.each([
    { type: "express_job", status: "waiting" },
    { type: "service_job", status: "new" },
  ])("allows a fresh initial check-in: %j", async job => {
    mock.rows = [[job], []];
    const result = await request(app).post(path).expect(200);
    expect(result.body.objectPath).toMatch(/^\/objects\/uploads\//);
    expect(result.body.ticket).toBeTruthy();
    expect(mock.upload).toHaveBeenCalledTimes(1);
  });
  it("refuses more uploads after Express check-in was saved even while still Checked-in", async () => {
    mock.rows = [[{ type: "express_job", status: "waiting" }], [{ id: "saved-intake" }]];
    await request(app).post(path).expect(409);
    expect(mock.upload).not.toHaveBeenCalled();
  });
  it.each([
    { type: "express_job", status: "on_hold" },
    { type: "express_job", status: "completed" },
    { type: "express_job", status: "invoiced" },
    { type: "service_job", status: "waiting" },
  ])("does not reopen check-in for later stages: %j", async job => {
    mock.rows = [[job]];
    await request(app).post(path).expect(409);
    expect(mock.upload).not.toHaveBeenCalled();
  });
  it("does not issue upload links for missing or inaccessible jobs", async () => {
    mock.rows = [[]];
    await request(app).post(path).expect(404);
    expect(mock.upload).not.toHaveBeenCalled();
  });
});
