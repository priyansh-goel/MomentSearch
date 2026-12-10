"use client";

import type { LedgerRow } from "@/lib/types";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/ui";

export type RowState = "pending" | "retrying" | "sent" | "reported" | "failed";

export function rowState(r: LedgerRow, now: number, online: boolean): RowState {
  if (r.status === "failed") return "failed";
  if (r.status === "pending") return !online && r.attempts > 0 ? "retrying" : "pending";
  if (r.stripeAt && r.stripeAt <= now) return "reported";
  return "sent";
}

export function LedgerStatusBadge({ s }: { s: RowState }) {
  switch (s) {
    case "pending":
      return (
        <Badge tone="warn" icon={<span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[#e08a1e]" />}>
          Queued
        </Badge>
      );
    case "retrying":
      return (
        <Badge tone="warn" icon={<span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[#e08a1e]" />}>
          Retrying
        </Badge>
      );
    case "sent":
      return <Badge tone="info">Sent</Badge>;
    case "reported":
      // The normal end state stays quiet so the rows still in flight stand out.
      return (
        <span className="inline-flex items-center gap-1 text-[12.5px] text-ink-3">
          <Check size={13} className="text-ok" />
          Reported
        </span>
      );
    case "failed":
      return <Badge tone="bad">Failed</Badge>;
  }
}

/** Wall-clock offsets are stored relative to when the row was written; show them in the row's own clock. */
export function sentTime(r: LedgerRow) {
  return r.sentAt ? r.occurredAt + (r.sentAt - r.createdReal) : undefined;
}
export function reportedTime(r: LedgerRow) {
  return r.stripeAt ? r.occurredAt + (r.stripeAt - r.createdReal) : undefined;
}
