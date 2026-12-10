"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Play } from "lucide-react";
import { useStore } from "@/lib/store";
import { ASK_COST_MICRO, CLIPS_ONLY_COST_MICRO, METER } from "@/lib/meters";
import { suggestionsFor } from "@/lib/library";
import { ApiError, apiFetch, getSession, isAbort, streamSSE } from "@/lib/api";
import { usd, duration } from "@/lib/format";
import { Button, inputCls, cx } from "@/components/ui/ui";
import type { Endpoint } from "./endpoints";

export type LiveResponse = { status: number; ms: number; lang: string; code: string; streaming: boolean };

const PASTE = "__paste__";
const CONSOLE = "__console__";

/** "Send request" form for runnable endpoints. Calls the real API with the key you pick, so it bills and logs like any client. */
export function TryIt({ ep, onLive }: { ep: Endpoint; onLive: (r: LiveResponse | null) => void }) {
  const { state, secrets, refresh } = useStore();
  const [q, setQ] = useState(() => suggestionsFor(state.videos, ep.run === "retrieve" ? "clips" : "answer")[0] ?? "What happens in this video?");
  const ready = useMemo(() => state.videos.filter((v) => v.status === "ready"), [state.videos]);
  const [videoId, setVideoId] = useState(ready[0]?.id ?? "");
  const [start, setStart] = useState(10);
  const [end, setEnd] = useState(18);
  const [running, setRunning] = useState(false);
  const [keyChoice, setKeyChoice] = useState<string>(secrets[0]?.id ?? CONSOLE);
  const [pasted, setPasted] = useState("");
  const alive = useRef(true);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      abort.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!videoId && ready[0]) setVideoId(ready[0].id);
  }, [ready, videoId]);

  // /v1/answer re-answers from an earlier ask's clips: use the latest one that found any.
  const source = useMemo(() => state.answers.find((a) => a.moments.length > 0), [state.answers]);
  const keep = useMemo(() => (source ? source.moments.slice(0, 3).map((m) => m.n) : []), [source]);

  const cost =
    ep.run === "ask" ? ASK_COST_MICRO : ep.run === "retrieve" ? CLIPS_ONLY_COST_MICRO : ep.run === "answer" ? METER.answers_generated.priceMicro : ep.run === "clips" ? METER.clip_exports.priceMicro : 0;

  const token = keyChoice === PASTE ? pasted.trim() : keyChoice === CONSOLE ? (getSession()?.token ?? undefined) : secrets.find((s) => s.id === keyChoice)?.secret;

  async function run() {
    if (running) return;
    if (keyChoice === PASTE && !pasted.trim()) {
      onLive({ status: 0, ms: 0, lang: "json", code: JSON.stringify({ error: { message: "Paste a secret key first." } }, null, 2), streaming: false });
      return;
    }
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setRunning(true);
    const t0 = performance.now();
    const ms = () => Math.round(performance.now() - t0);
    const show = (status: number, body: unknown) => alive.current && onLive({ status, ms: ms(), lang: "json", code: JSON.stringify(body, null, 2), streaming: false });
    try {
      if (ep.run === "credits") {
        show(200, await apiFetch("/v1/credits", { token, signal: ctrl.signal }));
        return;
      }
      if (ep.run === "retrieve") {
        onLive({ status: 200, ms: 0, lang: "json", code: "", streaming: true });
        show(200, await apiFetch("/v1/retrieve", { method: "POST", body: { question: q, limit: 5 }, token, signal: ctrl.signal, returnPath: "/developers/docs" }));
        return;
      }
      if (ep.run === "clips") {
        onLive({ status: 200, ms: 0, lang: "json", code: "", streaming: true });
        show(200, await apiFetch("/v1/clips", { method: "POST", body: { video: videoId, start_s: start, end_s: end, padding_s: 1 }, token, signal: ctrl.signal, returnPath: "/developers/docs" }));
        return;
      }

      // /v1/ask and /v1/answer stream server-sent events. Show them as they arrive.
      const isAsk = ep.run === "ask";
      const path = isAsk ? "/v1/ask" : "/v1/answer";
      const body = isAsk ? { question: q, limit: 5 } : { answer_id: source?.id ?? "", keep };
      let text = "";
      onLive({ status: 200, ms: 0, lang: "sse", code: "", streaming: true });
      await streamSSE(
        path,
        body,
        (event, data) => {
          text += `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          if (alive.current) onLive({ status: 200, ms: ms(), lang: "sse", code: text, streaming: true });
        },
        { signal: ctrl.signal, token, returnPath: "/developers/docs" },
      );
      if (alive.current) onLive({ status: 200, ms: ms(), lang: "sse", code: text.trimEnd(), streaming: false });
    } catch (e) {
      if (isAbort(e)) return;
      if (e instanceof ApiError) show(e.status, e.body);
      else show(0, { error: { message: (e as Error)?.message ?? "Request failed" } });
    } finally {
      if (alive.current) setRunning(false);
      void refresh();
    }
  }

  return (
    <div className="rounded-lg border border-line">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="text-[13.5px] font-semibold text-ink">Try it</span>
        <span className="text-[12.5px] text-ink-3">{cost ? `Bills ${usd(cost)} to this account` : "Free"}</span>
      </div>
      <div className="space-y-3 px-4 py-4">
        <label className="block">
          <span className="mb-1.5 block font-mono text-[12.5px] text-ink-2">Authorization</span>
          <div className="flex gap-2">
            <select className={cx(inputCls, "min-w-0 flex-1 pr-7")} value={keyChoice} onChange={(e) => setKeyChoice(e.target.value)}>
              {secrets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.secret.slice(0, 12)}…)
                </option>
              ))}
              <option value={CONSOLE}>This console&apos;s session</option>
              <option value={PASTE}>Paste a secret key</option>
            </select>
            {keyChoice === PASTE && (
              <input className={cx(inputCls, "min-w-0 flex-1 font-mono text-[12.5px]")} placeholder="ms_test_…" value={pasted} onChange={(e) => setPasted(e.target.value)} autoComplete="off" spellCheck={false} />
            )}
          </div>
          {secrets.length === 0 && keyChoice !== PASTE && (
            <span className="mt-1 block text-[12px] text-ink-3">Create a key on the API keys tab to call the API with it here. Keys are shown in full only once.</span>
          )}
        </label>
        {(ep.run === "ask" || ep.run === "retrieve") && (
          <label className="block">
            <span className="mb-1.5 block font-mono text-[12.5px] text-ink-2">question</span>
            <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} />
          </label>
        )}
        {ep.run === "answer" && (
          <div>
            <span className="mb-1.5 block font-mono text-[12.5px] text-ink-2">answer_id · keep</span>
            {source ? (
              <>
                <div className="mb-1.5 truncate text-[12.5px] text-ink-2">
                  <span className="font-mono text-ink">{source.id}</span> · “{source.question}”
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {source.moments
                    .filter((m) => keep.includes(m.n))
                    .map((m) => (
                      <span key={`${m.video_id}-${m.start_s}`} className="inline-flex items-center gap-1.5 rounded-md bg-wash px-2 py-1 text-[12px] text-ink-2" title={m.transcript}>
                        <span className="font-semibold text-ink">[{m.n}]</span>
                        <span className="max-w-[150px] truncate">{m.title}</span>
                        <span className="tnum text-ink-3">{duration(m.start_s)}</span>
                      </span>
                    ))}
                </div>
              </>
            ) : (
              <div className="text-[12.5px] text-ink-3">Ask a question first. This endpoint answers again from the clips an earlier ask found.</div>
            )}
          </div>
        )}
        {ep.run === "clips" && (
          <div className="grid grid-cols-[minmax(0,1fr)_90px_90px] gap-2">
            <label className="block min-w-0">
              <span className="mb-1.5 block font-mono text-[12.5px] text-ink-2">video</span>
              <select className={cx(inputCls, "truncate pr-7")} value={videoId} onChange={(e) => setVideoId(e.target.value)}>
                {ready.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block font-mono text-[12.5px] text-ink-2">start_s</span>
              <input type="number" className={inputCls} value={start} onChange={(e) => setStart(Number(e.target.value))} />
            </label>
            <label className="block">
              <span className="mb-1.5 block font-mono text-[12.5px] text-ink-2">end_s</span>
              <input type="number" className={inputCls} value={end} onChange={(e) => setEnd(Number(e.target.value))} />
            </label>
          </div>
        )}
        <div className="flex items-center gap-3">
          <Button variant="primary" size="sm" icon={<Play size={12} fill="currentColor" />} loading={running} disabled={ep.run === "answer" && !source} onClick={run}>
            Send request
          </Button>
          <span className="text-[12.5px] text-ink-3">
            {ep.run === "credits" ? "Reads your live balance." : "Runs on this account's real library, and shows up in your ledger and logs."}
          </span>
        </div>
      </div>
    </div>
  );
}
