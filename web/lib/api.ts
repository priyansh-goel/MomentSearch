/**
 * The one way the console talks to the MomentSearch API.
 *
 * - Session: a console token from POST /v1/console/session, kept in localStorage and sent as a bearer token.
 *   A 401 drops it and makes a new one, once.
 * - apiFetch: JSON in and out, with a typed ApiError (status plus the API's error body).
 * - streamSSE: server-sent events over a fetch POST (EventSource can't POST).
 * - mediaUrl: API-relative media paths (thumbnails, video, clips) to absolute URLs.
 */

/**
 * Locally the API is its own origin (:8000). Through the Tailscale link (https://<mac>.<tailnet>.ts.net)
 * the console and API share one origin and the API sits under /api (see server/scripts/tailscale_up.sh).
 */
function resolveApiBase() {
  const env = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");
  if (typeof window === "undefined") return env;
  const { hostname, origin, protocol } = window.location;
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]") return env;
  if (protocol === "https:" || hostname.endsWith(".ts.net")) return `${origin}/api`;
  return env;
}

export const API_BASE = resolveApiBase();

/** ws:// or wss:// form of an API path. */
export function wsUrl(path: string) {
  return API_BASE.replace(/^http/, "ws") + path;
}

const SESSION_KEY = "momentsearch:session";

export type Session = { token: string; account_id: string };

export type ApiErrorBody = {
  error?: {
    type?: string;
    message?: string;
    need_usd?: string;
    credit_remaining_usd?: string;
    suggested_pack_usd?: number;
    topup_url?: string | null;
    [k: string]: unknown;
  };
  [k: string]: unknown;
};

export type InsufficientCreditError = {
  type: "insufficient_credit";
  message: string;
  need_usd: string;
  credit_remaining_usd: string;
  suggested_pack_usd: number;
  topup_url: string | null;
};

export class ApiError extends Error {
  status: number;
  body: ApiErrorBody;
  constructor(status: number, body: ApiErrorBody) {
    super(body?.error?.message || (status ? `Request failed with HTTP ${status}` : "Can't reach the API"));
    this.status = status;
    this.body = body ?? {};
  }
  get type() {
    return this.body.error?.type;
  }
  /** The 402 body, when this is a spend-cap refusal. */
  get insufficient(): InsufficientCreditError | null {
    if (this.status !== 402 && this.type !== "insufficient_credit") return null;
    const e = this.body.error ?? {};
    return {
      type: "insufficient_credit",
      message: e.message ?? "Not enough credit for this.",
      need_usd: e.need_usd ?? "0",
      credit_remaining_usd: e.credit_remaining_usd ?? "0",
      suggested_pack_usd: Number(e.suggested_pack_usd ?? 10),
      topup_url: e.topup_url ?? null,
    };
  }
}

export function isAbort(e: unknown) {
  return e instanceof DOMException ? e.name === "AbortError" : (e as { name?: string })?.name === "AbortError";
}

export const usdToMicro = (s: string | number | null | undefined) => Math.round(Number(s ?? 0) * 1_000_000);

/* ---------------- session ---------------- */

// Each tab keeps the account it started with (or switched to), so switching in one tab
// doesn't quietly switch another. A new tab starts on the last account used.
let memSession: Session | null = null;

export function getSession(): Session | null {
  if (memSession) return memSession;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    if (!(s?.token && s?.account_id)) return null;
    memSession = s;
    return s;
  } catch {
    return null;
  }
}

export function setSession(s: Session | null) {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify({ token: s.token, account_id: s.account_id }));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage blocked: the session lives in memory only */
  }
  memSession = s;
  sessionListeners.forEach((l) => l(s));
}

const sessionListeners = new Set<(s: Session | null) => void>();
export function onSessionChange(fn: (s: Session | null) => void) {
  sessionListeners.add(fn);
  return () => {
    sessionListeners.delete(fn);
  };
}

function currentSession() {
  return getSession();
}

let pendingSession: Promise<Session> | null = null;

/** POST /v1/console/session. With no body it picks the API's default (demo) account. */
export async function createSession(body: { preset?: string; account_id?: string } = {}): Promise<Session> {
  const s = await apiFetch<Session>("/v1/console/session", { method: "POST", body, auth: false });
  setSession(s);
  return s;
}

/** The stored session, or a new one for the default account. Concurrent callers share one request. */
export async function ensureSession(): Promise<Session> {
  const s = currentSession();
  if (s) return s;
  if (!pendingSession) {
    pendingSession = createSession().finally(() => {
      pendingSession = null;
    });
  }
  return pendingSession;
}

/** After a 401: forget the token and get a fresh one for the same account when it still exists. */
async function renewSession(): Promise<Session> {
  const old = currentSession();
  setSession(null);
  if (!pendingSession) {
    pendingSession = (async () => {
      if (old?.account_id) {
        try {
          return await createSession({ account_id: old.account_id });
        } catch {
          /* the account is gone: fall back to the default one */
        }
      }
      return createSession();
    })().finally(() => {
      pendingSession = null;
    });
  }
  return pendingSession;
}

/* ---------------- fetch ---------------- */

export type FetchOpts = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: Record<string, unknown> | FormData;
  /** false: no Authorization header (public endpoints). */
  auth?: boolean;
  /** Use this bearer token instead of the console session (Developers "try it"). */
  token?: string;
  /** Where Stripe Checkout should send people back to if this call returns 402. Defaults to the current page. */
  returnPath?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
};

function currentPath() {
  if (typeof window === "undefined") return "/";
  return window.location.pathname + window.location.search;
}

function newIdempotencyKey() {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

async function buildHeaders(opts: FetchOpts, extra?: Record<string, string>) {
  const h: Record<string, string> = { ...(opts.headers ?? {}), ...(extra ?? {}) };
  const method = opts.method ?? (opts.body ? "POST" : "GET");
  if (opts.body && !(opts.body instanceof FormData)) h["Content-Type"] = "application/json";
  if (method !== "GET") {
    h["X-Return-Path"] = opts.returnPath ?? currentPath();
    if (method === "POST" && !h["Idempotency-Key"]) h["Idempotency-Key"] = newIdempotencyKey();
  }
  if (opts.token) h["Authorization"] = `Bearer ${opts.token}`;
  else if (opts.auth !== false) h["Authorization"] = `Bearer ${(await ensureSession()).token}`;
  return h;
}

async function readError(res: Response): Promise<ApiErrorBody> {
  try {
    const j = await res.json();
    return j && typeof j === "object" ? j : { error: { message: String(j) } };
  } catch {
    return { error: { type: "api_error", message: `HTTP ${res.status}` } };
  }
}

function networkError(e: unknown): ApiError {
  return new ApiError(0, { error: { type: "network_error", message: `Can't reach the MomentSearch API at ${API_BASE}. ${(e as Error)?.message ?? ""}`.trim() } });
}

async function rawFetch(path: string, opts: FetchOpts, accept?: string): Promise<Response> {
  const method = opts.method ?? (opts.body ? "POST" : "GET");
  const send = async () => {
    const headers = await buildHeaders(opts, accept ? { Accept: accept } : undefined);
    const body = opts.body instanceof FormData ? opts.body : opts.body ? JSON.stringify(opts.body) : undefined;
    try {
      return await fetch(API_BASE + path, { method, headers, body, signal: opts.signal, cache: "no-store" });
    } catch (e) {
      if (isAbort(e)) throw e;
      throw networkError(e);
    }
  };
  let res = await send();
  if (res.status === 401 && opts.auth !== false && !opts.token) {
    await renewSession();
    res = await send();
  }
  return res;
}

export async function apiFetch<T = unknown>(path: string, opts: FetchOpts = {}): Promise<T> {
  const res = await rawFetch(path, opts);
  if (!res.ok) throw new ApiError(res.status, await readError(res));
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Like apiFetch, but returns the raw text too (the state poller skips re-renders when nothing changed). */
export async function apiFetchText(path: string, opts: FetchOpts = {}): Promise<string> {
  const res = await rawFetch(path, opts);
  if (!res.ok) throw new ApiError(res.status, await readError(res));
  return res.text();
}

/* ---------------- uploads (XHR, for progress) ---------------- */

export async function apiUpload<T = unknown>(path: string, form: FormData, opts: { returnPath?: string; onProgress?: (f: number) => void; signal?: AbortSignal } = {}): Promise<T> {
  const send = async (): Promise<{ status: number; text: string }> => {
    const headers = await buildHeaders({ method: "POST", body: form, returnPath: opts.returnPath });
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", API_BASE + path);
      Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
      xhr.upload.onprogress = (e) => e.lengthComputable && opts.onProgress?.(e.loaded / e.total);
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
      xhr.onerror = () => reject(networkError(new Error("Upload failed")));
      xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
      opts.signal?.addEventListener("abort", () => xhr.abort());
      xhr.send(form);
    });
  };
  let r = await send();
  if (r.status === 401) {
    await renewSession();
    r = await send();
  }
  let body: unknown;
  try {
    body = r.text ? JSON.parse(r.text) : undefined;
  } catch {
    body = { error: { message: r.text.slice(0, 200) } };
  }
  if (r.status < 200 || r.status >= 300) throw new ApiError(r.status, (body as ApiErrorBody) ?? {});
  return body as T;
}

/* ---------------- server-sent events over fetch ---------------- */

export type SseHandler = (event: string, data: Record<string, unknown>) => void;

/**
 * POST a JSON body and read the text/event-stream reply. Resolves when the stream ends.
 * A non-2xx reply (a 402 arrives before the stream opens) throws ApiError.
 */
export async function streamSSE(path: string, body: Record<string, unknown>, onEvent: SseHandler, opts: { signal?: AbortSignal; returnPath?: string; token?: string } = {}) {
  const res = await rawFetch(path, { method: "POST", body, signal: opts.signal, returnPath: opts.returnPath, token: opts.token }, "text/event-stream");
  if (!res.ok) throw new ApiError(res.status, await readError(res));
  if (!res.body) throw new ApiError(res.status, { error: { message: "The API returned an empty stream." } });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const flush = (block: string) => {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue;
      const i = line.indexOf(":");
      const field = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
      if (field === "event") event = value;
      else if (field === "data") data.push(value);
    }
    if (!data.length) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(data.join("\n"));
    } catch {
      parsed = { text: data.join("\n") };
    }
    onEvent(event, parsed);
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let m: RegExpMatchArray | null;
      while ((m = buf.match(/\r?\n\r?\n/))) {
        const idx = m.index!;
        flush(buf.slice(0, idx));
        buf = buf.slice(idx + m[0].length);
      }
    }
    buf += decoder.decode();
    if (buf.trim()) flush(buf);
  } catch (e) {
    if (isAbort(e)) throw e;
    throw networkError(e);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
}

/* ---------------- media ---------------- */

/** API-relative media path (thumbnail, video, clip) to an absolute URL. Absolute URLs pass through. */
export function mediaUrl(rel?: string | null): string | undefined {
  if (!rel) return undefined;
  if (/^(https?:|blob:|data:)/.test(rel)) return rel;
  return API_BASE + (rel.startsWith("/") ? rel : `/${rel}`);
}

/** The segment thumbnail nearest at or before `s` seconds (the API picks the closest one it has). */
export function thumbAt(videoId: string, s: number) {
  return `${API_BASE}/thumbs/${videoId}/${Math.max(0, Math.round(s * 1000))}.jpg`;
}

export function posterOf(videoId: string) {
  return `${API_BASE}/thumbs/${videoId}/poster.jpg`;
}

export function videoFileUrl(videoId: string) {
  return `${API_BASE}/media/${videoId}.mp4`;
}

export function clipFileUrl(clipId: string, download = false) {
  return `${API_BASE}/clips/${clipId}.mp4${download ? "?download=1" : ""}`;
}

/** Strip a media fragment like #t=312,328 (the player seeks itself). */
export function withoutFragment(url: string) {
  return url.split("#")[0];
}
