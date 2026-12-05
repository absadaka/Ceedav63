import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import router from "./routes";
import adminRouter from "./routes/admin";
import googleAuthRouter from "./routes/authGoogle.js";
import { handleStripeWebhook } from "./routes/stripeWebhook.js";
import paymentSuccessRouter from "./routes/paymentSuccess.js";
import advanceSuccessRouter from "./routes/advanceSuccess.js";
import demoRequestsRouter from "./routes/demoRequests.js";
import contactRouter from "./routes/contact.js";
import websiteVisitorsRouter from "./routes/websiteVisitors.js";
import deliveryFeedbackRouter from "./routes/deliveryFeedback.js";
import pinoHttp from "pino-http";
import { logger } from "./lib/logger.js";
import { tenantMiddleware } from "./middleware/requireTenant.js";
import { adminBlogRouter, publicBlogRouter } from "./routes/blog";
import { storageUploadRouter } from "./routes/storageUpload.js";
import { isPayloadTooLarge } from "./lib/requestErrors.js";

const app: Express = express();

// Behind the Replit deployment proxy — trust the first X-Forwarded-For hop so
// req.ip (used by rate limiters and session logging) is the real client IP.
app.set("trust proxy", 1);

// Health check — top-level, no middleware, responds instantly on cold start
app.get("/api/healthz", (_req, res) => res.json({ status: "ok" }));
app.get("/healthz",     (_req, res) => res.json({ status: "ok" }));

app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());
app.use(pinoHttp({
  logger,
  serializers: {
    req: (req) => ({ id: req.id, method: req.method, url: req.url?.split("?")[0] }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
}));

// Raw body for Stripe webhook
app.use("/api", storageUploadRouter);
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);

app.use("/api/admin/blog", express.json({ limit: "4mb" }));
app.use(/^\/api\/jobs\/[^/]+\/status$/, express.json({ limit: "1mb" })); // delivery handover signature
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Public routes (no tenant middleware)
app.use("/api", demoRequestsRouter);
app.use("/api", contactRouter);
app.use("/api", websiteVisitorsRouter);
// Public capability link: purpose-bound signed token, never tenant/session query parameters.
app.use("/api", deliveryFeedbackRouter);
app.use("/api/payment-success", paymentSuccessRouter);
app.use("/api/advance-success", advanceSuccessRouter);

// Google OAuth routes (public — no tenant middleware)
app.use("/api", googleAuthRouter);

// Admin routes (self-authenticated; do NOT pass tenantMiddleware)
app.use("/api", adminRouter);
app.use("/api", adminBlogRouter);
app.use("/api", publicBlogRouter);

// Tenant-scoped routes (all other /api routes)
app.use("/api", tenantMiddleware, router);

// Global error handler — catches any unhandled async errors in routes
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (isPayloadTooLarge(err) && !res.headersSent) {
    res.status(413).json({ error: "This request is too large. Upload images separately or choose a smaller file." });
    return;
  }
  console.error("[express] unhandled error:", err);
  if (!res.headersSent) {
    res.status(500).json({ error: "Internal server error." });
  }
});

export default app;
