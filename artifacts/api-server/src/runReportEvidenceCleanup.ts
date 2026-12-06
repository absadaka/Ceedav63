import { pool } from "@workspace/db";
import { runReportEvidenceCleanup } from "./services/reportEvidenceCleanup.js";

// Optional scheduled production entry point for an API that scales to zero.
try {
  if(process.env.REPLIT_DEPLOYMENT !== "1") {
    throw new Error("Report photo cleanup scheduler requires a production deployment");
  }
  await runReportEvidenceCleanup();
} finally { await pool.end(); }
