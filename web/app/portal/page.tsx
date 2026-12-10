"use client";

import { Suspense, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { useStore } from "@/lib/store";
import { Handoff } from "@/components/billing/hosted";
import { safeReturn } from "@/components/billing/helpers";

// Kept for old links. Cards and billing details are managed on Stripe's hosted pages.
export default function PortalPage() {
  return (
    <Suspense>
      <Portal />
    </Suspense>
  );
}

function Portal() {
  const params = useSearchParams();
  const { saveCard, openPortal } = useStore();
  const returnTo = safeReturn(params.get("return"));
  const wantsCard = params.get("intent") === "card";
  const go = useCallback(() => (wantsCard ? saveCard(returnTo) : openPortal(returnTo)), [wantsCard, saveCard, openPortal, returnTo]);
  return <Handoff title={wantsCard ? "Opening Stripe to save a card" : "Opening the customer portal"} go={go} backHref={returnTo} />;
}
