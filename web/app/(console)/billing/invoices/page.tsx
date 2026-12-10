"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import { useStore } from "@/lib/store";
import { dateShort, usdCents } from "@/lib/format";
import { Badge, CopyId } from "@/components/ui/ui";
import { BillingHeader } from "@/components/billing/billing-header";
import { periodLabel, previewFromTotals } from "@/components/billing/helpers";

export default function InvoicesPage() {
  const { state, totals, grantsTotalMicro, appliedMicro } = useStore();
  const router = useRouter();
  const fromStripe = !!state.preview && state.preview.lines.length > 0 && !state.preview.error;
  const p = fromStripe ? state.preview! : previewFromTotals(totals, grantsTotalMicro - appliedMicro);
  const { periodStart, periodEnd } = state.account;

  return (
    <>
      <BillingHeader active="invoices" />
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-left text-[12px] text-ink-2">
            <th className="h-9 border-b border-line font-medium">Invoice</th>
            <th className="h-9 border-b border-line px-3 font-medium">Billing period</th>
            <th className="h-9 border-b border-line px-3 font-medium">Status</th>
            <th className="h-9 border-b border-line px-3 text-right font-medium">Usage</th>
            <th className="h-9 border-b border-line px-3 text-right font-medium">Credit applied</th>
            <th className="h-9 border-b border-line px-3 text-right font-medium">Amount due</th>
            <th className="h-9 border-b border-line text-right font-medium">Finalized</th>
          </tr>
        </thead>
        <tbody>
          <tr onClick={() => router.push("/billing/invoices/upcoming")} className="cursor-pointer hover:bg-wash/70">
            <td className="h-12 border-b border-line pr-3">
              <div className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
                <FileText size={15} className="text-ink-3" /> Upcoming invoice
              </div>
            </td>
            <td className="border-b border-line px-3 text-[13px] text-ink-2">{periodLabel(periodStart, periodEnd)}</td>
            <td className="border-b border-line px-3">
              <Badge>Draft</Badge>
            </td>
            <td className="border-b border-line px-3 text-right text-[13px] tnum text-ink">{usdCents(p.subtotalMicro)}</td>
            <td className="border-b border-line px-3 text-right text-[13px] tnum text-ink-2">{p.creditsAppliedMicro > 0 ? `−${usdCents(p.creditsAppliedMicro)}` : "—"}</td>
            <td className="border-b border-line px-3 text-right text-[13px] font-medium tnum text-ink">{usdCents(p.amountDueMicro)}</td>
            <td className="border-b border-line text-right text-[13px] text-ink-3">On {dateShort(periodEnd)}</td>
          </tr>
          {state.invoices.map((inv) => (
            <tr key={inv.id} onClick={() => router.push(`/billing/invoices/${inv.id}`)} className="cursor-pointer hover:bg-wash/70">
              <td className="h-12 border-b border-line pr-3">
                <div className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
                  <FileText size={15} className="text-ink-3" />
                  {inv.number}
                </div>
                <div className="ml-[23px]">
                  <CopyId value={inv.id} className="text-[11.5px]" />
                </div>
              </td>
              <td className="border-b border-line px-3 text-[13px] text-ink-2">{periodLabel(inv.periodStart, inv.periodEnd)}</td>
              <td className="border-b border-line px-3">
                <Badge tone={inv.status === "paid" ? "ok" : inv.status === "open" ? "warn" : "neutral"}>
                  {{ paid: "Paid", open: "Open", draft: "Draft", void: "Void", uncollectible: "Uncollectible" }[inv.status]}
                </Badge>
              </td>
              <td className="border-b border-line px-3 text-right text-[13px] tnum text-ink">{usdCents(inv.subtotalMicro)}</td>
              <td className="border-b border-line px-3 text-right text-[13px] tnum text-ink-2">{inv.creditsAppliedMicro > 0 ? `−${usdCents(inv.creditsAppliedMicro)}` : "—"}</td>
              <td className="border-b border-line px-3 text-right text-[13px] font-medium tnum text-ink">{usdCents(inv.amountDueMicro)}</td>
              <td className="border-b border-line text-right text-[13px] text-ink-2">{inv.finalizedAt ? dateShort(inv.finalizedAt) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {state.invoices.length === 0 && (
        <p className="mt-4 text-[13px] text-ink-2">
          No finalized invoices yet. This account started this month, so its first invoice closes on {dateShort(periodEnd)}.{" "}
          <Link href="/billing?ff=1" className="font-medium text-accent hover:text-accent-hover">
            Fast-forward the test clock
          </Link>{" "}
          to see it now.
        </p>
      )}
    </>
  );
}
