#!/usr/bin/env node
import "dotenv/config";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import open from "open";
import {
  exchangeCode,
  resolveTokenPath,
  toStored,
  writeTokens,
} from "./tokens.js";

const AUTHORIZE_URL = "https://www.pinterest.com/oauth/";

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  return v;
}

async function main(): Promise<void> {
  const appId = requireEnv("PINTEREST_APP_ID");
  const appSecret = requireEnv("PINTEREST_APP_SECRET");
  const redirectUri = requireEnv("PINTEREST_REDIRECT_URI");
  const scopes = (process.env.PINTEREST_SCOPES ?? "user_accounts:read,boards:read,pins:read").trim();
  const tokenPath = resolveTokenPath(process.env.PINTEREST_TOKEN_PATH);

  const redirectUrl = new URL(redirectUri);
  if (redirectUrl.protocol !== "http:" || redirectUrl.hostname !== "localhost") {
    throw new Error(
      `PINTEREST_REDIRECT_URI must point at http://localhost:<port>/... so this helper can catch the redirect. Got: ${redirectUri}`,
    );
  }
  const port = Number(redirectUrl.port || 80);
  const callbackPath = redirectUrl.pathname || "/callback";
  const state = randomBytes(16).toString("hex");

  const authUrl = new URL(AUTHORIZE_URL);
  authUrl.searchParams.set("client_id", appId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", scopes);
  authUrl.searchParams.set("state", state);

  const code = await new Promise<string>((resolveCode, rejectCode) => {
    const server = createServer((req, res) => {
      if (!req.url) return;
      const url = new URL(req.url, redirectUri);
      if (url.pathname !== callbackPath) {
        res.writeHead(404).end("Not found");
        return;
      }
      const returnedState = url.searchParams.get("state");
      const error = url.searchParams.get("error");
      const c = url.searchParams.get("code");
      if (error) {
        res.writeHead(400, { "Content-Type": "text/plain" }).end(`Pinterest returned error: ${error}`);
        server.close();
        rejectCode(new Error(`Pinterest returned error: ${error}`));
        return;
      }
      if (returnedState !== state) {
        res.writeHead(400, { "Content-Type": "text/plain" }).end("State mismatch.");
        server.close();
        rejectCode(new Error("OAuth state mismatch — possible CSRF."));
        return;
      }
      if (!c) {
        res.writeHead(400, { "Content-Type": "text/plain" }).end("Missing ?code");
        server.close();
        rejectCode(new Error("Pinterest did not return ?code"));
        return;
      }
      res
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(
          "<!doctype html><meta charset=utf-8><title>Pinterest MCP</title><body style=\"font-family:system-ui;padding:2rem;max-width:32rem\"><h1>Authorized</h1><p>You can close this tab and return to your terminal.</p></body>",
        );
      server.close();
      resolveCode(c);
    });
    server.listen(port, "localhost", () => {
      console.error(`Listening on http://localhost:${port}${callbackPath}`);
      console.error(`Opening browser to: ${authUrl.toString()}`);
      void open(authUrl.toString());
    });
    server.on("error", rejectCode);
  });

  console.error("Exchanging authorization code for tokens…");
  const resp = await exchangeCode({ appId, appSecret, code, redirectUri });
  const stored = toStored(resp);
  await writeTokens(tokenPath, stored);
  console.error(`Tokens written to ${tokenPath}`);
  console.error(`Granted scopes: ${stored.scope}`);
  console.error(`Access token expires at: ${new Date(stored.expires_at * 1000).toISOString()}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
