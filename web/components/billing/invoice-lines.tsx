"use client";

import { METER } from "@/lib/meters";
import { qty, usd, usdCents } from "@/lib/format";
import type { InvoiceLine } from "@/lib/types";
import { cx, MeterDot } from "@/components/ui/ui";

const unitWord: Record<string, string> = {
  video_minutes_indexed: "min",
  storage_gb_months: "GB-mo",
  retrievals: "",
  answers_generated: "",
  clip_exports: "",
  live_minutes: "min",
};

/** Stripe-style invoice line table: qty × unit = amount, then subtotal, credit, amount due. */
export function InvoiceLines({
  lines,
  subtotalMicro,
  creditsAppliedMicro,
  amountDueMicro,
  dueLabel = "Amount due",
  showMeterCodes = false,
  className,
}: {
  lines: InvoiceLine[];
  subtotalMicro: number;
  creditsAppliedMicro: number;
  amountDueMicro: number;
  dueLabel?: string;
  showMeterCodes?: boolean;
  className?: string;
}) {
  return (
    <div className={className}>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <th className="h-8 border-b border-line text-left text-[12px] font-medium text-ink-2">Description</th>
            <th className="h-8 w-[120px] border-b border-line text-right text-[12px] font-medium text-ink-2">Qty</th>
            <th className="h-8 w-[100px] border-b border-line text-right text-[12px] font-medium text-ink-2">Unit price</th>
            <th className="h-8 w-[96px] border-b border-line text-right text-[12px] font-medium text-ink-2">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const m = METER[l.meter];
            return (
              <tr key={l.meter}>
                <td className="border-b border-line py-2.5 pr-3">
                  <div className="flex items-center gap-2 font-medium text-ink">
                    <MeterDot meter={l.meter} />
                    {m.label}
                  </div>
                  {showMeterCodes && <div className="ml-4 mt-0.5 font-mono text-[11.5px] text-ink-3">{m.key}</div>}
                </td>
                <td className="border-b border-line py-2.5 text-right tnum text-ink">
                  {qty(l.qty, m.qtyDecimals)}
                  {unitWord[l.meter] && <span className="ml-1 text-ink-3">{unitWord[l.meter]}</span>}
                </td>
                <td className="border-b border-line py-2.5 text-right tnum text-ink-2">{usd(l.unitMicro)}</td>
                <td className="border-b border-line py-2.5 text-right tnum text-ink">{usdCents(l.amountMicro)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="ml-auto mt-3 w-[300px] text-[13px]">
        <Row label="Subtotal" value={usdCents(subtotalMicro)} />
        <Row label="Applied credit balance" value={creditsAppliedMicro > 0 ? `−${usdCents(creditsAppliedMicro)}` : usdCents(0)} muted />
        <div className="my-1.5 h-px bg-line" />
        <Row label={dueLabel} value={usdCents(amountDueMicro)} strong />
      </div>
    </div>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className={cx(strong ? "font-semibold text-ink" : "text-ink-2")}>{label}</span>
      <span className={cx("tnum", strong ? "font-semibold text-ink" : muted ? "text-ok" : "text-ink")}>{value}</span>
    </div>
  );
}
