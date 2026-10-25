import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index.js";
import { databasePoolConfig } from "./poolConfig.js";
import { databaseConnectionConfig } from "./connectionConfig.js";

const { Pool } = pg;

const connection = databaseConnectionConfig();

export const pool = new Pool({
  connectionString: connection.connectionString,
  ssl: connection.ssl,
  ...databasePoolConfig(connection.environment === "production"),
});

console.info(`[database] ${connection.environment}: ${connection.source} (no fallback)`);
export const db = drizzle(pool, { schema });
export type DB = typeof db;

export * from "./schema/index.js";
