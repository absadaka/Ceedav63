import { describe, it, expect, vi, beforeEach } from "vitest";

const { proxy, update } = vi.hoisted(() => ({
  proxy: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class { proxy = proxy; },
}));
vi.mock("@workspace/db", () => ({
  db: { update },
  demoRequestsTable: {
    id: "id", apollo_contact_id: "apollo_contact_id",
  },
}));

import { createApolloDemoContact, syncApolloDemoRequest } from "./apolloDemo";

const lead = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Test Customer", email: "customer@example.com",
  phone: "+971501234567", workshop: "Test Workshop",
  apollo_contact_id: null,
} as Parameters<typeof syncApolloDemoRequest>[0];

describe("Apollo demo contact sync", () => {
  beforeEach(() => {
    proxy.mockReset();
    update.mockReset();
    update.mockReturnValue({ set: () => ({ where: vi.fn().mockResolvedValue(undefined) }) });
  });

  it("uses the authenticated proxy and deduplicates by Apollo contact", async () => {
    proxy.mockResolvedValue({ ok: true, json: async () => ({ contact: { id: "contact-1" } }) });
    await syncApolloDemoRequest(lead);
    expect(proxy).toHaveBeenCalledWith("apollo-oauth", "/v1/contacts", expect.objectContaining({
      method: "POST",
      body: expect.stringContaining('"run_dedupe":true'),
    }));
    expect(update).toHaveBeenCalledOnce();
    expect(await createApolloDemoContact(lead)).toMatchObject({ id: "contact-1" });
  });

  it("records a failed sync instead of losing the saved request", async () => {
    const set = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    update.mockReturnValue({ set });
    proxy.mockResolvedValue({ ok: false, status: 403 });
    await syncApolloDemoRequest(lead);
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ apollo_sync_error: "Apollo returned HTTP 403" }));
  });
});