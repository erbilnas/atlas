import { describe, expect, it } from "vitest";
import { wrapHandler } from "../src/lib/node-security-headers.mjs";
import {
  ALLOW_GOOGLE_FONTS,
  applySecurityHeaders,
  contentSecurityPolicy,
} from "../src/lib/security-headers";

describe("security headers", () => {
  it("builds a strict CSP that can drop Google Fonts later", () => {
    const withFonts = contentSecurityPolicy(true);
    expect(withFonts).toContain("default-src 'self'");
    expect(withFonts).toContain("script-src 'self'");
    expect(withFonts).toContain("img-src 'self'");
    expect(withFonts).toContain("frame-ancestors 'none'");
    expect(withFonts).toContain("https://fonts.googleapis.com");
    expect(withFonts).toContain("https://fonts.gstatic.com");
    expect(withFonts).not.toContain("unsafe-eval");

    const selfHosted = contentSecurityPolicy(false);
    expect(selfHosted).not.toContain("fonts.googleapis.com");
    expect(selfHosted).not.toContain("fonts.gstatic.com");
    expect(ALLOW_GOOGLE_FONTS).toBe(true);
  });

  it("sets browser security headers and HSTS only on HTTPS", () => {
    const httpHeaders = new Headers();
    applySecurityHeaders(httpHeaders, new Request("http://localhost:3000/health"), new URL("http://localhost:3000/health"));
    expect(httpHeaders.get("X-Content-Type-Options")).toBe("nosniff");
    expect(httpHeaders.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(httpHeaders.get("X-Frame-Options")).toBe("DENY");
    expect(httpHeaders.get("Permissions-Policy")).toContain("camera=()");
    expect(httpHeaders.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(httpHeaders.get("Strict-Transport-Security")).toBeNull();

    const httpsHeaders = new Headers();
    applySecurityHeaders(
      httpsHeaders,
      new Request("https://atlas.erbilnas.com/", { headers: { "x-forwarded-proto": "https" } }),
      new URL("https://atlas.erbilnas.com/"),
    );
    expect(httpsHeaders.get("Strict-Transport-Security")).toContain("max-age=31536000");
  });

  it("does not overwrite a hashed CSP already set by Astro", () => {
    const headers = new Headers({ "Content-Security-Policy": "script-src 'self' 'sha256-abc'" });
    applySecurityHeaders(headers, new Request("http://localhost:3000/"), new URL("http://localhost:3000/"));
    expect(headers.get("Content-Security-Policy")).toBe("script-src 'self' 'sha256-abc'");
    expect(headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("adds security headers to a static response without dropping cache headers", () => {
    const headers = new Map<string, string>([["cache-control", "public, max-age=31536000, immutable"]]);
    const res = {
      headersSent: false,
      getHeader(name: string) {
        return headers.get(name.toLowerCase());
      },
      setHeader(name: string, value: string) {
        headers.set(name.toLowerCase(), value);
      },
      writeHead() {
        this.headersSent = true;
        return this;
      },
    };
    const req = { headers: {}, socket: { encrypted: false } };
    wrapHandler((_req: unknown, response: { writeHead: (status: number) => unknown }) => {
      response.writeHead(200);
    })(req, res);

    expect(headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(headers.get("strict-transport-security")).toBeUndefined();
  });
});
