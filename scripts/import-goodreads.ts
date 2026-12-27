import { readFileSync } from "node:fs";
import { getDb } from "../src/db";
import { importGoodreadsCsv } from "../src/lib/connectors/goodreads";

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run import:goodreads -- <path-to-goodreads.csv>");
  process.exit(1);
}

getDb();
const result = await importGoodreadsCsv(readFileSync(file, "utf8"));
console.log(`Imported ${result.upserted} Goodreads rows.`);
