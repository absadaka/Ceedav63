import app from "./app";
import { logger } from "./lib/logger.js";
import { startSlackAlertWorker } from "./services/slackAlerts.js";
import { startCustomerEmailWorker } from "./services/customerEmails.js";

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

app.listen(port, () => {
  logger.info({ port }, "Server listening");
  startSlackAlertWorker();
  startCustomerEmailWorker();
});

if (process.env.STRIPE_WEBHOOK_SECRET) {
  logger.info("Stripe webhook signing secret configured");
}
