import { defineMiddleware } from "astro:middleware";
import { getDb } from "./db";
import { startDailyScheduler } from "./lib/scheduler";
import { applySecurityHeaders } from "./lib/security-headers";
import { registerGracefulShutdown } from "./lib/shutdown";

startDailyScheduler();
registerGracefulShutdown();

export const onRequest = defineMiddleware(async (context, next) => {
  getDb();
  startDailyScheduler();
  const response = await next();
  applySecurityHeaders(response.headers, context.request, context.url);
  return response;
});
