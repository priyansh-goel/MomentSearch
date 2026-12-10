"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Cctv, ChevronRight, Clapperboard, ExternalLink, MessageSquareText, Play, Scissors, Search, X } from "lucide-react";
import { toastError, useStore } from "@/lib/store";
import { SEGMENT_S, segmentsOf, type TranscriptLine } from "@/lib/library";
import { indexCostMicro, METER, minutesBilled } from "@/lib/meters";
import { ApiError, apiFetch, mediaUrl, posterOf } from "@/lib/api";
import { bytes, dateTime, duration, usd } from "@/lib/format";
import type { VideoRow } from "@/lib/types";
import { Button, CopyId, EmptyState, KV, Section, Spinner, cx, inputCls } from "@/components/ui/ui";
import { Thumb } from "@/components/ui/thumb";
import { Player } from "@/components/ui/player";
import { toast } from "@/components/ui/toast";
import { Filmstrip, lineAt } from "@/components/library/filmstrip";
import { VideoStatus, isActive } from "@/components/library/video-status";

export default function VideoPage() {
  const { id } = useParams<{ id: string }>();
  const { state } = useStore();
  const video = state.videos.find((v) => v.id === id);

  if (!video) {
    return (
      <>
        <Crumb title="Not found" />
        <EmptyState
          icon={<Clapperboard size={22} />}
          title="This video isn't in your library"
          body="It may have been removed, or the link points to a different account. Go back to the library to see what's indexed."
          action={<Button href="/library">Back to library</Button>}
        />
      </>
    );
  }
  return <VideoDetail key={video.id} video={video} />;
}

function Crumb({ title }: { title: string }) {
  return (
    <div className="mb-3 flex items-center gap-1 text-[13px] text-ink-2">
      <Link href="/library" className="font-medium text-accent hover:text-accent-hover">
        Library
      </Link>
      <ChevronRight size={14} className="text-ink-3" />
      <span className="truncate">{title}</span>
    </div>
  );
}

function hostOf(v: VideoRow) {
  if (v.origin === "live") return "Live camera";
  if (v.origin === "upload") return "Uploaded MP4";
  try {
    return new URL(v.sourceUrl).host.replace(/^www\./, "");
  } catch {
    return v.sourceUrl;
  }
}

function VideoDetail({ video }: { video: VideoRow }) {
  const { state, exportClip, retryVideo, topUp } = useStore();
  const router = useRouter();
  const ready = video.status === "ready";

  // Moments people asked about in this video (from Ask history), one marker per start time.
  const moments = useMemo(() => {
    const seen = new Map<number, { id: string; startS: number; endS: number; transcript: string }>();
    for (const a of state.answers)
      for (const m of a.moments)
        if (m.video_id === video.id && !seen.has(m.start_s)) seen.set(m.start_s, { id: `${m.video_id}:${m.start_s}`, startS: m.start_s, endS: m.end_s, transcript: m.transcript ?? "" });
    return [...seen.values()].sort((a, b) => a.startS - b.startS);
  }, [state.answers, video.id]);

  // The real transcript: one line per indexed 8-second segment.
  const [raw, setRaw] = useState<{ start_s: number; end_s: number; transcript: string; thumbnail_url?: string | null }[] | null>(null);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    setTranscriptError(null);
    apiFetch<{ data: { start_s: number; end_s: number; transcript: string; thumbnail_url?: string | null }[] }>(`/v1/videos/${video.id}/transcript`).then(
      (r) => live && setRaw(r.data ?? []),
      (e) => live && setTranscriptError(e instanceof ApiError ? e.message : "Couldn't load the transcript."),
    );
    return () => {
      live = false;
    };
  }, [ready, video.id]);
  const lines = useMemo<TranscriptLine[]>(
    () =>
      (raw ?? [])
        .filter((l) => l.transcript?.trim())
        .map((l) => ({
          startS: l.start_s,
          endS: l.end_s,
          text: l.transcript.trim(),
          thumbUrl: mediaUrl(l.thumbnail_url),
          momentId: moments.find((m) => l.start_s >= m.startS - 0.5 && l.start_s < m.endS)?.id,
        })),
    [raw, moments],
  );
  const [sel, setSel] = useState<{ start: number; end: number }>(() =>
    moments[0] ? { start: moments[0].startS, end: moments[0].endS } : { start: 0, end: Math.min(16, video.durationS) },
  );
  const [t, setT] = useState(sel.start);
  const lastT = useRef(0);
  const onTime = useCallback((s: number) => {
    const q = Math.floor(s * 4);
    if (q !== lastT.current) {
      lastT.current = q;
      setT(s);
    }
  }, []);
  const [query, setQuery] = useState("");
  const [exporting, setExporting] = useState(false);
  const [play, setPlay] = useState({ n: 0, auto: false });
  const playerRef = useRef<HTMLDivElement>(null);

  const caption = lines
    .filter((l) => l.startS < sel.end && l.startS >= sel.start - 6)
    .map((l) => l.text)
    .join(" ");
  const ledgerRow = state.ledger.find((r) => r.id === video.usageId);
  const indexCost = ledgerRow?.costMicro ?? video.estimateMicro ?? indexCostMicro(video.durationS);
  const segs = segmentsOf(video);
  const storageMonthly = Math.round((video.sizeBytes / 1e9) * METER.storage_gb_months.priceMicro);
  const len = Math.round(sel.end - sel.start);

  const select = (s: { start: number; end: number }, auto = true) => {
    setSel(s);
    setT(s.start);
    setPlay((p) => ({ n: p.n + 1, auto }));
  };

  const doExport = async () => {
    setExporting(true);
    try {
      const { clip, free } = await exportClip(video.id, sel.start, sel.end);
      if (free) {
        toast({
          title: "Already exported today, so this one's free",
          description: "You exported this exact range today, so it isn't billed again.",
          action: { label: "View clips", onClick: () => router.push("/clips") },
        });
      } else {
        toast({
          tone: "success",
          title: "Clip exported",
          description: `${duration(clip.start_s)}–${duration(clip.end_s)}, ${bytes(clip.size_bytes)} MP4`,
          action: { label: "View clips", onClick: () => router.push("/clips") },
        });
      }
    } catch (e) {
      if (e instanceof ApiError && e.insufficient) {
        const pack = e.insufficient.suggested_pack_usd || 10;
        toast({ tone: "error", title: "Top up to export this clip", description: "Nothing was charged.", action: { label: "Top up", onClick: () => void topUp(pack, `/library/${video.id}`) } });
      } else toastError(e, "Couldn't export the clip");
    } finally {
      setExporting(false);
    }
  };

  const playLine = (l: TranscriptLine, next?: TranscriptLine) => {
    const m = l.momentId ? moments.find((x) => x.id === l.momentId) : undefined;
    const start = m ? m.startS : l.startS;
    const end = m ? m.endS : Math.min(video.durationS, Math.max(start + 8, Math.min(start + 20, next?.startS ?? start + 12)));
    select({ start, end });
    playerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  return (
    <>
      <Crumb title={video.title} />
      <div className="mb-5 flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h1 className="text-[24px] font-semibold leading-8 tracking-[-0.01em] text-ink">{video.title}</h1>
          <div className="mt-1 flex items-center gap-2 text-[13.5px] text-ink-2">
            <span>{video.channel}</span>
            <span className="text-ink-3">·</span>
            <span className="tnum">{duration(video.durationS)}</span>
            {video.origin === "link" && (
              <>
                <span className="text-ink-3">·</span>
                <span>{hostOf(video)}</span>
              </>
            )}
            <span className="ml-1">
              <VideoStatus video={video} onRetry={() => retryVideo(video.id)} />
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {video.origin === "link" && (
            <Button variant="secondary" icon={<ExternalLink size={14} />} onClick={() => window.open(video.sourceUrl, "_blank", "noopener")}>
              Open source
            </Button>
          )}
          {video.origin === "live" && (
            <Button variant="secondary" icon={<Cctv size={14} />} href="/live">
              Open Live
            </Button>
          )}
          {ready ? (
            <Button variant="primary" icon={<MessageSquareText size={15} />} href={`/ask?video=${video.id}`}>
              Ask about this video
            </Button>
          ) : (
            <Button variant="primary" icon={<MessageSquareText size={15} />} disabled title="Available when indexing finishes">
              Ask about this video
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_360px] gap-8">
        {/* Left: player, filmstrip, selection */}
        <div className="min-w-0">
          <div ref={playerRef}>
            {ready ? (
              <Player
                key={play.n}
                video={{ id: video.id, title: video.title, durationS: video.durationS, mediaUrl: mediaUrl(video.mediaUrl), thumbUrl: mediaUrl(video.thumbUrl) }}
                startS={sel.start}
                endS={sel.end}
                transcript={caption}
                onTime={onTime}
                autoPlay={play.auto}
              />
            ) : (
              <NotReady video={video} onRetry={() => retryVideo(video.id)} />
            )}
          </div>

          {ready && (
            <>
              <div className="mt-4">
                <Filmstrip
                  videoId={video.id}
                  durationS={video.durationS}
                  selection={sel}
                  onSelect={(r) => select(r)}
                  t={t}
                  lines={lines}
                  markers={moments.map((m) => ({ startS: m.startS, endS: m.endS, label: m.transcript || "Asked about" }))}
                />
              </div>
              <div className="mt-3 flex items-center justify-between gap-4 rounded-lg border border-line px-4 py-3">
                <div className="min-w-0 text-[13.5px]">
                  <span className="text-ink-2">Selected </span>
                  <span className="font-medium text-ink tnum">
                    {duration(sel.start)}–{duration(sel.end)}
                  </span>
                  <span className="text-ink-3 tnum"> · {len}s · segments {Math.floor(sel.start / SEGMENT_S) + 1}–{Math.ceil(sel.end / SEGMENT_S)}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button size="sm" variant="ghost" icon={<Play size={13} />} onClick={() => select({ ...sel })}>
                    Play selection
                  </Button>
                  <Button size="sm" variant="primary" icon={<Scissors size={13} />} loading={exporting} onClick={() => void doExport()}>
                    Export clip {duration(sel.start)}–{duration(sel.end)}
                  </Button>
                </div>
              </div>
            </>
          )}

          <div className="mt-10 grid grid-cols-2 gap-10">
            <Section title="Details" className="mb-0">
              <KV
                labelWidth={128}
                rows={[
                  ["Source", video.origin === "live" ? <span className="text-ink-2">Alert clip from {video.channel}</span> : video.origin === "upload" ? <span className="font-mono text-[12.5px] text-ink-2">{video.sourceUrl.replace("upload://", "")}</span> : <CopyId value={video.sourceUrl} display={video.sourceUrl.replace(/^https?:\/\/(www\.)?/, "")} />],
                  ["Channel", video.channel || "—"],
                  ...(video.client ? ([["Client", video.client]] as [string, string][]) : []),
                  ["Length", <span key="l" className="tnum">{duration(video.durationS)}</span>],
                  ["Size", bytes(video.sizeBytes)],
                  ["Added", dateTime(video.addedAt)],
                  ["Indexed", video.readyAt ? dateTime(video.readyAt) : <span className="text-ink-3">Not yet</span>],
                  ["Job", video.jobId ? <CopyId key="j" value={video.jobId} /> : <span className="text-ink-3">—</span>],
                  ["Video ID", <CopyId key="v" value={video.id} />],
                ]}
              />
            </Section>
            <div>
              <Section title="Index" className="mb-8">
                <KV
                  labelWidth={128}
                  rows={[
                    ["Segments", <span key="s" className="tnum">{segs} × {SEGMENT_S} seconds</span>],
                    ["Points", <span key="p" className="tnum">{ready ? segs.toLocaleString("en-US") : "—"} in <span className="font-mono text-[12.5px]">segments</span></span>],
                    ["Vectors", <span key="vv" className="text-ink-2">moment, speech, and keyword (BM25)</span>],
                    ["Embedding", "EmbeddingGemma 2"],
                    ["Transcript", `Whisper large-v3 turbo${video.language ? ` · ${video.language}` : ""}`],
                  ]}
                />
              </Section>
              <Section title="Cost" className="mb-0">
                <KV
                  labelWidth={128}
                  rows={[
                    [
                      "Indexing",
                      ready ? (
                        <span key="i">
                          <span className="font-medium tnum">{usd(indexCost)}</span>
                          <span className="text-ink-3 tnum"> · {minutesBilled(video.durationS).toFixed(1)} min × {usd(METER.video_minutes_indexed.priceMicro)}, once</span>
                        </span>
                      ) : video.status === "failed" ? (
                        <span className="text-ink-3">Not charged. Failed videos are free.</span>
                      ) : (
                        <span className="text-ink-2">Billed when ready · est. {usd(indexCost)}</span>
                      ),
                    ],
                    [
                      "Ledger ID",
                      video.usageId ? (
                        <span key="u" className="flex min-w-0 items-center gap-2">
                          <CopyId value={video.usageId} />
                          <Link href={`/billing/ledger?id=${video.usageId}`} className="shrink-0 text-[12.5px] font-medium text-accent hover:text-accent-hover">
                            View
                          </Link>
                        </span>
                      ) : (
                        <span className="text-ink-3">Written when indexing finishes</span>
                      ),
                    ],
                    ["Storage", <span key="st" className="tnum">{usd(storageMonthly, { decimals: 3 })} per month · {(video.sizeBytes / 1e9).toFixed(3)} GB</span>],
                  ]}
                />
              </Section>
            </div>
          </div>
        </div>

        {/* Right: transcript */}
        <Transcript
          lines={lines}
          ready={ready}
          loading={ready && raw === null && !transcriptError}
          error={transcriptError}
          query={query}
          setQuery={setQuery}
          activeS={t}
          selection={sel}
          onPlay={playLine}
          title={video.title}
        />
      </div>
    </>
  );
}

function NotReady({ video, onRetry }: { video: VideoRow; onRetry: () => void }) {
  const failed = video.status === "failed";
  return (
    <div className="relative overflow-hidden rounded-lg">
      <Thumb src={mediaUrl(video.thumbUrl) ?? posterOf(video.id)} rounded={false} className="opacity-60 grayscale-[35%]" />
      <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0c0e16]/60 px-10 text-center text-white">
        {failed ? (
          <>
            <div className="text-[15px] font-semibold">Indexing failed. You weren&apos;t charged.</div>
            <div className="mt-1 max-w-[420px] text-[13px] text-white/75">{video.error}</div>
            <Button variant="secondary" className="mt-4" onClick={onRetry}>
              Retry indexing
            </Button>
          </>
        ) : (
          <>
            <div className="w-[320px]">
              <VideoStatus video={video} wide onDark />
            </div>
            <div className="mt-3 text-[13px] text-white/75">
              {isActive(video) ? "Search, clips, and the transcript open when indexing finishes. You're billed only then." : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function highlight(text: string, q: string) {
  if (!q.trim()) return text;
  const words = q
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return text;
  const re = new RegExp(`(${words.join("|")})`, "gi");
  return text.split(re).map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-[2px] bg-[#ffe7a8] px-px text-ink">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

function Transcript({
  lines,
  ready,
  loading,
  error,
  query,
  setQuery,
  activeS,
  selection,
  onPlay,
  title,
}: {
  lines: TranscriptLine[];
  ready: boolean;
  loading?: boolean;
  error?: string | null;
  query: string;
  setQuery: (q: string) => void;
  activeS: number;
  selection: { start: number; end: number };
  onPlay: (l: TranscriptLine, next?: TranscriptLine) => void;
  title: string;
}) {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter((w) => w.length > 1);
  const matches = words.length ? lines.filter((l) => words.some((w) => l.text.toLowerCase().includes(w))) : lines;
  const active = lineAt(lines, activeS);
  const listRef = useRef<HTMLOListElement>(null);

  // Keep the selected range in view inside the transcript (the page itself doesn't scroll)
  useEffect(() => {
    const list = listRef.current;
    if (!list || q) return;
    const el = list.querySelector<HTMLElement>(`[data-start="${lines.find((l) => l.startS >= selection.start - 0.5)?.startS ?? 0}"]`);
    if (!el) return;
    const top = el.offsetTop;
    if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - 60) list.scrollTo({ top: Math.max(0, top - 72), behavior: "smooth" });
  }, [selection.start, lines, q]);

  return (
    <aside className="flex max-h-[calc(100vh-150px)] min-h-[520px] flex-col self-start rounded-lg border border-line lg:sticky lg:top-[124px]">
      <div className="border-b border-line px-4 pb-3 pt-3.5">
        <div className="flex items-center justify-between">
          <div className="text-[14px] font-semibold text-ink">Transcript</div>
          <div className="text-[12px] text-ink-3 tnum">{ready ? `${lines.length} lines` : ""}</div>
        </div>
        {ready && (
          <div className="relative mt-2.5">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find words in this video"
              className={cx(inputCls, "h-8 pl-8 pr-8 text-[13px]")}
              aria-label={`Search the transcript of ${title}`}
            />
            {query && (
              <button onClick={() => setQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-3 hover:text-ink" aria-label="Clear search">
                <X size={13} />
              </button>
            )}
          </div>
        )}
        {ready && words.length > 0 && (
          <div className="mt-2 text-[12px] text-ink-2">
            {matches.length ? `${matches.length} ${matches.length === 1 ? "match" : "matches"}. Click one to play it.` : "No exact words match. Try Ask for meaning, not words."}
          </div>
        )}
      </div>
      {!ready ? (
        <div className="px-4 py-6 text-[13px] text-ink-3">The transcript appears when indexing finishes.</div>
      ) : loading ? (
        <div className="flex items-center gap-2 px-4 py-6 text-[13px] text-ink-3">
          <Spinner size={13} /> Loading the transcript
        </div>
      ) : error ? (
        <div className="px-4 py-6 text-[13px] text-bad">{error}</div>
      ) : lines.length === 0 ? (
        <div className="px-4 py-6 text-[13px] text-ink-3">No speech in this video. Ask still finds moments by what&apos;s on screen.</div>
      ) : (
        <ol ref={listRef} className="thin-scroll relative flex-1 overflow-y-auto py-1.5">
          {matches.map((l) => {
            const idx = lines.indexOf(l);
            const isActive = active === l;
            const inSel = l.startS >= selection.start - 0.5 && l.startS < selection.end;
            return (
              <li key={`${l.startS}-${idx}`} data-start={l.startS}>
                <button
                  onClick={() => onPlay(l, lines[idx + 1])}
                  className={cx(
                    "group flex w-full gap-3 border-l-2 px-4 py-1.5 text-left transition-colors",
                    isActive ? "border-playhead bg-wash" : inSel ? "border-accent bg-accent-tint/50" : "border-transparent hover:bg-wash",
                  )}
                >
                  <span className="w-10 shrink-0 pt-px text-[12px] text-ink-3 tnum group-hover:text-accent">{duration(l.startS)}</span>
                  <span className={cx("text-[13px] leading-[19px]", l.momentId ? "text-ink" : "text-ink-2")}>
                    {highlight(l.text, query)}
                    {l.momentId && !q && (
                      <span className="ml-1.5 inline-flex items-center gap-1 align-[1px] text-[11.5px] font-medium text-ink-3">
                        <span className="h-1.5 w-1.5 rounded-full bg-flash" />
                        Asked about
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
