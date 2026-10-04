import { Router, type IRouter } from "express";
import rateLimit from "express-rate-limit";
import { db, demoRequestsTable } from "@workspace/db";
import { RequestDemoBody, RequestDemoResponse } from "@workspace/api-zod";
import { syncApolloDemoRequest } from "../services/apolloDemo.js";
import { queueSlackAlert, drainSlackAlerts } from "../services/slackAlerts.js";

const router: IRouter = Router();
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many demo requests. Please try again later." },
});

router.post("/demo-requests", limiter, async (req, res): Promise<void> => {
  const parsed = RequestDemoBody.safeParse({
    ...req.body,
    preferredAt: typeof req.body?.preferredAt === "string"
      ? new Date(req.body.preferredAt)
      : req.body?.preferredAt,
  });
  if (!parsed.success) {
    res.status(400).json({ error: "Please check your details and preferred time." });
    return;
  }
  const input = parsed.data;
  if (input.website) {
    // Hidden honeypot: accept the request without storing unsolicited contact details.
    res.status(201).json({ id: "00000000-0000-4000-8000-000000000000", status: "requested", preferredAt: input.preferredAt.toISOString() });
    return;
  }

  const preferred = input.preferredAt;
  const now = Date.now();
  if (!Number.isFinite(preferred.getTime())) {
    res.status(400).json({ error: "Please choose a valid time." });
    return;
  }
  const dubai = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dubai", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(preferred);
  const part = (type: string) => dubai.find((item) => item.type === type)?.value;
  if (
    preferred.getTime() < now + 24 * 60 * 60 * 1000 ||
    preferred.getTime() > now + 21 * 24 * 60 * 60 * 1000 ||
    ["Sat", "Sun"].includes(part("weekday") ?? "") ||
    !["10", "11", "14", "15"].includes(part("hour") ?? "") ||
    part("minute") !== "00" ||
    !input.consent ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()) ||
    !input.name.trim() || !input.workshop.trim() || !input.phone.trim()
  ) {
    res.status(400).json({ error: "Choose a weekday slot at 10:00, 11:00, 14:00, or 15:00 Dubai time within the next three weeks." });
    return;
  }

  const saved = await db.transaction(async (tx) => {
    const [lead] = await tx.insert(demoRequestsTable).values({
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim(),
      workshop: input.workshop.trim(),
      team_size: input.teamSize?.trim() || null,
      notes: input.notes?.trim() || null,
      preferred_at: preferred,
    }).returning();

    await queueSlackAlert("demo", `demo:${lead.id}`, {
      title: "CEEDA production — New demo request", occurredAt: lead.created_at.toISOString(),
      path: "/admin-console/demo-requests",
      fields: {
        Customer: lead.name, Email: lead.email, Phone: lead.phone, Workshop: lead.workshop,
        "Team size": lead.team_size, "Request ID": lead.id, Status: "Requested — not a confirmed booking",
        "Preferred time (Dubai)": lead.preferred_at.toLocaleString("en-GB", { timeZone: "Asia/Dubai" }),
      },
    }, tx);
    return lead;
  });
  await drainSlackAlerts();
  await syncApolloDemoRequest(saved);

  // This endpoint records fallback preferences only. Apollo Meetings confirms bookings
  // on its hosted page; neither a saved request nor contact sync reserves a slot.
  res.status(201).json(RequestDemoResponse.parse({
    id: saved.id, status: "requested", preferredAt: saved.preferred_at,
  }));
});

export default router;