"use client";

import { Suspense, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { useStore } from "@/lib/store";
import { TOPUP_PACKS } from "@/lib/meters";
import { Handoff } from "@/components/billing/hosted";
import { safeReturn } from "@/components/billing/helpers";

// Kept for old links (and the API's offline 402 `topup_url`). Top-ups happen on Stripe Checkout.
export default function CheckoutPage() {
  return (
    <Suspense>
      <Checkout />
    </Suspense>
  );
}

function Checkout() {
  const params = useSearchParams();
  const { topUp } = useStore();
  const asked = Number(params.get("pack"));
  const pack = TOPUP_PACKS.some((p) => p.usd === asked) ? asked : 10;
  const returnTo = safeReturn(params.get("return"));
  const go = useCallback(() => topUp(pack, returnTo), [topUp, pack, returnTo]);
  return <Handoff title="Opening Stripe Checkout" go={go} backHref={returnTo} />;
}
