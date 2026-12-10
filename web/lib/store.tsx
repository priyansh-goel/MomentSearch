"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { METERS, applyPrices, minutesBilled, type MeterKey } from "./meters";
import { API_BASE, ApiError, apiFetch, apiFetchText, apiUpload, createSession, getSession, onSessionChange, setSession } from "./api";
import { toast } from "@/components/ui/toast";
import { useNow } from "./useNow";
import type { ApiKey, ConsoleAccount, Invoice, InvoiceLine, LedgerRow, PendingIngest, Preset, State, SyncState, VideoRow } from "./types";

/* ---------------- totals ---------------- */

export type MeterTotals = Record<MeterKey, { value: number; costMicro: number }>;

export function emptyTotals(): MeterTotals {
  return Object.fromEntries(METERS.map((m) => [m.key, { value: 0, costMicro: 0 }])) as MeterTotals;
}

export function totalsOf(rows: LedgerRow[]): MeterTotals {
  const t = emptyTotals();
  for (const r of rows) {
    if (!t[r.meter]) continue;
    t[r.meter].value += r.value;
    t[r.meter].costMicro += r.costMicro;
  }
  return t;
}

export function isActiveVideo(v: Pick<VideoRow, "status">) {
  return v.status === "queued" || v.status === "downloading" || v.status === "indexing";
}

/* ---------------- API response shapes used by actions ---------------- */

export type PreviewItem = { already_indexed_video_id?: string | null; external_id: string; url: string; title: string; channel: string; duration_s: number; thumbnail_url?: string | null; estimate_micro: number };
export type LinkPreview = { items: PreviewItem[]; estimate_micro: number; balance_micro: number; has_card: boolean; affordable: boolean };
export type SourcesResult = {
  queued: { video_id: string; job_id: string; title: string; duration_s: number; estimate_usd: string }[];
  already_indexed: { video_id: string; title: string; status: string }[];
  estimate_usd?: string;
};
export type ClipResult = { id: string; url: string; video: string; start_s: number; end_s: number; size_bytes: number; downloads: number; ledger_id: string; reused: boolean; usage?: Record<string, unknown> };
export type KnownSecret = { id: string; name: string; secret: string };

type AccountsResponse = { data: ConsoleAccount[]; presets: Partial<Record<Preset, string>>; default: string | null };

/* ---------------- the store ---------------- */

type Status = "loading" | "ready" | "offline" | "no-account";

type Core = {
  state: State | null;
  status: Status;
  error: string | null;
  simNow: () => number;
  periodRows: LedgerRow[];
  totals: MeterTotals;
  periodCostMicro: number;
  grantsTotalMicro: number;
  appliedMicro: number;
  balanceMicro: number;
  canAfford: (costMicro: number) => boolean;
  accounts: ConsoleAccount[];
  presets: Partial<Record<Preset, string>>;
  /** API keys created or rolled in this tab, with their full secrets (memory only, never stored). */
  secrets: KnownSecret[];

  refresh: () => Promise<void>;
  /** Poll every 400 ms until the returned function is called (while an answer streams). */
  holdFastPoll: () => () => void;

  pendingIngest?: PendingIngest;
  setPendingIngest: (p?: PendingIngest) => void;
  previewLink: (url: string, opts?: { limit?: number; client?: string }) => Promise<LinkPreview>;
  startIngest: (p: PendingIngest, opts?: { file?: File; onProgress?: (f: number) => void }) => Promise<SourcesResult>;
  retryVideo: (id: string) => Promise<void>;
  deleteVideo: (id: string) => Promise<void>;
  exportClip: (videoId: string, startS: number, endS: number) => Promise<{ clip: ClipResult; free: boolean }>;

  /** These send the whole window to Stripe. They resolve false (after a toast) if the API refused. */
  topUp: (packUsd: number, returnPath?: string) => Promise<boolean>;
  saveCard: (returnPath?: string) => Promise<boolean>;
  openPortal: (returnPath?: string) => Promise<boolean>;
  confirmCheckout: (sessionId: string) => Promise<unknown>;
  fastForward: () => Promise<unknown>;

  setOnline: (online: boolean) => Promise<void>;
  applyPreset: (p: Preset) => Promise<boolean>;
  switchAccount: (accountId: string) => Promise<void>;
  createKey: (name: string) => Promise<ApiKey>;
  revokeKey: (id: string) => Promise<void>;
  rollKey: (id: string) => Promise<ApiKey>;
  updateAccount: (patch: { name?: string; email?: string }) => Promise<void>;
  markReconciled: () => Promise<void>;
};

export type Store = Core & { state: State };

const Ctx = createContext<Core | null>(null);

const PENDING_KEY = "momentsearch:pending-ingest";

function loadPending(): PendingIngest | undefined {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as PendingIngest) : undefined;
  } catch {
    return undefined;
  }
}

function currentPath() {
  return typeof window === "undefined" ? "/" : window.location.pathname + window.location.search;
}

export function errorMessage(e: unknown, fallback = "Something went wrong. Try again.") {
  if (e instanceof ApiError) return e.message;
  return (e as Error)?.message || fallback;
}

/** Toast an API error with a plain title. */
export function toastError(e: unknown, title = "That didn't work") {
  toast({ tone: "error", title, description: errorMessage(e) });
}

const VALID_STATUS = new Set(["draft", "open", "paid", "void", "uncollectible"]);

function normLines(lines: unknown): InvoiceLine[] {
  if (!Array.isArray(lines)) return [];
  return lines
    .map((l) => l as Partial<InvoiceLine>)
    .filter((l) => METERS.some((m) => m.key === l.meter))
    .map((l) => ({ meter: l.meter as MeterKey, qty: Number(l.qty) || 0, unitMicro: Number(l.unitMicro) || 0, amountMicro: Number(l.amountMicro) || 0, description: l.description ?? null }));
}

/** Fill gaps so every page can rely on the shape, whatever version of the API answered. */
function normalize(raw: Record<string, unknown>): Omit<State, "preset"> {
  const r = raw as unknown as State;
  const sync = (r.sync ?? {}) as Partial<SyncState>;
  const stripe = emptyTotals();
  const perMeterPending = Object.fromEntries(METERS.map((m) => [m.key, 0])) as Record<MeterKey, number>;
  for (const m of METERS) {
    const s = sync.stripe?.[m.key];
    if (s) stripe[m.key] = { value: Number(s.value) || 0, costMicro: Number(s.costMicro) || 0 };
    perMeterPending[m.key] = Number(sync.perMeterPending?.[m.key]) || 0;
  }
  const account = { ...r.account, children: r.account?.children ?? [], card: r.account?.card ?? null };
  return {
    v: r.v ?? 1,
    serverNow: r.serverNow ?? Date.now(),
    account,
    ledger: r.ledger ?? [],
    grants: r.grants ?? [],
    videos: r.videos ?? [],
    clips: r.clips ?? [],
    answers: (r.answers ?? []).map((a) => ({ ...a, moments: Array.isArray(a.moments) ? a.moments : [] })),
    invoices: (r.invoices ?? []).map((i) => ({ ...i, status: (VALID_STATUS.has(i.status) ? i.status : "open") as Invoice["status"], lines: normLines(i.lines) })),
    events: r.events ?? [],
    logs: r.logs ?? [],
    keys: r.keys ?? [],
    online: r.online ?? true,
    credit: r.credit ?? { grantsMicro: 0, appliedMicro: 0, periodCostMicro: 0, balanceMicro: 0, hasCard: false },
    prices: r.prices ?? {},
    priceIds: r.priceIds ?? {},
    meterIds: r.meterIds ?? {},
    productIds: r.productIds ?? {},
    pricesFetchedAt: r.pricesFetchedAt ?? 0,
    sync: { stripe, perMeterPending, queued: Number(sync.queued) || 0, pending: Number(sync.pending) || 0, inSync: sync.inSync ?? true, checkedAt: sync.checkedAt ?? null, errors: sync.errors ?? {} },
    clients: r.clients ?? [],
    preview: r.preview && Array.isArray(r.preview.lines) ? { ...r.preview, lines: normLines(r.preview.lines) } : null,
    lastReconcileAt: r.lastReconcileAt ?? 0,
    lastPreviewAt: r.lastPreviewAt ?? 0,
    fastForward: r.fastForward && typeof r.fastForward === "object" ? r.fastForward : { state: "idle" },
    liveSessions: Array.isArray(r.liveSessions) ? r.liveSessions : [],
  };
}

/** Toasts for jobs that finished between two polls. No prices: those live in the ledger. */
function announce(prev: Omit<State, "preset"> | null, next: Omit<State, "preset">) {
  if (!prev || prev.account.id !== next.account.id) return;
  const before = new Map(prev.videos.map((v) => [v.id, v.status]));
  for (const v of next.videos) {
    const was = before.get(v.id);
    if (!was || !isActiveVideo({ status: was })) continue;
    if (v.status === "ready") {
      toast({
        tone: "success",
        title: `“${v.title}” is ready to search`,
        description: `${minutesBilled(v.durationS).toFixed(1)} min indexed${v.segments ? ` · ${v.segments} segments` : ""}`,
      });
    } else if (v.status === "failed") {
      toast({ tone: "error", title: "Indexing failed. You weren't charged.", description: v.error ?? undefined });
    }
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [raw, setRaw] = useState<Omit<State, "preset"> | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [accountsRes, setAccountsRes] = useState<AccountsResponse | null>(null);
  const [pendingIngest, setPendingState] = useState<PendingIngest | undefined>(undefined);
  const [secrets, setSecrets] = useState<KnownSecret[]>([]);

  const rawRef = useRef<Omit<State, "preset"> | null>(null);
  const sigRef = useRef("");
  const inflight = useRef<Promise<void> | null>(null);
  const fastHolds = useRef(0);
  const kick = useRef<() => void>(() => {});

  useEffect(() => {
    setPendingState(loadPending());
  }, []);

  /* ---------- loading ---------- */

  const loadAccounts = useCallback(async () => {
    try {
      setAccountsRes(await apiFetch<AccountsResponse>("/v1/console/accounts", { auth: false }));
    } catch {
      /* the switcher just shows the current account */
    }
  }, []);

  const load = useCallback(async () => {
    const text = await apiFetchText("/v1/console/state");
    const sig = text.replace(/"serverNow":\s*\d+,?/, "");
    if (sig === sigRef.current) return;
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const next = normalize(parsed);
    // Prices come from Stripe through the API. Update them before anything renders with them.
    applyPrices(next.prices, { price: next.priceIds, meter: next.meterIds, product: next.productIds });
    announce(rawRef.current, next);
    sigRef.current = sig;
    rawRef.current = next;
    setRaw(next);
    setStatus("ready");
    setError(null);
  }, []);

  const tick = useCallback(() => {
    if (inflight.current) return inflight.current;
    const p = load()
      .catch((e: unknown) => {
        const err = e instanceof ApiError ? e : new ApiError(0, { error: { message: errorMessage(e) } });
        setError(err.message);
        // Keep the last good state. Only an empty console shows the problem.
        if (!rawRef.current) setStatus(err.status === 404 ? "no-account" : "offline");
      })
      .finally(() => {
        inflight.current = null;
      });
    inflight.current = p;
    return p;
  }, [load]);

  const refresh = useCallback(async () => {
    if (inflight.current) await inflight.current;
    await tick();
  }, [tick]);

  // The poll: about every second, every 400 ms while something is moving, slower in a hidden tab.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      clearTimeout(timer);
      await tick();
      if (stop) return;
      const s = rawRef.current;
      const moving = fastHolds.current > 0 || !!s?.videos.some(isActiveVideo);
      const delay = !s ? 2000 : document.hidden ? 5000 : moving ? 400 : 1000;
      timer = setTimeout(loop, delay);
    };
    kick.current = () => void loop();
    loop();
    const onVis = () => !document.hidden && kick.current();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [tick]);

  useEffect(() => {
    loadAccounts();
    // Another tab switched accounts, or a 401 renewed the session: reload.
    return onSessionChange(() => {
      sigRef.current = "";
    });
  }, [loadAccounts]);

  const holdFastPoll = useCallback(() => {
    fastHolds.current += 1;
    kick.current();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      fastHolds.current = Math.max(0, fastHolds.current - 1);
    };
  }, []);

  /* ---------- derived ---------- */

  const state = useMemo<State | null>(() => {
    if (!raw) return null;
    const list = accountsRes?.data ?? [];
    const mapped =
      list.find((a) => a.id === raw.account.id)?.preset ??
      (Object.entries(accountsRes?.presets ?? {}).find(([, id]) => id === raw.account.id)?.[0] as Preset | undefined);
    const preset: Preset =
      mapped ?? (raw.account.kind === "agency" ? "agency" : raw.account.kind === "business" ? "business" : raw.account.isDemo ? "demo" : "fresh");
    return { ...raw, preset };
  }, [raw, accountsRes]);

  const derived = useMemo(() => {
    if (!state) return { periodRows: [], totals: emptyTotals(), periodCostMicro: 0, grantsTotalMicro: 0, appliedMicro: 0, balanceMicro: 0 };
    const { periodStart, periodEnd } = state.account;
    const periodRows = state.ledger.filter((r) => r.occurredAt >= periodStart && (!periodEnd || r.occurredAt < periodEnd));
    return {
      periodRows,
      totals: totalsOf(periodRows),
      periodCostMicro: state.credit.periodCostMicro,
      grantsTotalMicro: state.credit.grantsMicro,
      appliedMicro: state.credit.appliedMicro,
      balanceMicro: state.credit.balanceMicro,
    };
  }, [state]);

  const simNow = useCallback(() => Date.now() + (rawRef.current?.account.clockOffsetMs ?? 0), []);

  const canAfford = useCallback(
    (costMicro: number) => {
      const s = rawRef.current;
      if (!s) return false;
      return s.account.hasCard || s.credit.hasCard || s.credit.balanceMicro >= costMicro;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw],
  );

  /* ---------- ingest ---------- */

  const setPendingIngest = useCallback((p?: PendingIngest) => {
    setPendingState(p);
    try {
      if (p) sessionStorage.setItem(PENDING_KEY, JSON.stringify(p));
      else sessionStorage.removeItem(PENDING_KEY);
    } catch {
      /* storage blocked: resume works within this page only */
    }
  }, []);

  const previewLink = useCallback(
    (url: string, opts?: { limit?: number; client?: string }) =>
      apiFetch<LinkPreview>("/v1/sources/preview", { method: "POST", body: { url, ...(opts?.limit ? { limit: opts.limit } : {}), ...(opts?.client ? { client: opts.client } : {}) } }),
    [],
  );

  const startIngest = useCallback(
    async (p: PendingIngest, opts?: { file?: File; onProgress?: (f: number) => void }) => {
      const returnPath = "/library?resume=1";
      const client = p.client ? { client: p.client } : {};
      let out: SourcesResult = { queued: [], already_indexed: [] };
      if (p.origin === "upload") {
        if (!opts?.file) throw new ApiError(400, { error: { type: "invalid_request_error", message: "Pick the MP4 again to upload it." } });
        const form = new FormData();
        form.append("file", opts.file, opts.file.name);
        if (p.client) form.append("client", p.client);
        out = await apiUpload<SourcesResult>("/v1/sources", form, { returnPath, onProgress: opts.onProgress });
      } else if (p.itemUrls?.length) {
        // A few picked videos from a channel: one call each. Re-adding a video that's already indexed is free.
        for (const url of p.itemUrls) {
          const r = await apiFetch<SourcesResult>("/v1/sources", { method: "POST", body: { url, ...client }, returnPath });
          out = { queued: [...out.queued, ...(r.queued ?? [])], already_indexed: [...out.already_indexed, ...(r.already_indexed ?? [])] };
        }
      } else {
        out = await apiFetch<SourcesResult>("/v1/sources", { method: "POST", body: { url: p.url, ...(p.limit ? { limit: p.limit } : {}), ...client }, returnPath });
      }
      setPendingIngest(undefined);
      void refresh();
      return { queued: out.queued ?? [], already_indexed: out.already_indexed ?? [], estimate_usd: out.estimate_usd };
    },
    [refresh, setPendingIngest],
  );

  const retryVideo = useCallback(
    async (id: string) => {
      await apiFetch(`/v1/videos/${id}/retry`, { method: "POST", returnPath: `/library/${id}` });
      await refresh();
    },
    [refresh],
  );

  const deleteVideo = useCallback(
    async (id: string) => {
      await apiFetch(`/v1/videos/${id}`, { method: "DELETE" });
      await refresh();
    },
    [refresh],
  );

  const exportClip = useCallback(
    async (videoId: string, startS: number, endS: number) => {
      const clip = await apiFetch<ClipResult>("/v1/clips", { method: "POST", body: { video: videoId, start_s: Math.round(startS * 10) / 10, end_s: Math.round(endS * 10) / 10 } });
      void refresh();
      return { clip, free: !!clip.reused };
    },
    [refresh],
  );

  /* ---------- money: real Stripe pages ---------- */

  // Back from Stripe (Checkout or the Portal) the browser may restore this page from its cache,
  // with buttons still showing "redirecting". Reload so every control is live again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const redirect = useCallback(async (path: string, body: Record<string, unknown>, pick: (r: Record<string, string>) => string | undefined, what: string) => {
    try {
      const r = await apiFetch<Record<string, string>>(path, { method: "POST", body });
      const url = pick(r);
      if (!url) throw new Error("The API didn't return a Stripe link.");
      window.location.assign(url);
      return true;
    } catch (e) {
      toastError(e, what);
      return false;
    }
  }, []);

  const topUp = useCallback(
    (packUsd: number, returnPath?: string) => redirect("/v1/topups", { pack_usd: packUsd, return_path: returnPath ?? currentPath() }, (r) => r.checkout_url, "Couldn't open Checkout"),
    [redirect],
  );
  const saveCard = useCallback(
    (returnPath?: string) => redirect("/v1/cards/setup", { return_path: returnPath ?? currentPath() }, (r) => r.checkout_url, "Couldn't open Checkout"),
    [redirect],
  );
  const openPortal = useCallback(
    (returnPath?: string) => redirect("/v1/portal", { return_path: returnPath ?? currentPath() }, (r) => r.url, "Couldn't open the customer portal"),
    [redirect],
  );

  const confirmCheckout = useCallback(
    async (sessionId: string) => {
      const out = await apiFetch("/v1/console/checkout/confirm", { method: "POST", body: { session_id: sessionId } });
      await refresh();
      return out;
    },
    [refresh],
  );

  /** Starts the run and returns at once. Progress arrives in `state.fastForward`. */
  const fastForward = useCallback(async () => {
    const out = await apiFetch("/v1/demo/fast-forward", { method: "POST" });
    await refresh();
    return out;
  }, [refresh]);

  /* ---------- accounts ---------- */

  const adopt = useCallback(
    async (s: { token: string; account_id: string }) => {
      setSession(s);
      setPendingIngest(undefined);
      sigRef.current = "";
      await refresh();
      void loadAccounts();
    },
    [refresh, loadAccounts, setPendingIngest],
  );

  const switchAccount = useCallback(
    async (accountId: string) => {
      const s = await apiFetch<{ token: string; account_id: string }>("/v1/console/session", { method: "POST", body: { account_id: accountId }, auth: false });
      await adopt(s);
    },
    [adopt],
  );

  const applyPreset = useCallback(
    async (p: Preset) => {
      let presets = accountsRes?.presets;
      if (!presets?.[p]) {
        try {
          const res = await apiFetch<AccountsResponse>("/v1/console/accounts", { auth: false });
          setAccountsRes(res);
          presets = res.presets;
        } catch {
          /* handled below */
        }
      }
      const id = presets?.[p];
      if (!id) return false;
      await switchAccount(id);
      return true;
    },
    [accountsRes, switchAccount],
  );

  /* ---------- keys, account, network ---------- */

  const createKey = useCallback(
    async (name: string) => {
      const k = await apiFetch<{ id: string; name: string; secret: string }>("/v1/console/keys", { method: "POST", body: { name } });
      setSecrets((cur) => [{ id: k.id, name: k.name, secret: k.secret }, ...cur.filter((x) => x.id !== k.id)]);
      void refresh();
      return { id: k.id, name: k.name || name, secret: k.secret, createdAt: Date.now() };
    },
    [refresh],
  );

  const rollKey = useCallback(
    async (id: string) => {
      const k = await apiFetch<{ id: string; secret: string }>(`/v1/console/keys/${id}/roll`, { method: "POST" });
      const existing = rawRef.current?.keys.find((x) => x.id === id);
      const name = existing?.name ?? "Secret key";
      setSecrets((cur) => [{ id, name, secret: k.secret }, ...cur.filter((x) => x.id !== id)]);
      void refresh();
      return { id, name, secret: k.secret, createdAt: Date.now() };
    },
    [refresh],
  );

  const revokeKey = useCallback(
    async (id: string) => {
      await apiFetch(`/v1/console/keys/${id}/revoke`, { method: "POST" });
      setSecrets((cur) => cur.filter((x) => x.id !== id));
      await refresh();
    },
    [refresh],
  );

  const updateAccount = useCallback(
    async (patch: { name?: string; email?: string }) => {
      await apiFetch("/v1/console/account", { method: "POST", body: patch });
      await refresh();
      void loadAccounts();
    },
    [refresh, loadAccounts],
  );

  const setOnline = useCallback(
    async (online: boolean) => {
      await apiFetch("/v1/console/network", { method: "POST", body: { online } });
      await refresh();
    },
    [refresh],
  );

  const value = useMemo<Core>(
    () => ({
      state,
      status,
      error,
      simNow,
      ...derived,
      canAfford,
      accounts: accountsRes?.data ?? [],
      presets: accountsRes?.presets ?? {},
      secrets,
      refresh,
      holdFastPoll,
      pendingIngest,
      setPendingIngest,
      previewLink,
      startIngest,
      retryVideo,
      deleteVideo,
      exportClip,
      topUp,
      saveCard,
      openPortal,
      confirmCheckout,
      fastForward,
      setOnline,
      applyPreset,
      switchAccount,
      createKey,
      revokeKey,
      rollKey,
      updateAccount,
      markReconciled: async () => {
        // Ask the API to compare the ledger with Stripe now and refresh the invoice preview.
        await apiFetch("/v1/console/reconcile", { method: "POST", body: {} }).catch(() => undefined);
        await refresh();
      },
    }),
    [
      state,
      status,
      error,
      simNow,
      derived,
      canAfford,
      accountsRes,
      secrets,
      refresh,
      holdFastPoll,
      pendingIngest,
      setPendingIngest,
      previewLink,
      startIngest,
      retryVideo,
      deleteVideo,
      exportClip,
      topUp,
      saveCard,
      openPortal,
      confirmCheckout,
      fastForward,
      setOnline,
      applyPreset,
      switchAccount,
      createKey,
      revokeKey,
      rollKey,
      updateAccount,
    ],
  );

  // Every console page waits for the first snapshot.
  return (
    <Ctx.Provider value={value}>
      {state ? children : <Waiting status={status} error={error} onCreate={async () => {
        try {
          await adopt(await createSession());
        } catch (e) {
          toastError(e, "Still no account");
        }
      }} />}
    </Ctx.Provider>
  );
}

/** Before the first snapshot: blank while loading, then a plain note if the API can't be reached. */
function Waiting({ status, error, onCreate }: { status: Status; error: string | null; onCreate: () => void }) {
  if (status === "loading") return <div className="min-h-screen bg-canvas" aria-busy="true" />;
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-6">
      <div className="max-w-[440px] text-center">
        {status === "no-account" ? (
          <>
            <div className="text-[17px] font-semibold text-ink">No account yet</div>
            <p className="mt-1.5 text-[14px] leading-5 text-ink-2">
              Stage the demo accounts with <span className="font-mono text-[13px] text-ink">scripts/stage_demo.py</span>, then retry.
            </p>
            <div className="mt-5 flex items-center justify-center gap-2">
              <button onClick={onCreate} className="inline-flex h-8 items-center rounded-md px-3 text-[13.5px] font-medium text-ink-2 shadow-btn hover:text-ink">
                Retry
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="text-[17px] font-semibold text-ink">Can&apos;t reach the MomentSearch API</div>
            <p className="mt-1.5 text-[14px] leading-5 text-ink-2">
              Start it at <span className="font-mono text-[13px] text-ink">{API_BASE}</span>. This page reconnects on its own.
            </p>
            {error && <p className="mt-3 font-mono text-[12px] text-ink-3">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}

/** For code that may run before the first snapshot. `state` may be null. */
export function useConsole() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useConsole must be used inside StoreProvider");
  return s;
}

/** Console pages: rendered only once the first snapshot has arrived, so `state` is always set. */
export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore must be used inside StoreProvider");
  if (!s.state) throw new Error("useStore used before the first state snapshot");
  return s as Store;
}

/** Stripe's view of the meters, from the API's last reconcile against Stripe's event summaries. */
export function useStripeSync() {
  const { totals, state } = useStore();
  const now = useNow();
  return useMemo(() => {
    const s = state.sync;
    return { stripe: s.stripe, ledger: totals, pending: s.pending, perMeterPending: s.perMeterPending, queued: s.queued, inSync: s.inSync, online: state.online, now, checkedAt: s.checkedAt };
  }, [state.sync, state.online, totals, now]);
}

/** Session token for a fresh tab (used by the Developers page fallback). */
export function consoleToken() {
  return getSession()?.token ?? "";
}
