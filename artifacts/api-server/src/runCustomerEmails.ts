import { pool } from "@workspace/db";
import { runCustomerEmailTick } from "./services/customerEmails.js";

// Run this once per minute in a scheduled production job when the API uses Autoscale.
if (process.env.NODE_ENV !== "production") {
  throw new Error("Customer-email scheduler must run with NODE_ENV=production");
}
try {
  await runCustomerEmailTick({ throwOnError: true });
} finally {
  await pool.end();
}