import { requestIsHttps } from "./config";

/**
 * Flip to false after fonts are served from this origin.
 * Google Fonts currently load Inter and IBM Plex Mono from the layout.
 */
export const ALLOW_GOOGLE_FONTS = true;

const GOOGLE_FONT_STYLE = "https://fonts.googleapis.com";
const GOOGLE_FONT_FILES = "https://fonts.gstatic.com";

export function contentSecurityPolicy(allowGoogleFonts = ALLOW_GOOGLE_FONTS): string {
  const styleElem = allowGoogleFonts ? `'self' ${GOOGLE_FONT_STYLE}` : "'self'";
  const fontSrc = allowGoogleFonts ? `'self' ${GOOGLE_FONT_FILES}` : "'self'";
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    `style-src-elem ${styleElem}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self'",
    `font-src ${fontSrc}`,
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function permissionsPolicy(): string {
  return [
    "accelerometer=()",
    "camera=()",
    "geolocation=()",
    "gyroscope=()",
    "magnetometer=()",
    "microphone=()",
    "payment=()",
    "usb=()",
  ].join(", ");
}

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
