"use client";

import { useState } from "react";
import { CreditCard } from "lucide-react";
import { useStore } from "@/lib/store";
import { ASK_COST_MICRO, METER } from "@/lib/meters";
import { usd, qty } from "@/lib/format";
import { Button, cx } from "@/components/ui/ui";

/** What a Creator wants to know first: how much is left, and what it still buys. */
export function CreditPanel() {
  const { state, balanceMicro, grantsTotalMicro, appliedMicro, topUp, saveCard } = useStore();
  const [going, setGoing] = useState<"topup" | "card" | null>(null);
  const go = async (what: "topup" | "card") => {
    setGoing(what);
    const ok = what === "topup" ? await topUp(10, "/") : await saveCard("/");
    if (!ok) setGoing(null);
  };
  const available = Math.max(0, grantsTotalMicro - appliedMicro);
  const left = Math.max(0, balanceMicro);
  const frac = available > 0 ? Math.min(1, left / available) : 0;
  const hasCard = state.account.hasCard;
  const low = !hasCard && balanceMicro < 100_000;
  const promo = state.grants.filter((g) => g.category === "promotional").reduce((a, g) => a + g.amountMicro, 0);
  const paid = state.grants.filter((g) => g.category === "paid").reduce((a, g) => a + g.amountMicro, 0);

  const questions = Math.floor(left / ASK_COST_MICRO);
  const minutes = left / METER.video_minutes_indexed.priceMicro;

  const of =
    paid > 0
      ? `of ${usd(available, { decimals: 2 })} in credit: ${usd(promo, { decimals: 2 })} free plus ${usd(paid, { decimals: 2 })} in top-ups`
      : `of your ${usd(promo, { decimals: 2 })} free credit`;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold leading-[22px] text-ink">Credit left</h2>
        {low ? (
          <span className="rounded-[5px] bg-warn-bg px-1.5 py-0.5 text-[12px] font-medium text-warn">Running low</span>
        ) : hasCard ? (
          <span className="inline-flex items-center gap-1 text-[12.5px] text-ink-2">
            <CreditCard size={13} /> {state.account.card?.brand} •••• {state.account.card?.last4}
          </span>
        ) : null}
      </div>

      <div className={cx("mt-2 text-[52px] font-semibold leading-[56px] tracking-[-0.025em]", low ? "text-warn" : "text-ink")}>{usd(balanceMicro)}</div>
      <div className="mt-1 text-[13px] text-ink-2">{of}</div>

      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-wash-2">
        <div className={cx("h-full rounded-full transition-[width] duration-700", low ? "bg-[#e08a1e]" : "bg-accent")} style={{ width: `${frac * 100}%` }} />
      </div>

      <p className="mt-3 text-[13px] leading-5 text-ink-2">
        {hasCard ? (
          <>Your card is saved, so nothing stops when credit runs out. Usage past it goes on next month&apos;s invoice.</>
        ) : left === 0 ? (
          <>Billable actions are paused until you top up or save a card.</>
        ) : (
          <>
            Enough for{" "}
            <span className="font-medium text-ink">
              {questions === 0 ? "less than one question" : `${qty(questions)} ${questions === 1 ? "question" : "questions"}`}
            </span>{" "}
            or <span className="font-medium text-ink">{qty(minutes, 1)} minutes</span> of indexing.
          </>
        )}
      </p>

      <div className="mt-auto flex items-center gap-2 pt-4">
        <Button variant={low ? "primary" : "secondary"} loading={going === "topup"} disabled={going === "card"} onClick={() => go("topup")}>
          Top up $10
        </Button>
        {!hasCard && (
          <Button variant="ghost" loading={going === "card"} disabled={going === "topup"} onClick={() => go("card")}>
            Save a card
          </Button>
        )}
        {hasCard && (
          <Button variant="ghost" href="/billing">
            View billing
          </Button>
        )}
      </div>
    </div>
  );
}
