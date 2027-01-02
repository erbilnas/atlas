import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = path.resolve(".");

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a port"));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function waitForHealth(port: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server on port ${port} did not become healthy`);
}

describe("production server runtime", () => {
  let child: ChildProcess | undefined;

  afterEach(() => {
    if (child && child.exitCode === null) child.kill("SIGKILL");
    child = undefined;
  });

  it("uses the runtime port for the OAuth redirect and exits on SIGTERM", async () => {
    const build = spawn("npm", ["run", "build"], { cwd: root, stdio: "ignore" });
    const buildCode = await new Promise<number | null>((resolve) => build.on("exit", resolve));
    expect(buildCode).toBe(0);
    expect(existsSync(path.join(root, "dist/server/entry.mjs"))).toBe(true);

    const port = await freePort();
    child = spawn(process.execPath, ["server.mjs"], {
      cwd: root,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        ATLAS_DATA_DIR: mkdtempSync(path.join(tmpdir(), "atlas-server-runtime-")),
        ATLAS_SYNC_SCHEDULE: "off",
        PUBLIC_SITE_URL: "",
        GITHUB_CLIENT_ID: "test-client",
        GITHUB_CLIENT_SECRET: "test-secret",
        SESSION_SECRET: "test-session-secret-value",
        ASTRO_NODE_LOGGING: "disabled",
        NODE_ENV: "production",
        VITEST: "",
        npm_lifecycle_event: "",
      },
      stdio: "ignore",
    });

    await waitForHealth(port);
    const login = await fetch(`http://127.0.0.1:${port}/api/auth/login`, { redirect: "manual" });
    expect(login.status).toBe(302);
    const location = login.headers.get("location") ?? "";
    expect(location).toContain(encodeURIComponent(`http://localhost:${port}/api/auth/callback`));
    expect(location).not.toContain(encodeURIComponent("http://localhost:3000/api/auth/callback"));

    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
      child?.on("exit", (code, signal) => resolve({ code, signal }));
    });
    child.kill("SIGTERM");
    const result = await Promise.race([
      exited,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
    ]);
    expect(result).toEqual({ code: 0, signal: null });
  }, 60_000);

  it("exits non-zero when the listen port is already in use", async () => {
    if (!existsSync(path.join(root, "dist/server/entry.mjs"))) {
      const build = spawn("npm", ["run", "build"], { cwd: root, stdio: "ignore" });
      const buildCode = await new Promise<number | null>((resolve) => build.on("exit", resolve));
      expect(buildCode).toBe(0);
    }

    const blocker = net.createServer();
    const port = await new Promise<number>((resolve, reject) => {
      blocker.listen(0, "127.0.0.1", () => {
        const address = blocker.address();
        if (!address || typeof address === "string") {
          reject(new Error("Could not allocate a port"));
          return;
        }
        resolve(address.port);
      });
    });

    child = spawn(process.execPath, ["server.mjs"], {
      cwd: root,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        ATLAS_DATA_DIR: mkdtempSync(path.join(tmpdir(), "atlas-server-runtime-")),
        ATLAS_SYNC_SCHEDULE: "off",
        NODE_ENV: "production",
        VITEST: "",
        npm_lifecycle_event: "",
        ASTRO_NODE_LOGGING: "disabled",
      },
      stdio: "ignore",
    });

    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
      child?.on("exit", (code, signal) => resolve({ code, signal }));
    });
    const result = await Promise.race([
      exited,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000)),
    ]);
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
    expect(result).toEqual({ code: 1, signal: null });
  }, 30_000);
});
