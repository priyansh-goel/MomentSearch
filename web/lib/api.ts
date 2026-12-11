/**
 * The one way the console talks to the MomentSearch API.
 *
 * - Session: the tab's console token, sent as a bearer token and renewed once on a 401.
 * - apiFetch: JSON in and out, with a typed ApiError (status plus the API's error body).
 * - streamSSE: server-sent events over a fetch POST (EventSource can't POST).
 * - mediaUrl: API-relative media paths (thumbnails, video, clips) to absolute URLs.
 */

/**
 * Locally the API is its own origin (:8000). Through the Tailscale link (https://<mac>.<tailnet>.ts.net)
 * the console and API share one origin and the API sits under /api (server/scripts/run.sh starts it with the stack).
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

function getSession(): Session | null {
  if (memSession) return memSession;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    if (!(s?.token && s?.account_id)) return null;
    memSession = s;
    sessionStorage.setItem(SESSION_KEY, raw);
    return s;
  } catch {
    return memSession;
  }
}

function setSession(s: Session) {
  const raw = JSON.stringify({ token: s.token, account_id: s.account_id });
  try {
    sessionStorage.setItem(SESSION_KEY, raw);
    localStorage.setItem(SESSION_KEY, raw);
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
export function createSession(body: { preset?: string; account_id?: string } = {}): Promise<Session> {
  const request: Promise<Session> = apiFetch<Session>("/v1/console/session", { method: "POST", body, auth: false })
    .then(session => {
      if (pendingSession !== request) throw new DOMException("The workspace changed.", "AbortError");
      setSession(session);
      return session;
    })
    .finally(() => {
      if (pendingSession === request) pendingSession = null;
    });
  pendingSession = request;
  return request;
}

/** The stored session, or a new one for the default account. Concurrent callers share one request. */
export async function ensureSession(): Promise<Session> {
  return pendingSession ?? currentSession() ?? createSession();
}

/** Retry only in the account that made the request, even when a switch or renewal finishes first. */
async function renewSession(previous: Session): Promise<Session | null> {
  const current = currentSession();
  if (current?.account_id !== previous.account_id) return null;
  if (!pendingSession && current.token !== previous.token) return current;
  try {
    const next = await (pendingSession ?? createSession({ account_id: previous.account_id }));
    return next.account_id === previous.account_id ? next : null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && !pendingSession && currentSession() === current) {
      // The account was removed. Future actions can use the default, but never replay this action there.
      await createSession();
      return null;
    }
    throw error;
  }
}

/* ---------------- fetch ---------------- */

export type FetchOpts = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: Record<string, unknown> | FormData;
  /** false: no Authorization header (public endpoints). */
  auth?: boolean;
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

function buildHeaders(opts: FetchOpts, session: Session | null, extra?: Record<string, string>) {
  const h: Record<string, string> = { ...(opts.headers ?? {}), ...(extra ?? {}) };
  const method = opts.method ?? (opts.body ? "POST" : "GET");
  if (opts.body && !(opts.body instanceof FormData)) h["Content-Type"] = "application/json";
  if (method !== "GET") {
    h["X-Return-Path"] = opts.returnPath ?? currentPath();
    if (method === "POST" && !h["Idempotency-Key"]) h["Idempotency-Key"] = newIdempotencyKey();
  }
  if (session) h["Authorization"] = `Bearer ${session.token}`;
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
  const session = opts.auth === false ? null : await ensureSession();
  const send = async (auth: Session | null) => {
    const headers = buildHeaders(opts, auth, accept ? { Accept: accept } : undefined);
    const body = opts.body instanceof FormData ? opts.body : opts.body ? JSON.stringify(opts.body) : undefined;
    try {
      return await fetch(API_BASE + path, { method, headers, body, signal: opts.signal, cache: "no-store" });
    } catch (e) {
      if (isAbort(e)) throw e;
      throw networkError(e);
    }
  };
  let res = await send(session);
  if (res.status === 401 && session) {
    const renewed = await renewSession(session);
    if (renewed) res = await send(renewed);
  }
  if (session && currentSession()?.account_id !== session.account_id) throw new DOMException("The workspace changed.", "AbortError");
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
  const session = await ensureSession();
  const send = async (auth: Session): Promise<{ status: number; text: string }> => {
    const headers = buildHeaders({ method: "POST", body: form, returnPath: opts.returnPath }, auth);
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
  let r = await send(session);
  if (r.status === 401) {
    const renewed = await renewSession(session);
    if (renewed) r = await send(renewed);
  }
  if (currentSession()?.account_id !== session.account_id) throw new DOMException("The workspace changed.", "AbortError");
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
export async function streamSSE(path: string, body: Record<string, unknown>, onEvent: SseHandler, opts: { signal?: AbortSignal; returnPath?: string } = {}) {
  const res = await rawFetch(path, { method: "POST", body, signal: opts.signal, returnPath: opts.returnPath }, "text/event-stream");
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
  const path=rel.startsWith("/")?rel:`/${rel}`;
  const url=new URL(API_BASE+path);
  const token=currentSession()?.token;
  if(token && /^\/(thumbs|media|clips)\//.test(path))url.searchParams.set("key",token);
  return url.toString();
}

/** The segment thumbnail nearest at or before `s` seconds (the API picks the closest one it has). */
export function thumbAt(videoId: string, s: number) {
  return mediaUrl(`/thumbs/${videoId}/${Math.max(0, Math.round(s * 1000))}.jpg`)!;
}

export function posterOf(videoId: string) {
  return mediaUrl(`/thumbs/${videoId}/poster.jpg`)!;
}

export function videoFileUrl(videoId: string) {
  return mediaUrl(`/media/${videoId}.mp4`)!;
}

export function clipFileUrl(clipId: string, download = false) {
  return mediaUrl(`/clips/${clipId}.mp4${download ? "?download=1" : ""}`)!;
}

/** Account-scoped stills and slide images use the same signed session as the workspace. */
export function evidenceImage(path: string) {
  const url = mediaUrl(path);
  if (!url || !path.startsWith("/v1/workspace/")) return url;
  const token = currentSession()?.token;
  return token ? `${url}?key=${encodeURIComponent(token)}` : undefined;
}
