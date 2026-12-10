"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, WifiOff } from "lucide-react";
import { toastError, useStore, useStripeSync } from "@/lib/store";
import { dateLong } from "@/lib/format";
import { segmentCount } from "@/lib/library";
import type { Preset } from "@/lib/types";
import { Badge, Button, CopyId, KV, Modal, PageHeader, cx, inputCls } from "@/components/ui/ui";
import { toast } from "@/components/ui/toast";

const SECTIONS = [
  { id: "account", label: "Account" },
  { id: "index", label: "Index" },
  { id: "spend-cap", label: "Spend cap" },
  { id: "demo", label: "Demo controls" },
];

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-accent" : "bg-line-2")}
    >
      <span className={cx("absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform", checked ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

function Block({ id, title, description, children, actions }: { id: string; title: string; description?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-[130px] border-t border-line py-7 first:border-t-0 first:pt-0">
      <div className="mb-4 flex items-start justify-between gap-6">
        <div>
          <h2 className="text-[15px] font-semibold leading-[22px] text-ink">{title}</h2>
          {description && <p className="mt-0.5 max-w-[560px] text-[13px] leading-[19px] text-ink-2">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export default function SettingsPage() {
  const router = useRouter();
  const { state, accounts, presets: staged, updateAccount, applyPreset, setOnline, openPortal, topUp, saveCard } = useStore();
  const sync = useStripeSync();
  const { account } = state;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(account.name);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [section, setSection] = useState("account");
  const [indexDetails, setIndexDetails] = useState(false);

  useEffect(() => setName(account.name), [account.name]);

  useEffect(() => {
    const onScroll = () => {
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8;
      if (atBottom) return setSection(SECTIONS[SECTIONS.length - 1].id);
      let current = SECTIONS[0].id;
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top <= 160) current = s.id;
      }
      setSection(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const ready = state.videos.filter((v) => v.status === "ready");
  const segments = ready.reduce((a, v) => a + segmentCount(v.durationS), 0);

  const stagedName = (p: Preset, fallback: string) => accounts.find((a) => a.id === staged[p])?.name ?? fallback;
  const presets: { id: Preset; name: string; body: string }[] = [
    {
      id: "demo",
      name: "Demo start",
      body: `${stagedName("demo", "Review Studio")} with a library already indexed and about $0.04 of credit left, so the next video hits the spend cap.`,
    },
    {
      id: "backup",
      name: "Month closed",
      body: `${stagedName("backup", "Review Studio (backup)")}: the same library with last month already invoiced and paid by credit. Use it if a live fast-forward runs long.`,
    },
    { id: "fresh", name: "New Creator", body: "A brand-new Creator account with an empty library and the $5.00 free credit." },
    { id: "agency", name: "Agency", body: `${stagedName("agency", "Northstar Media")}, managing three Creators. Each Creator gets their own invoice.` },
    {
      id: "business",
      name: "Live camera",
      body: `${stagedName("business", "Apex Components")}: a business watching up to 5 phone cameras for phone use and other rules, billed by the minute from $5.00 of credit.`,
    },
  ];

  const load = async (p: (typeof presets)[number]) => {
    setBusy(p.id);
    try {
      const ok = await applyPreset(p.id);
      if (!ok) {
        toast({ title: `“${p.name}” isn't set up yet`, description: "Stage it on the server first, then load it here." });
        return;
      }
      toast({ tone: "success", title: `Loaded “${p.name}”`, description: "All pages now show this account's data." });
      router.push(p.id === "agency" ? "/clients" : p.id === "backup" ? "/billing/invoices" : p.id === "business" ? "/live" : "/");
    } catch (e) {
      toastError(e, `Couldn't load “${p.name}”`);
    } finally {
      setBusy(null);
    }
  };

  const go = async (key: string, fn: () => Promise<boolean>) => {
    setBusy(key);
    try {
      if (!(await fn())) setBusy(null);
    } catch (e) {
      setBusy(null);
      toastError(e, "Couldn't open Stripe");
    }
  };

  return (
    <>
      <PageHeader title="Settings" description="Your account, how your videos are indexed, and what happens when credit runs out." />

      <div className="grid grid-cols-[168px_minmax(0,1fr)] gap-12">
        <nav className="sticky top-[132px] self-start">
          {SECTIONS.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className={cx(
                "mb-px flex h-8 items-center rounded-md px-2.5 text-[13.5px] font-medium",
                section === s.id ? "bg-accent-tint text-accent-ink" : "text-ink-2 hover:bg-wash hover:text-ink",
              )}
            >
              {s.label}
            </a>
          ))}
        </nav>

        <div className="max-w-[760px]">
          <Block id="account" title="Account" description="Who this account belongs to and where it's billed.">
            <KV
              labelWidth={180}
              rows={[
                [
                  "Name",
                  editing ? (
                    <form
                      key="n"
                      className="flex items-center gap-2"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!name.trim()) return;
                        setBusy("name");
                        try {
                          await updateAccount({ name: name.trim() });
                          setEditing(false);
                          toast({ tone: "success", title: "Account name saved" });
                        } catch (err) {
                          toastError(err, "Couldn't save the name");
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      <input autoFocus className={cx(inputCls, "h-8 max-w-[260px]")} value={name} onChange={(e) => setName(e.target.value)} />
                      <Button size="sm" variant="primary" type="submit" disabled={busy === "name"}>
                        Save
                      </Button>
                      <Button size="sm" variant="ghost" type="button" onClick={() => { setName(account.name); setEditing(false); }}>
                        Cancel
                      </Button>
                    </form>
                  ) : (
                    <span key="n" className="flex items-center gap-3">
                      <span className="font-medium">{account.name}</span>
                      <button onClick={() => setEditing(true)} className="text-[13px] font-medium text-accent hover:text-accent-ink">
                        Edit
                      </button>
                    </span>
                  ),
                ],
                ["Email", account.email],
                ["Type", account.kind === "agency" ? "Agency" : account.kind === "business" ? "Business" : "Creator"],
                ["Created", dateLong(account.createdAt)],
                ["Stripe customer", <CopyId key="c" value={account.customerId} />],
                ["Subscription", <CopyId key="s" value={account.subscriptionId} />],
              ]}
            />
          </Block>

          <Block id="index" title="Index" description="Where your footage is searched. Its settings are fixed, so results stay consistent over time.">
            <KV
              labelWidth={180}
              rows={[
                ["Name", account.indexName],
                ["Index ID", <CopyId key="i" value={account.indexId} />],
                ["Contents", `${ready.length} ${ready.length === 1 ? "video" : "videos"}, ${segments.toLocaleString()} segments`],
              ]}
            />
            <button type="button" onClick={() => setIndexDetails((v) => !v)} className="mt-2 text-[13px] font-medium text-accent hover:text-accent-ink">
              {indexDetails ? "Hide how search works" : "Show how search works"}
            </button>
            {indexDetails && (
            <KV
              labelWidth={180}
              rows={[
                ["Segment length", "8 seconds"],
                ["Frames per segment", "8"],
                ["Embedding model", "EmbeddingGemma 2, 768 dimensions"],
                ["Transcripts", "Whisper large-v3 turbo, with word timestamps"],
                ["Search", "Visual and speech embeddings plus keyword match, fused with reciprocal rank fusion"],
                ["Merging", "Hits 4 seconds apart or less merge into one moment, up to 3 per video"],
                ["Collection", <span key="q" className="font-mono text-[12.5px]">segments, tenant key account_id</span>],
              ]}
            />
            )}
          </Block>

          <Block
            id="spend-cap"
            title="Spend cap"
            description="Credit pays first. Without a saved card, anything that would cost more than your credit left is refused with HTTP 402 and a top-up link, and nothing is charged."
          >
            <div className="flex items-center gap-4 rounded-lg border border-line px-4 py-3.5">
              <span className={cx("flex h-9 w-9 shrink-0 items-center justify-center rounded-md", account.hasCard ? "bg-ok-bg text-ok" : "bg-warn-bg text-warn")}>
                <CreditCard size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-medium text-ink">
                    {account.hasCard ? `${account.card?.brand} •••• ${account.card?.last4}` : "No card saved"}
                  </span>
                  {account.hasCard ? <Badge tone="ok">Cap off</Badge> : <Badge tone="warn">Cap on</Badge>}
                </div>
                <p className="mt-0.5 text-[13px] text-ink-2">
                  {account.hasCard
                    ? `${account.card?.exp ? `Expires ${account.card.exp}. ` : ""}Usage past your credit goes on the monthly invoice and is charged automatically.`
                    : "Billable actions stop when credit runs out. Save a card to keep going past it, or top up."}
                </p>
              </div>
              {account.hasCard ? (
                <Button variant="danger" size="sm" onClick={() => setRemoveOpen(true)}>
                  Remove card
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <Button size="sm" disabled={busy === "topup"} onClick={() => go("topup", () => topUp(10, "/settings"))}>
                    {busy === "topup" ? "Opening…" : "Top up"}
                  </Button>
                  <Button size="sm" variant="primary" disabled={busy === "card"} onClick={() => go("card", () => saveCard("/settings"))}>
                    {busy === "card" ? "Opening…" : "Save a card"}
                  </Button>
                </div>
              )}
            </div>
          </Block>

          <Block id="demo" title="Demo controls" description="Switch between staged accounts and try the edge cases. Loading an account replaces everything on every page.">
            <ul className="rounded-lg border border-line">
              {presets.map((p) => {
                const current = staged[p.id] === state.account.id;
                return (
                  <li key={p.id} className="flex items-center gap-4 border-b border-line px-4 py-3.5 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-medium text-ink">{p.name}</span>
                        {current && <Badge tone="accent">Current</Badge>}
                      </div>
                      <p className="mt-0.5 text-[13px] text-ink-2">{p.body}</p>
                    </div>
                    <Button size="sm" variant={current ? "ghost" : "secondary"} disabled={current || !!busy} onClick={() => void load(p)}>
                      {current ? "Loaded" : busy === p.id ? "Loading…" : "Load"}
                    </Button>
                  </li>
                );
              })}
            </ul>

            <div className="mt-4 flex items-start gap-4 rounded-lg border border-line px-4 py-3.5">
              <span className={cx("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md", state.online ? "bg-wash text-ink-2" : "bg-bad-bg text-bad")}>
                <WifiOff size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium text-ink">Simulate network off</div>
                <p className="mt-0.5 text-[13px] leading-[19px] text-ink-2">
                  {state.online
                    ? "Keep asking and indexing with the network down. Usage waits in the local ledger and goes out when you reconnect, billed exactly once."
                    : `Network is off. ${sync.queued === 0 ? "Nothing is waiting yet. Ask a question to see usage queue up." : `${sync.queued} usage ${sync.queued === 1 ? "row is" : "rows are"} waiting to be sent.`} Turn it back on to flush them.`}
                </p>
              </div>
              <Switch
                checked={!state.online}
                label="Simulate network off"
                onChange={async (off) => {
                  try {
                    await setOnline(!off);
                  } catch (e) {
                    return toastError(e, off ? "Couldn't turn the network off" : "Couldn't reconnect");
                  }
                  toast({
                    tone: off ? "warn" : "success",
                    title: off ? "Network off" : "Back online",
                    description: off ? "Usage will wait in the local ledger." : "Sending waiting usage now. Each row keeps its ID, so nothing bills twice.",
                  });
                }}
              />
            </div>

            <div className="mt-4 flex items-center gap-4 rounded-lg border border-line px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium text-ink">Test clock</div>
                <p className="mt-0.5 text-[13px] text-ink-2">
                  This customer runs on <CopyId value={account.testClockId} />. Fast-forward it to finalize this month&apos;s invoice.
                </p>
              </div>
              <Button size="sm" href="/billing?ff=1">
                Fast-forward to month end
              </Button>
            </div>

          </Block>
        </div>
      </div>

      <Modal
        open={removeOpen}
        onClose={() => setRemoveOpen(false)}
        title="Remove this card?"
        description="Cards are removed in the Stripe customer portal. Once it's gone, the spend cap turns back on and billable actions stop with HTTP 402 when credit runs out."
        footer={
          <>
            <Button onClick={() => setRemoveOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={busy === "portal"}
              onClick={() => void go("portal", () => openPortal("/settings"))}
            >
              {busy === "portal" ? "Opening…" : "Open customer portal"}
            </Button>
          </>
        }
      />
    </>
  );
}
