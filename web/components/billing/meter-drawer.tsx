"use client";

import Link from "next/link";
import { useMemo } from "react";
import { METER, type MeterKey } from "@/lib/meters";
import { useStore, useStripeSync } from "@/lib/store";
import { dateTime, qty, usd } from "@/lib/format";
import { CopyId, Drawer, KV, MeterDot, Section } from "@/components/ui/ui";
import { CodeBlock, json } from "@/components/ui/code";
import { ColumnChart, type Column } from "./column-chart";
import { LedgerStatusBadge, rowState } from "./ledger-status";

const DAY = 24 * 3_600_000;

export function MeterDrawer({ meter, onClose }: { meter: MeterKey | null; onClose: () => void }) {
  const { state, periodRows } = useStore();
  const sync = useStripeSync();
  const m = meter ? METER[meter] : null;

  const days = useMemo<Column[]>(() => {
    if (!meter) return [];
    const { periodStart } = state.account;
    const simNow = (sync.now || Date.now()) + state.account.clockOffsetMs;
    const s = new Date(periodStart);
    const out: Column[] = [];
    for (let d = 0; ; d++) {
      const t = new Date(s.getFullYear(), s.getMonth(), s.getDate() + d).getTime();
      if (t > simNow || t >= state.account.periodEnd) break;
      const rows = periodRows.filter((r) => r.meter === meter && r.occurredAt >= t && r.occurredAt < t + DAY);
      const v = rows.reduce((a, r) => a + r.value, 0);
      const c = rows.reduce((a, r) => a + r.costMicro, 0);
      out.push({ t, value: v, label: `${qty(v, METER[meter].qtyDecimals)} ${METER[meter].unitPlural}`, sub: usd(c) });
    }
    return out;
  }, [meter, periodRows, state.account, sync.now]);

  if (!meter || !m) return null;
  const rows = periodRows.filter((r) => r.meter === meter).slice(0, 8);
  const ledger = sync.ledger[meter];
  const stripe = sync.stripe[meter];

  return (
    <Drawer
      open={!!meter}
      onClose={onClose}
      width={600}
      title={
        <span className="flex items-center gap-2">
          <MeterDot meter={meter} size={9} />
          {m.label}
        </span>
      }
      subtitle={`${m.priceLabel} · ${m.emitted}`}
    >
      <div className="mb-6 grid grid-cols-3 gap-6 border-b border-line pb-5">
        <Stat label="This period" value={`${qty(ledger.value, m.qtyDecimals)} ${m.unitPlural}`} />
        <Stat label="Cost so far" value={usd(ledger.costMicro, { decimals: 3 })} />
        <Stat
          label="Reported to Stripe"
          value={`${qty(stripe.value, m.qtyDecimals)} ${m.unitPlural}`}
          hint={sync.perMeterPending[meter] > 0 ? "Stripe catching up" : "Matches the ledger"}
        />
      </div>

      <Section title="Usage per day" className="mb-7">
        <ColumnChart data={days} color={m.color} format={(v) => qty(v, v < 10 && m.qtyDecimals ? 1 : 0)} />
      </Section>

      <Section title="Meter" className="mb-7">
        <KV
          rows={[
            ...(m.stripeMeterId ? ([["Meter ID", <CopyId key="id" value={m.stripeMeterId} />]] as [string, React.ReactNode][]) : []),
            ["Event name", <span key="e" className="font-mono text-[12.5px]">{m.key}</span>],
            ["Aggregation", "Sum of payload.value over the billing period"],
            ["Customer mapping", <span key="c" className="font-mono text-[12.5px]">payload.stripe_customer_id</span>],
            ["Price", <span key="pl">{m.priceLabel}</span>],
            ...(m.stripePriceId ? ([["Price ID", <CopyId key="p" value={m.stripePriceId} />]] as [string, React.ReactNode][]) : []),
            ...(m.stripeProductId ? ([["Product", <CopyId key="pr" value={m.stripeProductId} />]] as [string, React.ReactNode][]) : []),
          ]}
        />
      </Section>

      <Section
        title="Recent events"
        actions={
          <Link href={`/billing/ledger?meter=${meter}`} onClick={onClose} className="text-[13px] font-medium text-accent hover:text-accent-hover">
            Open in ledger
          </Link>
        }
        className="mb-7"
      >
        <div className="divide-y divide-line border-y border-line">
          {rows.length === 0 && <div className="py-4 text-[13px] text-ink-3">No usage for this meter yet this period.</div>}
          {rows.map((r) => (
            <div key={r.id} className="flex items-center gap-3 py-2 text-[13px]">
              <CopyId value={r.id} display={`${r.id.slice(0, 16)}…`} className="w-[150px] shrink-0" />
              <span className="min-w-0 flex-1 truncate text-ink-2">{r.label}</span>
              <span className="w-[72px] text-right tnum text-ink">{qty(r.value, m.qtyDecimals)}</span>
              <span className="w-[120px] text-right text-ink-3">{dateTime(r.occurredAt)}</span>
              <span className="w-[80px] text-right">
                <LedgerStatusBadge s={rowState(r, sync.now, sync.online)} />
              </span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Meter definition">
        <CodeBlock
          title="POST /v1/billing/meters"
          code={json({
            display_name: m.label,
            event_name: m.key,
            default_aggregation: { formula: "sum" },
            customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
            value_settings: { event_payload_key: "value" },
          })}
        />
      </Section>
    </Drawer>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <div className="text-[12.5px] text-ink-2">{label}</div>
      <div className="mt-1 text-[18px] font-semibold tnum text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-ink-3">{hint}</div>}
    </div>
  );
}
