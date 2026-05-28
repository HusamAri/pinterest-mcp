import { homedir } from "node:os";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export interface StoredTokens {
  access_token: string;
  refresh_token: string;
  expires_at: number; // unix seconds
  scope: string;
}

export interface PinterestTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number; // seconds
  refresh_token_expires_in?: number;
  token_type: string;
  scope: string;
}

const API_BASE = "https://api.pinterest.com/v5";

export function resolveTokenPath(envPath?: string): string {
  const raw = envPath?.trim() || "~/.pinterest-mcp/tokens.json";
  return raw.startsWith("~")
    ? resolve(homedir(), raw.slice(1).replace(/^\//, ""))
    : resolve(raw);
}

export async function readTokens(path: string): Promise<StoredTokens> {
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw) as StoredTokens;
}

export async function writeTokens(path: string, tokens: StoredTokens): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(tokens, null, 2) + "\n", { mode: 0o600 });
}

export function toStored(resp: PinterestTokenResponse): StoredTokens {
  return {
    access_token: resp.access_token,
    refresh_token: resp.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + resp.expires_in,
    scope: resp.scope,
  };
}

function basicAuthHeader(appId: string, appSecret: string): string {
  return "Basic " + Buffer.from(`${appId}:${appSecret}`).toString("base64");
}

export async function exchangeCode(params: {
  appId: string;
  appSecret: string;
  code: string;
  redirectUri: string;
}): Promise<PinterestTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
  });
  const res = await fetch(`${API_BASE}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(params.appId, params.appSecret),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`Token exchange failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as PinterestTokenResponse;
}

export async function refreshTokens(params: {
  appId: string;
  appSecret: string;
  refreshToken: string;
}): Promise<PinterestTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: params.refreshToken,
    refresh_on: "true",
  });
  const res = await fetch(`${API_BASE}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(params.appId, params.appSecret),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`Token refresh failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as PinterestTokenResponse;
}
