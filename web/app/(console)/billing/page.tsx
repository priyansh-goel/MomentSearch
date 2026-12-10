"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronRight, CreditCard, FastForward } from "lucide-react";
import { METER, type MeterKey } from "@/lib/meters";
import { useStore, useStripeSync } from "@/lib/store";
import { useNow } from "@/lib/useNow";
import { ago, dateShort, dateTime, qty, usd, usdCents } from "@/lib/format";
import { Badge, Button, CopyId, KV, MeterDot, Segmented, StripeTag, cx } from "@/components/ui/ui";
import { BillingHeader } from "@/components/billing/billing-header";
import { BurndownChart } from "@/components/billing/burndown-chart";
import { MeterDrawer } from "@/components/billing/meter-drawer";
import { FastForwardModal } from "@/components/billing/fast-forward";
import { periodLabel, previewFromTotals } from "@/components/billing/helpers";
import { SpendChart } from "@/components/billing/spend-chart";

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
      <Summary />
      <div className="grid grid-cols-[minmax(0,1fr)_300px] gap-12">
        <div className="min-w-0">
          <UpcomingInvoice onOpen={setMeter} />
          <Trends />
        </div>
        <aside className="min-w-0 space-y-9">
          <PaymentMethod />
          <CreditGrants />
          <TestClock onFastForward={() => setFf(true)} />
          <StripeObjects />
        </aside>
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

/** Stripe's own invoice preview when the API has one; until then, the same math from the ledger. */
function usePreview() {
  const { state, totals, grantsTotalMicro, appliedMicro } = useStore();
  const fromStripe = !!state.preview && state.preview.lines.length > 0 && !state.preview.error;
  const p = fromStripe ? state.preview! : previewFromTotals(totals, grantsTotalMicro - appliedMicro);
  return { p, fromStripe, fetchedAt: state.preview?.fetchedAt ?? state.lastPreviewAt };
}

/* ---------------- Summary: the three numbers people check ---------------- */

function Summary() {
  const { state, balanceMicro, grantsTotalMicro, appliedMicro, periodCostMicro, periodRows } = useStore();
  const { p } = usePreview();
  const { periodStart, periodEnd, hasCard, card } = state.account;
  const available = grantsTotalMicro - appliedMicro;
  const low = !hasCard && balanceMicro < 100_000;
  const frac = Math.max(0, Math.min(1, balanceMicro / Math.max(1, available)));
  return (
    <div className="mb-10 grid grid-cols-3 divide-x divide-line border-y border-line">
      <Figure
        label="Credit left"
        badge={low ? <Badge tone="warn">Running low</Badge> : null}
        value={<span className={low ? "text-warn" : "text-ink"}>{usd(balanceMicro, { decimals: 3 })}</span>}
        suffix={`of ${usdCents(available)}`}
        foot={
          <>
            <div className="mb-1.5 mt-0.5 h-1 overflow-hidden rounded-full bg-wash-2">
              <div className={cx("h-full rounded-full", low ? "bg-[#e08a1e]" : "bg-accent")} style={{ width: `${frac * 100}%` }} />
            </div>
            {hasCard && card ? `Then ${card.brand} •••• ${card.last4}` : low ? "Calls that cost more return 402 until you top up" : "Pays for usage before anything is invoiced"}
          </>
        }
      />
      <Figure
        label="Used this period"
        value={usd(periodCostMicro, { decimals: 3 })}
        foot={`${periodRows.length.toLocaleString()} billable ${periodRows.length === 1 ? "event" : "events"} since ${dateShort(periodStart)}`}
      />
      <Figure
        label="Next invoice"
        value={usdCents(p.amountDueMicro)}
        foot={`Finalizes ${dateShort(periodEnd)}${p.creditsAppliedMicro > 0 ? ` · ${usdCents(p.creditsAppliedMicro)} covered by credit` : ""}`}
      />
    </div>
  );
}

function Figure({ label, badge, value, suffix, foot }: { label: string; badge?: ReactNode; value: ReactNode; suffix?: string; foot: ReactNode }) {
  return (
    <div className="px-6 py-4 first:pl-0 last:pr-0">
      <div className="flex h-5 items-center gap-2 text-[13px] text-ink-2">
        {label}
        {badge}
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="text-[28px] font-semibold leading-9 tracking-[-0.015em] tnum text-ink">{value}</span>
        {suffix && <span className="text-[13px] text-ink-3">{suffix}</span>}
      </div>
      <div className="mt-1 text-[12.5px] text-ink-3">{foot}</div>
    </div>
  );
}

/* ---------------- Upcoming invoice: usage per meter, as Stripe will bill it ---------------- */

const UNIT: Partial<Record<MeterKey, string>> = { video_minutes_indexed: "min", storage_gb_months: "GB-mo", live_minutes: "min" };

function UpcomingInvoice({ onOpen }: { onOpen: (m: MeterKey) => void }) {
  const { state, markReconciled, periodRows } = useStore();
  const sync = useStripeSync();
  const { p, fromStripe, fetchedAt } = usePreview();
  const realNow = sync.now || Date.now();
  const checkedAt = sync.checkedAt ?? state.lastReconcileAt;
  const [checking, setChecking] = useState(false);
  const { periodStart, periodEnd } = state.account;
  const events = periodRows.length;

  return (
    <section className="mb-10">
      <Head
        title="Upcoming invoice"
        tag={
          <StripeTag
            tip={
              <>
                Stripe drafts this invoice from the meter totals and applies your credit first. The numbers come from{" "}
                <span className="font-mono text-[11.5px] text-ink">invoices.create_preview</span>.
              </>
            }
          >
            Invoicing
          </StripeTag>
        }
      />
      <div className="rounded-lg border border-line">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <span className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            {periodLabel(periodStart, periodEnd)}
            <Badge>Draft</Badge>
          </span>
          <span className="text-[12.5px] text-ink-3">{fromStripe && fetchedAt ? `Preview updated ${ago(fetchedAt, realNow)}` : "Estimated from the ledger"}</span>
        </div>

        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="text-[12px] text-ink-3">
              <th className="h-9 border-b border-line pl-5 text-left font-medium">Meter</th>
              <th className="h-9 border-b border-line text-right font-medium">Usage</th>
              <th className="h-9 border-b border-line pl-6 text-left font-medium">Price</th>
              <th className="h-9 border-b border-line text-right font-medium">Amount</th>
              <th className="h-9 w-[132px] border-b border-line pl-6 pr-5 text-left font-medium">In Stripe</th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l) => {
              const m = METER[l.meter];
              const idle = l.qty === 0;
              return (
                <tr key={l.meter} onClick={() => onOpen(l.meter)} className="group cursor-pointer hover:bg-wash/70">
                  <td className="h-11 border-b border-line pl-5">
                    <span className={cx("flex items-center gap-2 font-medium", idle ? "text-ink-3" : "text-ink")}>
                      <MeterDot meter={l.meter} />
                      {m.label}
                    </span>
                  </td>
                  <td className={cx("border-b border-line text-right tnum", idle ? "text-ink-3" : "text-ink")}>
                    {qty(l.qty, m.qtyDecimals)}
                    {UNIT[l.meter] && <span className="ml-1 text-ink-3">{UNIT[l.meter]}</span>}
                  </td>
                  <td className="border-b border-line pl-6 text-ink-3">{m.priceLabel}</td>
                  <td className={cx("border-b border-line text-right tnum", idle ? "text-ink-3" : "text-ink")}>{usdCents(l.amountMicro)}</td>
                  <td className="border-b border-line pl-6 pr-5">
                    <span className="flex items-center justify-between gap-2">
                      <SyncCell meter={l.meter} />
                      <ChevronRight size={14} className="shrink-0 text-ink-3 opacity-0 group-hover:opacity-100" />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="ml-auto w-[300px] px-5 py-3 text-[13px]">
          <Total label="Subtotal" value={usdCents(p.subtotalMicro)} />
          <Total label="Applied credit" value={p.creditsAppliedMicro > 0 ? `−${usdCents(p.creditsAppliedMicro)}` : usdCents(0)} tone="ok" />
          <div className="my-1.5 h-px bg-line" />
          <Total label="Amount due" value={usdCents(p.amountDueMicro)} strong />
        </div>

        <div className="flex items-center justify-between gap-4 rounded-b-lg border-t border-line bg-wash/60 px-5 py-2.5 text-[12.5px]">
          <span className="flex min-w-0 items-center gap-2.5">
            <StripeTag
              tip={
                <>
                  Every billable action writes one ledger row, then sends it as a meter event with the row ID as the idempotency key, so a retry is never billed twice.
                  {state.pricesFetchedAt ? ` Prices were read from Stripe ${ago(state.pricesFetchedAt, realNow)}.` : ""} Click a line for its meter and price IDs.
                </>
              }
            >
              Meters
            </StripeTag>
            <SyncSummary events={events} />
          </span>
          <span className="flex shrink-0 items-center gap-3 text-ink-3">
            {checkedAt ? <span>Checked {ago(checkedAt, realNow)}</span> : null}
            <button
              type="button"
              disabled={checking}
              onClick={async () => {
                setChecking(true);
                await markReconciled();
                setChecking(false);
              }}
              className="font-medium text-accent hover:text-accent-ink disabled:opacity-50"
            >
              {checking ? "Checking…" : "Check now"}
            </button>
          </span>
        </div>
      </div>
    </section>
  );
}

/** Quiet when Stripe matches the ledger; speaks up only while it's catching up. */
function SyncCell({ meter }: { meter: MeterKey }) {
  const sync = useStripeSync();
  const pending = sync.perMeterPending[meter];
  const m = METER[meter];
  if (pending > 0 && !sync.online)
    return <span className="text-[12.5px] text-bad">{pending} queued</span>;
  if (pending > 0)
    return (
      <span className="flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-warn" title="Stripe takes about a minute to total new meter events">
        <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[#e08a1e]" />
        Catching up
      </span>
    );
  return (
    <span className="flex items-center gap-1 text-[12.5px] tnum text-ink-3" title={`Stripe has ${qty(sync.stripe[meter].value, m.qtyDecimals)} ${m.unitPlural}, the same as the ledger`}>
      <Check size={13} className="text-ok" />
      {qty(sync.stripe[meter].value, m.qtyDecimals)}
    </span>
  );
}

function SyncSummary({ events }: { events: number }) {
  const sync = useStripeSync();
  if (!sync.online && sync.queued > 0) return <span className="truncate text-bad">Offline. {sync.queued} {sync.queued === 1 ? "event waits" : "events wait"} to be sent.</span>;
  if (sync.queued > 0) return <span className="truncate text-warn">{sync.queued} {sync.queued === 1 ? "event" : "events"} on the way</span>;
  if (!sync.inSync) return <span className="truncate text-warn">Stripe is totaling recent events</span>;
  if (events === 0) return <span className="truncate text-ink-3">No usage yet this period</span>;
  return (
    <span className="truncate text-ink-2">
      {events.toLocaleString()} {events === 1 ? "event" : "events"} sent, ledger and Stripe agree
    </span>
  );
}

function Total({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: "ok" }) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className={strong ? "font-semibold text-ink" : "text-ink-2"}>{label}</span>
      <span className={cx("tnum", strong ? "font-semibold text-ink" : tone === "ok" ? "text-ok" : "text-ink")}>{value}</span>
    </div>
  );
}

/* ---------------- Credit and spend over the period ---------------- */

function Trends() {
  const { state, periodRows } = useStore();
  const wall = useNow();
  const [view, setView] = useState<"credit" | "spend">("spend");
  const { periodStart, periodEnd, clockOffsetMs } = state.account;
  return (
    <section>
      <Head
        title={view === "credit" ? "Credit over this period" : "Spend by day"}
        right={
          <Segmented
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: "spend", label: "Spend" },
              { value: "credit", label: "Credit" },
            ]}
          />
        }
      />
      {view === "credit" ? (
        <BurndownChart height={210} />
      ) : (
        <SpendChart rows={periodRows} periodStart={periodStart} periodEnd={periodEnd} now={(wall || Date.now()) + clockOffsetMs} />
      )}
    </section>
  );
}

/* ---------------- Side column ---------------- */

function Head({ title, tag, right }: { title: string; tag?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex min-h-[26px] items-center justify-between gap-3">
      <span className="flex items-center gap-2.5">
        <h2 className="text-[15px] font-semibold leading-[22px] text-ink">{title}</h2>
        {tag}
      </span>
      {typeof right === "string" ? <span className="text-[12.5px] text-ink-3">{right}</span> : right}
    </div>
  );
}

function PaymentMethod() {
  const { state, openPortal, saveCard } = useStore();
  const card = state.account.card;
  const [going, setGoing] = useState<"portal" | "card" | null>(null);
  const go = async (what: "portal" | "card") => {
    setGoing(what);
    const ok = what === "portal" ? await openPortal("/billing") : await saveCard("/billing");
    if (!ok) setGoing(null);
  };
  const hasCard = state.account.hasCard && !!card;
  return (
    <section>
      <Head
        title="Payment"
        tag={
          <StripeTag align="right" tip="Cards are saved through Stripe Checkout and changed or removed in the Stripe customer portal.">
            Checkout
          </StripeTag>
        }
      />
      <div className="flex items-center gap-3 border-y border-line py-3">
        {hasCard ? (
          <span className="flex h-7 w-10 shrink-0 items-center justify-center rounded border border-line bg-white text-[10.5px] font-bold italic text-[#1a1f71]">{card!.brand.toUpperCase().slice(0, 4)}</span>
        ) : (
          <span className="flex h-7 w-10 shrink-0 items-center justify-center rounded border border-dashed border-line-2 text-ink-3">
            <CreditCard size={15} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-medium text-ink">{hasCard ? `${card!.brand} •••• ${card!.last4}` : "No card saved"}</div>
          <div className="text-[12.5px] text-ink-3">{hasCard ? "No spend cap" : "Spend cap on"}</div>
        </div>
        {hasCard ? (
          <Button size="sm" variant="ghost" loading={going === "portal"} onClick={() => void go("portal")} title="Change or remove it in the Stripe customer portal">
            Manage
          </Button>
        ) : (
          <Button size="sm" loading={going === "card"} onClick={() => void go("card")}>
            Save a card
          </Button>
        )}
      </div>
      <p className="mt-2 text-[12.5px] leading-[18px] text-ink-3">
        {hasCard ? "Usage past your credit is charged to this card at month end." : "When credit runs out, billable calls return 402 with a top-up link."}
      </p>
    </section>
  );
}

function CreditGrants() {
  const { state, appliedMicro } = useStore();
  const [all, setAll] = useState(false);
  const grants = [...state.grants].sort((a, b) => b.createdAt - a.createdAt);
  const shown = all ? grants : grants.slice(0, 3);
  return (
    <section>
      <Head
        title="Credit grants"
        tag={
          <StripeTag align="right" tip="Each grant is a Stripe credit grant. Grants pay for metered usage before anything is invoiced, and they don't expire.">
            Billing credits
          </StripeTag>
        }
      />
      <div className="divide-y divide-line border-y border-line">
        {shown.map((g) => (
          <div key={g.id} className="py-2.5">
            <div className="flex items-center justify-between gap-2 text-[13.5px]">
              <span className="truncate font-medium text-ink">{g.name}</span>
              <span className="tnum font-medium text-ink">{usdCents(g.amountMicro)}</span>
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2 text-[12px] text-ink-3">
              <span className="min-w-0">
                <CopyId value={g.id} display={`${g.id.slice(0, 18)}…`} className="text-[11.5px] text-ink-3" />
              </span>
              <span className="shrink-0">
                {g.category === "paid" ? "Top-up" : "Free"} · {dateShort(g.createdAt)}
              </span>
            </div>
            {g.checkoutSessionId && (
              <div className="mt-0.5 text-[12px] text-ink-3">
                Paid with Checkout <CopyId value={g.checkoutSessionId} display={`${g.checkoutSessionId.slice(0, 16)}…`} className="text-[11.5px] text-ink-3" />
              </div>
            )}
          </div>
        ))}
        {appliedMicro > 0 && (
          <div className="flex items-center justify-between py-2.5 text-[13px]">
            <span className="text-ink-2">Used on past invoices</span>
            <span className="tnum text-ink-2">−{usdCents(appliedMicro)}</span>
          </div>
        )}
      </div>
      {grants.length > 3 && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mt-2 text-[12.5px] font-medium text-accent hover:text-accent-ink">
          {all ? "Show fewer" : `Show all ${grants.length}`}
        </button>
      )}
    </section>
  );
}

function TestClock({ onFastForward }: { onFastForward: () => void }) {
  const { state } = useStore();
  const ffRunning = state.fastForward?.state === "running";
  const sync = useStripeSync();
  const simNow = (sync.now || Date.now()) + state.account.clockOffsetMs;
  return (
    <section>
      <Head
        title="Test clock"
        tag={
          <StripeTag align="right" tip="This customer lives on a Stripe test clock, so you can close the month on demand and watch the invoice finalize.">
            Test clocks
          </StripeTag>
        }
      />
      <div className="border-y border-line">
        <KV
          labelWidth={92}
          rows={[
            ["Clock time", <span key="t" className="tnum">{dateTime(simNow)}</span>],
            ["Period ends", dateTime(state.account.periodEnd)],
          ]}
        />
      </div>
      <Button className="mt-3 w-full" icon={<FastForward size={14} />} loading={ffRunning} onClick={onFastForward} disabled={!state.account.testClockId}>
        {ffRunning ? "Advancing the clock" : "Fast-forward to month end"}
      </Button>
    </section>
  );
}

function StripeObjects() {
  const { state } = useStore();
  const { customerId, subscriptionId, testClockId } = state.account;
  const id = (v: string | null | undefined, k: string) => (v ? <CopyId key={k} value={v} className="text-[12px]" /> : <span key={k} className="text-ink-3">None</span>);
  return (
    <section>
      <Head title="Stripe objects" />
      <div className="border-y border-line">
        <KV
          labelWidth={92}
          rows={[
            ["Customer", id(customerId, "c")],
            ["Subscription", id(subscriptionId, "s")],
            ["Test clock", id(testClockId, "t")],
            [
              "Webhooks",
              <Link key="w" href="/billing/events" className="text-accent hover:text-accent-ink">
                {state.events.length} {state.events.length === 1 ? "event" : "events"} received
              </Link>,
            ],
          ]}
        />
      </div>
    </section>
  );
}
