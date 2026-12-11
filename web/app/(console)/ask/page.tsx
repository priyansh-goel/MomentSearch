"use client";
import { AnswerTools } from "@/components/ask/answer-tools";
import { ImportOperationsLog, TimingReview, useOperationsLogs } from "@/components/ask/operations-log";
import { AskCorpusResults } from "@/components/workspace/corpus-results";
import type { CorpusAnswer } from "@/lib/workspace-types";
import { companyForPreset } from "@/lib/company-workspaces";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUp, Copy, History, RotateCcw, Square, X } from "lucide-react";
import { toastError, useStore } from "@/lib/store";
import { ASK_COST_MICRO, CLIPS_ONLY_COST_MICRO, TOPUP_PACKS } from "@/lib/meters";
import { keywordsOf, normMoment, segmentsOf, suggestionsFor } from "@/lib/library";
import { duration, hoursMinutes, plural, qty, usd } from "@/lib/format";
import { hex } from "@/lib/ids";
import { ApiError, apiFetch, isAbort, mediaUrl, streamSSE, thumbAt, usdToMicro, type InsufficientCreditError } from "@/lib/api";
import type { AnswerRecord, ApiMoment, Moment, VideoRow } from "@/lib/types";
import { Badge, Button, Drawer, Segmented, Spinner } from "@/components/ui/ui";
import { Player } from "@/components/ui/player";
import { Thumb } from "@/components/ui/thumb";
import { toast } from "@/components/ui/toast";
import { InsufficientCredit } from "@/components/billing/insufficient-credit";
import { AnswerText, HistoryRail, MomentCard, MomentSkeleton, Receipt } from "@/components/ask/parts";

type Mode = "answer" | "clips";
type Phase = "retrieving" | "watching" | "streaming" | "done" | "cancelled" | "error";

type Run = {
  key: string;
  question: string;
  analysis?: CorpusAnswer;
  mode: Mode;
  videoFilter?: string;
  phase: Phase;
  moments: Moment[];
  kept: number[];
  /** moment numbers the current answer was written from */
  answeredFrom: number[];
  text: string;
  /** the API's answer id for this run (a re-answer gets a new one) */
  answerId?: string;
  fromHistory?: boolean;
  isReanswer?: boolean;
  retrievalMs?: number;
  firstTokenMs?: number;
  totalMs?: number;
  model?: string;
  retrievalUsageId?: string | null;
  answerUsageId?: string | null;
  retrievalCostMicro?: number;
  answerCostMicro?: number;
  creditAfterMicro?: number;
  createdAt: number;
  error?: string;
};

type Usage = { meter?: string; cost_usd?: string; ledger_id?: string; credit_remaining_usd?: string } | null | undefined;

const DEFAULT_MODEL = "qwen3.5-9b-4bit";
const shortModel = (m?: string | null) => (m ? (m.split("/").pop() ?? m).toLowerCase() : undefined);

/** The answer record for the receipt: the server's once the poll has it, else one built from the stream. */
function recordOf(r: Run, server?: AnswerRecord): AnswerRecord | undefined {
  if (!r.answerId) return undefined;
  if (server) return { ...server, retrievalCostMicro: r.retrievalCostMicro, answerCostMicro: r.answerCostMicro };
  return {
    id: r.answerId,
    question: r.question,
    mode: r.mode,
    moments: [],
    kept: r.answeredFrom,
    answerText: r.text,
    analysis: r.analysis,
    retrievalUsageId: r.isReanswer ? null : (r.retrievalUsageId ?? "pending"),
    answerUsageId: r.answerUsageId,
    costMicro: (r.retrievalCostMicro ?? 0) + (r.answerCostMicro ?? 0),
    createdAt: r.createdAt,
    creditAfterMicro: r.creditAfterMicro,
    model: r.model,
    firstTokenMs: r.firstTokenMs,
    totalMs: r.totalMs,
    cancelled: r.phase === "cancelled",
    status: r.phase === "error" ? "failed" : r.phase,
    retrievalCostMicro: r.retrievalCostMicro,
    answerCostMicro: r.answerCostMicro,
  };
}

export default function AskPage() {
  const { state } = useStore();
  return (
    <Suspense fallback={null}>
      <Ask key={state.account.id} />
    </Suspense>
  );
}

function Ask() {
  const store = useStore();
  const { state, balanceMicro, refresh, holdFastPoll } = store;
  const company = companyForPreset(state.preset);
  const router = useRouter();
  const params = useSearchParams();

  const [question, setQuestion] = useState("");
  const [mode, setMode] = useState<Mode>("answer");
  const [videoFilter, setVideoFilter] = useState<string | undefined>();
  const [run, setRun] = useState<Run | null>(null);
  const logIndex = useOperationsLogs(state.account.id);
  const operationCount = logIndex?.logs.reduce((n, source) => n + source.records, 0) ?? 0;
  const [blocked, setBlocked] = useState<{ error: InsufficientCreditError; what: string; returnTo: string } | null>(null);
  const [activeN, setActiveN] = useState<number | null>(null);
  const [replay, setReplay] = useState(0);
  // A card or citation click always plays from the clip's start, even if it's already the open clip.
  const playN = (n: number) => {
    setActiveN(n);
    setReplay((x) => x + 1);
  };
  const [hoverN, setHoverN] = useState<number | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const runRef = useRef<Run | null>(null);
  runRef.current = run;
  const selectedEvidence = useRef<string | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);
  const handledLocation = useRef<string | null>(null);
  const bookmark = useCallback((id: string) => {
    const search = new URLSearchParams({ history: id }).toString();
    handledLocation.current = search;
    window.history.replaceState(null, "", "/ask?" + search);
  }, []);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; abortRef.current?.abort(); };
  }, []);

  const ready = state.videos.filter((v) => v.status === "ready");
  const totalSeconds = ready.reduce((a, v) => a + v.durationS, 0);
  const segments = ready.reduce((a, v) => a + segmentsOf(v), 0);
  const filterVideo = videoFilter ? state.videos.find((v) => v.id === videoFilter) : undefined;
  const lastModel = useMemo(() => shortModel(state.answers.find((a) => a.model)?.model), [state.answers]);

  const update = (key: string, fn: (r: Run) => Run) => setRun((r) => (r && r.key === key ? fn(r) : r));
  const live = (key: string) => {
    const r = runRef.current;
    return !!r && r.key === key && r.phase !== "cancelled";
  };

  /* ---------- one streamed request: /v1/ask or /v1/answer ---------- */
  const stream = useCallback(
    async (base: Run, path: "/v1/ask" | "/v1/answer", body: Record<string, unknown>, returnTo: string, what: string, prev?: Run) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const release = holdFastPoll();
      const startedAt = Date.now();
      const key = base.key;
      const fail = (message: string) => update(key, (r) => ({ ...r, phase: "error", error: message }));
      try {
        await streamSSE(
          path,
          body,
          (event, data) => {
            if (!live(key)) return;
            const usage = data.usage as Usage;
            switch (event) {
              case "retrieval": {
                const moments = ((data.moments as ApiMoment[]) ?? []).map(normMoment);
                // The server answers from the strong matches only; tick exactly those.
                const used = Array.isArray(data.used) ? (data.used as number[]) : null;
                update(key, (r) => {
                  const keepOld = r.isReanswer && r.moments.length > 0;
                  const list = keepOld ? r.moments : moments;
                  const picked = r.mode === "answer" && used ? used : list.slice(0, 5).map((m) => m.n);
                  return {
                    ...r,
                    answerId: String(data.answer_id ?? ""),
                    moments: list,
                    analysis: data.analysis as CorpusAnswer | undefined,
                    kept: keepOld ? r.kept : r.mode === "answer" && used ? used : list.map((m) => m.n),
                    answeredFrom: keepOld ? r.answeredFrom : picked,
                    retrievalMs: keepOld ? r.retrievalMs : Number(data.took_ms ?? Date.now() - startedAt),
                    retrievalUsageId: usage?.ledger_id ?? r.retrievalUsageId,
                    retrievalCostMicro: usage ? usdToMicro(usage.cost_usd) : r.isReanswer ? 0 : r.retrievalCostMicro,
                    creditAfterMicro: usage ? usdToMicro(usage.credit_remaining_usd) : r.creditAfterMicro,
                    phase: r.mode === "clips" ? "done" : "watching",
                  };
                });
                if (!base.isReanswer) setActiveN(moments[0]?.n ?? null);
                break;
              }
              case "answer.delta":
                update(key, (r) => ({ ...r, phase: "streaming", firstTokenMs: r.firstTokenMs ?? Date.now() - startedAt, text: r.text + String(data.text ?? "") }));
                break;
              case "answer.done":
                if (data.answer_id) bookmark(String(data.answer_id));
                window.dispatchEvent(new Event("workspace:searched"));
                update(key, (r) => ({
                  ...r,
                  phase: "done",
                  text: typeof data.text === "string" && data.text ? data.text : r.text,
                  model: shortModel(data.model as string | undefined) ?? r.model,
                  firstTokenMs: (data.first_token_ms as number | undefined) ?? r.firstTokenMs,
                  totalMs: (data.total_ms as number | undefined) ?? Date.now() - startedAt,
                  answerUsageId: usage?.ledger_id ?? null,
                  answerCostMicro: usage ? usdToMicro(usage.cost_usd) : r.answerCostMicro,
                  creditAfterMicro: usage ? usdToMicro(usage.credit_remaining_usd) : r.creditAfterMicro,
                }));
                break;
              case "answer.cancelled":
                update(key, (r) => ({ ...r, phase: "cancelled", text: typeof data.text === "string" ? data.text : r.text }));
                break;
              case "answer.error":
                fail(String(data.message ?? "The answer didn't finish. You weren't charged for it."));
                break;
              case "error": {
                const err = new ApiError(Number(data.status ?? 500), { error: data.error as Record<string, unknown> });
                if (err.insufficient) setBlocked({ error: err.insufficient, what, returnTo });
                fail(err.message);
                break;
              }
              case "done":
                if (data.answer_id) bookmark(String(data.answer_id));
                update(key, (r) => ({ ...r, phase: "done", totalMs: Date.now() - startedAt }));
                break;
            }
          },
          { signal: ctrl.signal, returnPath: returnTo },
        );
        // The stream closed without a final event (server restart, proxy cut). Read the latest run through the
        // updater: the last events' updates may not have rendered yet, so runRef can still say "streaming".
        update(key, (r) =>
          r.phase === "retrieving" || r.phase === "watching" || r.phase === "streaming" ? { ...r, phase: "error", error: "The connection closed before the answer finished." } : r,
        );
      } catch (e) {
        if (isAbort(e)) return;
        if (e instanceof ApiError && e.insufficient) {
          setBlocked({ error: e.insufficient, what, returnTo });
          // Nothing ran: go back to where we were (the idle view, or the clips we already have).
          setRun((r) => (r && r.key === key ? (prev ?? null) : r));
          return;
        }
        fail(e instanceof Error ? e.message : "Something went wrong.");
      } finally {
        release();
        if (abortRef.current === ctrl) abortRef.current = null;
        void refresh();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [holdFastPoll, refresh, bookmark],
  );

  /* ---------- ask ---------- */
  const ask = useCallback(
    (qIn?: string, modeIn?: Mode, filterIn?: string, fresh = false) => {
      const q = (qIn ?? question).trim();
      const m = modeIn ?? mode;
      const vf = filterIn !== undefined ? filterIn || undefined : videoFilter;
      if (!q) {
        inputRef.current?.focus();
        return;
      }
      setBlocked(null);
      const previous = runRef.current;
      const parent = !fresh && !vf && (company || previous?.analysis) && previous?.mode === "answer" && previous.phase === "done" ? previous.answerId : undefined;
      const selected = selectedEvidence.current;
      selectedEvidence.current = undefined;
      const base: Run = { key: hex(6), question: q, mode: m, videoFilter: vf, phase: "retrieving", moments: [], kept: [], answeredFrom: [], text: "", createdAt: store.simNow() };
      runRef.current = base;
      setRun(base);
      setQuestion("");
      setActiveN(null);
      const returnTo = `/ask?q=${encodeURIComponent(q)}&mode=${m}${vf ? `&video=${vf}` : ""}`;
      void stream(base, "/v1/ask", { question: q, mode: m, limit: 5, ...(vf ? { video: vf } : {}), ...(parent ? {parent_answer_id: parent, selected_evidence_id: selected} : {}) }, returnTo, m === "answer" ? "This question" : "This search");
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [question, mode, videoFilter, stream, company],
  );

  const askFresh = useCallback((q: string) => ask(q, "answer", "", true), [ask]);

  const stop = () => {
    const r = runRef.current;
    if (!r || !["retrieving", "watching", "streaming"].includes(r.phase)) return;
    const id = r.answerId;
    runRef.current = { ...r, phase: "cancelled" };
    setRun(runRef.current);
    const ctrl = abortRef.current;
    // Tell the API first so it records the stop, then drop the stream.
    (id ? apiFetch(`/v1/answers/${id}/cancel`, { method: "POST" }).catch(() => undefined) : Promise.resolve()).finally(() => {
      ctrl?.abort();
      void refresh();
    });
    toast({ title: "Search stopped" });
  };

  /** Answer again from a set of clips this run already found. Only the answer is billed. */
  const answerFrom = (r: Run, keep: number[]) => {
    if (!r.answerId || !keep.length) return;
    setBlocked(null);
    const base: Run = {
      ...r,
      key: hex(6),
      mode: "answer",
      phase: "watching",
      text: "",
      answeredFrom: keep,
      fromHistory: false,
      isReanswer: true,
      firstTokenMs: undefined,
      totalMs: undefined,
      answerUsageId: null,
      answerCostMicro: undefined,
      retrievalUsageId: null,
      retrievalCostMicro: 0,
      error: undefined,
      createdAt: store.simNow(),
    };
    runRef.current = base;
    setRun(base);
    setActiveN(keep[0] ?? null);
    const returnTo = `/ask?history=${r.answerId}`;
    void stream(base, "/v1/answer", { answer_id: r.answerId, keep }, returnTo, "This answer", r);
  };

  const reanswer = () => {
    const r = runRef.current;
    if (!r) return;
    answerFrom(
      r,
      r.moments.filter((m) => r.kept.includes(m.n)).map((m) => m.n),
    );
  };

  const answerFromClips = () => {
    const r = runRef.current;
    if (!r) return;
    setMode("answer");
    answerFrom(
      r,
      r.moments.slice(0, 5).map((m) => m.n),
    );
  };

  /* The command palette, tour and History can navigate within a mounted Ask page. */
  const locationKey = params.toString();
  useEffect(() => {
    if (handledLocation.current === locationKey) return;
    const t = setTimeout(() => {
      if (handledLocation.current === locationKey) return;
      const initial = handledLocation.current === null;
      handledLocation.current = locationKey;
      if (initial && !locationKey) {
        inputRef.current?.focus();
        return;
      }
      autoRun();
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationKey]);

  const autoRun = () => {
    abortRef.current?.abort();
    runRef.current = null;
    setRun(null);
    setBlocked(null);
    setQuestion("");
    setVideoFilter(undefined);
    selectedEvidence.current = undefined;
    const topup = params.get("topup");
    const card = params.get("card");
    const hid = params.get("history");
    if (hid) {
      const rec = state.answers.find((a) => a.id === hid);
      if (rec) pickHistory(rec);
      else void apiFetch<AnswerRecord>("/v1/console/answers/" + encodeURIComponent(hid))
        .then(a => { if (mounted.current && handledLocation.current === locationKey && !runRef.current) pickHistory(a); }).catch(e => { if (mounted.current) toastError(e, "Could not reopen this answer"); });
      if (topup || card) toast({ tone: "success", title: topup ? "Credit added" : "Card saved", description: "Pick the clips to keep, then re-answer." });
      return;
    }
    if (company && params.get("evidence")) return;
    const q = params.get("q") || (company && params.get("view") === "saved" ? "Show my saved work"
      : company && params.get("view") === "library" ? "Browse the evidence library"
      : company && params.get("example") === "1" ? company.example : "");
    const m = (params.get("mode") === "clips" ? "clips" : "answer") as Mode;
    const v = params.get("video") ?? "";
    if (v) setVideoFilter(v);
    setMode(m);
    if (q) {
      setQuestion(q);
      const guided = params.get("tour") === "1";
      if (guided) {
        const previous = state.answers.find(a =>
          a.question === q && a.mode === m && !a.cancelled && a.status !== "failed" &&
          (a.moments.length > 0 || !!a.analysis) && (m === "clips" || a.answerText) &&
          (!params.get("review") || a.analysis?.search_question)
        );
        if (previous) {
          pickHistory(previous);
          return;
        }
      }
      if (topup || card) toast({ tone: "success", title: topup ? "Credit added" : "Card saved", description: "Running your question now." });
      ask(q, m, v, true);
    } else {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  };

  const pickHistory = (a: AnswerRecord) => {
    abortRef.current?.abort();
    setVideoFilter(undefined);
    setBlocked(null);
    const list = a.moments.map(normMoment);
    const used = a.kept?.length ? a.kept : list.slice(0, 5).map((m) => m.n);
    selectedEvidence.current = undefined;
    setQuestion("");
    bookmark(a.id);
    setMode(a.mode);
    setRun({
      key: hex(6),
      question: a.question,
      analysis: a.analysis,
      mode: a.mode,
      phase: a.cancelled ? "cancelled" : a.status === "failed" ? "error" : "done",
      moments: list,
      kept: a.mode === "answer" ? used : list.map((m) => m.n),
      answeredFrom: a.mode === "answer" ? used : list.map((m) => m.n),
      text: a.answerText ?? "",
      answerId: a.id,
      fromHistory: true,
      isReanswer: a.mode === "answer" && !a.retrievalUsageId,
      firstTokenMs: a.firstTokenMs ?? undefined,
      totalMs: a.totalMs ?? undefined,
      model: shortModel(a.model),
      retrievalUsageId: a.retrievalUsageId,
      answerUsageId: a.answerUsageId,
      creditAfterMicro: a.creditAfterMicro ?? undefined,
      createdAt: a.createdAt,
      error: a.status === "failed" ? (a.answerText ?? "The answer didn't finish. You weren't charged for it.") : undefined,
    });
    setActiveN(list[0]?.n ?? null);
    setHistoryOpen(false);
  };

  const exportMoment = async (m: Moment) => {
    try {
      const { free } = await store.exportClip(m.videoId, m.startS, m.endS);
      toast({
        tone: "success",
        title: free ? "Already exported today. This download is free." : "Clip exported",
        description: free ? "You exported this exact range today, so it isn't billed again." : `${m.title}, ${duration(Math.max(0, m.startS - 1))}–${duration(m.endS + 1)}`,
        action: { label: "View clips", onClick: () => router.push("/clips") },
      });
    } catch (e) {
      if (e instanceof ApiError && e.insufficient) {
        const pack = e.insufficient.suggested_pack_usd || TOPUP_PACKS[0].usd;
        toast({ tone: "error", title: "Top up to export this clip", description: "Nothing was charged.", action: { label: "Top up", onClick: () => void store.topUp(pack, "/ask") } });
      } else toastError(e, "Couldn't export the clip");
    }
  };

  const activeMoment = run?.moments.find((m) => m.n === activeN) ?? run?.moments[0];
  const serverRecord = run?.answerId ? state.answers.find((a) => a.id === run.answerId) : undefined;
  const record = run ? recordOf(run, serverRecord) : undefined;
  const settled = run && (run.phase === "done" || run.phase === "cancelled" || run.phase === "error");
  const keywords = useMemo(() => keywordsOf(run?.question ?? ""), [run?.question]);
  const model = run?.model ?? lastModel ?? DEFAULT_MODEL;
  const busy = run && (run.phase === "retrieving" || run.phase === "watching" || run.phase === "streaming");
  const cost = mode === "answer" ? ASK_COST_MICRO : CLIPS_ONLY_COST_MICRO;
  const keptChanged = run && run.mode === "answer" && run.phase === "done" && (run.kept.length !== run.answeredFrom.length || run.kept.some((n) => !run.answeredFrom.includes(n)));

  return (
    <div data-ask-console className="flex gap-8">
      <div className="min-w-0 flex-1">
        {/* Header */}
        <div className="mb-5 flex items-end justify-between gap-6">
          <div>
            <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.01em] text-ink">Ask</h1>
            <p className="mt-1 text-[14px] text-ink-2">
              {operationCount > 0 ? (
                <>Search {qty(operationCount)} operations records{ready.length > 0 && <> and {qty(ready.length)} indexed {ready.length === 1 ? "video" : "videos"}</>}. Open a source to check its timestamps or footage.</>
              ) : ready.length > 0 ? (
                <>
                  Ask about {qty(ready.length)} {ready.length === 1 ? "video" : "videos"} ({hoursMinutes(totalSeconds)}). Search covers what&apos;s said, what&apos;s on screen, and exact words.
                </>
              ) : (
                <>Add a video or import an operations log to ask about your evidence.</>
              )}
            </p>
          </div>
          <Button variant="secondary" size="sm" icon={<History size={14} />} className="min-[1400px]:hidden" onClick={() => setHistoryOpen(true)}>
            History
          </Button>
        </div>

        {/* Composer */}
        <div data-tour="workspace-query" className="rounded-xl bg-white shadow-[0_0_0_1px_var(--color-line-2),0_2px_6px_-2px_rgb(26_29_43/0.08)] focus-within:shadow-[0_0_0_1px_var(--color-accent),0_0_0_4px_rgb(85_70_255/0.12)]">
          {filterVideo && (
            <div className="flex items-center gap-2 px-4 pt-3">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-wash-2 py-0.5 pl-2 pr-1 text-[12.5px] text-ink-2">
                Only in “<span className="max-w-[340px] truncate text-ink">{filterVideo.title}</span>”
                <button onClick={() => setVideoFilter(undefined)} className="rounded p-0.5 hover:bg-white" aria-label="Search all videos">
                  <X size={12} />
                </button>
              </span>
            </div>
          )}
          <textarea
            ref={inputRef}
            rows={2}
            aria-label="Question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!busy) ask();
              }
            }}
            placeholder={mode === "answer" ? run ? "Ask a follow-up or a new question" : "Ask a question about your library" : "Describe the moment you want, like “every time I laughed on camera”"}
            className="block w-full resize-none bg-transparent px-4 pb-1 pt-3.5 text-[16px] leading-6 text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none"
          />
          <div className="flex items-center gap-3 px-3 pb-3 pt-1">
            <div data-tour="ask-mode">
              <Segmented<Mode>
                size="sm"
                value={mode}
                onChange={setMode}
                options={[
                  { value: "answer", label: "Answer" },
                  { value: "clips", label: "Clips only" },
                ]}
              />
            </div>
            <span className="hidden text-[12.5px] text-ink-3 lg:inline">
              {mode === "answer" ? "Answers from the scenes and sources that support your question" : "Finds playable moments"}
            </span>
            <div className="ml-auto flex items-center gap-3">
              {!state.account.hasCard && balanceMicro < cost ? (
                <span className="text-[12.5px] font-medium tnum text-warn">Only {usd(balanceMicro, { decimals: 3 })} left</span>
              ) : (
                <span className="text-[12.5px] tnum text-ink-3">{usd(cost)}</span>
              )}
              {busy && run?.mode === "answer" ? (
                <Button variant="secondary" size="md" icon={<Square size={12} fill="currentColor" />} onClick={stop}>
                  Stop
                </Button>
              ) : (
                <Button variant="primary" size="md" onClick={() => ask()} loading={!!busy} disabled={!question.trim()} iconRight={!busy && <ArrowUp size={14} />}>
                  {mode === "answer" ? "Ask" : "Find clips"}
                </Button>
              )}
            </div>
          </div>
        </div>

        {blocked && (
          <InsufficientCredit
            className="mt-4"
            error={blocked.error}
            what={blocked.what}
            returnTo={blocked.returnTo}
          />
        )}

        {/* Idle: suggestions */}
        {company && !run && params.get("evidence") && <div className="mt-6"><AnswerTools company={company} tool="library" evidenceId={params.get("evidence")!} onAsk={askFresh} /></div>}
        {!run && !blocked && !params.get("evidence") && (
          <div className="mt-7">
            <div className="mb-2 text-[13px] font-medium text-ink-2">{mode === "answer" ? "Try asking" : "Try finding"}</div>
            <div className="flex flex-col items-start">
              {((company && (mode === "answer" ? [...company.analysisPrompts, ...company.prompts] : company.prompts)) ?? suggestionsFor(state.videos, mode)).map((s) => (
                <button
                  key={s}
                  data-testid={company && (company.prompts.includes(s) ? "prompt-" + company.prompts.indexOf(s) : "analysis-prompt-" + company.analysisPrompts.indexOf(s))}
                  data-tour={company && s === company.example ? "workspace-prompt" : undefined}
                  onClick={() => {
                    setQuestion(s);
                    ask(s);
                  }}
                  className="-mx-2 rounded-md px-2 py-1.5 text-left text-[14px] text-ink hover:bg-wash"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {company && !busy && <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-accent">
          <button type="button" onClick={() => ask("Show my saved work", "answer", "", true)}>Saved work</button>
          <button type="button" onClick={() => ask("Browse the evidence library", "answer", "", true)}>Browse evidence</button>
          {company.pitches && <>
            <button type="button" onClick={() => ask("Add a pitch", "answer", "", true)}>Add a pitch</button>
            <button type="button" onClick={() => ask("Show my saved theses", "answer", "", true)}>Saved theses</button>
            <button type="button" onClick={() => ask("Browse Shark Tank India episodes", "answer", "", true)}>Pitch episodes</button>
          </>}
        </div>}

        {!busy && <ImportOperationsLog key={state.account.id} />}

        {/* Results */}
        {run && (
          <div className="mt-8">
            <div className="mb-3 flex items-start justify-between gap-4">
              <h2 className="text-[19px] font-semibold leading-7 tracking-[-0.005em] text-ink">{run.question}</h2>
              {!busy && <button type="button" className="shrink-0 text-[13px] font-medium text-accent hover:underline"
                onClick={() => { setQuestion(run.question); inputRef.current?.focus(); }}>Edit question</button>}
              {run.fromHistory && <Badge tone="neutral">From history · not billed again</Badge>}
            </div>

            {run.analysis?.kind === "clarification" ? (
              <section data-tour="ask-answer" data-testid="ask-clarification" role="status">
                <h3 className="text-[15px] font-semibold text-ink">{run.analysis.title}</h3>
                <p className="mt-1 text-[14px] text-ink-2">{run.analysis.headline}</p>
              </section>
            ) : run.analysis?.kind === "timing_review" ? <div data-tour="ask-answer"><TimingReview key={run.key} report={run.analysis} onSelect={id => { selectedEvidence.current = id; }} />{settled && record && <div data-tour="ask-receipt" className="mt-5"><Receipt record={record} cancelled={run.phase === "cancelled"} /></div>}</div> : run.analysis && company ? (
              <div data-tour="ask-answer">
                {run.analysis.tool ? <AnswerTools key={run.key} company={company} tool={run.analysis.tool} onAsk={askFresh} /> :
                  <div data-tour="ask-moments"><AskCorpusResults key={run.key} report={run.analysis} company={company} onSelect={id => { selectedEvidence.current = id; }} /></div>
                }
                {run.error && <p role="alert" className="text-bad">{run.error}</p>}
                {run.phase === "cancelled" && <p role="status">Answer stopped.</p>}
                {settled && record && <div data-tour="ask-receipt" className="mt-5"><Receipt record={record} cancelled={run.phase === "cancelled"} /></div>}
              </div>
            ) : (<>
            <RetrievalLine run={run} segments={segments} videos={ready.length} />

            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-tour="ask-moments">
              {run.phase === "retrieving"
                ? Array.from({ length: 5 }, (_, i) => <MomentSkeleton key={i} i={i} />)
                : run.moments.map((m, i) => (
                    <MomentCard
                      key={`${run.key}-${m.id}`}
                      m={m}
                      keywords={keywords}
                      delay={run.fromHistory ? 0 : i * 70}
                      active={activeN === m.n}
                      hot={hoverN === m.n}
                      kept={run.kept.includes(m.n)}
                      showKeep={run.mode === "answer" && !!settled && !!run.answerId}
                      onPlay={() => playN(m.n)}
                      onToggleKeep={() =>
                        setRun((r) => (r ? { ...r, kept: r.kept.includes(m.n) ? r.kept.filter((x) => x !== m.n) : [...r.kept, m.n].sort() } : r))
                      }
                      onExport={() => exportMoment(m)}
                    />
                  ))}
            </div>
            {settled && run.moments.length === 0 && (
              <p className="mt-3 text-[13.5px] text-ink-2">No moments matched. Try other words, or add more videos to your library.</p>
            )}

            {run.mode === "answer" ? (
              <div className="mt-7 grid gap-7 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
                <div className="min-w-0">
                  <div className="mb-3 flex items-center gap-2.5">
                    <h3 className="text-[15px] font-semibold text-ink">Answer</h3>
                    <span className="rounded bg-wash-2 px-1.5 py-px font-mono text-[11.5px] text-ink-2">{model}</span>
                    <AnswerStatus run={run} />
                  </div>

                  {run.phase === "retrieving" && <div className="text-[14px] text-ink-3">Waiting for clips…</div>}
                  {run.phase === "watching" && <Watching moments={run.moments.filter((m) => run.answeredFrom.length === 0 || run.answeredFrom.includes(m.n))} />}
                  {(run.phase === "streaming" || run.phase === "done" || run.phase === "cancelled" || (run.phase === "error" && run.text)) && (
                    <div data-tour={run.phase === "done" ? "ask-answer" : undefined}>
                      <AnswerText
                        text={run.text}
                        streaming={run.phase === "streaming"}
                        onCite={playN}
                        onHover={setHoverN}
                        active={activeN}
                        available={run.moments.map((m) => m.n)}
                      />
                    </div>
                  )}
                  {run.phase === "cancelled" && <p className="mt-2 text-[13px] text-ink-3">Stopped. The partial answer isn&apos;t billed.</p>}
                  {run.phase === "error" && <p className="mt-2 text-[13.5px] leading-5 text-bad">{run.error}</p>}

                  {settled && (
                    <>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        {keptChanged && run.kept.length > 0 && (
                          <Button variant="primary" size="sm" icon={<RotateCcw size={13} />} onClick={reanswer}>
                            Re-answer from {run.kept.length} {run.kept.length === 1 ? "clip" : "clips"}
                          </Button>
                        )}
                        {!keptChanged && run.phase === "done" && (
                          <span className="text-[12.5px] text-ink-3">Untick a clip above to re-answer from only the ones you keep.</span>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="ml-auto"
                          icon={<Copy size={13} />}
                          onClick={() => {
                            try {
                              navigator.clipboard?.writeText(run.text);
                            } catch {
                              /* ignore */
                            }
                            toast({ title: "Answer copied", description: "Citations are copied as [n]." });
                          }}
                        >
                          Copy answer
                        </Button>
                      </div>
                      {record && (
                        <div className="mt-5" data-tour="ask-receipt">
                          <Receipt record={record} cancelled={run.phase === "cancelled"} />
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="min-w-0">
                  <div className="sticky top-[132px]">
                    {activeMoment ? (
                      <ClipPanel moment={activeMoment} video={state.videos.find((v) => v.id === activeMoment.videoId)} replay={replay} onExport={() => exportMoment(activeMoment)} />
                    ) : (
                      <div className="skeleton aspect-video rounded-lg" />
                    )}
                  </div>
                </div>
              </div>
            ) : (
              settled && (
                <div className="mt-7 grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-7">
                  {activeMoment ? <ClipPanel moment={activeMoment} video={state.videos.find((v) => v.id === activeMoment.videoId)} replay={replay} onExport={() => exportMoment(activeMoment)} /> : <div />}
                  <div>
                    {run.phase === "error" && <p className="mb-3 text-[13.5px] leading-5 text-bad">{run.error}</p>}
                    {record && (
                      <div data-tour="ask-receipt">
                        <Receipt record={record} />
                      </div>
                    )}
                    {run.moments.length > 0 && run.answerId && (
                    <div className="mt-4 rounded-lg border border-line px-4 py-3.5">
                      <div className="text-[13.5px] font-semibold text-ink">Want a written answer?</div>
                      <p className="mt-0.5 text-[12.5px] leading-[18px] text-ink-2">
                        Answer from these {Math.min(5, run.moments.length)} clips. You already paid for the search, so this adds only the answer.
                      </p>
                      <Button className="mt-3" size="sm" variant="secondary" onClick={answerFromClips}>
                        Answer from these clips
                      </Button>
                    </div>
                    )}
                  </div>
                </div>
              )
            )}
            </>)}
          </div>
        )}
      </div>

      <div className="hidden min-[1400px]:block">
        <HistoryRail activeId={run?.answerId} onPick={pickHistory} />
      </div>
      <Drawer open={historyOpen} onClose={() => setHistoryOpen(false)} title="History" width={360}>
        <HistoryRail activeId={run?.answerId} onPick={pickHistory} />
      </Drawer>
    </div>
  );
}

/* ---------------- pieces ---------------- */

function RetrievalLine({ run, segments, videos }: { run: Run; segments: number; videos: number }) {
  const searching = run.phase === "retrieving";
  const signals = [
    { label: "What's on screen", hint: "moment vector" },
    { label: "What's said", hint: "speech vector" },
    { label: "Exact words", hint: "BM25" },
  ];
  return (
    <div className="flex items-center gap-3 text-[13px] text-ink-2">
      {searching ? (
        <>
          <Spinner size={13} className="text-accent" />
          <span>
            Searching {qty(segments)} segments in {qty(videos)} {videos === 1 ? "video" : "videos"}
          </span>
          <span className="flex items-center gap-1.5">
            {signals.map((s, i) => (
              <span key={s.label} className="pulse-dot rounded bg-wash-2 px-1.5 py-px text-[11.5px] text-ink-2" style={{ animationDelay: `${i * 180}ms` }} title={s.hint}>
                {s.label}
              </span>
            ))}
          </span>
        </>
      ) : (
        <>
          <span className="text-ink">
            {plural(run.moments.length, "moment")}
            {run.retrievalMs !== undefined && !run.fromHistory && <span className="text-ink-2"> in {(run.retrievalMs / 1000).toFixed(2)}s</span>}
          </span>
          {run.videoFilter && (
            <>
              <span className="text-ink-3">·</span>
              <span>one video</span>
            </>
          )}
        </>
      )}
    </div>
  );
}

function AnswerStatus({ run }: { run: Run }) {
  if (run.phase === "watching")
    return (
      <span className="flex items-center gap-1.5 text-[12.5px] text-ink-2">
        <Spinner size={12} className="text-accent" /> Watching clips
      </span>
    );
  if (run.phase === "streaming")
    return (
      <span className="flex items-center gap-1.5 text-[12.5px] text-ink-2">
        <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-accent" /> Writing · first words in {((run.firstTokenMs ?? 0) / 1000).toFixed(1)}s
      </span>
    );
  if (run.phase === "done" && run.totalMs)
    return (
      <span className="text-[12.5px] text-ink-3">
        First words {((run.firstTokenMs ?? 0) / 1000).toFixed(1)}s · done in {(run.totalMs / 1000).toFixed(1)}s
      </span>
    );
  return null;
}

function Watching({ moments }: { moments: Moment[] }) {
  return (
    <div>
      <div className="flex gap-2">
        {moments.map((m, i) => (
          <div key={m.id} className="relative w-[84px] overflow-hidden rounded-md">
            <Thumb src={m.thumbUrl ?? thumbAt(m.videoId, m.startS)} />
            <div className="absolute inset-0 animate-pulse bg-white/30" style={{ animationDelay: `${i * 160}ms` }} />
            <span className="absolute left-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-[3px] bg-white px-0.5 text-[10px] font-semibold text-ink">{m.n}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[13px] text-ink-2">
        Watching {moments.length} {moments.length === 1 ? "clip" : "clips"} and reading their transcripts. Every claim will cite the clip it came from.
      </p>
    </div>
  );
}

function ClipPanel({ moment, video, replay, onExport }: { moment: Moment; video?: VideoRow; replay?: number; onExport: () => void }) {
  const durationS = video?.durationS ?? moment.endS;
  return (
    <div>
      <Player
        video={{ id: moment.videoId, title: moment.title, durationS, mediaUrl: mediaUrl(video?.mediaUrl), thumbUrl: moment.thumbUrl }}
        startS={moment.startS}
        endS={moment.endS}
        transcript={moment.transcript.replace(/\[laughs\]\s*/g, "")}
        n={moment.n}
        replay={replay}
      />
      <div className="mt-3 flex items-start justify-between gap-4">
        <div className="min-w-0">
          {video ? (
            <Link href={`/library/${video.id}`} className="line-clamp-1 text-[13.5px] font-medium text-ink hover:text-accent">
              {moment.title}
            </Link>
          ) : (
            <div className="line-clamp-1 text-[13.5px] font-medium text-ink">{moment.title}</div>
          )}
          <div className="mt-0.5 text-[12.5px] text-ink-2 tnum">
            {duration(moment.startS)}–{duration(moment.endS)} of {duration(durationS)}
            {moment.channel && ` · ${moment.channel}`}
            {moment.client && moment.client.toLowerCase() !== (moment.channel ?? "").toLowerCase() && ` · ${moment.client}`}
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={onExport}>
          Export clip
        </Button>
      </div>
      {moment.observation ? (
        <div className="mt-3 border-t border-line pt-3">
          <h3 className="text-[11.5px] font-medium text-ink-3">On screen</h3>
          <p className="mt-1 text-[13px] leading-5 text-ink-2">{moment.observation}</p>
        </div>
      ) : <div className="mt-3 grid grid-cols-3 gap-3 border-t border-line pt-3">
        {(
          [
            ["On screen", moment.signals.visual],
            ["Said", moment.signals.speech],
            ["Exact words", moment.signals.keyword],
          ] as const
        ).map(([k, val]) => (
          <div key={k}>
            <div className="text-[11.5px] text-ink-3">{k}</div>
            <div className="mt-1 flex items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-wash-2">
                <div className="h-full rounded-full bg-ink-2" style={{ width: `${Math.round(Math.min(1, Math.max(0, val)) * 100)}%` }} />
              </div>
              <span className="font-mono text-[11px] text-ink-2">{Math.max(0, val).toFixed(2)}</span>
            </div>
          </div>
        ))}
      </div>}
    </div>
  );
}
