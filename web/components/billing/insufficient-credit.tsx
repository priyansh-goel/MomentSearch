"use client";

import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { usd } from "@/lib/format";
import { TOPUP_PACKS } from "@/lib/meters";
import { useStore } from "@/lib/store";
import { usdToMicro, type InsufficientCreditError } from "@/lib/api";
import { Button, StripeTag, cx } from "@/components/ui/ui";

/**
 * The spend cap, shown as a next step instead of an error.
 * Mirrors the API's HTTP 402 insufficient_credit response. Top-ups and saved
 * cards go through real Stripe Checkout and come back to `returnTo`.
 */
export function InsufficientCredit({
  needMicro,
  leftMicro,
  what,
  returnTo,
  className,
  error,
}: {
  needMicro?: number;
  leftMicro?: number;
  what: string;
  returnTo: string;
  className?: string;
  /** the API's 402 body, when there is one */
  error?: InsufficientCreditError | null;
}) {
  const { topUp, saveCard } = useStore();
  const [going, setGoing] = useState<string | null>(null);
  const need = error ? usdToMicro(error.need_usd) : (needMicro ?? 0);
  const left = error ? usdToMicro(error.credit_remaining_usd) : (leftMicro ?? 0);
  const message = `${what} needs ${usd(need)} and ${usd(Math.max(0, left))} of credit is left.`;
  const suggested = error?.suggested_pack_usd ?? TOPUP_PACKS[0].usd;
  const go = async (key: string, fn: () => Promise<boolean>) => {
    setGoing(key);
    if (!(await fn())) setGoing(null);
  };
  return (
    <div className={cx("pop-in rounded-lg border border-[#f3d3a6] bg-[#fffaf2]", className)} role="alert">
      <div className="flex items-start gap-3 px-4 py-3.5">
        <CircleAlert size={18} className="mt-0.5 shrink-0 text-warn" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold text-ink">Top up to continue</span>
            <StripeTag tip="Top-ups and saved cards open Stripe Checkout and bring you straight back here. A top-up lands as a Stripe credit grant.">Checkout</StripeTag>
          </div>
          <p className="mt-0.5 text-[13.5px] leading-5 text-ink-2">{message} Nothing was charged.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {TOPUP_PACKS.map((p) => (
              <Button
                key={p.usd}
                size="sm"
                variant={p.usd === suggested ? "primary" : "secondary"}
                loading={going === `pack-${p.usd}`}
                disabled={!!going && going !== `pack-${p.usd}`}
                onClick={() => go(`pack-${p.usd}`, () => topUp(p.usd, returnTo))}
              >
                Top up ${p.usd}
              </Button>
            ))}
            <span className="mx-1 text-[12.5px] text-ink-3">or</span>
            <Button size="sm" variant="ghost" loading={going === "card"} disabled={!!going && going !== "card"} onClick={() => go("card", () => saveCard(returnTo))}>
              Save a card to lift the cap
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
