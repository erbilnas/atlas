import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config";

const COOKIE = "atlas_session";
const MAX_AGE_SEC = 60 * 60 * 24 * 14;

export type SessionUser = {
  login: string;
  exp: number;
};

function secret(): string {
  const value = config.sessionSecret();
  if (!value) {
    throw new Error("SESSION_SECRET is not configured");
  }
  return value;
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

function cookieSuffix(secure: boolean): string {
  return `Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function createSessionCookie(login: string, secure = false): string {
  const session: SessionUser = { login, exp: Math.floor(Date.now() / 1000) + MAX_AGE_SEC };
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  const token = `${payload}.${sign(payload)}`;
  return `${COOKIE}=${token}; ${cookieSuffix(secure)}; Max-Age=${MAX_AGE_SEC}`;
}

export function clearSessionCookie(secure = false): string {
  return `${COOKIE}=; ${cookieSuffix(secure)}; Max-Age=0`;
}

export function createOauthStateCookie(state: string, secure = false): string {
  return `atlas_oauth_state=${state}; ${cookieSuffix(secure)}; Max-Age=600`;
}

export function clearOauthStateCookie(secure = false): string {
  return `atlas_oauth_state=; ${cookieSuffix(secure)}; Max-Age=0`;
}

export function readSession(cookieHeader: string | null): SessionUser | null {
  if (!cookieHeader || !config.sessionSecret()) return null;
  const token = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionUser;
    if (!session.login || session.exp < Math.floor(Date.now() / 1000)) return null;
    if (session.login !== config.githubAdminLogin()) return null;
    return session;
  } catch {
    return null;
  }
}

export function isAdminRequest(request: Request): boolean {
  return Boolean(readSession(request.headers.get("cookie")));
}

export function assertSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host;
    if (host && originHost === host) return true;
    const configured = config.configuredSiteUrl();
    return Boolean(configured && new URL(configured).host === originHost);
  } catch {
    return false;
  }
}

export function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "Unauthorized" }), {
    status: 401,
    headers: { "Content-Type": "application/json" },
  });
}

export function forbidden(message = "Forbidden"): Response {
  return new Response(JSON.stringify({ error: message }), {
    status: 403,
    headers: { "Content-Type": "application/json" },
  });
}

export function requireAdmin(request: Request, mutate = false): Response | null {
  if (!isAdminRequest(request)) return unauthorized();
  if (mutate && !assertSameOrigin(request)) return forbidden("CSRF origin check failed");
  return null;
}

export function githubAuthorizeUrl(state: string, redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: config.githubClientId(),
    redirect_uri: redirectUri,
    scope: "read:user",
    state,
  });
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}
