import { defineConfig } from "drizzle-kit";
import path from "path";
import { databaseConnectionConfig } from "./src/connectionConfig";

const { connectionString } = databaseConnectionConfig();

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  out: path.join(__dirname, "./migrations"),
  dialect: "postgresql",
  dbCredentials: {
    url: connectionString,
  },
  verbose: true,
  strict: true,
});
