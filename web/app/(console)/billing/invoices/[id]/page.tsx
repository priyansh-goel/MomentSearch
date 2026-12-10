"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Check, ChevronRight, Download, ExternalLink } from "lucide-react";
import { useStore } from "@/lib/store";
import { dateLong, dateTime, usdCents } from "@/lib/format";
import type { Invoice } from "@/lib/types";
import { Badge, Button, CopyId, EmptyState, KV, Section, cx } from "@/components/ui/ui";
import { InvoiceLines } from "@/components/billing/invoice-lines";
import { periodLabel, previewFromTotals } from "@/components/billing/helpers";

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { state, totals, grantsTotalMicro, appliedMicro } = useStore();

  const upcoming = id === "upcoming";
  let inv: Invoice | undefined = state.invoices.find((i) => i.id === id);
  if (upcoming) {
    const fromStripe = !!state.preview && state.preview.lines.length > 0 && !state.preview.error;
    const p = fromStripe ? state.preview! : previewFromTotals(totals, grantsTotalMicro - appliedMicro);
    inv = {
      id: "upcoming",
      number: "Upcoming",
      periodStart: state.account.periodStart,
      periodEnd: state.account.periodEnd,
      status: "draft",
      lines: p.lines,
      subtotalMicro: p.subtotalMicro,
      creditsAppliedMicro: p.creditsAppliedMicro,
      amountDueMicro: p.amountDueMicro,
      createdAt: Date.now(),
      hostedUrl: null,
      pdf: null,
    };
  }

  if (!inv) {
    return (
      <>
        <Crumbs label="Not found" />
        <EmptyState
          title="This invoice doesn't exist in this account"
          body="It may belong to a demo account you switched away from. Invoices are created when the billing period closes."
          action={<Button href="/billing/invoices">Back to invoices</Button>}
        />
      </>
    );
  }

  const related = upcoming ? [] : state.events.filter((e) => e.type.startsWith("invoice") && JSON.stringify(e.payload ?? {}).includes(inv!.id)).sort((a, b) => a.createdAt - b.createdAt);
  const statusBadge =
    inv.status === "paid" ? (
      <Badge tone="ok" icon={<Check size={11} strokeWidth={3} />}>
        Paid
      </Badge>
    ) : inv.status === "open" ? (
      <Badge tone="warn">Open</Badge>
    ) : inv.status === "void" || inv.status === "uncollectible" ? (
      <Badge>{inv.status === "void" ? "Void" : "Uncollectible"}</Badge>
    ) : (
      <Badge>Draft</Badge>
    );

  const timeline: { label: string; at?: number; detail?: string }[] = upcoming
    ? [
        { label: "Period started", at: inv.periodStart },
        { label: "Preview updates as usage lands", detail: "Stripe totals new meter events within about a minute." },
        { label: "Finalizes at period end", at: inv.periodEnd, detail: "Credit is applied, then the invoice is finalized." },
      ]
    : [
        { label: "Invoice created", at: inv.createdAt, detail: "invoice.created" },
        ...(inv.creditsAppliedMicro > 0 ? [{ label: `${usdCents(inv.creditsAppliedMicro)} of credit applied`, detail: "From promotional and paid credit grants" }] : []),
        ...(inv.finalizedAt ? [{ label: "Invoice finalized", at: inv.finalizedAt, detail: "invoice.finalized" }] : []),
        ...(inv.paidAt ? [{ label: inv.amountDueMicro === 0 ? "Paid in full by credit" : "Payment succeeded", at: inv.paidAt, detail: "invoice.paid" }] : []),
      ];

  return (
    <>
      <Crumbs label={upcoming ? "Upcoming invoice" : inv.number} />
      <div className="mb-8 flex items-end justify-between gap-6 border-b border-line pb-6">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[26px] font-semibold leading-8 tracking-[-0.01em] text-ink">{usdCents(inv.amountDueMicro)}</h1>
            {statusBadge}
          </div>
          <p className="mt-1 text-[14px] text-ink-2">
            {upcoming ? "Upcoming invoice" : `Invoice ${inv.number}`} for {state.account.name} · {periodLabel(inv.periodStart, inv.periodEnd)}
          </p>
          <p className="mt-0.5 text-[13px] text-ink-3">
            {usdCents(inv.subtotalMicro)} of usage, {usdCents(inv.creditsAppliedMicro)} paid by credit
            {inv.amountDueMicro === 0 && inv.subtotalMicro > 0 ? ", nothing left to pay" : ""}
          </p>
        </div>
        {!upcoming && (
          <div className="flex items-center gap-2">
            {inv.pdf && (
              <Button icon={<Download size={14} className="text-ink-3" />} onClick={() => window.open(inv!.pdf!, "_blank", "noopener")}>
                Download PDF
              </Button>
            )}
            {inv.hostedUrl ? (
              <Button variant="primary" onClick={() => window.open(inv!.hostedUrl!, "_blank", "noopener")} iconRight={<ExternalLink size={13} className="opacity-80" />}>
                Hosted invoice
              </Button>
            ) : (
              <span className="text-[12.5px] text-ink-3">Stripe adds the hosted page when the invoice is finalized.</span>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_320px] gap-12">
        <div className="min-w-0">
          <Section title="Line items" description="One line per meter. Quantities are the sum of meter events in the period.">
            <InvoiceLines
              lines={inv.lines}
              subtotalMicro={inv.subtotalMicro}
              creditsAppliedMicro={inv.creditsAppliedMicro}
              amountDueMicro={inv.amountDueMicro}
              dueLabel={inv.status === "paid" ? "Amount paid" : "Amount due"}
            />
          </Section>

          {related.length > 0 && (
            <Section title="Events">
              <div className="divide-y divide-line border-y border-line">
                {related.map((e) => (
                  <Link key={e.id} href="/billing/events" className="flex items-center gap-3 py-2.5 text-[13px] hover:bg-wash/70">
                    <span className="w-[200px] font-mono text-[12.5px] text-ink">{e.type}</span>
                    <span className="flex-1 truncate text-ink-2">{e.summary}</span>
                    <span className="text-ink-3">{dateTime(e.createdAt)}</span>
                    <ChevronRight size={14} className="text-ink-3" />
                  </Link>
                ))}
              </div>
            </Section>
          )}
        </div>

        <div>
          <Section title="Details">
            <div className="border-y border-line">
              <KV
                labelWidth={104}
                rows={[
                  ["Invoice", upcoming ? "Not created yet" : <CopyId key="i" value={inv.id} />],
                  ["Customer", <span key="c">{state.account.name}</span>],
                  ["", <CopyId key="cid" value={state.account.customerId} />],
                  ["Subscription", state.account.subscriptionId ? <CopyId key="s" value={state.account.subscriptionId} /> : "—"],
                  ["Period", periodLabel(inv.periodStart, inv.periodEnd)],
                  ["Finalized", inv.finalizedAt ? dateTime(inv.finalizedAt) : `On ${dateLong(inv.periodEnd)}`],
                  ["Collection", state.account.collectionMethod === "send_invoice" ? "Send invoice" : state.account.collectionMethod === "charge_automatically" ? "Charge automatically" : state.account.hasCard ? "Charge automatically" : "Send invoice"],
                ]}
              />
            </div>
          </Section>
          <Section title="Timeline">
            <ol>
              {timeline.map((t, i) => (
                <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
                  {i < timeline.length - 1 && <span className="absolute left-[4px] top-4 h-[calc(100%-10px)] w-px bg-line" />}
                  <span className={cx("relative z-10 mt-1.5 h-[9px] w-[9px] shrink-0 rounded-full", upcoming && i > 0 ? "border border-line-2 bg-white" : "bg-accent")} />
                  <div>
                    <div className="text-[13.5px] font-medium text-ink">{t.label}</div>
                    <div className="text-[12px] text-ink-3">
                      {t.at ? dateTime(t.at) : null}
                      {t.at && t.detail ? " · " : null}
                      {t.detail && <span className={t.detail.includes(".") && !t.detail.includes(" ") ? "font-mono text-[11.5px]" : ""}>{t.detail}</span>}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        </div>
      </div>
    </>
  );
}

function Crumbs({ label }: { label: string }) {
  return (
    <div className="mb-4 flex items-center gap-1.5 text-[13px]">
      <Link href="/billing" className="font-medium text-accent hover:text-accent-hover">
        Billing
      </Link>
      <ChevronRight size={13} className="text-ink-3" />
      <Link href="/billing/invoices" className="font-medium text-accent hover:text-accent-hover">
        Invoices
      </Link>
      <ChevronRight size={13} className="text-ink-3" />
      <span className="text-ink-2">{label}</span>
    </div>
  );
}
