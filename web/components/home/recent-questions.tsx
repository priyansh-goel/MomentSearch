"use client";

import Link from "next/link";
import { useStore } from "@/lib/store";
import { normMoment } from "@/lib/library";
import { ago, plural } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { thumbAt } from "@/lib/api";
import { Thumb } from "@/components/ui/thumb";
import { Badge, Button } from "@/components/ui/ui";

function snippet(text?: string) {
  if (!text) return "";
  const clean = text.replace(/\s*\[\d+\]/g, "").trim();
  return clean.length > 180 ? clean.slice(0, 177).replace(/\s+\S*$/, "") + "…" : clean;
}

/** The last few questions, with what they found and what they cost. */
export function RecentQuestions({ limit = 5 }: { limit?: number }) {
  const { state } = useStore();
  const now = useNow() + state.account.clockOffsetMs;
  const list = state.answers.slice(0, limit);

  return (
    <section>
      <div className="mb-1 flex items-end justify-between">
        <div>
          <h2 className="text-[15px] font-semibold leading-[22px] text-ink">Recent questions</h2>
        </div>
        {list.length > 0 && (
          <Button size="sm" variant="ghost" href="/ask">
            Open Ask
          </Button>
        )}
      </div>

      {list.length === 0 ? (
        <div className="mt-3 rounded-lg border border-dashed border-line-2 px-5 py-6 text-[13.5px] text-ink-2">
          Nothing asked yet. Your questions and their receipts will show up here.
        </div>
      ) : (
        <ul>
          {list.map((a) => {
            const all = a.moments.map(normMoment);
            const moments = all.slice(0, 3);
            return (
              <li key={a.id} className="border-b border-line last:border-b-0">
                <Link href={`/ask?history=${a.id}`} className="group flex gap-4 py-3.5">
                  <div className="flex shrink-0 -space-x-5 pt-0.5">
                    {moments.length > 0 ? (
                      moments.map((m, i) => (
                        <div key={m.id} className="w-[62px] rounded-[5px] ring-2 ring-white" style={{ zIndex: 3 - i }}>
                          <Thumb src={m.thumbUrl ?? thumbAt(m.videoId, m.startS)} />
                        </div>
                      ))
                    ) : (
                      <div className="aspect-video w-[62px] rounded-[5px] bg-wash-2" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[14px] font-medium text-ink group-hover:text-accent-ink">{a.question}</span>
                      {a.mode === "clips" && <Badge>Clips only</Badge>}
                      {a.cancelled && <Badge tone="warn">Stopped</Badge>}
                    </div>
                    <p className="mt-0.5 truncate text-[13px] leading-[18px] text-ink-2">
                      {a.mode === "answer" && a.answerText
                        ? snippet(a.answerText)
                        : `${plural(all.length, "moment")} found${moments[0] ? `, top match in “${moments[0].title}”` : ""}.`}
                    </p>
                  </div>
                  <div className="w-[84px] shrink-0 pt-px text-right text-[12px] text-ink-3">{ago(a.createdAt, now)}</div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
