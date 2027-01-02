import { readFileSync } from "node:fs";
import { getDb } from "../src/db";
import { waitForCoverBackfillJob } from "../src/lib/cover-backfill-job";
import { importGoodreadsCsv } from "../src/lib/connectors/goodreads";

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run import:goodreads -- <path-to-goodreads.csv>");
  process.exit(1);
}

getDb();
const result = await importGoodreadsCsv(readFileSync(file, "utf8"));
console.log(`Imported ${result.upserted} Goodreads rows.`);
const covers = await waitForCoverBackfillJob();
if (covers.found != null && covers.stillMissing != null) {
  console.log(`Cover backfill found ${covers.found}, still missing ${covers.stillMissing}.`);
}
