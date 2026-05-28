import {
  readTokens,
  refreshTokens,
  resolveTokenPath,
  toStored,
  writeTokens,
  type StoredTokens,
} from "./tokens.js";

const API_BASE = "https://api.pinterest.com/v5";
const REFRESH_BUFFER_SECONDS = 60;

export class PinterestApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: string,
  ) {
    super(message);
    this.name = "PinterestApiError";
  }
}

export class PinterestClient {
  private tokens: StoredTokens | null = null;
  private refreshing: Promise<StoredTokens> | null = null;

  constructor(
    private readonly appId: string,
    private readonly appSecret: string,
    private readonly tokenPath: string,
  ) {}

  static fromEnv(): PinterestClient {
    const appId = process.env.PINTEREST_APP_ID;
    const appSecret = process.env.PINTEREST_APP_SECRET;
    if (!appId || !appSecret) {
      throw new Error(
        "PINTEREST_APP_ID and PINTEREST_APP_SECRET must be set. Copy .env.example to .env and run `npm run auth`.",
      );
    }
    return new PinterestClient(appId, appSecret, resolveTokenPath(process.env.PINTEREST_TOKEN_PATH));
  }

  private async loadTokens(): Promise<StoredTokens> {
    if (this.tokens) return this.tokens;
    try {
      this.tokens = await readTokens(this.tokenPath);
      return this.tokens;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Could not read tokens at ${this.tokenPath}: ${reason}. Run \`npm run auth\` first to grant access.`,
      );
    }
  }

  private async ensureFreshToken(): Promise<string> {
    const tokens = await this.loadTokens();
    const now = Math.floor(Date.now() / 1000);
    if (tokens.expires_at - REFRESH_BUFFER_SECONDS > now) {
      return tokens.access_token;
    }
    const refreshed = await this.refreshNow(tokens);
    return refreshed.access_token;
  }

  private async refreshNow(current: StoredTokens): Promise<StoredTokens> {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        const resp = await refreshTokens({
          appId: this.appId,
          appSecret: this.appSecret,
          refreshToken: current.refresh_token,
        });
        const stored = toStored(resp);
        await writeTokens(this.tokenPath, stored);
        this.tokens = stored;
        return stored;
      })().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  async get<T = unknown>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
    const url = new URL(API_BASE + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
      }
    }
    return this.request<T>(url);
  }

  private async request<T>(url: URL, retried = false): Promise<T> {
    const token = await this.ensureFreshToken();
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (res.status === 401 && !retried && this.tokens) {
      await this.refreshNow(this.tokens);
      return this.request<T>(url, true);
    }
    const text = await res.text();
    if (!res.ok) {
      throw new PinterestApiError(
        `Pinterest API ${res.status} on GET ${url.pathname}${url.search}`,
        res.status,
        text,
      );
    }
    return text ? (JSON.parse(text) as T) : (undefined as T);
  }
}
