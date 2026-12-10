"use client";

import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { useStore } from "@/lib/store";
import { dateTime, unixSeconds } from "@/lib/format";
import type { WebhookEvent } from "@/lib/types";
import { Badge, CopyId, Drawer, KV, Section, Segmented } from "@/components/ui/ui";
import { CodeBlock, json } from "@/components/ui/code";
import { BillingHeader } from "@/components/billing/billing-header";

type Group = "all" | "checkout" | "credit" | "invoice" | "meter" | "account";

const GROUPS: { value: Group; label: string; test: (t: string) => boolean }[] = [
  { value: "all", label: "All", test: () => true },
  { value: "checkout", label: "Checkout", test: (t) => t.startsWith("checkout.") },
  { value: "credit", label: "Credit grants", test: (t) => t.startsWith("billing.credit_grant") },
  { value: "invoice", label: "Invoices", test: (t) => t.startsWith("invoice.") || t.startsWith("test_helpers.") },
  { value: "meter", label: "Meter errors", test: (t) => t.startsWith("v1.billing.meter") },
  { value: "account", label: "Customer", test: (t) => t.startsWith("customer.") || t.startsWith("payment_method.") },
];

const ENDPOINT = "http://localhost:8000/v1/webhooks/stripe";

export default function EventsPage() {
  const { state } = useStore();
  const [group, setGroup] = useState<Group>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const test = GROUPS.find((g) => g.value === group)!.test;
  const events = useMemo(() => [...state.events].sort((a, b) => b.createdAt - a.createdAt).filter((e) => test(e.type)), [state.events, test]);
  const open = openId ? state.events.find((e) => e.id === openId) ?? null : null;

  return (
    <>
      <BillingHeader active="events" />
      <div className="mb-3 flex items-center justify-between gap-4">
        <Segmented
          size="sm"
          value={group}
          onChange={setGroup}
          options={GROUPS.map((g) => ({ value: g.value, label: g.label, hint: g.value === "all" ? undefined : state.events.filter((e) => g.test(e.type)).length || undefined }))}
        />
        <span className="text-[12.5px] text-ink-3">
          Delivered to <span className="font-mono text-[11.5px]">{ENDPOINT}</span>
        </span>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-left text-[12px] text-ink-2">
            <th className="h-9 border-b border-line font-medium">Event</th>
            <th className="h-9 border-b border-line px-3 font-medium">Summary</th>
            <th className="h-9 border-b border-line px-3 font-medium">Delivery</th>
            <th className="h-9 border-b border-line text-right font-medium">Received</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id} onClick={() => setOpenId(e.id)} className="cursor-pointer hover:bg-wash/70">
              <td className="h-11 w-[330px] border-b border-line pr-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[12.5px] text-ink">{e.type}</span>
                  {e.thin && <Badge tone="info">Thin event</Badge>}
                </div>
              </td>
              <td className="max-w-[420px] truncate border-b border-line px-3 text-[13px] text-ink-2">{e.summary}</td>
              <td className="border-b border-line px-3">
                <Badge tone="ok" icon={<Check size={11} strokeWidth={3} />}>
                  200 OK
                </Badge>
              </td>
              <td className="whitespace-nowrap border-b border-line text-right text-[13px] text-ink-2">{dateTime(e.createdAt, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {events.length === 0 && <div className="py-10 text-center text-[13.5px] text-ink-3">No events of this kind yet.</div>}
      <EventDrawer event={open} onClose={() => setOpenId(null)} />
    </>
  );
}

function EventDrawer({ event, onClose }: { event: WebhookEvent | null; onClose: () => void }) {
  if (!event) return null;
  const envelope = event.thin
    ? { id: event.id, object: "v2.core.event", type: event.type, created: new Date(event.createdAt).toISOString(), livemode: false, ...event.payload }
    : {
        id: event.id,
        object: "event",
        api_version: "2026-11-18.acacia",
        created: unixSeconds(event.createdAt),
        type: event.type,
        livemode: false,
        data: { object: event.payload },
      };
  return (
    <Drawer
      open
      onClose={onClose}
      width={600}
      title={<span className="font-mono text-[15px]">{event.type}</span>}
      subtitle={event.summary}
    >
      <Section title="Delivery" className="mb-6">
        <div className="border-y border-line">
          <KV
            labelWidth={120}
            rows={[
              ["Event ID", <CopyId key="i" value={event.id} />],
              ["Received", dateTime(event.createdAt, true)],
              ["Endpoint", <span key="e" className="font-mono text-[12px]">{ENDPOINT}</span>],
              [
                "Response",
                <Badge key="r" tone="ok" icon={<Check size={11} strokeWidth={3} />}>
                  200 OK in 42 ms
                </Badge>,
              ],
              ["Kind", event.thin ? "Thin event. Fetch the related object for details." : "Snapshot event"],
            ]}
          />
        </div>
      </Section>
      <Section title="Payload">
        <CodeBlock code={json(envelope)} maxHeight={460} />
      </Section>
    </Drawer>
  );
}
