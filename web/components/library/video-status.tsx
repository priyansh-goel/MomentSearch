"use client";

import { Check, CircleAlert, RotateCcw } from "lucide-react";
import type { VideoRow } from "@/lib/types";
import { segmentsOf } from "@/lib/library";
import { Badge, Button, Progress } from "@/components/ui/ui";

export function stageLabel(v: VideoRow) {
  const segs = segmentsOf(v);
  switch (v.status) {
    case "queued":
      return "Queued";
    case "downloading":
      return `Downloading ${Math.round(v.progress * 100)}%`;
    case "indexing":
      return `Indexing segment ${Math.max(1, Math.ceil(v.progress * segs))} of ${segs}`;
    case "failed":
      return "Failed";
    default:
      return "Ready";
  }
}

/** Overall job progress across the queued → downloading → indexing stages. */
export function overallProgress(v: VideoRow) {
  if (v.status === "queued") return v.progress * 0.05;
  if (v.status === "downloading") return 0.05 + v.progress * 0.35;
  if (v.status === "indexing") return 0.4 + v.progress * 0.6;
  return 1;
}

export function isActive(v: VideoRow) {
  return v.status === "queued" || v.status === "downloading" || v.status === "indexing";
}

export function VideoStatus({ video, onRetry, wide, onDark }: { video: VideoRow; onRetry?: () => void; wide?: boolean; onDark?: boolean }) {
  if (video.status === "ready") {
    // Ready is the normal state, so it stays quiet and the videos still indexing or failed stand out.
    return (
      <span className={onDark ? "inline-flex items-center gap-1 text-[12.5px] text-white/80" : "inline-flex items-center gap-1 text-[12.5px] text-ink-3"}>
        <Check size={13} className={onDark ? "text-white" : "text-ok"} />
        Ready
      </span>
    );
  }
  if (video.status === "failed") {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <Badge tone="bad" icon={<CircleAlert size={12} strokeWidth={2.5} />}>
          Failed
        </Badge>
        {onRetry && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-1.5"
            icon={<RotateCcw size={12} />}
            onClick={(e) => {
              e.stopPropagation();
              onRetry();
            }}
          >
            Retry
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className={wide ? "w-full" : "w-[168px]"}>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px]">
        <span className={onDark ? "font-medium text-white tnum" : "font-medium text-accent-ink tnum"}>{stageLabel(video)}</span>
      </div>
      <Progress value={overallProgress(video)} indeterminate={video.status === "queued"} />
    </div>
  );
}
