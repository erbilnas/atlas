import { defineConfig } from "drizzle-kit";

const dataDir = process.env.ATLAS_DATA_DIR ?? "./data";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  dbCredentials: {
    url: `${dataDir}/atlas.db`,
  },
});
