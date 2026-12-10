"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, FastForward } from "lucide-react";
import { errorMessage, useStore } from "@/lib/store";
import { useNow } from "@/lib/useNow";
import { dateLong, usdCents } from "@/lib/format";
import type { FastForwardStatus } from "@/lib/types";
import { Badge, Button, Modal, Progress, Spinner, cx } from "@/components/ui/ui";
import { previewFromTotals, periodLabel } from "./helpers";

type Step = { key: string; title: string; detail: string; code?: string };

/** Where the API's fast-forward is, as an index into the steps below. */
function stepIndex(step: string | null | undefined) {
  switch (step) {
    case "advancing":
    case "waiting_for_clock":
      return 1;
    case "waiting_for_invoice":
      return 2;
    case "done":
      return 9;
    default:
      return 0; // starting, draining
  }
}

/**
 * Test clock fast-forward: the API advances the Stripe test clock past period end
 * (35 s to about 3 min), then waits for Stripe to create, credit, and finalize the invoice.
 * Progress comes from `state.fastForward` in the polled snapshot.
 */
export function FastForwardModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, totals, grantsTotalMicro, appliedMicro, fastForward } = useStore();
  const ff: FastForwardStatus = state.fastForward ?? { state: "idle" };
  const now = useNow();
  const [started, setStarted] = useState<number | null>(null);
  const [sawRunning, setSawRunning] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // A run already going (from another tab, or before a reload) is shown as running.
  useEffect(() => {
    if (!open) return;
    setStartError(null);
    if (ff.state === "running") {
      setStarted((s) => s ?? Date.now());
      setSawRunning(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (started && ff.state === "running") setSawRunning(true);
  }, [started, ff.state]);

  useEffect(() => {
    if (!open && ff.state !== "running") {
      setStarted(null);
      setSawRunning(false);
      setSnap(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const live = useMemo(() => {
    const p = state.preview && state.preview.lines.length ? state.preview : previewFromTotals(totals, grantsTotalMicro - appliedMicro);
    return {
      periodStart: state.account.periodStart,
      periodEnd: state.account.periodEnd,
      preview: { subtotalMicro: p.subtotalMicro, creditsAppliedMicro: p.creditsAppliedMicro, amountDueMicro: p.amountDueMicro },
      hasCard: state.account.hasCard,
    };
  }, [state.preview, state.account, totals, grantsTotalMicro, appliedMicro]);
  const [snap, setSnap] = useState<typeof live | null>(null);
  // Freeze the numbers once the clock starts moving (finalizing starts a new period).
  const { periodStart, periodEnd, preview, hasCard } = snap ?? live;
  const { testClockId } = state.account;
  const willBePaid = preview.amountDueMicro === 0 || hasCard;

  const finished = !!started && sawRunning && ff.state === "done";
  const failed = (!!started && sawRunning && ff.state === "failed") || !!startError;
  const running = !!started && !finished && !failed;
  const phase: "confirm" | "running" | "done" | "failed" = failed ? "failed" : finished ? "done" : running ? "running" : "confirm";
  const invoice = finished && ff.invoice ? state.invoices.find((i) => i.id === ff.invoice) : undefined;
  const elapsed = started ? Math.max(0, Math.round((now - started) / 1000)) : 0;

  const clientRuns = Object.values(ff.clients ?? {});
  const clientsDone = clientRuns.filter((c) => c.state === "done").length;

  const steps: Step[] = [
    { key: "drain", title: "Send queued usage to Stripe", detail: "Anything still queued goes first, so it lands on this invoice.", code: "POST /v1/billing/meter_events" },
    {
      key: "clock",
      title: `Advance the test clock past ${dateLong(periodEnd)}`,
      detail: "Stripe moves the customer's time past the end of the billing period. This takes 35 seconds to about 3 minutes.",
      code: `POST /v1/test_helpers/test_clocks/${testClockId || "{id}"}/advance`,
    },
    { key: "invoice", title: "Invoice created and finalized", detail: "One line per meter from the summed meter events. Credit pays for usage first.", code: "invoice.created → invoice.finalized" },
    willBePaid
      ? { key: "paid", title: "Invoice paid", detail: preview.amountDueMicro === 0 ? "Credit covers the full amount." : "Charged to the saved card.", code: "invoice.paid" }
      : { key: "open", title: "Invoice sent", detail: "No card is saved, so the invoice stays open until it's paid.", code: "invoice.sent" },
  ];
  const stepIdx = phase === "done" ? steps.length : stepIndex(ff.step);

  const run = async () => {
    if (starting) return;
    setStarting(true);
    setStartError(null);
    setSnap(live);
    setSawRunning(false);
    setStarted(Date.now());
    try {
      await fastForward();
    } catch (e) {
      setStartError(errorMessage(e, "The fast-forward didn't start."));
    } finally {
      setStarting(false);
    }
  };

  const busy = phase === "running";
  const ffError = startError ?? ff.error ?? "The fast-forward stopped before the invoice was ready.";

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={600}
      title={phase === "done" ? `${new Date(periodStart).toLocaleString("en-US", { month: "long" })} is invoiced` : "Fast-forward to month end"}
      description={
        phase === "confirm"
          ? `This customer runs on a Stripe test clock. Advancing it closes ${periodLabel(periodStart, periodEnd)} the same way a real month end would.`
          : busy
            ? "You can close this. It keeps running, and the invoice shows up on the Invoices tab."
            : undefined
      }
      footer={
        phase === "confirm" ? (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" icon={<FastForward size={14} />} loading={starting} onClick={() => void run()}>
              Fast-forward
            </Button>
          </>
        ) : phase === "done" ? (
          <>
            <Button onClick={onClose}>Close</Button>
            {invoice?.hostedUrl && <Button onClick={() => window.open(invoice.hostedUrl!, "_blank", "noopener")}>Open hosted invoice</Button>}
            {invoice && (
              <Button variant="primary" href={`/billing/invoices/${invoice.id}`}>
                View invoice
              </Button>
            )}
          </>
        ) : phase === "failed" ? (
          <>
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" icon={<FastForward size={14} />} loading={starting} onClick={() => void run()}>
              Try again
            </Button>
          </>
        ) : (
          <>
            <span className="mr-auto flex items-center gap-2 text-[13px] text-ink-2">
              <Spinner /> Waiting for Stripe · <span className="tnum">{elapsed}s</span>
            </span>
            <Button onClick={onClose}>Close</Button>
          </>
        )
      }
    >
      {phase === "confirm" && (
        <div className="rounded-lg border border-line">
          <div className="grid grid-cols-3 divide-x divide-line">
            <Mini label="Usage this period" value={usdCents(preview.subtotalMicro)} />
            <Mini label="Credit to apply" value={`−${usdCents(preview.creditsAppliedMicro)}`} />
            <Mini label="Expected amount due" value={usdCents(preview.amountDueMicro)} strong />
          </div>
          <div className="border-t border-line px-4 py-2.5 text-[12.5px] text-ink-2">
            Test clock <span className="font-mono text-ink">{testClockId || "—"}</span> moves past {dateLong(periodEnd)}.
            {state.account.kind === "agency" && state.account.children.length > 0 && <> Each client&apos;s clock moves too.</>}
          </div>
        </div>
      )}

      {phase === "failed" && (
        <div className="flex items-start gap-2.5 rounded-lg border border-[#f5c2c5] bg-bad-bg px-4 py-3 text-[13.5px] text-ink">
          <AlertCircle size={16} className="mt-0.5 shrink-0 text-bad" />
          <div>
            <div className="font-medium">The fast-forward didn&apos;t finish</div>
            <div className="mt-0.5 text-ink-2">{ffError}</div>
          </div>
        </div>
      )}

      {(phase === "running" || phase === "done") && (
        <ol className="relative">
          {steps.map((s, i) => {
            const done = stepIdx > i || phase === "done";
            const active = stepIdx === i && phase === "running";
            return (
              <li key={s.key} className="relative flex gap-3 pb-4 last:pb-0">
                {i < steps.length - 1 && <span className={cx("absolute left-[11px] top-6 h-[calc(100%-20px)] w-px", done ? "bg-[#21a453]/40" : "bg-line")} />}
                <span
                  className={cx(
                    "relative z-10 mt-0.5 flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-full border",
                    done ? "border-[#21a453] bg-[#21a453] text-white" : active ? "border-accent bg-white text-accent" : "border-line bg-white text-ink-3",
                  )}
                >
                  {done ? <Check size={13} strokeWidth={3} /> : active ? <Spinner size={12} /> : <span className="text-[11px] font-medium">{i + 1}</span>}
                </span>
                <div className={cx("min-w-0 flex-1", !done && !active && "opacity-50")}>
                  <div className="text-[14px] font-medium text-ink">{s.title}</div>
                  <div className="text-[13px] text-ink-2">{s.detail}</div>
                  {s.code && <div className="mt-0.5 font-mono text-[11.5px] text-ink-3">{s.code}</div>}
                  {s.key === "clock" && active && (
                    <div className="mt-2 flex w-[300px] items-center gap-3">
                      <Progress value={0} indeterminate />
                      <span className="shrink-0 font-mono text-[11.5px] text-ink-3 tnum">{elapsed}s</span>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {(phase === "running" || phase === "done") && clientRuns.length > 0 && (
        <div className="mt-4 text-[12.5px] text-ink-2">
          Client accounts: <span className="tnum text-ink">{clientsDone}</span> of <span className="tnum">{clientRuns.length}</span> invoiced
          {clientRuns.some((c) => c.state === "failed") && <span className="text-bad"> · some failed</span>}
        </div>
      )}

      {phase === "done" &&
        (invoice ? (
          <div className="mt-5 flex items-center justify-between rounded-lg border border-line px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-semibold text-ink">Invoice {invoice.number}</span>
                <Badge tone={invoice.status === "paid" ? "ok" : "warn"}>{invoice.status === "paid" ? "Paid" : invoice.status === "draft" ? "Draft" : "Open"}</Badge>
              </div>
              <div className="mt-0.5 text-[12.5px] text-ink-2">
                {usdCents(invoice.subtotalMicro)} of usage, −{usdCents(invoice.creditsAppliedMicro)} credit
              </div>
            </div>
            <div className="text-right">
              <div className="text-[12px] text-ink-3">Amount due</div>
              <div className="text-[20px] font-semibold tnum text-ink">{usdCents(invoice.amountDueMicro)}</div>
            </div>
          </div>
        ) : (
          <div className="mt-5 flex items-center gap-2 rounded-lg border border-line px-4 py-3 text-[13px] text-ink-2">
            <Spinner size={13} /> Stripe finished. The invoice shows up here in under a minute.
          </div>
        ))}

      {phase === "done" && ff.warnings && ff.warnings.length > 0 && (
        <ul className="mt-3 space-y-1 text-[12.5px] text-ink-3">
          {ff.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function Mini({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="px-4 py-3">
      <div className="text-[12px] text-ink-2">{label}</div>
      <div className={cx("mt-0.5 tnum text-ink", strong ? "text-[17px] font-semibold" : "text-[15px] font-medium")}>{value}</div>
    </div>
  );
}
