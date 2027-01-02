import { getDb } from "../src/db";
import { backfillBookCovers, COVER_BACKFILL_ADMIN_LIMIT } from "../src/lib/cover-backfill";

getDb();
const limitArg = process.argv[2];
const limit = limitArg ? Number(limitArg) : COVER_BACKFILL_ADMIN_LIMIT;
const result = await backfillBookCovers({
  force: true,
  limit: Number.isFinite(limit) && limit > 0 ? limit : COVER_BACKFILL_ADMIN_LIMIT,
});
console.log(
  `Cover backfill processed ${result.processed}, found ${result.found}, still missing ${result.stillMissing}, remaining ${result.remaining}.`,
);
