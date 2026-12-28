import { defineMiddleware } from "astro:middleware";
import { getDb } from "./db";
import { startDailyScheduler } from "./lib/scheduler";

startDailyScheduler();

export const onRequest = defineMiddleware(async (_context, next) => {
  getDb();
  startDailyScheduler();
  return next();
});
