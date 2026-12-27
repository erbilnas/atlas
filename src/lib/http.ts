import { Impit, type ImpitResponse } from "impit";

let chromeClient: Impit | null = null;

const RETRYABLE_STATUSES = new Set([403, 429, 503]);
const MAX_RETRY_WAIT_MS = 30_000;

export function retryWaitMs(retryAfterHeader: string | null, fallbackMs: number): number {
  const retryAfter = Number(retryAfterHeader ?? "");
  const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : fallbackMs;
  return Math.min(Math.max(waitMs, 0), MAX_RETRY_WAIT_MS);
}

export function getChromeClient(): Impit {
  if (!chromeClient) {
    chromeClient = new Impit({ browser: "chrome", timeout: 15000 });
  }
  return chromeClient;
}

export async function chromeFetch(
  url: string,
  init?: Parameters<Impit["fetch"]>[1],
): Promise<ImpitResponse> {
  return getChromeClient().fetch(url, init);
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

type RetryableResponse = {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
};

export async function retryOnBlocked<T extends RetryableResponse>(
  run: () => Promise<T>,
  attempts = 4,
): Promise<T> {
  let delay = 500;
  let last: T | undefined;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    last = await run();
    if (last.ok || !RETRYABLE_STATUSES.has(last.status) || attempt === attempts - 1) {
      return last;
    }
    await sleep(retryWaitMs(last.headers.get("retry-after"), delay));
    delay *= 2;
  }
  return last as T;
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status}) for ${url}`);
  }
  return (await response.json()) as T;
}

export async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status}) for ${url}`);
  }
  return response.text();
}

export async function fetchHtml(url: string, referer?: string): Promise<string> {
  const headers = {
    Accept: "text/html,application/xhtml+xml",
    "Accept-Language": "en-US,en;q=0.9,tr;q=0.8",
    Referer: referer ?? `${new URL(url).origin}/`,
  };
  // Use Chrome impersonation first. Native Node fetch is what Cloudflare/WAF
  // fingerprints on hosts such as tiyatrolar.com.tr.
  const impersonated = await retryOnBlocked(() => chromeFetch(url, { headers }));
  if (!impersonated.ok) {
    throw new Error(`HTML fetch failed (${impersonated.status}) for ${url}`);
  }
  return impersonated.text();
}
