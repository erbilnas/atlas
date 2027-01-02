import { Impit, type ImpitResponse } from "impit";

let chromeClient: Impit | null = null;

const RETRYABLE_STATUSES = new Set([403, 429, 503]);
const MAX_RETRY_WAIT_MS = 30_000;
export const DEFAULT_FETCH_ATTEMPTS = 4;
export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

function parseRetryAfterMs(retryAfterHeader: string | null, now = Date.now()): number | null {
  const raw = retryAfterHeader?.trim() ?? "";
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, MAX_RETRY_WAIT_MS);
  }
  const retryAt = Date.parse(raw);
  if (!Number.isFinite(retryAt)) return null;
  return Math.min(Math.max(retryAt - now, 0), MAX_RETRY_WAIT_MS);
}

export function retryWaitMs(retryAfterHeader: string | null, fallbackMs: number, now = Date.now()): number {
  return parseRetryAfterMs(retryAfterHeader, now) ?? Math.min(Math.max(fallbackMs, 0), MAX_RETRY_WAIT_MS);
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

export function isTransientStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export function isTransientError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  if (name === "AbortError" || name === "TimeoutError") return true;
  const message = error instanceof Error ? error.message : String(error);
  return /network|fetch failed|econnreset|etimedout|enotfound|eai_again|socket|timeout|aborted|temporar/i.test(
    message,
  );
}

export function backoffDelayMs(
  attempt: number,
  retryAfterHeader: string | null,
  random: () => number = Math.random,
): number {
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  if (retryAfterMs !== null) return retryAfterMs;
  const exp = Math.min(500 * 2 ** Math.max(attempt, 0), 8_000);
  const jitter = Math.floor(random() * exp);
  return Math.min(exp + jitter, MAX_RETRY_WAIT_MS);
}

export async function fetchWithRetry<T extends RetryableResponse>(
  run: () => Promise<T>,
  options?: { attempts?: number; random?: () => number },
): Promise<T> {
  const attempts = options?.attempts ?? DEFAULT_FETCH_ATTEMPTS;
  let lastResponse: T | undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      lastResponse = await run();
      lastError = undefined;
      if (lastResponse.ok || !isTransientStatus(lastResponse.status) || attempt === attempts - 1) {
        return lastResponse;
      }
      await httpRuntime.sleep(backoffDelayMs(attempt, lastResponse.headers.get("retry-after"), options?.random));
    } catch (error) {
      lastError = error;
      if (!isTransientError(error) || attempt === attempts - 1) throw error;
      await httpRuntime.sleep(backoffDelayMs(attempt, null, options?.random));
    }
  }
  if (lastResponse) return lastResponse;
  throw lastError;
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export const httpRuntime = { sleep };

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
