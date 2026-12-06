import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import pg from "pg";

const exec = promisify(execFile);

/** Never accepts a database URL: this always initializes a brand-new cluster. */
export async function disposablePostgres() {
  const directory = await mkdtemp(join(tmpdir(), "billing-postgres-"));
  const data = join(directory, "data");
  // Whitelist environment: no inherited credentials, PG* defaults or connector identity.
  const env = { PATH: process.env.PATH, HOME: directory, LC_ALL: "C" };
  let started = false;
  let pool: pg.Pool | undefined;
  const stop = async () => {
    try {
      await pool?.end();
    } finally {
      try {
        if (started) await exec("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { env });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  };
  try {
    await exec("initdb", ["-D", data, "-U", "billing_fixture", "-A", "trust", "--no-locale"], { env });
    const listener = createServer();
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    });
    const port = (listener.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
    await exec("pg_ctl", ["-D", data, "-l", join(directory, "postgres.log"), "-w", "start",
      "-o", `-h 127.0.0.1 -p ${port} -k ${directory} -F`], { env });
    started = true;
    const connectionString = `postgresql://billing_fixture@127.0.0.1:${port}/billing_concurrency_test`;
    const admin = new pg.Client({
      host: "127.0.0.1", port, user: "billing_fixture", database: "postgres", password: "", ssl: false,
    });
    try {
      await admin.connect();
      await admin.query("CREATE DATABASE billing_concurrency_test");
    } finally {
      await admin.end();
    }
    pool = new pg.Pool({ connectionString, ssl: false, options: "-c statement_timeout=10000" });
    return { directory, connectionString, pool, stop };
  } catch (error) {
    await stop();
    throw new Error("Disposable PostgreSQL setup failed. Install PostgreSQL (initdb and pg_ctl) on PATH.", { cause: error });
  }
}
