import { requestIsHttps } from "./config";
import {
  ALLOW_GOOGLE_FONTS,
  contentSecurityPolicy,
  permissionsPolicy,
} from "./node-security-headers.mjs";

export { ALLOW_GOOGLE_FONTS, contentSecurityPolicy, permissionsPolicy };

export function applySecurityHeaders(headers: Headers, request: Request, url?: URL): void {
  // Astro SSR pages already emit a hashed CSP header. Keep that policy so island
  // scripts stay allowed, and only fill in a fallback for API and asset routes.
  if (!headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", contentSecurityPolicy());
  }
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", permissionsPolicy());
  headers.set("X-Frame-Options", "DENY");
  if (requestIsHttps(request, url)) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}
