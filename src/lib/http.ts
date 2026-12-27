import { Impit, type ImpitResponse } from "impit";

let chromeClient: Impit | null = null;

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

export async function fetchHtml(url: string): Promise<string> {
  const headers = {
    Accept: "text/html,application/xhtml+xml",
    "Accept-Language": "en-US,en;q=0.9,tr;q=0.8",
  };
  const native = await fetch(url, { headers });
  if (native.ok) return native.text();
  const impersonated = await chromeFetch(url, { headers });
  if (!impersonated.ok) {
    throw new Error(`HTML fetch failed (${impersonated.status}) for ${url}`);
  }
  return impersonated.text();
}
