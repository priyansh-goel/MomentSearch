"use client";

import Link from "next/link";
import { useMemo } from "react";
import { CircleAlert, Clapperboard, Loader, Receipt, Scissors, Wallet } from "lucide-react";
import { useStore } from "@/lib/store";
import { ago, usd, dateLong } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { cx } from "@/components/ui/ui";

type Item = { id: string; at: number; icon: React.ReactNode; title: string; sub: string; amount?: string; positive?: boolean; href: string };

/** Things that happened to the account: indexing, top-ups, clips, invoices. */
export function Activity({ limit = 7 }: { limit?: number }) {
  const { state } = useStore();
  const now = useNow() + state.account.clockOffsetMs;

  const items = useMemo<Item[]>(() => {
    const byId = new Map(state.ledger.map((r) => [r.id, r]));
    const titleOf = (id: string) => state.videos.find((v) => v.id === id)?.title ?? "a video";
    const out: Item[] = [];
    // Indexing is grouped by day, so one busy afternoon doesn't drown everything else
    const readyByDay = new Map<string, typeof state.videos>();
    // readyAt is wall-clock; move it onto the account's clock like everything else here.
    const readyAt = (v: (typeof state.videos)[number]) => (v.readyAt ? v.readyAt + state.account.clockOffsetMs : v.addedAt);
    for (const v of state.videos) {
      if (v.status === "ready") {
        const day = new Date(readyAt(v)).toDateString();
        readyByDay.set(day, [...(readyByDay.get(day) ?? []), v]);
      } else if (v.status === "failed") {
        out.push({ id: v.id, at: v.addedAt, icon: <CircleAlert size={14} />, title: `Couldn't index “${v.title}”`, sub: "Not billed", href: `/library/${v.id}` });
      } else {
        out.push({
          id: v.id,
          at: v.addedAt,
          icon: <Loader size={14} className="animate-spin [animation-duration:2.4s]" />,
          title: `Indexing “${v.title}”`,
          sub: "In progress",
          href: `/library/${v.id}`,
        });
      }
    }
    for (const [day, vids] of readyByDay) {
      const rows = vids.map((v) => (v.usageId ? byId.get(v.usageId) : undefined)).filter(Boolean);
      const minutes = rows.reduce((a, r) => a + (r?.value ?? 0), 0);
      const latest = Math.max(...vids.map(readyAt));
      const one = vids.length === 1;
      out.push({
        id: `idx-${day}`,
        at: latest,
        icon: <Clapperboard size={14} />,
        title: one ? `Indexed “${vids[0].title}”` : `Indexed ${vids.length} videos`,
        sub: `${minutes.toFixed(1)} min of video`,
        href: one ? `/library/${vids[0].id}` : "/library",
      });
    }
    for (const g of state.grants) {
      out.push({
        id: g.id,
        at: g.createdAt,
        icon: <Wallet size={14} />,
        title: g.category === "promotional" ? "Free credit added" : "Credit topped up",
        sub: g.category === "promotional" ? "Free credit for new accounts" : "Paid through Checkout",
        amount: usd(g.amountMicro, { decimals: 2, sign: true }),
        positive: true,
        href: "/billing",
      });
    }
    for (const c of state.clips) {
      out.push({
        id: c.id,
        at: c.createdAt,
        icon: <Scissors size={14} />,
        title: `Exported a clip from “${titleOf(c.videoId)}”`,
        sub: `${Math.round(c.endS - c.startS)} second MP4`,
        href: "/clips",
      });
    }
    for (const inv of state.invoices) {
      out.push({
        id: inv.id,
        at: inv.finalizedAt ?? inv.createdAt,
        icon: <Receipt size={14} />,
        title: `Invoice for ${dateLong(inv.periodStart).replace(/ \d+,/, "")} finalized`,
        sub: inv.amountDueMicro === 0 ? "Paid in full by credit" : `${usd(inv.amountDueMicro, { decimals: 2 })} due`,
        amount: usd(inv.subtotalMicro, { decimals: 2 }),
        href: `/billing/invoices/${inv.id}`,
      });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, limit);
  }, [state.videos, state.grants, state.clips, state.invoices, state.ledger, limit]);

  return (
    <section>
      <h2 className="text-[15px] font-semibold leading-[22px] text-ink">Activity</h2>
      <ul className="mt-1">
        {items.map((it) => (
          <li key={it.id} className="border-b border-line last:border-b-0">
            <Link href={it.href} className="group flex items-start gap-3 py-2.5">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-wash text-ink-2">{it.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-ink group-hover:text-accent-ink">{it.title}</span>
                <span className="block truncate text-[12px] text-ink-3">
                  {it.sub} · {ago(it.at, now)}
                </span>
              </span>
              {it.amount && <span className={cx("shrink-0 pt-0.5 text-[13px] tnum", it.positive ? "text-ok" : "text-ink")}>{it.amount}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
