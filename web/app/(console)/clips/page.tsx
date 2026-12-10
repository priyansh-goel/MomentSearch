"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Scissors } from "lucide-react";
import { toastError, useStore } from "@/lib/store";
import { METER } from "@/lib/meters";
import { ApiError, clipFileUrl, mediaUrl, thumbAt } from "@/lib/api";
import { bytes, dateTime, duration, usd } from "@/lib/format";
import type { Clip } from "@/lib/types";
import { Button, CopyId, EmptyState, PageHeader, Td, Th } from "@/components/ui/ui";
import { Thumb } from "@/components/ui/thumb";
import { Player, type PlayerSource } from "@/components/ui/player";
import { Drawer, KV } from "@/components/ui/ui";
import { toast } from "@/components/ui/toast";

/** Start the browser's download of a clip file. */
function saveFile(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export default function ClipsPage() {
  const { state, exportClip, simNow, topUp } = useStore();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<Clip | null>(null);

  const videoOf = (id: string, fallbackS = 60): PlayerSource => {
    const v = state.videos.find((x) => x.id === id);
    if (v) return { id: v.id, title: v.title, durationS: v.durationS, mediaUrl: mediaUrl(v.mediaUrl), thumbUrl: mediaUrl(v.thumbUrl) };
    return { id, title: "Removed video", durationS: fallbackS };
  };

  const today = new Date(simNow()).toDateString();
  const totals = useMemo(() => {
    const billed = state.clips.length;
    const downloads = state.clips.reduce((a, c) => a + c.downloads, 0);
    return { billed, downloads, free: downloads - billed };
  }, [state.clips]);

  // Downloading asks the API for the clip again: free the same day, a new export on a later day.
  const download = async (c: Clip) => {
    setBusy(c.id);
    try {
      const { clip, free } = await exportClip(c.videoId, c.startS, c.endS);
      saveFile(clipFileUrl(clip.id, true));
      if (free) {
        toast({
          title: "Downloaded again, free",
          description: "You exported this exact range today, so it isn't billed again.",
        });
      } else {
        toast({
          tone: "success",
          title: "Clip exported",
          description: "Saved to your clips.",
        });
      }
    } catch (e) {
      if (e instanceof ApiError && e.insufficient) {
        const pack = e.insufficient.suggested_pack_usd || 10;
        toast({ tone: "error", title: "Top up to export this clip", description: "Nothing was charged.", action: { label: "Top up", onClick: () => void topUp(pack, "/clips") } });
      } else toastError(e, "Couldn't download the clip");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Clips"
        description={
          state.clips.length ? (
            <>
              {totals.billed} {totals.billed === 1 ? "clip" : "clips"} exported. Click one to play it or download it again.
            </>
          ) : undefined
        }
        actions={
          <Button variant="primary" icon={<Scissors size={14} />} href="/ask?mode=clips">
            Find a moment
          </Button>
        }
      />

      {state.clips.length === 0 ? (
        <EmptyState
          icon={<Scissors size={22} />}
          title="No clips yet"
          body="Find a moment on the Ask page or in any video, then export it as an MP4. Your exports show up here."
          action={
            <Button variant="primary" href="/ask?mode=clips">
              Find a moment
            </Button>
          }
        />
      ) : (
        <>
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              <col />
              <col className="w-[76px]" />
              <col className="w-[80px]" />
              <col className="w-[160px]" />
              <col className="w-[140px]" />
            </colgroup>
            <thead>
              <tr>
                <Th>Clip</Th>
                <Th align="right">Length</Th>
                <Th align="right">Size</Th>
                <Th>Exported</Th>
                <Th align="right" />
              </tr>
            </thead>
            <tbody>
              {state.clips.map((c) => {
                const v = videoOf(c.videoId, c.endS);
                const sameDay = new Date(c.createdAt).toDateString() === today;
                return (
                  <tr key={c.id} className="cursor-pointer hover:bg-wash/70" onClick={() => setOpen(c)}>
                    <Td className="h-[60px]">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="w-[80px] shrink-0">
                          <Thumb src={thumbAt(c.videoId, c.startS + 1)} />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-medium text-ink">{v.title}</div>
                          <div className="mt-0.5 text-[12.5px] text-ink-3 tnum">
                            {duration(c.startS)}–{duration(c.endS)}
                            <span> · {c.id}.mp4</span>
                          </div>
                        </div>
                      </div>
                    </Td>
                    <Td align="right" className="text-ink-2">
                      {Math.round(c.endS - c.startS)}s
                    </Td>
                    <Td align="right" className="text-ink-2">
                      {bytes(c.sizeBytes)}
                    </Td>
                    <Td className="text-ink-2 tnum">{dateTime(c.createdAt)}</Td>
                    <Td align="right">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Download size={13} />}
                        loading={busy === c.id}
                        title={sameDay ? "Exported today, so downloading again is free" : "Exported on an earlier day, so this counts as a new export"}
                        onClick={(e) => {
                          e.stopPropagation();
                          void download(c);
                        }}
                      >
                        Download
                      </Button>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-4 max-w-[760px] text-[12.5px] leading-[18px] text-ink-3">
            Each clip is cut with one second of padding on both sides, so it starts and ends on a clean frame. Downloading the same clip again on the same day is free.
          </p>
        </>
      )}

      <ClipDrawer clip={open} onClose={() => setOpen(null)} videoOf={videoOf} onDownload={(c) => void download(c)} onOpenVideo={(id) => router.push(`/library/${id}`)} />
    </>
  );
}

function ClipDrawer({
  clip,
  onClose,
  videoOf,
  onDownload,
  onOpenVideo,
}: {
  clip: Clip | null;
  onClose: () => void;
  videoOf: (id: string, fallbackS?: number) => PlayerSource;
  onDownload: (c: Clip) => void;
  onOpenVideo: (id: string) => void;
}) {
  const { state } = useStore();
  if (!clip) return null;
  const v = videoOf(clip.videoId, clip.endS + 1);
  // Caption from a moment Ask found in this range, if there is one.
  const m = state.answers.flatMap((a) => a.moments).find((x) => x.video_id === clip.videoId && x.start_s >= clip.startS - 2 && x.start_s <= clip.endS);
  const row = state.ledger.find((r) => r.id === clip.usageId);
  const cost = row?.costMicro ?? METER.clip_exports.priceMicro;
  return (
    <Drawer
      open={!!clip}
      onClose={onClose}
      width={600}
      title={`Clip ${duration(clip.startS)}–${duration(clip.endS)}`}
      subtitle={v.title}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenVideo(clip.videoId)}>
            Open video
          </Button>
          <Button variant="primary" icon={<Download size={14} />} onClick={() => onDownload(clip)}>
            Download MP4
          </Button>
        </>
      }
    >
      <Player
        video={v}
        src={mediaUrl(clip.url) ?? clipFileUrl(clip.id)}
        fileOffsetS={Math.max(0, clip.startS - 1)}
        startS={Math.max(0, clip.startS - 1)}
        endS={clip.endS + 1}
        transcript={m?.transcript}
        autoPlay
      />
      <div className="mt-6">
        <KV
          labelWidth={136}
          rows={[
            ["File", <span key="f" className="font-mono text-[12.5px]">{clip.id}.mp4</span>],
            ["Range", <span key="r" className="tnum">{duration(clip.startS)}–{duration(clip.endS)} · {Math.round(clip.endS - clip.startS)}s with 1s padding</span>],
            ["Size", bytes(clip.sizeBytes)],
            ["Exported", dateTime(clip.createdAt)],
            ["Downloads", <span key="d" className="tnum">{clip.downloads}</span>],
            ["Cost", <span key="c">{usd(cost)}{clip.downloads > 1 ? <span className="text-ink-3"> · repeats the same day were free</span> : null}</span>],
            ["Ledger ID", clip.usageId ? <CopyId key="l" value={clip.usageId} /> : <span className="text-ink-3">—</span>],
            [
              "",
              <Link key="v" href={`/billing/ledger?id=${clip.usageId}`} className="text-[13px] font-medium text-accent hover:text-accent-hover">
                View in usage ledger
              </Link>,
            ],
          ]}
        />
      </div>
    </Drawer>
  );
}
