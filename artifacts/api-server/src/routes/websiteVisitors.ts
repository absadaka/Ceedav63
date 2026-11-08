import { Router } from "express";
import rateLimit from "express-rate-limit";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { RecordWebsiteVisitorBody } from "@workspace/api-zod";
import { productionOrigin, queueSlackAlert, slackAlertsEnabled, drainSlackAlerts } from "../services/slackAlerts.js";

const router = Router();
const COOKIE = "ceeda_visitor";
const limiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false });
const publicPage = /^(\/|\/(?:pricing|features|solutions|docs|about|demo|legal)(?:\/[a-z0-9-]+)*|\/(?:auth|register))$/i;

function signature(id: string): string {
  if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET required to sign anonymous visitor cookies");
  return createHmac("sha256", process.env.SESSION_SECRET).update(`visitor:${id}`).digest("hex");
}

function visitorId(cookie: unknown): string {
  if (typeof cookie !== "string") return randomUUID();
  const [id, mac] = cookie.split(".");
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f]{64}$/.test(mac ?? "")) return randomUUID();
  return timingSafeEqual(Buffer.from(mac, "hex"), Buffer.from(signature(id), "hex")) ? id : randomUUID();
}

export function referralHost(value?: string): string {
  try {
    const url = new URL(value ?? "");
    return ["https:", "http:"].includes(url.protocol) ? url.hostname : "Direct";
  } catch { return "Direct"; }
}

router.post("/website-visitors", (req, res, next) => {
  if (!slackAlertsEnabled() || req.get("DNT") === "1" || req.get("Sec-GPC") === "1") {
    res.sendStatus(204);
    return;
  }
  // Preserve existing origin support while visitors move to the new public domain.
  if (req.get("origin") !== "https://getceeda.com" && req.get("origin") !== productionOrigin()) {
    res.status(403).json({ error: "Production website origin required" });
    return;
  }
  next();
}, limiter, async (req, res) => {
  const parsed = RecordWebsiteVisitorBody.safeParse(req.body);
  if (!parsed.success || !publicPage.test(parsed.data.page)) {
    res.status(400).json({ error: "Invalid public website visit" });
    return;
  }
  const input = parsed.data;
  const id = visitorId(req.cookies?.[COOKIE]);
  const agent = req.get("user-agent") ?? "";
  if (/bot|crawler|spider|headless|preview|slackbot/i.test(agent)) {
    res.sendStatus(204);
    return;
  }
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox"
    : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Other";
  await queueSlackAlert("visitor", `visitor:${id}`, {
    title: "CEEDA production — New website visitor", occurredAt: new Date().toISOString(), path: input.page,
    fields: {
      Visitor: `Anonymous browser ${id.slice(0, 8)}`, Page: input.page,
      Referral: referralHost(input.referrer), Source: input.source, Medium: input.medium, Campaign: input.campaign,
      Device: /Mobile|Android|iPhone/i.test(agent) ? "Mobile" : "Desktop / tablet", Browser: browser,
    },
  });
  res.cookie(COOKIE, `${id}.${signature(id)}`, {
    httpOnly: true, secure: true, sameSite: "lax", maxAge: 365 * 24 * 60 * 60 * 1000, path: "/",
  });
  await drainSlackAlerts();
  res.sendStatus(204);
});

export default router;