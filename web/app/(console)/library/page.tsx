"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Cctv, Clapperboard, Plus, Upload } from "lucide-react";
import { errorMessage, useStore } from "@/lib/store";
import { segmentsOf } from "@/lib/library";
import { ApiError, mediaUrl, posterOf } from "@/lib/api";
import { METER } from "@/lib/meters";
import { bytes, dateShort, duration, hoursMinutes, ago, usd } from "@/lib/format";
import type { VideoRow } from "@/lib/types";
import { Button, EmptyState, PageHeader, Tabs, Td, Th, cx } from "@/components/ui/ui";
import { Thumb } from "@/components/ui/thumb";
import { toast } from "@/components/ui/toast";
import { useNow } from "@/lib/useNow";
import { AddVideoModal } from "@/components/library/add-video-modal";
import { VideoStatus, isActive } from "@/components/library/video-status";

export default function LibraryPage() {
  return (
    <Suspense fallback={null}>
      <Library />
    </Suspense>
  );
}

type Tab = "all" | "cameras" | "indexing" | "failed";

function hostOf(v: VideoRow) {
  if (v.origin === "live") return `${v.channel}, alert clip`;
  if (v.origin === "upload") return "Uploaded MP4";
  try {
    return new URL(v.sourceUrl).host.replace(/^www\./, "");
  } catch {
    return v.sourceUrl;
  }
}

function Library() {
  const { state, startIngest, retryVideo, pendingIngest } = useStore();
  const router = useRouter();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>("all");
  const [addOpen, setAddOpen] = useState(false);
  const [resumePending, setResumePending] = useState(false);
  const [addMode, setAddMode] = useState<"link" | "upload">("link");
  const resumed = useRef(false);
  const now = useNow();

  // ?add=1 opens the modal
  useEffect(() => {
    if (params.get("add") === "1") {
      setResumePending(false);
      setAddOpen(true);
      router.replace("/library");
    }
  }, [params, router]);

  // Coming back from Checkout or the card flow with a video waiting on credit
  useEffect(() => {
    if (resumed.current) return;
    const back = params.get("topup") || params.get("card") || params.get("resume");
    if (!back) return;
    resumed.current = true;
    const p = pendingIngest;
    const card = !!params.get("card");
    router.replace("/library");
    if (!p) return;
    // A file can't come back from Checkout: reopen the upload tab and ask for it again.
    if (p.origin === "upload") {
      setResumePending(true);
      setAddOpen(true);
      return;
    }
    startIngest(p).then(
      (out) => {
        setTab("all");
        toast({
          tone: "success",
          title: card ? "Card saved. Indexing started" : "Credit added. Indexing started",
          description: out.queued.length > 1 ? `${out.queued.length} videos will be ready to search in a few minutes.` : `“${out.queued[0]?.title ?? p.title}” will be ready to search in a few minutes.`,
        });
      },
      (e) => {
        if (e instanceof ApiError && e.insufficient) {
          setResumePending(true);
          setAddOpen(true);
        } else {
          toast({ tone: "error", title: "Indexing didn't start", description: errorMessage(e) });
        }
      },
    );
  }, [params, pendingIngest, startIngest, router]);

  const videos = state.videos;
  const ready = videos.filter((v) => v.status === "ready");
  const active = videos.filter(isActive);
  const failed = videos.filter((v) => v.status === "failed");
  const cameras = videos.filter((v) => v.origin === "live");
  const business = state.account.kind === "business";
  const totalS = ready.reduce((a, v) => a + v.durationS, 0);
  const totalBytes = ready.reduce((a, v) => a + v.sizeBytes, 0);
  const segments = ready.reduce((a, v) => a + segmentsOf(v), 0);

  const rows = useMemo(() => {
    const list = tab === "indexing" ? active : tab === "failed" ? failed : tab === "cameras" ? cameras : videos;
    // in-progress jobs float to the top
    return [...list].sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || b.addedAt - a.addedAt);
  }, [tab, videos, active, failed, cameras]);

  const openAdd = (mode: "link" | "upload" = "link") => {
    setResumePending(false);
    setAddMode(mode);
    setAddOpen(true);
  };

  return (
    <>
      <PageHeader
        title="Library"
        description={
          videos.length ? (
            <>
              <span className="font-medium text-ink">{state.account.indexName}</span>
              <span className="text-ink-3"> · </span>
              {ready.length === 0
                ? "No videos ready to search yet"
                : `${ready.length} ${ready.length === 1 ? "video" : "videos"} · ${hoursMinutes(totalS)} · ${bytes(totalBytes)} · ${segments.toLocaleString("en-US")} searchable segments`}
            </>
          ) : undefined
        }
        actions={
          <>
            <Button variant="secondary" icon={<Upload size={14} />} onClick={() => openAdd("upload")}>
              Upload MP4
            </Button>
            <Button variant="primary" icon={<Plus size={15} />} onClick={() => openAdd()}>
              Add video
            </Button>
          </>
        }
      />

      {videos.length === 0 && business ? (
        <EmptyState
          icon={<Cctv size={22} />}
          title="Camera clips land here"
          body="Every Live alert saves a short clip to this Library and makes it searchable, so you can ask what your cameras saw. You can add videos by link or upload too."
          action={
            <Button variant="primary" icon={<Cctv size={15} />} href="/live">
              Open Live
            </Button>
          }
        />
      ) : videos.length === 0 ? (
        <EmptyState
          icon={<Clapperboard size={22} />}
          title="Add your first video"
          body={
            <>
              Paste a YouTube link, a whole channel, or upload an MP4. Indexing costs {usd(METER.video_minutes_indexed.priceMicro)} per minute of video and you only
              pay once it finishes. Your $5 of free credit covers about {Math.round(5_000_000 / METER.video_minutes_indexed.priceMicro)} minutes.
            </>
          }
          action={
            <Button variant="primary" icon={<Plus size={15} />} onClick={() => openAdd()}>
              Add video
            </Button>
          }
        />
      ) : (
        <>
          <Tabs<Tab>
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "all", label: "All", count: videos.length },
              ...(cameras.length ? [{ value: "cameras" as Tab, label: "Camera clips", count: cameras.length }] : []),
              { value: "indexing", label: "Indexing", count: active.length },
              { value: "failed", label: "Failed", count: failed.length },
            ]}
          />
          {rows.length === 0 ? (
            <div className="py-12 text-center text-[13.5px] text-ink-3">
              {tab === "indexing" ? "Nothing is indexing right now." : tab === "cameras" ? "No camera clips yet." : "No failed videos. Every link downloaded fine."}
            </div>
          ) : (
            <table className="w-full table-fixed border-collapse">
              <colgroup>
                <col />
                <col className="w-[84px]" />
                <col className="w-[208px]" />
                <col className="w-[84px]" />
                <col className="w-[92px]" />
                <col className="w-[96px]" />
              </colgroup>
              <thead>
                <tr>
                  <Th>Video</Th>
                  <Th align="right">Length</Th>
                  <Th>Status</Th>
                  <Th align="right">Segments</Th>
                  <Th align="right">Size</Th>
                  <Th align="right">Added</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((v) => {
                  // addedAt is on the account's clock (a test clock can move it ahead).
                  const added = v.addedAt;
                  const nowAcct = now + state.account.clockOffsetMs;
                  return (
                    <tr
                      key={v.id}
                      onClick={() => router.push(`/library/${v.id}`)}
                      className={cx("cursor-pointer transition-colors hover:bg-wash/70", isActive(v) && "bg-accent-tint/40")}
                    >
                      <Td className="h-[64px]">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="w-[88px] shrink-0">
                            <Thumb src={mediaUrl(v.thumbUrl) ?? (v.status === "ready" ? posterOf(v.id) : undefined)} />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-medium text-ink">{v.title}</div>
                            <div className="mt-0.5 flex items-center gap-1.5 truncate text-[12.5px] text-ink-3">
                              {v.origin === "live" && <Cctv size={12} className="shrink-0" />}
                              {hostOf(v)}
                              {v.client ? ` · ${v.client}` : ""}
                              {v.status === "failed" && v.error ? <span className="text-bad"> · {v.error}</span> : null}
                            </div>
                          </div>
                        </div>
                      </Td>
                      <Td align="right" className="text-ink-2">
                        {duration(v.durationS)}
                      </Td>
                      <Td>
                        <VideoStatus video={v} onRetry={() => retryVideo(v.id)} />
                      </Td>
                      <Td align="right" className="text-ink-2">
                        {v.status === "ready" ? segmentsOf(v) : v.status === "indexing" ? `${Math.ceil(v.progress * segmentsOf(v))} / ${segmentsOf(v)}` : "—"}
                      </Td>
                      <Td align="right" className="text-ink-2">
                        {bytes(v.sizeBytes)}
                      </Td>
                      <Td align="right" className="text-ink-2">
                        {nowAcct - added < 6 * 3600_000 ? ago(added, nowAcct) : dateShort(added)}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}

      <AddVideoModal open={addOpen} onClose={() => setAddOpen(false)} resumePending={resumePending} initialMode={addMode} />
    </>
  );
}
