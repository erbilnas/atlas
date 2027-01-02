import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const cssPath = new URL("../src/styles/global.css", import.meta.url);
const fontsDir = path.resolve("public/fonts");
const css = readFileSync(cssPath, "utf8");

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]+)\\}`));
  const body = match?.[1];
  if (!body) throw new Error(`missing CSS rule ${selector}`);
  return body;
}

function chromePath(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? null;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  return port;
}

async function waitForJson(url: string, timeoutMs = 20000, detail?: () => string): Promise<unknown> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {
      // Chrome is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const extra = detail?.();
  throw new Error(extra ? `timed out waiting for ${url}: ${extra}` : `timed out waiting for ${url}`);
}

function sendCdp(ws: WebSocket, id: number, method: string, params?: Record<string, unknown>) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        error?: { message: string };
        result?: Record<string, unknown>;
      };
      if (message.id !== id) return;
      ws.removeEventListener("message", onMessage);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result ?? {});
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

describe("overview stat overflow", () => {
  it("lets long dash-stat values wrap inside their cells", () => {
    expect(ruleBody(".dash-stats > div")).toMatch(/min-width:\s*0/);
    expect(css).toMatch(/@media \(max-width: 560px\) \{\s*\.dash-stats strong \{[^}]*white-space:\s*normal/);
    expect(css).toMatch(/@media \(max-width: 560px\) \{\s*\.dash-stats strong \{[^}]*overflow-wrap:\s*break-word/);
  });

  it.skipIf(!chromePath())("keeps 23896 h 33 min inside its cell at 390px", async () => {
    const chrome = chromePath();
    if (!chrome) throw new Error("chrome missing");

    const dashCss = css.slice(css.indexOf(".dash-stats {"), css.indexOf(".dash-grid {"));
    expect(dashCss).toContain("@media (max-width: 560px)");
    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      @font-face {
        font-family: "IBM Plex Mono";
        font-weight: 600;
        src: url("/fonts/ibm-plex-mono-600-latin.woff2") format("woff2");
      }
      :root { --font-mono: "IBM Plex Mono", ui-monospace, monospace; --rule: #ccc; --hairline: #ddd; }
      html, body { margin: 0; }
      ${dashCss}
    </style>
  </head>
  <body>
    <section class="dash-stats">
      <div><span>Completed</span><strong>2445</strong></div>
      <div><span>In progress</span><strong>106</strong></div>
      <div><span>Rated</span><strong>1321</strong></div>
      <div><span>Playtime</span><strong>23896 h 33 min</strong></div>
      <div><span>Watch time</span><strong>11276 h 41 min</strong></div>
      <div><span>Pages read</span><strong>73901</strong></div>
    </section>
  </body>
</html>`;

    const server = createServer((request, response) => {
      const url = request.url ?? "/";
      if (url.startsWith("/fonts/")) {
        const file = path.join(fontsDir, path.basename(url));
        response.writeHead(200, { "content-type": "font/woff2" });
        response.end(readFileSync(file));
        return;
      }
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const pagePort = typeof address === "object" && address ? address.port : 0;

    const debugPort = await freePort();
    const profile = mkdtempSync(path.join(tmpdir(), "atlas-chrome-"));
    let child: ChildProcess | undefined;
    let ws: WebSocket | undefined;
    let chromeLog = "";

    try {
      child = spawn(
        chrome,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--no-first-run",
          "--disable-extensions",
          "--force-device-scale-factor=1",
          "--remote-debugging-address=127.0.0.1",
          `--remote-debugging-port=${debugPort}`,
          `--user-data-dir=${profile}`,
          "about:blank",
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      child.stderr?.on("data", (chunk: Buffer) => {
        chromeLog += chunk.toString();
      });

      const chromeDetail = () => {
        const exit = child?.exitCode;
        return `chrome exit ${exit ?? "running"}; ${chromeLog.trim() || "no chrome stderr"}`;
      };
      await waitForJson(`http://127.0.0.1:${debugPort}/json/version`, 20000, chromeDetail);
      const targets = (await waitForJson(`http://127.0.0.1:${debugPort}/json/list`, 20000, chromeDetail)) as Array<{
        type: string;
        webSocketDebuggerUrl?: string;
      }>;
      const page = targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
      if (!page?.webSocketDebuggerUrl) throw new Error("chrome page target missing");

      ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise<void>((resolve, reject) => {
        ws?.addEventListener("open", () => resolve());
        ws?.addEventListener("error", () => reject(new Error("chrome websocket failed")));
      });

      let cdpId = 0;
      await sendCdp(ws, ++cdpId, "Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await sendCdp(ws, ++cdpId, "Page.enable");
      await sendCdp(ws, ++cdpId, "Page.navigate", { url: `http://127.0.0.1:${pagePort}/` });
      const loaded = Date.now();
      let readyState = "";
      while (Date.now() - loaded < 10000) {
        const ready = await sendCdp(ws, ++cdpId, "Runtime.evaluate", {
          returnByValue: true,
          expression: "document.readyState",
        });
        readyState = (ready.result as { value?: string } | undefined)?.value ?? "";
        if (readyState === "complete") break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (readyState !== "complete") throw new Error(`page did not finish loading: ${readyState || "unknown"}`);
      await sendCdp(ws, ++cdpId, "Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 1,
        mobile: false,
      });

      const evaluated = await sendCdp(ws, ++cdpId, "Runtime.evaluate", {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          await document.fonts.ready;
          const cells = [...document.querySelectorAll(".dash-stats > div")].map((cell) => {
            const strong = cell.querySelector("strong");
            const range = document.createRange();
            range.selectNodeContents(strong);
            const text = range.getBoundingClientRect();
            const box = cell.getBoundingClientRect();
            return {
              value: strong.textContent,
              overflowPx: text.right - box.right,
              scrollWidth: strong.scrollWidth,
              clientWidth: strong.clientWidth,
            };
          });
          return {
            viewport: window.innerWidth,
            pageScrollWidth: document.documentElement.scrollWidth,
            cells,
          };
        })()`,
      });

      const result = evaluated.result as {
        value: {
          viewport: number;
          pageScrollWidth: number;
          cells: Array<{ value: string; overflowPx: number; scrollWidth: number; clientWidth: number }>;
        };
      };
      const layout = result.value;
      expect(layout.viewport).toBe(390);
      expect(layout.pageScrollWidth).toBeLessThanOrEqual(390);
      const playtime = layout.cells.find((cell) => cell.value === "23896 h 33 min");
      expect(playtime).toBeTruthy();
      expect(playtime?.overflowPx ?? 99).toBeLessThanOrEqual(0.5);
      expect(playtime?.scrollWidth ?? 999).toBeLessThanOrEqual((playtime?.clientWidth ?? 0) + 1);
      for (const cell of layout.cells) {
        expect(cell.overflowPx, cell.value).toBeLessThanOrEqual(0.5);
      }
    } finally {
      ws?.close();
      child?.kill("SIGKILL");
      server.close();
      rmSync(profile, { recursive: true, force: true });
    }
  }, 40000);
});
