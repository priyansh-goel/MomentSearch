"use client";

import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { useStore } from "@/lib/store";
import { segmentsOf } from "@/lib/library";
import { mediaUrl, posterOf } from "@/lib/api";
import { duration, hoursMinutes, qty } from "@/lib/format";
import type { VideoRow } from "@/lib/types";
import { Thumb } from "@/components/ui/thumb";
import { Button, cx } from "@/components/ui/ui";

function progressOf(v: VideoRow) {
  if (v.status === "queued") return v.progress * 0.05;
  if (v.status === "downloading") return 0.05 + v.progress * 0.35;
  if (v.status === "indexing") return 0.4 + v.progress * 0.6;
  return 1;
}

function stage(v: VideoRow) {
  if (v.status === "queued") return "Queued";
  if (v.status === "downloading") return `Downloading ${Math.round(v.progress * 100)}%`;
  if (v.status === "indexing") return `Indexing ${Math.round(progressOf(v) * 100)}%`;
  if (v.status === "failed") return "Failed";
  return "";
}

/** The Creator's footage, as footage: the most recent videos as frames, with the totals that matter. */
export function LibraryStrip() {
  const { state } = useStore();
  const ready = state.videos.filter((v) => v.status === "ready");
  const seconds = ready.reduce((a, v) => a + v.durationS, 0);
  const recent = [...state.videos].sort((a, b) => b.addedAt - a.addedAt).slice(0, 6);
  const active = state.videos.filter((v) => v.status === "queued" || v.status === "downloading" || v.status === "indexing").length;

  return (
    <section className="mb-10">
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-semibold leading-[22px] text-ink">Your library</h2>
          <p className="mt-0.5 text-[13px] text-ink-2">
            <span className="tnum">{qty(ready.length)}</span> {ready.length === 1 ? "video" : "videos"}, <span className="tnum">{hoursMinutes(seconds)}</span> of footage
            {active > 0 && (
              <>
                {" "}
                <span className="text-accent-ink">· {active} indexing now</span>
              </>
            )}
          </p>
        </div>
        <Button size="sm" variant="ghost" href="/library">
          View all
        </Button>
      </div>

      <div className="grid grid-cols-6 gap-4">
        {recent.map((v) => {
          const busy = v.status !== "ready" && v.status !== "failed";
          return (
            <Link key={v.id} href={`/library/${v.id}`} className="group min-w-0">
              <div className="relative">
                <Thumb src={mediaUrl(v.thumbUrl) ?? (v.status === "ready" ? posterOf(v.id) : undefined)} className={cx("transition-[filter] group-hover:brightness-110", busy && "brightness-[0.55]")} />
                {v.status === "ready" && (
                  <span className="absolute bottom-1.5 right-1.5 rounded-[4px] bg-black/70 px-1 py-px font-mono text-[11px] text-white tnum">{duration(v.durationS)}</span>
                )}
                {busy && (
                  <div className="absolute inset-x-2 bottom-2">
                    <div className="mb-1 text-[11.5px] font-medium text-white tnum">{stage(v)}</div>
                    <div className="h-1 overflow-hidden rounded-full bg-white/25">
                      <div className="h-full rounded-full bg-white transition-[width] duration-300" style={{ width: `${progressOf(v) * 100}%` }} />
                    </div>
                  </div>
                )}
                {v.status === "failed" && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-md bg-black/55 text-[12px] font-medium text-white">
                    <CircleAlert size={14} className="mr-1.5" /> Failed, not billed
                  </div>
                )}
              </div>
              <div className="mt-2 line-clamp-2 text-[13px] font-medium leading-[17px] text-ink group-hover:text-accent-ink">{v.title}</div>
              <div className="mt-0.5 text-[12px] text-ink-3">{v.status === "ready" ? `${qty(segmentsOf(v))} moments` : stage(v)}</div>
            </Link>
          );
        })}
        {recent.length < 6 &&
          Array.from({ length: 6 - recent.length }, (_, i) => (
            <Link
              key={`empty-${i}`}
              href="/library?add=1"
              className="flex aspect-video items-center justify-center rounded-md border border-dashed border-line-2 text-[12.5px] text-ink-3 hover:border-ink-3 hover:text-ink-2"
            >
              {i === 0 ? "Add a video" : ""}
            </Link>
          ))}
      </div>
    </section>
  );
}
