/** HTTP client for the CarrierShield REST API (`/api/v1/*`). */

export const VERSION = "1.0.0";
export const USER_AGENT = `CarrierShield-MCP/${VERSION} (+https://github.com/velagridlabs/carriershield-mcp)`;
export const DEFAULT_BASE_URL = "https://carriershield.velagridlabs.com";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 60_000;
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

const MAX_DETAIL_LENGTH = 300;

// Response types list only the fields this server reads. Parsed JSON is passed through
// untouched, so fields the API adds later reach the MCP client unchanged.

export interface RiskFactor {
  code: string;
  severity: string;
  points: number;
  label: string;
  detail: string;
}

export interface CarrierResponse {
  carrier: {
    dot_number: string;
    legal_name: string;
    dba_name?: string | null;
    status_code?: string;
    status_label?: string;
    carrier_operation_label?: string | null;
    docket_number?: string | null;
    docket_status_code?: string | null;
    phy_city?: string | null;
    phy_state?: string | null;
    power_units?: number;
    total_drivers?: number;
    add_date?: string | null;
    mcs150_date?: string | null;
    safety_rating_label?: string | null;
    prior_revoke_flag?: boolean;
    [key: string]: unknown;
  };
  risk: {
    score: number;
    level: string;
    summary: string;
    factors?: RiskFactor[];
    disclaimer?: string;
    [key: string]: unknown;
  };
  cached?: boolean;
  stale?: boolean;
  fetched_at?: string | null;
  source?: string;
  [key: string]: unknown;
}

export interface SearchResultItem {
  dot_number: string;
  legal_name: string;
  dba_name?: string | null;
  status_label?: string;
  phy_city?: string | null;
  phy_state?: string | null;
  power_units?: number;
  total_drivers?: number;
  risk_score: number;
  risk_level: string;
  [key: string]: unknown;
}

export interface SearchResponse {
  query: string;
  state?: string | null;
  count: number;
  cached?: boolean;
  results: SearchResultItem[];
  disclaimer?: string;
  [key: string]: unknown;
}

export interface BatchResponse {
  requested: number;
  found: number;
  not_found: string[];
  results: CarrierResponse[];
  disclaimer?: string;
  [key: string]: unknown;
}

export type ApiErrorKind =
  | "validation"
  | "unauthorized"
  | "not_found"
  | "rate_limited"
  | "upstream"
  | "timeout"
  | "network"
  | "invalid_response";

export class CarrierShieldError extends Error {
  override name = "CarrierShieldError";

  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export interface ClientConfig {
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
}

/**
 * Accepts https URLs, plus http for localhost / 127.0.0.1 during local development.
 * Error messages never echo the value, which could contain credentials.
 */
export function parseBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ConfigError("CARRIERSHIELD_BASE_URL is not a valid URL.");
  }
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
    throw new ConfigError(
      "CARRIERSHIELD_BASE_URL must use https:// (http:// is allowed only for localhost or 127.0.0.1).",
    );
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new ConfigError(
      "CARRIERSHIELD_BASE_URL must not contain credentials, a query string, or a fragment.",
    );
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

function parseTimeoutMs(raw: string | undefined): number {
  const text = raw?.trim();
  if (!text || !/^[0-9]+$/.test(text)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Number(text)));
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ClientConfig {
  const apiKey = env.CARRIERSHIELD_API_KEY?.trim() || undefined;
  // fetch() puts an invalid header value into its error message, so reject it here instead.
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) {
    throw new ConfigError("CARRIERSHIELD_API_KEY contains characters that are not allowed in a header.");
  }
  return {
    baseUrl: parseBaseUrl(env.CARRIERSHIELD_BASE_URL?.trim() || DEFAULT_BASE_URL),
    apiKey,
    timeoutMs: parseTimeoutMs(env.CARRIERSHIELD_TIMEOUT_MS),
  };
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const text = header.trim();
  if (/^[0-9]+$/.test(text)) return Number(text);
  const date = Date.parse(text);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

/** Extracts FastAPI's `detail` (a string, or a list of validation issues). */
function errorDetail(body: string): string | undefined {
  try {
    const detail: unknown = (JSON.parse(body) as { detail?: unknown } | null)?.detail;
    const text = Array.isArray(detail)
      ? detail
          .map((issue) => (issue as { msg?: unknown } | null)?.msg)
          .filter((msg): msg is string => typeof msg === "string")
          .join("; ")
      : detail;
    return typeof text === "string" && text ? text.slice(0, MAX_DETAIL_LENGTH) : undefined;
  } catch {
    return undefined;
  }
}

function httpError(response: Response, body: string, notFoundMessage?: string): CarrierShieldError {
  const { status } = response;
  const detail = errorDetail(body);

  if (status === 400 || status === 422) {
    return new CarrierShieldError(
      "validation",
      `CarrierShield rejected the request: ${detail ?? "invalid input."}`,
      status,
    );
  }
  if (status === 401 || status === 403) {
    return new CarrierShieldError(
      "unauthorized",
      `CarrierShield refused the request (HTTP ${status}). Check CARRIERSHIELD_API_KEY if set.`,
      status,
    );
  }
  if (status === 404) {
    return notFoundMessage
      ? new CarrierShieldError("not_found", notFoundMessage, status)
      : new CarrierShieldError(
          "upstream",
          "CarrierShield API endpoint not found (HTTP 404). Check CARRIERSHIELD_BASE_URL.",
          status,
        );
  }
  if (status === 429) {
    const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
    const wait = retryAfter === undefined ? "about a minute" : `${retryAfter} second(s)`;
    return new CarrierShieldError(
      "rate_limited",
      `CarrierShield rate limit reached (HTTP 429). Wait ${wait} before retrying.`,
      status,
      retryAfter,
    );
  }
  if (status >= 500) {
    return new CarrierShieldError(
      "upstream",
      `CarrierShield or its FMCSA data source is temporarily unavailable (HTTP ${status}). ` +
        "Retry shortly. This does not mean the carrier does not exist.",
      status,
    );
  }
  return new CarrierShieldError(
    "upstream",
    `Unexpected response from CarrierShield (HTTP ${status}).`,
    status,
  );
}

async function readBounded(response: Response): Promise<string> {
  const tooLarge = () =>
    new CarrierShieldError(
      "invalid_response",
      "CarrierShield response exceeded the size limit and was discarded.",
      response.status,
    );

  if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return "";

  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream.
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCarrierResponse(value: unknown): boolean {
  return isObject(value) && isObject(value.carrier) && isObject(value.risk);
}

export class CarrierShieldClient {
  constructor(
    private readonly config: ClientConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** `dotNumber` must already be normalized with `normalizeUsdot`. */
  async getCarrier(dotNumber: string): Promise<CarrierResponse> {
    const data = await this.request(`/carrier/${encodeURIComponent(dotNumber)}`, {
      notFoundMessage: `USDOT ${dotNumber} was not found in FMCSA public records.`,
    });
    if (!isCarrierResponse(data)) throw unexpectedShape();
    return data as CarrierResponse;
  }

  async search(query: string, state?: string, limit?: number): Promise<SearchResponse> {
    const params = new URLSearchParams({ q: query });
    if (state) params.set("state", state);
    if (limit !== undefined) params.set("limit", String(limit));
    const data = await this.request(`/search?${params}`);
    if (!isObject(data) || !Array.isArray(data.results) || !data.results.every(isObject)) {
      throw unexpectedShape();
    }
    return data as unknown as SearchResponse;
  }

  async batch(dotNumbers: string[]): Promise<BatchResponse> {
    const data = await this.request("/batch", { body: { dot_numbers: dotNumbers } });
    if (
      !isObject(data) ||
      !Array.isArray(data.results) ||
      !data.results.every(isCarrierResponse) ||
      !Array.isArray(data.not_found)
    ) {
      throw unexpectedShape();
    }
    return data as unknown as BatchResponse;
  }

  private async request(
    path: string,
    options: { body?: unknown; notFoundMessage?: string } = {},
  ): Promise<unknown> {
    const { baseUrl, apiKey, timeoutMs } = this.config;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    if (apiKey) headers["X-API-Key"] = apiKey;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(`${baseUrl}/api/v1${path}`, {
        method: options.body === undefined ? "GET" : "POST",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        // Following a redirect could forward X-API-Key to another host.
        redirect: "manual",
        // Covers both the response headers and the body download.
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await readBounded(response);
    } catch (error) {
      if (error instanceof CarrierShieldError) throw error;
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new CarrierShieldError(
          "timeout",
          `CarrierShield did not respond within ${timeoutMs} ms. Retry shortly.`,
        );
      }
      throw new CarrierShieldError(
        "network",
        "Could not reach CarrierShield. Check network access and CARRIERSHIELD_BASE_URL.",
      );
    }

    if (!response.ok) throw httpError(response, text, options.notFoundMessage);

    try {
      return JSON.parse(text);
    } catch {
      throw new CarrierShieldError(
        "invalid_response",
        "CarrierShield returned a response that is not valid JSON.",
        response.status,
      );
    }
  }
}

function unexpectedShape(): CarrierShieldError {
  return new CarrierShieldError(
    "invalid_response",
    "CarrierShield returned JSON in an unexpected format.",
  );
}
