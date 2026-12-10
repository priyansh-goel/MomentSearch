"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, CircleAlert, Info } from "lucide-react";
import { METER, METERS, type MeterKey } from "@/lib/meters";
import { useStore, useStripeSync } from "@/lib/store";
import { dateTime, qty, unixSeconds, usd } from "@/lib/format";
import type { LedgerRow } from "@/lib/types";
import { Badge, Button, CopyId, Drawer, KV, MeterDot, Section, Segmented, cx } from "@/components/ui/ui";
import { CodeBlock, json } from "@/components/ui/code";
import { BillingHeader } from "@/components/billing/billing-header";
import { LedgerStatusBadge, reportedTime, rowState, sentTime, type RowState } from "@/components/billing/ledger-status";

type StatusFilter = "all" | "pending" | "sent" | "failed";
type Scope = "period" | "all";

const SOURCE_LABEL: Record<LedgerRow["source"], string> = {
  index: "Video indexed",
  storage: "Storage snapshot",
  ask: "Ask",
  retrieve: "Retrieve",
  answer: "Answer",
  clip: "Clip export",
  live: "Live camera",
};

export default function LedgerPage() {
  return (
    <Suspense>
      <Ledger />
    </Suspense>
  );
}

function Ledger() {
  const params = useSearchParams();
  const { state, periodRows } = useStore();
  const sync = useStripeSync();
  const [meter, setMeter] = useState<MeterKey | "all">("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [scope, setScope] = useState<Scope>("period");
  const [limit, setLimit] = useState(100);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const m = params.get("meter");
    if (m && METERS.some((x) => x.key === m)) setMeter(m as MeterKey);
  }, [params]);

  const source = scope === "period" ? periodRows : state.ledger;
  const rows = useMemo(
    () =>
      source.filter(
        (r) =>
          (meter === "all" || r.meter === meter) &&
          (status === "all" || (status === "pending" ? r.status === "pending" : status === "sent" ? r.status === "sent" : r.status === "failed")),
      ),
    [source, meter, status],
  );

  const ledgerTotal = periodRows.reduce((a, r) => a + r.costMicro, 0);
  const stripeTotal = Object.values(sync.stripe).reduce((a, t) => a + t.costMicro, 0);
  const counts = {
    pending: source.filter((r) => r.status === "pending").length,
    sent: source.filter((r) => r.status === "sent").length,
    failed: source.filter((r) => r.status === "failed").length,
  };
  const open = openId ? state.ledger.find((r) => r.id === openId) ?? null : null;

  return (
    <>
      <BillingHeader active="ledger" />

      <div className="mb-6 grid grid-cols-4 divide-x divide-line border-y border-line">
        <Stat label="Ledger this period" value={usd(ledgerTotal, { decimals: 3 })} hint={`${periodRows.length.toLocaleString()} rows`} />
        <Stat label="Reported to Stripe" value={usd(stripeTotal, { decimals: 3 })} hint="From meter event summaries" />
        <Stat
          label="On the way"
          value={String(sync.pending)}
          hint={sync.pending === 0 ? "Nothing waiting" : "Stripe processes events in a few seconds"}
          tone={sync.pending > 0 ? "warn" : undefined}
        />
        <Stat
          label="Outbox"
          value={sync.online ? "Flushing every 2s" : "Paused, offline"}
          hint={sync.online ? "One call at a time per meter" : `${sync.queued} rows wait with their IDs`}
          tone={sync.online ? undefined : "bad"}
          small
        />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Chip active={meter === "all"} onClick={() => setMeter("all")}>
          All meters
        </Chip>
        {METERS.map((m) => (
          <Chip key={m.key} active={meter === m.key} onClick={() => setMeter(m.key)}>
            <MeterDot meter={m.key} />
            {m.label}
          </Chip>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <Segmented
            size="sm"
            value={status}
            onChange={setStatus}
            options={[
              { value: "all", label: "All" },
              { value: "pending", label: "Queued", hint: counts.pending || undefined },
              { value: "sent", label: "Sent" },
              { value: "failed", label: "Failed", hint: counts.failed || undefined },
            ]}
          />
          <Segmented
            size="sm"
            value={scope}
            onChange={setScope}
            options={[
              { value: "period", label: "This period" },
              { value: "all", label: "All time" },
            ]}
          />
        </div>
      </div>

      <table className="w-full border-collapse">
        <thead>
          <tr className="text-left text-[12px] text-ink-2">
            <th className="h-9 border-b border-line font-medium">Ledger ID</th>
            <th className="h-9 border-b border-line px-3 font-medium">Meter</th>
            <th className="h-9 border-b border-line px-3 font-medium">Source</th>
            <th className="h-9 border-b border-line px-3 text-right font-medium">Qty</th>
            <th className="h-9 border-b border-line px-3 text-right font-medium">Cost</th>
            <th className="h-9 border-b border-line px-3 font-medium">Occurred</th>
            <th className="h-9 border-b border-line px-3 font-medium">Status</th>
            <th className="h-9 border-b border-line text-right font-medium">Attempts</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((r) => {
            const s = rowState(r, sync.now, sync.online);
            return (
              <tr key={r.id} onClick={() => setOpenId(r.id)} className="cursor-pointer hover:bg-wash/70">
                <td className="h-10 border-b border-line pr-3">
                  <CopyId value={r.id} display={r.id.length > 22 ? `${r.id.slice(0, 22)}…` : r.id} />
                </td>
                <td className="border-b border-line px-3 text-[13px]">
                  <span className="flex items-center gap-2 whitespace-nowrap text-ink">
                    <MeterDot meter={r.meter} />
                    {METER[r.meter].label}
                  </span>
                </td>
                <td className="max-w-[260px] border-b border-line px-3 text-[13px]">
                  <div className="truncate text-ink">{r.label}</div>
                  <div className="text-[11.5px] text-ink-3">{SOURCE_LABEL[r.source]}</div>
                </td>
                <td className="border-b border-line px-3 text-right text-[13px] tnum text-ink">{qty(r.value, r.meter === "storage_gb_months" ? 4 : METER[r.meter].qtyDecimals)}</td>
                <td className="border-b border-line px-3 text-right text-[13px] tnum text-ink">{usd(r.costMicro, { decimals: r.costMicro < 1000 ? 4 : 3 })}</td>
                <td className="whitespace-nowrap border-b border-line px-3 text-[13px] text-ink-2">{dateTime(r.occurredAt, true)}</td>
                <td className="border-b border-line px-3">
                  <LedgerStatusBadge s={s} />
                </td>
                <td className="border-b border-line text-right text-[13px] tnum text-ink-2">{r.attempts}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && (
        <div className="py-10 text-center text-[13.5px] text-ink-3">
          {scope === "period" ? (
            <>
              Nothing billed yet this period.{" "}
              <button type="button" onClick={() => setScope("all")} className="font-medium text-accent hover:text-accent-ink">
                Show all time
              </button>
            </>
          ) : (
            "No ledger rows match these filters."
          )}
        </div>
      )}
      {rows.length > limit && (
        <div className="mt-4 flex items-center justify-between text-[13px] text-ink-2">
          <span>
            Showing {limit} of {rows.length.toLocaleString()} rows
          </span>
          <Button size="sm" onClick={() => setLimit((l) => l + 100)}>
            Load 100 more
          </Button>
        </div>
      )}

      <RowDrawer row={open} onClose={() => setOpenId(null)} customerId={state.account.customerId} state={open ? rowState(open, sync.now, sync.online) : "pending"} />
    </>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors",
        active ? "bg-ink text-white" : "bg-white text-ink-2 shadow-btn hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function Stat({ label, value, hint, tone, small }: { label: string; value: string; hint?: string; tone?: "warn" | "bad"; small?: boolean }) {
  return (
    <div className="px-5 py-3.5 first:pl-0">
      <div className="text-[12.5px] text-ink-2">{label}</div>
      <div className={cx("mt-0.5 font-semibold tnum", small ? "text-[15px] leading-[26px]" : "text-[20px] leading-[26px]", tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-ink")}>
        {value}
      </div>
      {hint && <div className="mt-0.5 text-[12px] text-ink-3">{hint}</div>}
    </div>
  );
}

function RowDrawer({ row, onClose, customerId, state }: { row: LedgerRow | null; onClose: () => void; customerId: string; state: RowState }) {
  if (!row) return null;
  const m = METER[row.meter];
  const body = {
    event_name: row.meter,
    identifier: row.id,
    timestamp: unixSeconds(row.occurredAt),
    payload: { stripe_customer_id: customerId, value: String(row.value) },
  };
  const sent = sentTime(row);
  const reported = reportedTime(row);
  const failed = row.status === "failed";
  const response = failed
    ? { error: { type: "invalid_request_error", message: row.error ?? "Stripe refused this meter event." } }
    : row.status === "pending"
      ? row.error
        ? { error: { type: "api_connection_error", message: "Could not reach api.stripe.com. The outbox will retry with the same identifier." } }
        : null
      : {
          object: "billing.meter_event",
          created: unixSeconds(sent ?? row.occurredAt),
          event_name: row.meter,
          identifier: row.id,
          livemode: false,
          payload: body.payload,
          timestamp: body.timestamp,
        };

  const steps: { label: string; at?: number; done: boolean; detail: string }[] = [
    { label: "Written to the ledger", at: row.occurredAt, done: true, detail: "Saved in the same SQLite transaction as the work it bills for." },
    {
      label: "Sent to Stripe",
      at: row.status === "sent" ? sent : undefined,
      done: row.status === "sent",
      detail: failed
        ? `Stripe refused it after ${row.attempts} ${row.attempts === 1 ? "attempt" : "attempts"}. It isn't billed.`
        : row.status === "pending"
          ? row.attempts > 0
            ? `Attempt ${row.attempts} failed. Retrying with backoff.`
            : "Waiting for the next outbox flush."
          : `Attempt ${row.attempts} returned 200.`,
    },
    {
      label: "In Stripe's meter summaries",
      at: state === "reported" ? reported : undefined,
      done: state === "reported",
      detail: state === "reported" ? "Counted toward this period's invoice." : "Stripe processes meter events asynchronously.",
    },
  ];

  return (
    <Drawer
      open
      onClose={onClose}
      width={600}
      title={
        <span className="flex items-center gap-2">
          <MeterDot meter={row.meter} size={9} /> {m.label} · {qty(row.value, row.meter === "storage_gb_months" ? 4 : m.qtyDecimals)} {m.unitPlural}
        </span>
      }
      subtitle={<CopyId value={row.id} />}
    >
      <div className="mb-6 flex items-center gap-3">
        <LedgerStatusBadge s={state} />
        <span className="text-[13px] text-ink-2">
          {usd(row.costMicro, { decimals: row.costMicro < 1000 ? 4 : 3 })} at {m.priceLabel.toLowerCase()}
        </span>
      </div>

      {row.note && (
        <div className="mb-5 flex gap-2.5 rounded-lg border border-line bg-wash px-3.5 py-3 text-[13px] leading-5 text-ink-2">
          <Info size={15} className="mt-0.5 shrink-0 text-accent" />
          {row.note}
        </div>
      )}
      {row.error && row.status !== "sent" && (
        <div className="mb-5 flex gap-2.5 rounded-lg border border-[#f3d3a6] bg-[#fffaf2] px-3.5 py-3 text-[13px] leading-5 text-ink-2">
          <CircleAlert size={15} className="mt-0.5 shrink-0 text-warn" />
          {row.error}
        </div>
      )}

      <Section title="Timeline" className="mb-7">
        <ol>
          {steps.map((s, i) => (
            <li key={s.label} className="relative flex gap-3 pb-4 last:pb-0">
              {i < steps.length - 1 && <span className="absolute left-[9px] top-6 h-[calc(100%-18px)] w-px bg-line" />}
              <span
                className={cx(
                  "relative z-10 mt-0.5 flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-full border",
                  s.done ? "border-[#21a453] bg-[#21a453] text-white" : "border-line-2 bg-white",
                )}
              >
                {s.done ? <Check size={11} strokeWidth={3} /> : <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[#e08a1e]" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[13.5px] font-medium text-ink">{s.label}</span>
                  {s.at && <span className="text-[12px] tnum text-ink-3">{dateTime(s.at, true)}</span>}
                </div>
                <div className="text-[12.5px] text-ink-2">{s.detail}</div>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Details" className="mb-7">
        <div className="border-y border-line">
          <KV
            labelWidth={130}
            rows={[
              ["Meter", <span key="m" className="font-mono text-[12.5px]">{row.meter}</span>],
              ["Identifier", <CopyId key="i" value={row.id} />],
              ["Source", `${SOURCE_LABEL[row.source]}: ${row.label}`],
              ["Customer", <CopyId key="c" value={customerId} />],
              ["Attempts", String(row.attempts)],
            ]}
          />
        </div>
      </Section>

      <Section title="Request" className="mb-5">
        <CodeBlock title="POST /v1/billing/meter_events" code={json(body)} />
      </Section>
      <Section title="Response">
        {response ? (
          <CodeBlock title={failed ? "400 Bad request" : row.error && row.status === "pending" ? "Network error" : "200 OK"} code={json(response)} />
        ) : (
          <div className="rounded-lg border border-dashed border-line-2 px-4 py-5 text-[13px] text-ink-3">
            Not sent yet. <Badge tone="warn">Queued</Badge>
          </div>
        )}
      </Section>
    </Drawer>
  );
}
