import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  reserve: vi.fn(), consume: vi.fn(), save: vi.fn(), authenticated: true,
}));
vi.mock("../lib/uploadBudget.js", () => ({
  MAX_UPLOAD_BYTES: 10485760,
  reserveUpload: mocks.reserve, consumeUpload: mocks.consume,
  UploadLimitError: class extends Error {},
}));
vi.mock("../lib/objectStorage", () => ({
  ObjectStorageService: class { saveReservedUpload = mocks.save; },
  ObjectNotFoundError: class extends Error {},
}));
import router from "./storage";
import { storageUploadRouter } from "./storageUpload";
import { UploadLimitError } from "../lib/uploadBudget";

const app = express();
app.use("/api", storageUploadRouter);
app.use(express.json());
app.use((req: any, _res, next) => {
  if (mocks.authenticated) req.user = { id: "user", tenantId: "tenant" };
  next();
});
app.use("/api", router);
const endpoint = "/api/storage/uploads/request-url";
const put = "/api/storage/uploads/content?token=" + "a".repeat(64);
const metadata = { size: 3, contentType: "image/png" };
async function chunked(bytes: string) {
  return new Promise<request.Response>((resolve, reject) => {
    const upload = request(app).put(put).type("image/png");
    upload.write(Buffer.from(bytes));
    upload.end((error, response) => error ? reject(error) : resolve(response));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticated = true;
  mocks.reserve.mockResolvedValue({ token: "a".repeat(64), objectPath: "/objects/uploads/fixture" });
  mocks.consume.mockResolvedValue({ object_path: "/objects/uploads/fixture", size: 3, content_type: "image/png" });
  mocks.save.mockResolvedValue(undefined);
});
describe("bounded general upload reservations", () => {
  it("requires authentication even if mounted without tenant middleware", async () => {
    mocks.authenticated = false;
    await request(app).post(endpoint).send(metadata).expect(401);
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
  it.each([{}, { size: -1 }, { size: 0 }, { size: 1.5 }, { size: 10485761 },
    { size: "3" }, { contentType: "" }, { contentType: "x".repeat(128) },
    { name: "x".repeat(256) }, { contentType: "image/png\r\nbad" }])("rejects invalid metadata %j", async invalid => {
    await request(app).post(endpoint).send(Object.keys(invalid).length ? { ...metadata, ...invalid } : {}).expect(400);
    expect(mocks.reserve).not.toHaveBeenCalled();
  });
  it("reserves real user and tenant scope and returns no direct cloud capability", async () => {
    const result = await request(app).post(endpoint).send({ ...metadata, tenantId: "attacker" }).expect(200);
    expect(mocks.reserve).toHaveBeenCalledWith("tenant", "user", 3, "image/png");
    expect(result.body.uploadURL).toBe(put);
    expect(result.headers["cache-control"]).toBe("no-store");
  });
  it("returns 429 for quotas and fails closed on database failure", async () => {
    mocks.reserve.mockRejectedValueOnce(new UploadLimitError("Allowance reached"));
    await request(app).post(endpoint).send(metadata).expect(429);
    mocks.reserve.mockRejectedValueOnce(new Error("offline"));
    const result = await request(app).post(endpoint).send(metadata).expect(503);
    expect(result.body.uploadURL).toBeUndefined();
  });
  it("accepts the maximum 10 MiB reservation", async () => {
    await request(app).post(endpoint).send({ ...metadata, size: 10485760 }).expect(200);
    expect(mocks.reserve).toHaveBeenCalledWith("tenant", "user", 10485760, "image/png");
  });
});
describe("single-use upload receiver", () => {
  it("stores only exact-size bytes with the reserved type and path", async () => {
    await request(app).put(put).type("image/png").send(Buffer.from("abc")).expect(200);
    expect(mocks.save).toHaveBeenCalledWith("/objects/uploads/fixture", Buffer.from("abc"), "image/png");
  });
  it("rejects expired, used or invalid tokens without writing", async () => {
    mocks.consume.mockResolvedValue(undefined);
    await request(app).put(put).type("image/png").send(Buffer.from("abc")).expect(403);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each([["image/jpeg", "abc"], ["image/png", "abcd"], ["image/png", "ab"]])("rejects mismatch %s %s", async (type, bytes) => {
    await request(app).put(put).type(type).send(Buffer.from(bytes)).expect(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("checks actual bytes for chunked uploads, not just Content-Length", async () => {
    expect((await chunked("abcd")).status).toBe(413);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("rejects truncated chunked uploads", async () => {
    expect((await chunked("ab")).status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("fails explicitly on storage failure", async () => {
    mocks.save.mockRejectedValueOnce(new Error("storage unavailable"));
    await request(app).put(put).type("image/png").send(Buffer.from("abc")).expect(503);
  });
  it("caps concurrent receivers and releases slots afterwards", async () => {
    let release!: (value: undefined) => void;
    let entered!: () => void;
    const allEntered = new Promise<void>(resolve => { entered = resolve; });
    const pending = new Promise<undefined>(resolve => { release = resolve; });
    let count = 0;
    mocks.consume.mockImplementation(() => {
      if (++count === 4) entered();
      return pending;
    });
    const uploads = Array.from({ length: 4 }, () =>
      request(app).put(put).type("image/png").send(Buffer.from("abc")).then(result => result));
    try {
      await allEntered;
      const busy = await request(app).put(put).type("image/png").send(Buffer.from("abc")).expect(503);
      expect(busy.headers["retry-after"]).toBe("5");
      expect(mocks.consume).toHaveBeenCalledTimes(4);
    } finally {
      release(undefined);
      await Promise.all(uploads);
    }
    mocks.consume.mockResolvedValue(undefined);
    await request(app).put(put).type("image/png").send(Buffer.from("abc")).expect(403);
  });
});
