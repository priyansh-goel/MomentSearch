"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { METERS, type MeterKey } from "@/lib/meters";
import { useStore } from "@/lib/store";
import { usd, qty } from "@/lib/format";
import { Odometer, useChange } from "@/components/ui/odometer";
import { cx } from "@/components/ui/ui";

/**
 * The live meter row under the top bar. Credit left, the 5 usage meters with
 * what each has cost this month, and month-to-date spend. Digits roll and the
 * cell glows softly when usage lands.
 */
export function MeterStrip() {
  const { totals, balanceMicro, periodCostMicro, grantsTotalMicro, state, topUp } = useStore();
  const pathname = usePathname();
  const hasCard = state.account.hasCard;
  const low = !hasCard && balanceMicro < 100_000;
  // An agency's strip meters the agency's own account. Each client's spend lives on /clients.
  const scope = state.account.kind === "agency" ? state.account.name : null;
  const creditLabel = scope ? `${scope} credit${hasCard ? ", then card" : ""}` : hasCard ? "Credit left, then card" : "Credit left";
  // Storage bills as GB-months (GB x hours / 730), which stays near zero for days. The cell shows GB stored now.
  const storedGb = state.videos
    .filter((v) => v.status === "ready" && (!v.accountId || v.accountId === state.account.id))
    .reduce((sum, v) => sum + (v.sizeBytes || 0), 0) / 1e9;
  const balanceChange = useChange(balanceMicro);
  const mtdChange = useChange(periodCostMicro);

  return (
    <div className="sticky top-14 z-30 border-b border-line bg-white/95 backdrop-blur" data-tour="strip">
      <div className="flex h-[60px] items-stretch px-5">
        {/* Credit */}
        <div className="flex shrink-0 items-center gap-2 pr-3">
          <Link
            href="/billing"
            key={`c${balanceChange.n}`}
            className={cx("relative my-1.5 flex min-w-[150px] flex-col justify-center self-stretch rounded-lg px-3 transition-colors hover:bg-wash", balanceChange.n > 0 && "flash-cell")}
          >
            <span className="truncate text-[12px] leading-4 text-ink-3">{creditLabel}</span>
            <span className="mt-1 flex items-baseline gap-1.5">
              <Odometer value={usd(balanceMicro, { decimals: 3 })} className={cx("text-[19px] font-semibold tracking-[-0.01em]", low ? "text-warn" : "text-ink")} />
              <span className="text-[12px] text-ink-3">of {usd(grantsTotalMicro, { decimals: 2 })}</span>
            </span>
            {balanceChange.n > 0 && balanceChange.delta !== 0 && <Delta text={usd(balanceChange.delta, { sign: true })} />}
          </Link>
          {/* Home and Billing have their own top-up buttons right on the page. */}
          {low && pathname !== "/" && !pathname.startsWith("/billing") && (
            <button
              onClick={() => void topUp(10, pathname)}
              className="flex h-7 shrink-0 items-center rounded-md bg-white px-2.5 text-[12.5px] font-medium text-ink shadow-btn transition-colors hover:bg-wash"
            >
              Top up
            </button>
          )}
        </div>

        <Divider />

        {/* Meters */}
        <div className="flex min-w-0 flex-1 px-1.5">
          {METERS.map((m) => (
            <MeterCell key={m.key} meter={m.key} value={totals[m.key].value} costMicro={totals[m.key].costMicro} storedGb={m.key === "storage_gb_months" ? storedGb : undefined} />
          ))}
        </div>

        <Divider />

        {/* Month to date */}
        <Link
          href="/billing"
          key={`m${mtdChange.n}`}
          className={cx("relative my-1.5 ml-1.5 flex min-w-[112px] shrink-0 flex-col justify-center rounded-lg px-3 transition-colors hover:bg-wash", mtdChange.n > 0 && "flash-cell")}
        >
          <span className="text-[12px] leading-4 text-ink-3">Month to date</span>
          <span className="mt-1 flex items-baseline">
            <Odometer value={usd(periodCostMicro, { decimals: 3 })} className="text-[17px] font-semibold tracking-[-0.01em] text-ink" />
          </span>
        </Link>
      </div>
    </div>
  );
}

function Divider() {
  return <span aria-hidden className="my-3.5 w-px shrink-0 bg-line" />;
}

function Delta({ text }: { text: string }) {
  return <span className="float-delta pointer-events-none absolute right-3 top-[9px] text-[11.5px] leading-4 font-medium tnum text-ink-2">{text}</span>;
}

function MeterCell({ meter, value, costMicro, storedGb }: { meter: MeterKey; value: number; costMicro: number; storedGb?: number }) {
  const m = METERS.find((x) => x.key === meter)!;
  const stored = storedGb !== undefined;
  const shown = stored ? storedGb : value;
  const change = useChange(shown);
  const decimals = stored ? 2 : m.qtyDecimals;
  const text = qty(shown, decimals);
  const unit = m.key === "video_minutes_indexed" || m.key === "live_minutes" ? "min" : stored ? "GB" : "";
  const billed = `${qty(value, 4)} ${m.unitPlural}`;
  return (
    <Link
      href={`/billing/ledger?meter=${meter}`}
      key={change.n}
      title={
        stored
          ? `${m.label}: ${text} GB stored now. Billed hourly as GB-months: ${billed}, ${usd(costMicro)} this month at ${m.priceLabel}`
          : `${m.label}: ${text} ${m.unitPlural}, ${usd(costMicro)} this month at ${m.priceLabel}`
      }
      className={cx("relative my-1.5 flex min-w-0 flex-1 flex-col justify-center rounded-lg px-2.5 transition-colors hover:bg-wash", change.n > 0 && "flash-cell")}
    >
      <span className="flex items-center gap-1.5 text-[12px] leading-4 text-ink-3">
        <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: m.color }} />
        <span className="truncate">{m.label}</span>
      </span>
      <span className="mt-1 flex items-baseline gap-1 whitespace-nowrap">
        <Odometer value={text} className="text-[17px] font-semibold tracking-[-0.01em] text-ink" />
        {unit && <span className="text-[12px] text-ink-3">{unit}</span>}
      </span>
      {change.n > 0 && change.delta > 0 && <Delta text={`+${qty(change.delta, decimals)}`} />}
    </Link>
  );
}
