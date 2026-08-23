import { createRequire } from "node:module";

import { defineConfig } from "drizzle-kit";

import { config } from "./configs/config";

const require = createRequire(import.meta.url);
const { loadEnvConfig } = require("@next/env");

loadEnvConfig(process.cwd());

if (!config.database.urlUnpooled) {
  throw new Error("DATABASE_URL_UNPOOLED is not set");
}

export default defineConfig({
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: config.database.urlUnpooled,
  },
});
