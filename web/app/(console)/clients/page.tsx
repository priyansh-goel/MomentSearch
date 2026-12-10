"use client";

import { useEffect, useRef, useState } from "react";
import { UserPlus } from "lucide-react";
import { toastError, useStore } from "@/lib/store";
import { usd } from "@/lib/format";
import { Badge, Button, CopyId, Field, Modal, PageHeader, Section, Td, Th, inputCls } from "@/components/ui/ui";
import { apiFetch } from "@/lib/api";
import { toast } from "@/components/ui/toast";

// Client identity colors (validated as a set; distinct from the meter colors)
const CLIENT_COLORS = ["#3f8f5f", "#d0832e", "#8c5bd8"];
const AVATAR = ["#1f6f5c", "#9a5a1c", "#6a3fb0"];

export default function ClientsPage() {
  const { state, accounts, refresh } = useStore();
  const agency = state.account.kind === "agency";
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [adding, setAdding] = useState(false);

  async function addCreator() {
    if (!newName.trim()) return;
    setAdding(true);
    try {
      // A real Stripe customer, subscription, and $5 credit for this Creator, billed on their own invoice.
      await apiFetch("/v1/console/clients", { method: "POST", body: { name: newName.trim(), email: newEmail.trim() } });
      await refresh();
      toast({ tone: "success", title: `${newName.trim()} added`, description: "They have their own Stripe customer, credit, and invoice." });
      setAddOpen(false);
      setNewName("");
      setNewEmail("");
    } catch (e) {
      toastError(e, "Couldn't add that Creator");
    } finally {
      setAdding(false);
    }
  }
  const agencyName = accounts.find((a) => a.kind === "agency")?.name;

  // Each client is its own billing account, summarized by the API.
  const clients = state.clients;
  const n = clients.length;
  const total = {
    mtd: clients.reduce((a, c) => a + c.mtdMicro, 0),
    credit: clients.reduce((a, c) => a + Math.max(0, c.creditMicro), 0),
    videos: clients.reduce((a, c) => a + c.videos, 0),
    hours: clients.reduce((a, c) => a + c.hours, 0),
  };
  const invoiced = clients.filter((c) => c.invoice).length;
  const creators = `${n} ${n === 1 ? "Creator" : "Creators"}`;

  return (
    <>
      <PageHeader
        title="Clients"
        description={n ? `${creators}, each with their own usage, credit, and invoice. Rolled up here for the agency.` : "Creators you manage, each with their own usage, credit, and invoice."}
        actions={
          <>
            <Button
              variant="secondary"
              icon={<UserPlus size={14} />}
              disabled={!agency}
              onClick={() => setAddOpen(true)}
            >
              Add Creator
            </Button>
            <Modal
              open={addOpen}
              onClose={() => setAddOpen(false)}
              title="Add a Creator"
              description="They get their own Stripe customer and $5 credit. Footage you add for them is billed on their invoice."
              footer={
                <>
                  <Button onClick={() => setAddOpen(false)}>Cancel</Button>
                  <Button variant="primary" loading={adding} disabled={!newName.trim()} onClick={() => void addCreator()}>
                    Add Creator
                  </Button>
                </>
              }
            >
              <div className="space-y-4">
                <Field label="Name">
                  <input className={inputCls} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Channel or Creator name" />
                </Field>
                <Field label="Email" hint="Where their invoices go. Optional for the demo.">
                  <input className={inputCls} value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="creator@example.com" type="email" />
                </Field>
              </div>
            </Modal>
          </>
        }
      />

      {!agency && (
        <div className="mb-6 rounded-lg border border-line bg-wash/60 px-4 py-3 text-[13px] text-ink-2">
          This is the agency view.{" "}
          {agencyName ? (
            <>
              Switch to <span className="font-medium text-ink">{agencyName}</span> in the account menu to see it with live numbers.
            </>
          ) : (
            "Switch to an agency account in the account menu to see its clients."
          )}
        </div>
      )}

      {agency && n === 0 ? (
        <div className="rounded-lg border border-dashed border-line-2 px-5 py-8 text-center text-[13.5px] text-ink-2">No client Creators on this agency yet.</div>
      ) : n > 0 ? (
        <>
          <div className="mb-10 grid grid-cols-4 border-y border-line">
            <Stat label="Usage this month" value={usd(total.mtd, { decimals: 2 })} sub={n === 1 ? "One Creator" : `All ${n} Creators`} />
            <Stat label="Videos indexed" value={total.videos.toLocaleString("en-US")} sub={`${total.hours.toFixed(1)} hours of footage`} />
            <Stat label="Credit left" value={usd(total.credit, { decimals: 2 })} sub={`Across ${n} credit ${n === 1 ? "balance" : "balances"}`} />
            <Stat
              label="Invoices"
              value={invoiced ? `${invoiced} sent` : `${n} ${n === 1 ? "draft" : "drafts"}`}
              sub={invoiced ? "From the last closed month" : "One per Creator, at month end"}
              last
            />
          </div>

          <Section title="Usage this month by Creator" description="Each block is one Creator's share of the agency's spend.">
            <SpendBar parts={clients.map((c, i) => ({ name: c.name, value: c.mtdMicro, color: CLIENT_COLORS[i % CLIENT_COLORS.length] }))} />
          </Section>

          <Section title="Creators">
            <table className="w-full table-fixed border-collapse">
              <colgroup>
                <col />
                <col className="w-[220px]" />
                <col className="w-[80px]" />
                <col className="w-[80px]" />
                <col className="w-[132px]" />
                <col className="w-[116px]" />
                <col className="w-[96px]" />
              </colgroup>
              <thead>
                <tr>
                  <Th>Creator</Th>
                  <Th>Billing account</Th>
                  <Th align="right">Videos</Th>
                  <Th align="right">Hours</Th>
                  <Th align="right">Usage this month</Th>
                  <Th align="right">Credit left</Th>
                  <Th>Invoice</Th>
                </tr>
              </thead>
              <tbody>
                {clients.map((c, i) => (
                  <tr key={c.id} className="hover:bg-wash/70">
                    <Td className="h-[52px]">
                      <div className="flex items-center gap-3">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold text-white" style={{ background: AVATAR[i % AVATAR.length] }}>
                          {c.name
                            .split(/\s+/)
                            .filter((w) => /\w/.test(w))
                            .map((w) => w[0])
                            .join("")
                            .slice(0, 2)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 truncate text-[13.5px] font-medium text-ink">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: CLIENT_COLORS[i % CLIENT_COLORS.length] }} aria-hidden />
                            {c.name}
                          </div>
                          <div className="truncate text-[12.5px] text-ink-3">{c.hasCard ? "Card saved" : "Credit only"}</div>
                        </div>
                      </div>
                    </Td>
                    <Td>{c.customerId ? <CopyId value={c.customerId} /> : <span className="text-ink-3">—</span>}</Td>
                    <Td align="right" className="text-ink-2">
                      {c.videos}
                    </Td>
                    <Td align="right" className="text-ink-2">
                      {c.hours.toFixed(1)}
                    </Td>
                    <Td align="right" className="font-medium text-ink">
                      {usd(c.mtdMicro, { decimals: 2 })}
                    </Td>
                    <Td align="right" className="text-ink-2">
                      {usd(Math.max(0, c.creditMicro), { decimals: 2 })}
                    </Td>
                    <Td>
                      {c.invoice ? (
                        c.invoice.hostedUrl ? (
                          <a href={c.invoice.hostedUrl} target="_blank" rel="noopener noreferrer" title={c.invoice.number ?? undefined}>
                            <Badge tone={c.invoice.status === "paid" ? "ok" : "warn"}>{c.invoice.status === "paid" ? "Paid" : c.invoice.status === "draft" ? "Draft" : "Open"}</Badge>
                          </a>
                        ) : (
                          <Badge tone={c.invoice.status === "paid" ? "ok" : "warn"}>{c.invoice.status === "paid" ? "Paid" : c.invoice.status === "draft" ? "Draft" : "Open"}</Badge>
                        )
                      ) : (
                        <Badge tone="neutral">Draft</Badge>
                      )}
                    </Td>
                  </tr>
                ))}
                <tr className="bg-wash/60">
                  <Td className="font-medium text-ink">Agency total</Td>
                  <Td className="text-ink-3">
                    {n} {n === 1 ? "account" : "accounts"}
                  </Td>
                  <Td align="right" className="font-medium">
                    {total.videos}
                  </Td>
                  <Td align="right" className="font-medium">
                    {total.hours.toFixed(1)}
                  </Td>
                  <Td align="right" className="font-semibold text-ink">
                    {usd(total.mtd, { decimals: 2 })}
                  </Td>
                  <Td align="right" className="font-medium">
                    {usd(total.credit, { decimals: 2 })}
                  </Td>
                  <Td />
                </tr>
              </tbody>
            </table>
            <p className="mt-4 max-w-[760px] text-[12.5px] leading-[18px] text-ink-3">
              Each Creator&apos;s usage is recorded on its own billing account. At month end, an invoice is drafted for each Creator, and the agency sends it.
            </p>
          </Section>
        </>
      ) : null}
    </>
  );
}

function Stat({ label, value, sub, last }: { label: string; value: string; sub: string; last?: boolean }) {
  return (
    <div className={last ? "px-5 py-4" : "border-r border-line px-5 py-4 first:pl-0"}>
      <div className="text-[13px] text-ink-2">{label}</div>
      <div className="mt-1 text-[22px] font-semibold leading-7 tracking-[-0.01em] text-ink">{value}</div>
      <div className="mt-0.5 text-[12.5px] text-ink-3">{sub}</div>
    </div>
  );
}

/** Tall segmented bar: one whole split into parts, amounts printed inside when they fit. */
function SpendBar({ parts }: { parts: { name: string; value: number; color: string }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const sum = parts.reduce((a, p) => a + p.value, 0) || 1;
  const gap = 2;
  const usable = Math.max(0, w - gap * (parts.length - 1));

  return (
    <div>
      <div ref={ref} className="relative flex h-7 w-full" role="img" aria-label={parts.map((p) => `${p.name} ${usd(p.value, { decimals: 2 })}`).join(", ")}>
        {parts.map((p, i) => {
          const pw = (p.value / sum) * usable;
          if (p.value <= 0) return null;
          const label = usd(p.value, { decimals: 2 });
          const fits = pw > label.length * 7.2 + 16;
          return (
            <div
              key={p.name}
              className="relative flex h-full items-center rounded-[4px] px-2"
              style={{ width: pw, marginLeft: i === 0 ? 0 : gap, background: p.color, opacity: hover === null || hover === i ? 1 : 0.55 }}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              tabIndex={0}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
            >
              {fits && <span className="text-[12.5px] font-medium text-white tnum">{label}</span>}
              {hover === i && (
                <div className="pointer-events-none absolute bottom-[calc(100%+8px)] left-2 z-10 whitespace-nowrap rounded-md bg-[#1f2333] px-2.5 py-1.5 text-[12.5px] text-white shadow-pop">
                  <div className="font-medium">{p.name}</div>
                  <div className="text-white/70 tnum">
                    {usd(p.value, { decimals: 2 })} · {Math.round((p.value / sum) * 100)}% of agency spend
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-ink-2">
        {parts.map((p) => (
          <span key={p.name} className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: p.color }} aria-hidden />
            {p.name}
            <span className="text-ink-3 tnum">{Math.round((p.value / sum) * 100)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}
