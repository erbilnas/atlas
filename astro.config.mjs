// @ts-check
import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";

function allowedDomains() {
  /** @type {{ hostname: string, protocol?: string, port?: string }[]} */
  const domains = [
    { hostname: "atlas.erbilnas.com", protocol: "https" },
    { hostname: "localhost", protocol: "http", port: "3000" },
    { hostname: "127.0.0.1", protocol: "http", port: "3000" },
  ];
  const raw = process.env.PUBLIC_SITE_URL?.trim();
  if (raw) {
    try {
      const url = new URL(raw);
      domains.push({
        hostname: url.hostname,
        protocol: url.protocol.replace(":", ""),
        ...(url.port ? { port: url.port } : {}),
      });
    } catch {
      // Ignore invalid PUBLIC_SITE_URL values and keep the known hosts.
    }
  }
  return domains;
}

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  integrations: [react()],
  security: {
    allowedDomains: allowedDomains(),
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self'",
        "font-src 'self' https://fonts.gstatic.com",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ],
      styleDirective: {
        resources: [
          { resource: "'self'", kind: "element" },
          { resource: "https://fonts.googleapis.com", kind: "element" },
          { resource: "'unsafe-inline'", kind: "attribute" },
        ],
      },
    },
  },
  vite: {
    plugins: [tailwindcss()],
    ssr: {
      external: ["better-sqlite3", "sharp", "impit"],
    },
  },
  server: {
    host: true,
    port: 3000,
  },
});
