import { defineMiddleware } from "astro:middleware";
import { getDb } from "./db";

export const onRequest = defineMiddleware(async (_context, next) => {
  getDb();
  return next();
});
