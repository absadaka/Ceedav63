import app from "./app";
import { logger } from "./lib/logger.js";
import { startSlackAlertWorker } from "./services/slackAlerts.js";
import { startCustomerEmailWorker } from "./services/customerEmails.js";
import { startVerificationEmailWorker } from "./services/verificationEmails.js";
import { startReportEvidenceCleanupWorker } from "./services/reportEvidenceCleanup.js";
import { pool } from "@workspace/db";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// An idle socket can be closed by the upstream pooler without crashing the API.
pool.on("error", () => logger.warn("An idle database connection closed; the pool will reconnect when needed"));

const server = app.listen(port, () => {
  logger.info({ port }, "Server listening");
  startSlackAlertWorker();
  startCustomerEmailWorker();
  startVerificationEmailWorker();
  startReportEvidenceCleanupWorker();
});

let shuttingDown = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Stopping API and releasing database connections");
    const deadline = setTimeout(() => process.exit(1), 10_000);
    deadline.unref();
    server.close(() => {
      pool.end().then(() => {
        clearTimeout(deadline);
        process.exit(0);
      }).catch(() => process.exit(1));
    });
  });
}

if (process.env.STRIPE_WEBHOOK_SECRET) {
  logger.info("Stripe webhook signing secret configured");
}
