"use client";

import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { usd } from "@/lib/format";
import { TOPUP_PACKS } from "@/lib/meters";
import { useStore } from "@/lib/store";
import { usdToMicro, type InsufficientCreditError } from "@/lib/api";
import { Button, cx } from "@/components/ui/ui";
import { CodeBlock, json } from "@/components/ui/code";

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
  compact,
  error,
}: {
  needMicro?: number;
  leftMicro?: number;
  what: string;
  returnTo: string;
  className?: string;
  compact?: boolean;
  /** the API's 402 body, when there is one */
  error?: InsufficientCreditError | null;
}) {
  const { topUp, saveCard } = useStore();
  const [showJson, setShowJson] = useState(false);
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
            <span className="rounded bg-warn-bg px-1.5 font-mono text-[11.5px] font-medium text-warn">402</span>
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
            {!compact && (
              <button onClick={() => setShowJson((s) => !s)} className="ml-auto text-[12.5px] font-medium text-ink-3 hover:text-ink">
                {showJson ? "Hide response" : "View API response"}
              </button>
            )}
          </div>
        </div>
      </div>
      {showJson && (
        <div className="px-4 pb-4">
          <CodeBlock
            title="HTTP 402 Payment Required"
            code={json({
              error: error ?? {
                type: "insufficient_credit",
                message,
                need_usd: (need / 1e6).toFixed(3),
                credit_remaining_usd: (Math.max(0, left) / 1e6).toFixed(3),
              },
            })}
          />
        </div>
      )}
    </div>
  );
}
