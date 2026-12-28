/**
 * Read-only Fantrax helpers. Authenticated reads only run during server sync.
 * Keys travel in POST bodies and never in logged URLs or the static build.
 * - `fxpaPost` is for build-time scripts only: fxpa sends no CORS header.
 *
 * All requests share one throttle (>= 1.1 s apart) and mirror the retry shape
 * of `fetchJson` in nhl-api.ts, with shorter backoff since Fantrax has shown
 * no rate limiting.
 */
import type { FxpaEnvelope, FxpaMessage } from "./api-types";
import { FANTRAX_LEAGUE_ID } from "./config";

export const FXEA_BASE = "https://www.fantrax.com/fxea/general/";
export const FXPA_URL = "https://www.fantrax.com/fxpa/req";

export interface FantraxRequestOptions {
  /** Node only; browsers drop the header. */
  userAgent?: string;
  /** Server-side fxea only. Never sent to fxpa. */
  apiKey?: string;
  retries?: number;
  timeoutMs?: number;
  /** Minimum gap between any two Fantrax requests. */
  minIntervalMs?: number;
}

/** fxpa answers HTTP 200 with a `pageError` instead of a status code. */
export class FantraxApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "FantraxApiError";
  }
}

/** Fantrax's public API asks for calls at least 1.1 s apart. */
export const MIN_INTERVAL_MS = 1_100;

/** Earliest time the next request may start: each caller books its slot BEFORE sleeping. */
let nextSlotAt = 0;
/** When the last request actually left (a timer can fire a few ms late). */
let lastSentAt = Number.NEGATIVE_INFINITY;
/** Date.now() counts whole milliseconds: this keeps a measured gap at or above the minimum. */
const SLOT_MARGIN_MS = 2;

/**
 * Waits for this request's slot. The slot is reserved before the wait, so
 * two reads that overlap (a poll and « Actualiser ») get slots 1.1 s apart
 * instead of both waking at the same moment; and each waits at least the
 * minimum after the previous request really left, however late its timer
 * fired.
 */
async function throttle(minIntervalMs: number): Promise<void> {
  const at = Math.max(Date.now(), nextSlotAt);
  nextSlotAt = at + minIntervalMs;
  for (;;) {
    const wait = Math.max(at, lastSentAt + minIntervalMs + SLOT_MARGIN_MS) - Date.now();
    if (wait <= 0) break;
    await new Promise((r) => setTimeout(r, wait));
  }
  lastSentAt = Date.now();
  nextSlotAt = Math.max(nextSlotAt, lastSentAt + minIntervalMs + SLOT_MARGIN_MS);
}

async function requestText(
  url: string,
  init: RequestInit,
  opts: FantraxRequestOptions,
): Promise<string> {
  const retries = opts.retries ?? 3;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  for (let attempt = 0; attempt < retries; attempt++) {
    await throttle(opts.minIntervalMs ?? MIN_INTERVAL_MS);
    let res: Response | null = null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      res = await fetch(url, { ...init, signal: controller.signal });
    } catch {
      res = null; // network hiccup or timeout — retryable
    } finally {
      clearTimeout(timer);
    }
    const retryable = !res || res.status === 429 || res.status >= 500;
    if (retryable && attempt < retries - 1) {
      await new Promise((r) => setTimeout(r, 2_000 * 2 ** attempt));
      continue;
    }
    if (!res || !res.ok) {
      throw new FantraxApiError(`Fantrax HTTP ${res?.status ?? "network"}: ${url}`);
    }
    return res.text();
  }
  throw new FantraxApiError(`Fantrax failed after retries: ${url}`);
}

function headers(opts: FantraxRequestOptions, contentType?: string): HeadersInit {
  const h: Record<string, string> = { Accept: "application/json" };
  if (contentType) h["Content-Type"] = contentType;
  if (opts.userAgent) h["User-Agent"] = opts.userAgent;
  return h;
}

function parseJson<T>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new FantraxApiError(`Fantrax ${what}: response is not JSON`);
  }
}

/** fxea "Unable to find method" comes back as 200 + `{ error }`. */
function assertNoFxeaError(body: unknown, method: string, keyed = false): void {
  if (body && typeof body === "object" && !Array.isArray(body) && "error" in body) {
    const problem = body.error as { message?: string; code?: string } | null;
    const code = typeof problem?.code === "string" ? problem.code : undefined;
    if (keyed) {
      const safe = code && ["WARNING", "ERROR", "NOT_AUTHORIZED", "ACCESS_DENIED", "INVALID_API_KEY"].includes(code) ? code : "ERROR";
      throw new FantraxApiError(`fxea ${method}: ${safe}, check league key and parameters`, safe);
    }
    const reason = typeof problem?.message === "string" ? problem.message : String(body.error);
    throw new FantraxApiError(`fxea ${method}: ${reason.slice(0, 240)}`, code);
  }
}

export async function fxeaGet<T>(
  method: string,
  params: Record<string, string | number>,
  opts: FantraxRequestOptions = {},
): Promise<T> {
  if (typeof window !== "undefined") throw new FantraxApiError("Fantrax requires server-side synchronization");
  if (opts.apiKey) return fxeaPost<T>(method, params, opts);
  const qs = new URLSearchParams(
    Object.entries(params).map(([k, v]) => [k, String(v)]),
  ).toString();
  const url = `${FXEA_BASE}${method}${qs ? `?${qs}` : ""}`;
  const text = await requestText(
    url,
    {
      method: "GET",
      credentials: "omit",
      headers: headers(opts),
      // Live reads in the browser (rosters, draft picks) must never come from
      // the HTTP cache: a pick made a minute ago would stay invisible.
      ...(typeof window !== "undefined" ? { cache: "no-store" as const } : {}),
    },
    opts,
  );
  const body = parseJson<T>(text, method);
  assertNoFxeaError(body, method);
  return body;
}

export async function fxeaPost<T>(
  method: string,
  body: Record<string, unknown>,
  opts: FantraxRequestOptions = {},
): Promise<T> {
  if (typeof window !== "undefined") throw new FantraxApiError("Fantrax requires server-side synchronization");
  // Fantrax reads leagueId from the query even on authenticated JSON POSTs.
  // Only routing parameters are allowed here. Never log or redirect the key.
  if (!/^[a-zA-Z]+$/.test(method)) throw new FantraxApiError("Invalid Fantrax method");
  const url = new URL(method, FXEA_BASE);
  for (const name of ["leagueId", "period", "sport"] as const) {
    const v = body[name];
    if (typeof v === "string" || typeof v === "number") url.searchParams.set(name, String(v));
  }
  const text = await requestText(
    url.toString(),
    {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers: headers(opts, "application/json"),
      body: JSON.stringify(opts.apiKey ? { ...body, apiKey: opts.apiKey } : body),
    },
    opts,
  );
  const parsed = parseJson<T>(text, method);
  assertNoFxeaError(parsed, method, !!opts.apiKey);
  return parsed;
}

/**
 * One batched fxpa POST: `{"msgs":[…]}` in, one `responses[i].data` per
 * message out, in order. Entries without `data` come back as `null` so the
 * caller can degrade per message instead of failing the whole batch.
 */
export async function fxpaPost(
  msgs: FxpaMessage[],
  opts: FantraxRequestOptions = {},
  leagueId = FANTRAX_LEAGUE_ID,
): Promise<Array<unknown | null>> {
  const text = await requestText(
    `${FXPA_URL}?leagueId=${encodeURIComponent(leagueId)}`,
    {
      method: "POST",
      credentials: "omit",
      // The web app posts a JSON string body; text/plain keeps it a simple
      // request should this ever run where CORS preflight matters.
      headers: headers(opts, "text/plain;charset=UTF-8"),
      body: JSON.stringify({ msgs }),
    },
    opts,
  );
  const env = parseJson<FxpaEnvelope>(text, "fxpa");
  if (env.pageError?.code) {
    throw new FantraxApiError(
      `fxpa ${msgs.map((m) => m.method).join(",")}: ${env.pageError.code}`,
      env.pageError.code,
    );
  }
  const responses = env.responses ?? [];
  if (responses.length !== msgs.length) {
    throw new FantraxApiError(
      `fxpa returned ${responses.length} responses for ${msgs.length} messages`,
    );
  }
  return responses.map((r) => (r && r.data !== undefined ? r.data : null));
}
