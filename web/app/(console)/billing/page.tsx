"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronRight, CreditCard, FastForward } from "lucide-react";
import { METERS, type MeterKey } from "@/lib/meters";
import { useStore, useStripeSync } from "@/lib/store";
import { ago, dateLong, dateShort, dateTime, qty, usd, usdCents } from "@/lib/format";
import { Badge, Button, CopyId, KV, MeterDot, Section, cx } from "@/components/ui/ui";
import { BillingHeader } from "@/components/billing/billing-header";
import { BurndownChart } from "@/components/billing/burndown-chart";
import { InvoiceLines } from "@/components/billing/invoice-lines";
import { MeterDrawer } from "@/components/billing/meter-drawer";
import { FastForwardModal } from "@/components/billing/fast-forward";
import { periodLabel, previewFromTotals } from "@/components/billing/helpers";

export default function BillingOverviewPage() {
  return (
    <Suspense>
      <Overview />
    </Suspense>
  );
}

function Overview() {
  const params = useSearchParams();
  const router = useRouter();
  const [ff, setFf] = useState(false);
  const [meter, setMeter] = useState<MeterKey | null>(null);

  useEffect(() => {
    if (params.get("ff") === "1") setFf(true);
  }, [params]);

  return (
    <>
      <BillingHeader active="overview" />
      <CreditSection />
      <UsageSection onOpen={setMeter} />
      <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-10">
        <UpcomingInvoice />
        <div>
          <TestClock onFastForward={() => setFf(true)} />
          <PaymentMethod />
        </div>
      </div>
      <MeterDrawer meter={meter} onClose={() => setMeter(null)} />
      <FastForwardModal
        open={ff}
        onClose={() => {
          setFf(false);
          if (params.get("ff")) router.replace("/billing");
        }}
      />
    </>
  );
}

/* ---------------- Credit ---------------- */

function CreditSection() {
  const { state, balanceMicro, grantsTotalMicro, appliedMicro, periodCostMicro } = useStore();
  const available = grantsTotalMicro - appliedMicro;
  const low = !state.account.hasCard && balanceMicro < 100_000;
  const month = new Date(state.account.periodStart).toLocaleString("en-US", { month: "long" });
  const frac = Math.max(0, Math.min(1, balanceMicro / Math.max(1, available)));
  return (
    <section className="mb-10 grid grid-cols-[340px_minmax(0,1fr)] gap-10 border-b border-line pb-8">
      <div>
        <div className="text-[13px] font-medium text-ink-2">Credit balance</div>
        <div className={cx("mt-1 text-[44px] font-semibold leading-[52px] tracking-[-0.02em]", low ? "text-warn" : "text-ink")}>{usd(balanceMicro, { decimals: 3 })}</div>
        <div className="mt-1 text-[13px] text-ink-2">
          {usd(periodCostMicro, { decimals: 3 })} used in {month} of {usdCents(available)} available
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-wash-2">
          <div className={cx("h-full rounded-full", low ? "bg-[#e08a1e]" : "bg-accent")} style={{ width: `${frac * 100}%` }} />
        </div>
        {low && (
          <p className="mt-2 text-[12.5px] leading-[18px] text-warn">
            Credit is low. Billable calls that cost more than what&apos;s left return HTTP 402 until you top up or save a card.
          </p>
        )}

        <div className="mt-6 text-[13px] font-medium text-ink">Credit grants</div>
        <div className="mt-1.5 divide-y divide-line border-y border-line">
          {state.grants.map((g) => (
            <div key={g.id} className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
                  {g.name}
                  <Badge tone={g.category === "paid" ? "accent" : "neutral"}>{g.category === "paid" ? "Paid" : "Promotional"}</Badge>
                </span>
                <span className="tnum text-[13.5px] font-medium text-ink">{usdCents(g.amountMicro)}</span>
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-2 text-[12px] text-ink-3">
                <CopyId value={g.id} display={`${g.id.slice(0, 20)}…`} className="text-[11.5px]" />
                <span>{dateShort(g.createdAt)}</span>
              </div>
              {g.checkoutSessionId && (
                <div className="mt-0.5 text-[12px] text-ink-3">
                  From Checkout <CopyId value={g.checkoutSessionId} display={`${g.checkoutSessionId.slice(0, 18)}…`} className="text-[11.5px]" />
                </div>
              )}
            </div>
          ))}
          {appliedMicro > 0 && (
            <div className="flex items-center justify-between py-2.5 text-[13px]">
              <span className="text-ink-2">Applied to past invoices</span>
              <span className="tnum text-ink-2">−{usdCents(appliedMicro)}</span>
            </div>
          )}
        </div>
        <p className="mt-2 text-[12px] text-ink-3">Credit doesn&apos;t expire. It only pays for metered usage.</p>
      </div>
      <div className="min-w-0">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Credit over this period</h2>
            <p className="mt-0.5 text-[13px] text-ink-2">{periodLabel(state.account.periodStart, state.account.periodEnd)}. Hover to see the balance at any point.</p>
          </div>
        </div>
        <div className="mt-4">
          <BurndownChart />
        </div>
      </div>
    </section>
  );
}

/* ---------------- Usage per meter ---------------- */

function UsageSection({ onOpen }: { onOpen: (m: MeterKey) => void }) {
  const { state, markReconciled, periodCostMicro } = useStore();
  const sync = useStripeSync();
  // Price fetches and reconciles are stamped on the wall clock, not the test clock.
  const realNow = sync.now || Date.now();
  const checkedAt = sync.checkedAt ?? state.lastReconcileAt;
  const [checking, setChecking] = useState(false);
  return (
    <Section
      title="Usage this period"
      description="Every billable action writes one ledger row, then reports it to Stripe with the row ID as the idempotency key."
      actions={
        <>
          <span className="text-[12.5px] text-ink-3">
            {state.pricesFetchedAt ? <>Prices read from Stripe {ago(state.pricesFetchedAt, realNow)}</> : "Prices from Stripe"}
            {checkedAt ? <> · Checked {ago(checkedAt, realNow)}</> : null}
          </span>
          <Button
            size="sm"
            variant="ghost"
            loading={checking}
            onClick={async () => {
              setChecking(true);
              await markReconciled();
              setChecking(false);
            }}
          >
            Check now
          </Button>
        </>
      }
    >
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className="h-9 border-b border-line text-left text-[12px] font-medium text-ink-2">Meter</th>
            <th className="h-9 border-b border-line text-left text-[12px] font-medium text-ink-2">Price</th>
            <th className="h-9 border-b border-line text-right text-[12px] font-medium text-ink-2">This period</th>
            <th className="h-9 border-b border-line text-right text-[12px] font-medium text-ink-2">Cost</th>
            <th className="h-9 w-[240px] border-b border-line pl-8 text-left text-[12px] font-medium text-ink-2">Reported to Stripe</th>
            <th className="h-9 w-8 border-b border-line" />
          </tr>
        </thead>
        <tbody>
          {METERS.map((m) => {
            const led = sync.ledger[m.key];
            const str = sync.stripe[m.key];
            const pending = sync.perMeterPending[m.key];
            const unit = m.key === "video_minutes_indexed" ? "min" : m.key === "storage_gb_months" ? "GB-mo" : "";
            return (
              <tr key={m.key} onClick={() => onOpen(m.key)} className="group cursor-pointer hover:bg-wash/70">
                <td className="h-[54px] border-b border-line pr-3">
                  <div className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
                    <MeterDot meter={m.key} />
                    {m.label}
                  </div>
                  <div className="ml-4 font-mono text-[11.5px] text-ink-3">{m.key}</div>
                </td>
                <td className="border-b border-line pr-3 text-[13px] text-ink-2">{m.priceLabel}</td>
                <td className="border-b border-line text-right text-[13px] tnum text-ink">
                  {qty(led.value, m.qtyDecimals)} {unit && <span className="text-ink-3">{unit}</span>}
                </td>
                <td className="border-b border-line text-right text-[13px] tnum text-ink">{usd(led.costMicro, { decimals: 3 })}</td>
                <td className="border-b border-line pl-8 text-[13px]">
                  <div className="flex items-center gap-2">
                    <span className="tnum text-ink-2">{qty(str.value, m.qtyDecimals)}</span>
                    {!sync.online && pending > 0 ? (
                      <span className="text-[12.5px] text-bad">· {pending} queued offline</span>
                    ) : pending > 0 ? (
                      <span className="flex items-center gap-1.5 text-[12.5px] text-warn" title="Stripe takes about a minute to total new meter events">
                        <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[#e08a1e]" />
                        Stripe catching up
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-[12.5px] text-ink-3">
                        <Check size={13} className="text-ok" /> Matches
                      </span>
                    )}
                  </div>
                </td>
                <td className="border-b border-line text-right text-ink-3">
                  <ChevronRight size={15} className="ml-auto opacity-0 group-hover:opacity-100" />
                </td>
              </tr>
            );
          })}
          <tr>
            <td className="h-11 text-[13px] font-semibold text-ink">Total</td>
            <td />
            <td />
            <td className="text-right text-[13px] font-semibold tnum text-ink">{usd(periodCostMicro, { decimals: 3 })}</td>
            <td className="pl-8 text-[12.5px] text-ink-3">{sync.inSync ? "Ledger and Stripe agree" : sync.queued > 0 ? `${sync.queued} ${sync.queued === 1 ? "event" : "events"} still on the way` : "Stripe is still totaling recent events"}</td>
            <td />
          </tr>
        </tbody>
      </table>
    </Section>
  );
}

/* ---------------- Upcoming invoice ---------------- */

function UpcomingInvoice() {
  const { state, totals, grantsTotalMicro, appliedMicro } = useStore();
  const sync = useStripeSync();
  const realNow = sync.now || Date.now();
  // Stripe's own preview when the API has one; until then, the same math from the ledger.
  const fromStripe = !!state.preview && state.preview.lines.length > 0 && !state.preview.error;
  const p = fromStripe ? state.preview! : previewFromTotals(totals, grantsTotalMicro - appliedMicro);
  const fetchedAt = state.preview?.fetchedAt ?? state.lastPreviewAt;
  const { periodStart, periodEnd } = state.account;
  return (
    <Section title="Upcoming invoice" description={`Finalizes on ${dateLong(periodEnd)}. Credit is applied first.`}>
      <div className="rounded-lg border border-line">
        <div className="flex items-start justify-between border-b border-line px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-semibold text-ink">{periodLabel(periodStart, periodEnd)}</span>
              <Badge>Draft</Badge>
            </div>
            <div className="mt-0.5 text-[12.5px] text-ink-2">
              {state.account.name} · <CopyId value={state.account.customerId} className="text-[11.5px]" />
            </div>
          </div>
          <div className="text-right">
            <div className="text-[12px] text-ink-2">Amount due</div>
            <div className="text-[22px] font-semibold leading-7 tnum text-ink">{usdCents(p.amountDueMicro)}</div>
          </div>
        </div>
        <div className="px-5 pb-4 pt-2">
          <InvoiceLines lines={p.lines} subtotalMicro={p.subtotalMicro} creditsAppliedMicro={p.creditsAppliedMicro} amountDueMicro={p.amountDueMicro} />
        </div>
        <div className="flex items-center justify-between border-t border-line bg-wash/60 px-5 py-2.5 text-[12px] text-ink-3">
          {fromStripe ? (
            <>
              <span>
                Preview from <span className="font-mono text-[11.5px]">POST /v1/invoices/create_preview</span>
              </span>
              {fetchedAt ? <span>Updated {ago(fetchedAt, realNow)}</span> : null}
            </>
          ) : (
            <span>Estimated from the ledger. Stripe&apos;s preview loads in a few seconds.</span>
          )}
        </div>
      </div>
    </Section>
  );
}

/* ---------------- Test clock ---------------- */

function TestClock({ onFastForward }: { onFastForward: () => void }) {
  const { state } = useStore();
  const ffRunning = state.fastForward?.state === "running";
  const sync = useStripeSync();
  const simNow = (sync.now || Date.now()) + state.account.clockOffsetMs;
  return (
    <Section title="Test clock" description="The demo customer lives on a Stripe test clock, so you can close the month on demand.">
      <div className="border-y border-line">
        <KV
          labelWidth={110}
          rows={[
            ["Clock", state.account.testClockId ? <CopyId key="c" value={state.account.testClockId} /> : <span className="text-ink-3">No test clock</span>],
            ["Clock time", <span key="t" className="tnum">{dateTime(simNow)}</span>],
            ["Period ends", dateTime(state.account.periodEnd)],
            [
              "Status",
              ffRunning ? (
                <Badge key="s" tone="warn">
                  Advancing
                </Badge>
              ) : (
                <Badge key="s" tone="ok">
                  Ready
                </Badge>
              ),
            ],
          ]}
        />
      </div>
      <Button className="mt-3 w-full" variant="dark" icon={<FastForward size={14} />} onClick={onFastForward} disabled={!state.account.testClockId}>
        {ffRunning ? "Fast-forward running" : "Fast-forward to month end"}
      </Button>
    </Section>
  );
}

/* ---------------- Payment method ---------------- */

function PaymentMethod() {
  const { state, openPortal, saveCard } = useStore();
  const card = state.account.card;
  const [going, setGoing] = useState<"portal" | "card" | null>(null);
  const go = async (what: "portal" | "card") => {
    setGoing(what);
    const ok = what === "portal" ? await openPortal("/billing") : await saveCard("/billing");
    if (!ok) setGoing(null);
  };
  return (
    <Section title="Payment method and spend cap">
      {state.account.hasCard && card ? (
        <div className="border-y border-line py-3">
          <div className="flex items-center gap-3">
            <span className="flex h-7 w-10 items-center justify-center rounded border border-line bg-white text-[10.5px] font-bold italic text-[#1a1f71]">{card.brand.toUpperCase().slice(0, 4)}</span>
            <div className="flex-1">
              <div className="text-[13.5px] font-medium text-ink">
                {card.brand} •••• {card.last4}
              </div>
              <div className="text-[12px] text-ink-3">{card.exp ? `Expires ${card.exp} · ` : ""}Charged automatically</div>
            </div>
            <Button size="sm" variant="ghost" loading={going === "portal"} onClick={() => void go("portal")} title="Remove or change it in the Stripe customer portal">
              Remove
            </Button>
          </div>
          <p className="mt-2.5 text-[12.5px] leading-[18px] text-ink-2">No spend cap. Usage past your credit is invoiced at month end and charged to this card.</p>
        </div>
      ) : (
        <div className="border-y border-line py-3">
          <div className="flex items-center gap-3">
            <span className="flex h-7 w-10 items-center justify-center rounded border border-dashed border-line-2 text-ink-3">
              <CreditCard size={15} />
            </span>
            <div className="flex-1">
              <div className="text-[13.5px] font-medium text-ink">No card saved</div>
              <div className="text-[12px] text-ink-3">Invoices are sent with a payment link</div>
            </div>
          </div>
          <p className="mt-2.5 text-[12.5px] leading-[18px] text-ink-2">
            Spend cap is on. Billable calls stop when credit runs out and return HTTP 402 with a top-up link.
          </p>
          <Button className="mt-3" size="sm" loading={going === "card"} onClick={() => void go("card")}>
            Save a card
          </Button>
        </div>
      )}
    </Section>
  );
}
