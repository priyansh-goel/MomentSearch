"use client";

import Link from "next/link";
import { Fragment, useState, type ReactNode } from "react";
import { Check, ChevronDown, MessageSquareText, Play, Scissors } from "lucide-react";
import { duration, usd, ago } from "@/lib/format";
import { useStore } from "@/lib/store";
import { useNow } from "@/lib/useNow";
import { thumbAt } from "@/lib/api";
import { Thumb } from "@/components/ui/thumb";
import { cx, Spinner, StripeTag } from "@/components/ui/ui";
import type { AnswerRecord, LedgerRow, Moment } from "@/lib/types";

/* ---------------- Moment card ---------------- */

function highlight(text: string, words: string[]): ReactNode[] {
  const terms = words.map((w) => w.toLowerCase()).filter(Boolean);
  if (!terms.length) return [text];
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).map((part, i) =>
    terms.includes(part.toLowerCase()) ? (
      <mark key={i} className="rounded-[3px] bg-[#fff1c7] px-0.5 text-ink">
        {part}
      </mark>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

export function MomentCard({
  m,
  keywords,
  active,
  hot,
  kept,
  showKeep,
  delay,
  onPlay,
  onToggleKeep,
  onExport,
}: {
  m: Moment;
  keywords: string[];
  active: boolean;
  hot: boolean;
  kept: boolean;
  showKeep: boolean;
  delay: number;
  onPlay: () => void;
  onToggleKeep: () => void;
  onExport: () => void;
}) {
  const score = Math.max(0, Math.min(1, m.score));
  return (
    <div
      className={cx(
        "card-land group flex min-w-0 flex-col rounded-lg bg-white transition-[box-shadow,opacity] duration-150",
        active
          ? "shadow-[0_0_0_2px_var(--color-accent)]"
          : hot
            ? "shadow-[0_0_0_2px_#b9b2ff]"
            : "shadow-[0_0_0_1px_var(--color-line)] hover:shadow-[0_0_0_1px_var(--color-line-2),0_4px_12px_-6px_rgb(26_29_43/0.18)]",
        showKeep && !kept && "opacity-55",
      )}
      style={{ animationDelay: `${delay}ms` }}
    >
      <button onClick={onPlay} className="relative block overflow-hidden rounded-t-lg text-left" aria-label={`Play moment ${m.n}`}>
        <Thumb src={m.thumbUrl ?? thumbAt(m.videoId, m.startS)} rounded={false} />
        <span className="absolute left-2 top-2 flex h-5 min-w-5 items-center justify-center rounded bg-white px-1 text-[11.5px] font-semibold text-ink tnum shadow-sm">{m.n}</span>
        <span className="absolute bottom-2 right-2 rounded bg-black/65 px-1.5 py-px font-mono text-[11px] text-white">
          {duration(m.startS)}–{duration(m.endS)}
        </span>
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-opacity group-hover:bg-black/15 group-hover:opacity-100">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-ink">
            <Play size={14} fill="currentColor" className="ml-0.5" />
          </span>
        </span>
      </button>
      <div className="flex flex-1 flex-col px-3 pb-2.5 pt-2.5">
        <div className="line-clamp-2 text-[13px] font-medium leading-[17px] text-ink" title={m.client ? `${m.title} · ${m.client}` : m.title}>
          {m.title}
        </div>
        {m.client && <div className="mt-0.5 truncate text-[11.5px] text-ink-3">{m.client}</div>}
        <div className="mt-1.5 flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-wash-2" title={`Similarity ${m.score.toFixed(2)}`}>
            <div className="h-full rounded-full bg-ink-2" style={{ width: `${Math.round(score * 100)}%` }} />
          </div>
          <span className="font-mono text-[11px] text-ink-3">{m.score.toFixed(2)}</span>
        </div>
        {(m.observation || m.transcript) && (
          <p className="mt-2 line-clamp-3 text-[12.5px] leading-[17px] text-ink-2">
            {m.observation ? highlight(m.observation, keywords) : <>“{highlight(m.transcript.replace(/\[laughs\]/g, "(laughs)"), keywords)}”</>}
          </p>
        )}
        <div className="mt-auto flex items-center gap-1 pt-2.5">
          {showKeep ? (
            <label className="flex cursor-pointer select-none items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-ink-2">
              <span
                className={cx("flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border", kept ? "border-accent bg-accent text-white" : "border-line-2 bg-white")}
              >
                {kept && <Check size={10} strokeWidth={3} />}
              </span>
              <input type="checkbox" className="sr-only" checked={kept} onChange={onToggleKeep} />
              Use in answer
            </label>
          ) : (
            <span className="font-mono text-[11px] text-ink-3">{duration(m.endS - m.startS)} clip</span>
          )}
          <button
            onClick={onExport}
            className="ml-auto inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[12px] font-medium text-ink-2 hover:bg-wash hover:text-ink"
            title="Export an MP4 of this moment with 1s padding"
            aria-label="Export clip"
          >
            <Scissors size={12} />
            {!showKeep && <span>Export</span>}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MomentSkeleton({ i }: { i: number }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg shadow-[0_0_0_1px_var(--color-line)]" style={{ opacity: 1 - i * 0.12 }}>
      <div className="skeleton aspect-video" />
      <div className="space-y-2 p-3">
        <div className="skeleton h-3 w-4/5 rounded" />
        <div className="skeleton h-1 w-full rounded" />
        <div className="skeleton h-2.5 w-full rounded" />
        <div className="skeleton h-2.5 w-3/5 rounded" />
      </div>
    </div>
  );
}

/* ---------------- Answer text with citation chips ---------------- */

export function AnswerText({
  text,
  streaming,
  onCite,
  onHover,
  active,
  available,
}: {
  text: string;
  streaming: boolean;
  onCite: (n: number) => void;
  onHover: (n: number | null) => void;
  active: number | null;
  available: number[];
}) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <div className={cx("text-[15.5px] leading-[26px] text-ink", streaming && "caret")}>
      {parts.map((p, i) => {
        const m = p.match(/^\[(\d+)\]$/);
        if (!m) return <Fragment key={i}>{p}</Fragment>;
        const n = Number(m[1]);
        const ok = available.includes(n);
        return (
          <button
            key={i}
            onClick={() => ok && onCite(n)}
            onMouseEnter={() => onHover(n)}
            onMouseLeave={() => onHover(null)}
            className={cx(
              "mx-0.5 inline-flex h-[19px] min-w-[19px] -translate-y-px items-center justify-center rounded-[5px] px-1 align-middle text-[11.5px] font-semibold tnum transition-colors",
              active === n ? "bg-accent text-white" : "bg-accent-tint text-accent-ink hover:bg-accent hover:text-white",
            )}
            title={ok ? `Play clip ${n} at the exact second` : undefined}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- Receipt ---------------- */

function rowState(r: LedgerRow | undefined, now: number) {
  // The stream reported the charge; the ledger row shows up on the next poll.
  if (!r) return { label: "Recorded", tone: "text-warn" };
  if (r.status === "failed") return { label: "Stripe refused it", tone: "text-bad" };
  if (r.status === "pending")
    return {
      label: r.attempts > 0 ? `Queued · retry ${r.attempts}` : "Recorded",
      tone: "text-warn",
    };
  if (r.stripeAt && r.stripeAt <= now) return { label: "On invoice", tone: "text-ok" };
  return { label: "Reported", tone: "text-ink-2" };
}

export function Receipt({ record, cancelled }: { record: AnswerRecord; cancelled?: boolean }) {
  const { state } = useStore();
  const now = useNow();
  const rr = record.retrievalUsageId ? state.ledger.find((r) => r.id === record.retrievalUsageId) : undefined;
  const ar = record.answerUsageId ? state.ledger.find((r) => r.id === record.answerUsageId) : undefined;
  // A re-answer reuses the search it came from, so only the answer is billed.
  const reanswer = record.mode === "answer" && !record.retrievalUsageId;
  const lines: {
    label: string;
    meter: string;
    row?: LedgerRow;
    cost: number;
    note?: string;
  }[] = [
    reanswer
      ? { label: "Retrieval", meter: "reused from the first ask", cost: 0, note: "Already paid" }
      : { label: "Retrieval", meter: "retrievals × 1", row: rr, cost: rr?.costMicro ?? record.retrievalCostMicro ?? 0 },
  ];
  if (record.mode === "answer") {
    lines.push(
      cancelled || record.cancelled
        ? {
            label: "Answer",
            meter: "stopped before it finished",
            cost: 0,
            note: "Not billed",
          }
        : record.status === "failed"
          ? { label: "Answer", meter: "didn't finish", cost: 0, note: "Not billed" }
          : {
              label: "Answer",
              meter: "answers_generated × 1",
              row: ar,
              cost: ar?.costMicro ?? record.answerCostMicro ?? 0,
            },
    );
  }
  const total = lines.reduce((a, l) => a + l.cost, 0);
  const [open, setOpen] = useState(false);
  // Overall state is the least-settled billed line.
  const states = lines.filter((l) => !l.note).map((l) => rowState(l.row, now));
  const overall = states.find((x) => x.label !== "On invoice" && x.label !== "Reported") ?? states.find((x) => x.label === "Reported") ?? states[0];
  return (
    <div className="rounded-lg border border-line bg-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cx("flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-wash/60", open ? "rounded-t-lg border-b border-line" : "rounded-lg")}
      >
        <span className="text-[13px] font-medium text-ink">Receipt</span>
        {overall && (
          <span className={cx("flex items-center gap-1.5 text-[12px]", overall.label === "On invoice" ? "text-ink-3" : overall.tone)}>
            {overall.label === "Recorded" && <Spinner size={11} />}
            {overall.label === "On invoice" && <Check size={12} />}
            {overall.label}
          </span>
        )}
        <span className="ml-auto text-[13px] font-medium tnum text-ink">{usd(total, { decimals: 3 })}</span>
        <ChevronDown size={14} className={cx("text-ink-3 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <>
          <div className="px-4 py-1">
            {lines.map((l) => {
              const st = rowState(l.row, now);
              return (
                <div key={l.label} className="border-b border-dashed border-line py-2.5 last:border-0">
                  <div className="flex items-center gap-3">
                    <span className="text-[13.5px] text-ink">{l.label}</span>
                    <span className="font-mono text-[11.5px] text-ink-3">{l.meter}</span>
                    <span className={cx("ml-auto flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium", l.note ? "text-ink-3" : st.tone)}>
                      {!l.note && st.label === "Recorded" && <Spinner size={11} />}
                      {!l.note && st.label === "On invoice" && <Check size={12} />}
                      {l.note ?? st.label}
                    </span>
                    <span className="w-[56px] text-right font-mono text-[13px] text-ink tnum">{usd(l.cost, { decimals: 3 })}</span>
                  </div>
                  {l.row && <div className="mt-0.5 truncate font-mono text-[11.5px] text-ink-3">{l.row.id}</div>}
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between rounded-b-lg bg-wash px-4 py-2.5">
            <span className="text-[12.5px] text-ink-2">
              {record.creditAfterMicro != null && (
                <>
                  Credit left after this: <span className="font-mono text-ink">{usd(Math.max(0, record.creditAfterMicro), { decimals: 3 })}</span>
                </>
              )}
            </span>
            <span className="flex items-center gap-3">
              <StripeTag align="right" tip="Each billed line is a ledger row sent to Stripe as a meter event, keyed by its row ID so a retry is never billed twice. On invoice means Stripe has counted it.">
                Meters
              </StripeTag>
              <Link href="/billing/ledger" className="text-[12.5px] font-medium text-accent hover:text-accent-ink">
                View in ledger
              </Link>
            </span>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- History rail ---------------- */

export function HistoryRail({ activeId, onPick }: { activeId?: string; onPick: (a: AnswerRecord) => void }) {
  const { state } = useStore();
  const now = useNow();
  return (
    <aside className="w-[264px] shrink-0">
      <div className="sticky top-[136px]">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-[13px] font-semibold text-ink">History</h2>
          <span className="text-[12px] text-ink-3 tnum">{state.answers.length}</span>
        </div>
        <div className="thin-scroll -mx-2 max-h-[calc(100vh-200px)] overflow-y-auto">
          {state.answers.length === 0 && <div className="px-2 py-3 text-[12.5px] leading-[18px] text-ink-3">Your questions show up here.</div>}
          {state.answers.map((a) => (
            <button key={a.id} onClick={() => onPick(a)} aria-label={`Open ${a.mode === "answer" ? "answer" : "clips"} for ${a.question}`} className={cx("block w-full rounded-md px-2 py-2 text-left", a.id === activeId ? "bg-accent-tint" : "hover:bg-wash")}>
              <div className="flex items-start gap-2">
                <span className={cx("mt-[3px] shrink-0", a.id === activeId ? "text-accent" : "text-ink-3")}>
                  {a.mode === "answer" ? <MessageSquareText size={13} /> : <Scissors size={13} />}
                </span>
                <span className={cx("line-clamp-2 text-[13px] leading-[18px]", a.id === activeId ? "text-accent-ink" : "text-ink")}>{a.question}</span>
              </div>
              <div className="mt-1 flex items-center gap-2 pl-[21px] text-[11.5px] text-ink-3">
                <span>{ago(a.createdAt, now + state.account.clockOffsetMs)}</span>
                {a.cancelled && <span>Stopped</span>}
              </div>
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
