"use client";

import { LibraryLogs, useOperationsLogs } from "@/components/ask/operations-log";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Cctv, Clapperboard, Plus, Upload } from "lucide-react";
import { errorMessage, useStore } from "@/lib/store";
import { segmentsOf } from "@/lib/library";
import { companyForPreset } from "@/lib/company-workspaces";
import Link from "next/link";
import { apiFetch, ApiError, mediaUrl, posterOf } from "@/lib/api";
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

type LibraryDocument = { title: string; publisher: string; edition: string; kind: string; pages: number; first_page: string };
type Tab = "logs" | "documents" | "all" | "cameras" | "indexing" | "failed";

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
  const [tab, setTab] = useState<Tab>(params.get("view") === "logs" ? "logs" : params.get("view") === "documents" ? "documents" : "all");
  const logIndex = useOperationsLogs(state.account.id);
  const logs = logIndex?.logs ?? [];
  const [documents, setDocuments] = useState<LibraryDocument[]>([]);
  const [documentError, setDocumentError] = useState("");
  useEffect(() => {
    let active = true;
    setDocuments([]);
    setDocumentError("");
    if (companyForPreset(state.preset)) apiFetch<{documents: LibraryDocument[]}>("/v1/workspace/documents")
      .then(d => { if (active) setDocuments(d.documents); })
      .catch(e => { if (active) setDocumentError(e.message); });
    return () => { active = false; };
  }, [state.account.id, state.preset]);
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

      {videos.length === 0 && !logs.length && tab !== "logs" && business ? (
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
      ) : videos.length === 0 && !logs.length && tab !== "logs" ? (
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
              ...(logs.length || tab === "logs" ? [{ value: "logs" as Tab, label: "Operations logs", count: logs.length }] : []),
              ...(documents.length || tab === "documents" ? [{ value: "documents" as Tab, label: "Documents & photos", count: documents.length }] : []),
              { value: "indexing", label: "Indexing", count: active.length },
              { value: "failed", label: "Failed", count: failed.length },
            ]}
          />
          {tab === "logs" ? <>{logIndex?.error && <p role="alert">{logIndex.error}</p>}<LibraryLogs key={state.account.id} logs={logs} /></> : tab === "documents" ? (
            <div data-testid="library-documents" className="divide-y divide-line">
              {documents.map(d => <Link key={d.first_page} href={"/ask?evidence=" + d.first_page} className="flex items-center justify-between gap-4 py-4 text-sm hover:text-accent">
                <span><strong>{d.title}</strong><span className="mt-1 block text-xs text-ink-2">{d.publisher} · {d.edition}</span></span>
                <span className="shrink-0 text-xs text-ink-2">{d.pages} {d.kind === "image" ? "photos" : "indexed pages"}</span>
              </Link>)}
              {!documents.length && <p role="status" className="py-6 text-sm text-ink-2">{documentError || "No indexed documents or photos in this account."}</p>}
            </div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-[13.5px] text-ink-3">
              {tab === "indexing" ? "Nothing is indexing right now." : tab === "cameras" ? "No camera clips yet." : "No failed videos. Every link downloaded fine."}
            </div>
          ) : (
            <table className="w-full table-fixed border-collapse" data-tour="library-list">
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
