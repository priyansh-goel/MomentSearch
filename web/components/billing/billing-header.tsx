"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useStore, useStripeSync } from "@/lib/store";
import { TOPUP_PACKS, METER } from "@/lib/meters";
import { qty } from "@/lib/format";
import { Button, PageHeader, Tabs } from "@/components/ui/ui";

export type BillingTab = "overview" | "ledger" | "invoices" | "events";

export function BillingHeader({ active }: { active: BillingTab }) {
  const { state, openPortal } = useStore();
  const sync = useStripeSync();
  const [opening, setOpening] = useState(false);
  return (
    <>
      <PageHeader
        title="Billing"
        description="Your credit pays for usage first. Anything past it lands on the monthly invoice."
        actions={
          <>
            <Button
              loading={opening}
              onClick={async () => {
                setOpening(true);
                if (!(await openPortal("/billing"))) setOpening(false);
              }}
              icon={<ExternalLink size={14} className="text-ink-3" />}
            >
              Customer portal
            </Button>
            <TopUpMenu returnTo="/billing" />
          </>
        }
      />
      <Tabs
        value={active}
        tabs={[
          { value: "overview", label: "Overview", href: "/billing" },
          { value: "ledger", label: "Usage ledger", href: "/billing/ledger", count: sync.pending > 0 ? sync.pending : undefined },
          { value: "invoices", label: "Invoices", href: "/billing/invoices", count: state.invoices.length + 1 },
          { value: "events", label: "Events", href: "/billing/events", count: state.events.length },
        ]}
      />
    </>
  );
}

export function TopUpMenu({ returnTo, label = "Top up" }: { returnTo: string; label?: string }) {
  const { topUp } = useStore();
  const [open, setOpen] = useState(false);
  const [going, setGoing] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", h);
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("mousedown", h);
      window.removeEventListener("keydown", k);
    };
  }, [open]);
  const perMin = METER.video_minutes_indexed.priceMicro;
  return (
    <div ref={ref} className="relative">
      <Button variant="primary" loading={going !== null} onClick={() => setOpen((o) => !o)} iconRight={<ChevronDown size={14} className="opacity-80" />} aria-expanded={open}>
        {label}
      </Button>
      {open && (
        <div className="pop-in absolute right-0 top-10 z-50 w-[300px] rounded-lg bg-white p-1 shadow-pop">
          <div className="px-2.5 pb-1.5 pt-2 text-[12px] text-ink-3">Pay with Checkout. Credit lands as a paid grant.</div>
          {TOPUP_PACKS.map((p) => (
            <button
              key={p.usd}
              onClick={async () => {
                setOpen(false);
                setGoing(p.usd);
                if (!(await topUp(p.usd, returnTo))) setGoing(null);
              }}
              className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left hover:bg-wash"
            >
              <span>
                <span className="block text-[14px] font-medium text-ink">${p.usd} credit</span>
                <span className="block text-[12px] text-ink-3">About {qty((p.usd * 1_000_000) / perMin)} min of indexing</span>
              </span>
              <span className="text-[12px] text-ink-3">Stripe Checkout</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
