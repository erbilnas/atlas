export function contentSecurityPolicy() {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "style-src-elem 'self'",
    "style-src-attr 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function permissionsPolicy() {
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

function nodeRequestIsHttps(req) {
  const configured = process.env.PUBLIC_SITE_URL?.trim();
  if (configured?.startsWith("https://")) return true;
  const forwarded = String(req.headers["x-forwarded-proto"] ?? "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwarded === "https") return true;
  return Boolean(req.socket?.encrypted);
}

export function applyNodeSecurityHeaders(res, req) {
  // Keep a hashed CSP already set by Astro. Static files have none, so they get the fallback.
  if (!res.getHeader("Content-Security-Policy")) {
    res.setHeader("Content-Security-Policy", contentSecurityPolicy());
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", permissionsPolicy());
  res.setHeader("X-Frame-Options", "DENY");
  if (nodeRequestIsHttps(req)) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

export function wrapHandler(handler) {
  return (req, res) => {
    const writeHead = res.writeHead;
    res.writeHead = function writeHeadWithSecurityHeaders(...args) {
      if (!res.headersSent) applyNodeSecurityHeaders(res, req);
      return writeHead.apply(this, args);
    };
    return handler(req, res);
  };
}
