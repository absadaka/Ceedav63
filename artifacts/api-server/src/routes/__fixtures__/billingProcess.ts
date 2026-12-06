import express from "express";
import billingRouter from "../billing";
import { pool } from "./billingDependencies";

const app = express();
app.use(express.json());
// This fixture mounts the real router, not the application entrypoint (which
// starts unrelated background jobs). Authentication is synthetic and local.
app.use((req: any, _res, next) => {
  req.user = { role: "owner", email: "owner@example.invalid" };
  req.tenant = { id: req.header("x-fixture-tenant") };
  next();
});
app.use("/api", billingRouter);
const server = app.listen(0, "127.0.0.1", () => {
  process.send!({ port: (server.address() as { port: number }).port, pid: process.pid });
});
process.on("message", async (message) => {
  if (message !== "stop") return;
  server.closeAllConnections();
  server.close();
  await pool.end();
  process.exit(0);
});
// A failed test runner must not leave an API process or pool running.
process.on("disconnect", () => process.exit(1));
