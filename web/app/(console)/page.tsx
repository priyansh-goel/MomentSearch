"use client";

import { useStore } from "@/lib/store";
import { useNow } from "@/lib/useNow";
import { dateShort, usd } from "@/lib/format";
import { Button, PageHeader } from "@/components/ui/ui";
import { AskPanel } from "@/components/home/ask-panel";
import { CreditPanel } from "@/components/home/credit-panel";
import { LibraryStrip } from "@/components/home/library-strip";
import { RecentQuestions } from "@/components/home/recent-questions";
import { Activity } from "@/components/home/activity";
import { GettingStarted } from "@/components/home/getting-started";
import { SpendChart } from "@/components/home/spend-chart";

export default function HomePage() {
  const { state, balanceMicro, periodRows, periodCostMicro } = useStore();
  const now = useNow() + state.account.clockOffsetMs;
  const { account } = state;
  const active = state.videos.filter((v) => v.status === "queued" || v.status === "downloading" || v.status === "indexing").length;
  const showOnboarding = state.preset !== "demo" && state.preset !== "agency" && account.kind !== "agency" && !(state.videos.some((v) => v.status === "ready") && state.answers.length > 0 && state.invoices.length > 0);

  const notes: string[] = [];
  if (state.videos.length === 0) notes.push("Add your first video to start asking it questions.");
  if (active > 0) notes.push(`${active === 1 ? "1 video is" : `${active} videos are`} indexing now.`);
  if (!account.hasCard && balanceMicro <= 0) notes.push("You're out of credit. Top up to keep indexing and asking.");
  const line = notes.length ? notes.join(" ") : undefined;

  return (
    <>
      <PageHeader
        title={account.name}
        description={line}
        actions={
          <>
            <Button href="/library?add=1">Add a video</Button>
          </>
        }
      />

      <div className="mb-10 grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] rounded-xl border border-line">
        <div className="border-r border-line p-6">
          <AskPanel />
        </div>
        <div className="bg-wash/50 p-6">
          <CreditPanel />
        </div>
      </div>

      {showOnboarding && <GettingStarted />}
      {state.videos.length > 0 && <LibraryStrip />}

      <div className="mb-10 grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-12">
        <RecentQuestions />
        <Activity />
      </div>

      <div>
        <section>
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="text-[15px] font-semibold leading-[22px] text-ink">Spend by day</h2>
              <p className="mt-0.5 text-[13px] text-ink-2">
                {dateShort(account.periodStart)} to {dateShort(account.periodEnd - 1)}. Hover a day to see it by meter.
              </p>
            </div>
            <div className="text-right">
              <div className="text-[12px] text-ink-3">Month to date</div>
              <div className="text-[20px] font-semibold leading-6 tracking-[-0.01em] text-ink">{usd(periodCostMicro)}</div>
            </div>
          </div>
          <div className="mt-2">
            <SpendChart rows={periodRows} periodStart={account.periodStart} periodEnd={account.periodEnd} now={now} />
          </div>
        </section>
      </div>
    </>
  );
}
