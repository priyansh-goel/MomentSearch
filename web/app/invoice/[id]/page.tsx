"use client";

import { useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { Handoff } from "@/components/billing/hosted";

// Kept for old links. Invoices live on Stripe's hosted invoice page; without one, show the console's own view.
export default function HostedInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { state } = useStore();
  const inv = state.invoices.find((i) => i.id === id);
  const hostedUrl = inv?.hostedUrl;
  const go = useCallback(async () => {
    if (hostedUrl) window.location.replace(hostedUrl);
    else router.replace(`/billing/invoices/${encodeURIComponent(id)}`);
    return true;
  }, [hostedUrl, id, router]);
  return <Handoff title="Opening your invoice" go={go} backHref="/billing/invoices" backLabel="Back to invoices" />;
}
