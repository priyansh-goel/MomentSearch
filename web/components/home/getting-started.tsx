"use client";

import { Check } from "lucide-react";
import { useStore } from "@/lib/store";
import { METER } from "@/lib/meters";
import { Button, cx } from "@/components/ui/ui";

/** First-run checklist. Each step reads real account state, so it ticks itself off. */
export function GettingStarted() {
  const { state } = useStore();
  const steps = [
    {
      title: "Add a video",
      body: `Paste a YouTube link or upload an MP4. Indexing costs ${METER.video_minutes_indexed.priceLabel}, billed only when it finishes.`,
      done: state.videos.some((v) => v.status === "ready"),
      busy: state.videos.some((v) => v.status !== "ready" && v.status !== "failed"),
      action: { label: "Add a video", href: "/library?add=1" },
    },
    {
      title: "Ask a question",
      body: "Clips show up in about a second, then a written answer that cites them.",
      done: state.answers.length > 0,
      action: { label: "Ask", href: "/ask" },
    },
    {
      title: "See it on your invoice",
      body: "Every action lands in your usage ledger and on the month's invoice. Your $5.00 free credit pays first.",
      done: state.invoices.length > 0,
      action: { label: "Open billing", href: "/billing" },
    },
  ];
  const current = steps.findIndex((s) => !s.done);
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <section className="mb-10">
      <div className="mb-3 flex items-end justify-between">
        <div>
          <h2 className="text-[15px] font-semibold leading-[22px] text-ink">Get started</h2>
          <p className="mt-0.5 text-[13px] text-ink-2">Three steps from a link to a line on your invoice.</p>
        </div>
        <span className="text-[12.5px] text-ink-3 tnum">
          {doneCount} of {steps.length} done
        </span>
      </div>
      <ol className="grid grid-cols-3 border-y border-line">
        {steps.map((s, i) => {
          const isCurrent = i === current;
          return (
            <li key={s.title} className={cx("flex flex-col border-r border-line px-5 py-5 last:border-r-0 first:pl-0", !s.done && !isCurrent && "opacity-60")}>
              <div className="flex items-center gap-2.5">
                <span
                  className={cx(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold tnum",
                    s.done ? "bg-ok-bg text-ok" : isCurrent ? "bg-accent text-white" : "bg-wash-2 text-ink-2",
                  )}
                >
                  {s.done ? <Check size={13} strokeWidth={2.75} /> : i + 1}
                </span>
                <span className="text-[14px] font-semibold text-ink">{s.title}</span>
                {s.busy && !s.done && <span className="text-[12px] font-medium text-accent-ink">Indexing now</span>}
              </div>
              <p className="mt-2 flex-1 pl-[34px] text-[13px] leading-[19px] text-ink-2">{s.body}</p>
              <div className="mt-3 pl-[34px]">
                {s.done ? (
                  <span className="text-[12.5px] font-medium text-ok">Done</span>
                ) : (
                  <Button size="sm" variant={isCurrent ? "primary" : "secondary"} href={s.action.href}>
                    {s.action.label}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
