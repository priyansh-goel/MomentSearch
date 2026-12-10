"use client";

import { useEffect, useRef, useState } from "react";
import { Check, FileVideo, Link2, ListVideo, UploadCloud } from "lucide-react";
import { errorMessage, useStore } from "@/lib/store";
import { indexCostMicro, minutesBilled, METER } from "@/lib/meters";
import { segmentCount } from "@/lib/library";
import { ApiError, type InsufficientCreditError } from "@/lib/api";
import { bytes, duration, usd } from "@/lib/format";
import type { PendingIngest } from "@/lib/types";
import { Button, cx, inputCls, Modal, Segmented, Spinner } from "@/components/ui/ui";
import { Thumb } from "@/components/ui/thumb";
import { toast } from "@/components/ui/toast";
import { InsufficientCredit } from "@/components/billing/insufficient-credit";

/** `indexedId`: this video is already in the library, so adding it again is free and does nothing. */
type Candidate = PendingIngest & { key: string; selected: boolean; indexedId?: string };

/** Links that work well in a demo: one MKBHD review, and a whole channel. */
// The review is not in the staged demo library, and at 12.8 min ($0.26) more than the demo's $0.04 left: the spend-cap beat.
const TRY_VIDEO = "https://www.youtube.com/watch?v=_xjxwl1zLMc";
const TRY_CHANNEL = "https://www.youtube.com/@ShortCircuit";
const CHANNEL_LIMIT = 10;

const costOf = (c: Pick<Candidate, "durationS" | "estimateMicro">) => c.estimateMicro ?? indexCostMicro(c.durationS);

function hostOf(url: string) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function titleFromFile(name: string) {
  const t = name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Read an MP4's length in the browser, so the estimate is real before anything uploads. */
function probeFile(url: string): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    const done = (d: number) => {
      v.removeAttribute("src");
      v.load();
      resolve(d);
    };
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : 0);
    v.onerror = () => done(0);
    v.src = url;
  });
}

export function AddVideoModal({
  open,
  onClose,
  resumePending,
  initialMode = "link",
}: {
  open: boolean;
  onClose: () => void;
  resumePending?: boolean;
  initialMode?: "link" | "upload";
}) {
  const { state, balanceMicro, canAfford, startIngest, previewLink, pendingIngest, setPendingIngest } = useStore();
  const [mode, setMode] = useState<"link" | "upload">("link");
  const [url, setUrl] = useState("");
  const [phase, setPhase] = useState<"idle" | "checking" | "preview">("idle");
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState(false);
  const [items, setItems] = useState<Candidate[]>([]);
  const [blocked, setBlocked] = useState<{ error?: InsufficientCreditError | null } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [client, setClient] = useState<string>("");
  const [resumeNote, setResumeNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const checkSeq = useRef(0);

  const clients = state.account.kind === "agency" ? state.account.children : [];

  // Reset each time it opens. If a 402'd ingest is waiting, show it again.
  useEffect(() => {
    if (!open) return;
    setError(null);
    setDragging(false);
    setStarting(false);
    setUploadPct(null);
    setResumeNote(null);
    setFile(null);
    const p = resumePending ? pendingIngest : undefined;
    if (p && p.origin === "link") {
      setMode("link");
      setUrl(p.url);
      setClient(p.client ?? "");
      setItems([{ ...p, key: "pending", selected: true }]);
      setChannel(false);
      setPhase("preview");
      setBlocked(canAfford(p.estimateMicro ?? indexCostMicro(p.durationS)) ? null : {});
    } else {
      // A file can't survive the trip to Checkout, so an upload starts over (with a note).
      if (p && p.origin === "upload") setResumeNote(`Pick “${p.title}” again to upload it. Your credit is ready.`);
      setMode(p ? "upload" : initialMode);
      setUrl("");
      setClient(p?.client ?? "");
      setItems([]);
      setChannel(false);
      setPhase("idle");
      setBlocked(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Free the local preview of an upload.
  useEffect(() => {
    return () => {
      if (fileUrl) URL.revokeObjectURL(fileUrl);
    };
  }, [fileUrl]);

  const selected = items.filter((i) => i.selected);
  const totalS = selected.reduce((a, i) => a + i.durationS, 0);
  const totalMin = selected.reduce((a, i) => a + (i.indexedId ? 0 : minutesBilled(i.durationS)), 0);
  const allIndexed = selected.length > 0 && selected.every((i) => i.indexedId);
  const totalCost = selected.reduce((a, i) => a + costOf(i), 0);
  const unitLabel = usd(METER.video_minutes_indexed.priceMicro);

  const check = async (value = url) => {
    const v = value.trim();
    setBlocked(null);
    if (!/^https?:\/\/\S+\.\S+/i.test(v)) {
      setError("That doesn't look like a link. Paste a YouTube video, channel, or playlist link, or any page with a video on it.");
      return;
    }
    setError(null);
    setPhase("checking");
    const seq = ++checkSeq.current;
    const isList = /\/@|\/channel\/|\/c\/|\/user\/|playlist|list=/i.test(v);
    try {
      const res = await previewLink(v, { limit: isList ? CHANNEL_LIMIT : undefined, client: client || undefined });
      if (seq !== checkSeq.current) return;
      if (!res.items?.length) {
        setPhase("idle");
        setError("No videos found at that link. Check that it's public, then try again.");
        return;
      }
      const inLibrary = (extId: string) => (extId ? state.videos.find((v) => v.status !== "failed" && v.sourceUrl?.includes(extId))?.id : undefined);
      setItems(
        res.items.map((i) => ({
          key: i.external_id || i.url,
          indexedId: i.already_indexed_video_id ?? inLibrary(i.external_id),
          url: i.url,
          title: i.title,
          durationS: i.duration_s,
          channel: i.channel,
          origin: "link" as const,
          thumbUrl: i.thumbnail_url ?? undefined,
          estimateMicro: inLibrary(i.external_id) ? 0 : i.estimate_micro,
          selected: res.items.length === 1 || !inLibrary(i.external_id),
        })),
      );
      setChannel(isList || res.items.length > 1);
      setPhase("preview");
    } catch (e) {
      if (seq !== checkSeq.current) return;
      setPhase("idle");
      setError(errorMessage(e, "We couldn't read that link."));
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBlocked(null);
    setResumeNote(null);
    if (!/\.mp4$/i.test(f.name) && f.type !== "video/mp4") {
      setError("Only MP4 files work for now. Export your video as H.264 MP4 and try again.");
      return;
    }
    setError(null);
    const objectUrl = URL.createObjectURL(f);
    const durationS = Math.round(await probeFile(objectUrl));
    if (!durationS) {
      URL.revokeObjectURL(objectUrl);
      setError("We couldn't read that file's length. Make sure it's a playable MP4.");
      return;
    }
    setFile(f);
    setFileUrl(objectUrl);
    setItems([
      {
        key: "upload",
        url: `upload://${f.name}`,
        title: titleFromFile(f.name),
        durationS,
        channel: "Uploaded file",
        origin: "upload",
        sizeBytes: f.size,
        selected: true,
      },
    ]);
    setChannel(false);
    setPhase("preview");
  };

  /** What we send, and what we keep if Checkout has to happen first. */
  const pendingOf = (): PendingIngest => {
    const c = client || undefined;
    if (!channel) {
      const { key: _k, selected: _s, ...one } = selected[0];
      void _k;
      void _s;
      return { ...one, client: c };
    }
    const all = selected.length === items.length;
    return {
      url: url.trim(),
      title: `${selected.length} ${selected.length === 1 ? "video" : "videos"} from ${items[0]?.channel || hostOf(url)}`,
      durationS: totalS,
      channel: items[0]?.channel ?? "",
      origin: "link",
      estimateMicro: totalCost,
      thumbUrl: selected[0]?.thumbUrl,
      count: selected.length,
      ...(all ? { limit: items.length } : { itemUrls: selected.map((i) => i.url) }),
      client: c,
    };
  };

  const start = async () => {
    if (!selected.length || starting) return;
    const p = pendingOf();
    // An upload is checked here first, so a big file isn't sent just to be refused.
    if (p.origin === "upload" && !canAfford(totalCost)) {
      setPendingIngest(p);
      setBlocked({});
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const out = await startIngest(p, { file: file ?? undefined, onProgress: p.origin === "upload" ? (f) => setUploadPct(f) : undefined });
      const queued = out.queued.length;
      if (!queued && out.already_indexed.length) {
        toast({ title: "Already in your library", description: `“${out.already_indexed[0].title}” is indexed, so nothing was charged.` });
      } else {
        toast({
          tone: "success",
          title: queued > 1 ? `Indexing ${queued} videos` : "Indexing started",
          description: queued > 1 ? "Each one is billed when it finishes." : `“${out.queued[0]?.title ?? p.title}” is billed when it's ready.`,
        });
      }
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.insufficient) {
        setPendingIngest(p);
        setBlocked({ error: e.insufficient });
      } else {
        setError(errorMessage(e, "Indexing didn't start."));
      }
    } finally {
      setStarting(false);
      setUploadPct(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={640}
      title="Add video"
      description="Paste a link from YouTube or most other video sites, or upload an MP4. Only add footage you own or have cleared."
      footer={
        phase === "preview" && !blocked ? (
          <>
            <div className="mr-auto text-[12.5px] text-ink-2">
              {state.account.hasCard ? "Card saved. Usage past your credit goes on your invoice." : <>Credit left <span className="font-medium text-ink tnum">{usd(balanceMicro, { decimals: 3 })}</span></>}
            </div>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            {allIndexed ? (
              <Button variant="primary" href={`/library/${selected[0].indexedId}`}>
                Open video
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void start()} disabled={!selected.length} loading={starting}>
                {uploadPct !== null
                  ? `Uploading ${Math.round(uploadPct * 100)}%`
                  : starting
                    ? "Starting"
                    : `${selected.length > 1 ? `Index ${selected.length} videos` : "Start indexing"} · ${usd(totalCost)}`}
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      <div className="mb-4">
        <Segmented
          value={mode}
          onChange={(m) => {
            setMode(m);
            setPhase("idle");
            setItems([]);
            setFile(null);
            setError(null);
            setBlocked(null);
          }}
          options={[
            { value: "link", label: <><Link2 size={13} /> Paste a link</> },
            { value: "upload", label: <><UploadCloud size={13} /> Upload MP4</> },
          ]}
        />
      </div>

      {clients.length > 0 && (
        <label className="mb-4 flex items-center gap-2 text-[13px] text-ink-2">
          Bill to
          <select
            value={client}
            onChange={(e) => {
              setClient(e.target.value);
              if (phase === "preview" && mode === "link") setPhase("idle");
            }}
            className="h-8 rounded-md bg-white px-2 text-[13px] text-ink shadow-btn outline-none"
          >
            <option value="">{state.account.name} (agency)</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {resumeNote && <div className="mb-3 rounded-md bg-accent-tint px-3 py-2 text-[13px] text-accent-ink">{resumeNote}</div>}

      {mode === "link" && (
        <div>
          <div className="flex gap-2">
            <input
              className={cx(inputCls, "font-mono text-[13px]")}
              placeholder="https://www.youtube.com/watch?v=…"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (phase === "preview") setPhase("idle");
                setBlocked(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && void check()}
              aria-label="Video link"
              autoFocus
            />
            <Button variant="secondary" onClick={() => void check()} loading={phase === "checking"} disabled={!url.trim()}>
              Check link
            </Button>
          </div>
          {phase === "idle" && !error && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
              <span>Try</span>
              <button
                onClick={() => {
                  setUrl(TRY_VIDEO);
                  void check(TRY_VIDEO);
                }}
                className="rounded bg-wash px-1.5 py-0.5 font-mono text-[12px] text-ink-2 hover:bg-wash-2 hover:text-ink"
              >
                {TRY_VIDEO.replace("https://www.", "")}
              </button>
              <span>or a whole channel</span>
              <button
                onClick={() => {
                  setUrl(TRY_CHANNEL);
                  void check(TRY_CHANNEL);
                }}
                className="rounded bg-wash px-1.5 py-0.5 font-mono text-[12px] text-ink-2 hover:bg-wash-2 hover:text-ink"
              >
                {TRY_CHANNEL.replace("https://www.", "")}
              </button>
            </div>
          )}
          {phase === "checking" && (
            <div className="mt-3 flex items-center gap-2.5 rounded-md bg-wash px-3 py-2.5 text-[12.5px] text-ink-2">
              <Spinner className="text-ink-3" />
              <span className="font-mono text-[12px] text-ink-2">yt-dlp --dump-json --flat-playlist {hostOf(url) || "…"}</span>
              <span className="ml-auto text-ink-3">Reading video details</span>
            </div>
          )}
        </div>
      )}

      {mode === "upload" && phase !== "preview" && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void onFile(e.dataTransfer.files?.[0]);
          }}
          className={cx(
            "flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-9 text-center transition-colors",
            dragging ? "border-accent bg-accent-tint" : "border-line-2 bg-wash/50",
          )}
        >
          <FileVideo size={22} className="text-ink-3" />
          <div className="mt-2 text-[14px] font-medium text-ink">Drop an MP4 here</div>
          <div className="mt-0.5 text-[12.5px] text-ink-2">Up to 4 GB. It goes to your MomentSearch server, not a third-party cloud.</div>
          <div className="mt-4 flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>
              Choose file
            </Button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="video/mp4"
            className="hidden"
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      )}

      {error && <div className="mt-2.5 text-[13px] text-bad">{error}</div>}

      {phase === "preview" && items.length > 0 && (
        <div className="mt-4">
          {channel ? (
            <ChannelPreview items={items} setItems={setItems} />
          ) : (
            <SinglePreview item={items[0]} previewSrc={items[0].origin === "upload" ? (fileUrl ?? undefined) : undefined} />
          )}
          <div className="mt-3 flex items-baseline justify-between gap-4 border-t border-line pt-3 text-[13px]">
            {allIndexed ? (
              <span className="text-ink-2">Already indexed, so there&apos;s nothing to pay.</span>
            ) : (
              <span className="text-ink-2">
                <span className="tnum text-ink">{totalMin.toFixed(1)} min</span> × {unitLabel} = <span className="font-medium tnum text-ink">{usd(totalCost)}</span>
                <span className="text-ink-3"> · billed only when indexing finishes</span>
              </span>
            )}
            <span className="shrink-0 text-ink-3 tnum">{duration(totalS)} of video</span>
          </div>
          {blocked && (
            <InsufficientCredit
              className="mt-4"
              error={blocked.error}
              needMicro={totalCost}
              leftMicro={balanceMicro}
              what={selected.length > 1 ? `These ${selected.length} videos` : "This video"}
              returnTo="/library?resume=1"
            />
          )}
          {blocked && (
            <div className="mt-3 text-[12.5px] text-ink-3">
              {items[0]?.origin === "upload"
                ? "After you top up you'll come back here. Pick the file again to upload it."
                : "We saved this video. After you top up you'll come back here and indexing starts on its own."}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function SinglePreview({ item, previewSrc }: { item: Candidate; previewSrc?: string }) {
  return (
    <div className="flex gap-4">
      <div className="w-[168px] shrink-0">
        {previewSrc ? (
          <div className="relative overflow-hidden rounded-md bg-black" style={{ aspectRatio: "16 / 9" }}>
            <video src={`${previewSrc}#t=0.5`} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover" />
          </div>
        ) : (
          <Thumb src={item.thumbUrl} />
        )}
      </div>
      <div className="min-w-0 flex-1 py-0.5">
        <div className="text-[15px] font-semibold leading-5 text-ink">{item.title}</div>
        <div className="mt-1 text-[13px] text-ink-2">
          {item.channel && `${item.channel} · `}
          {duration(item.durationS)}
          {item.sizeBytes ? ` · ${bytes(item.sizeBytes)}` : ""}
        </div>
        <div className="mt-2 truncate font-mono text-[12px] text-ink-3">{item.origin === "upload" ? item.url.replace("upload://", "") : item.url}</div>
        <div className="mt-2 flex items-center gap-1.5 text-[12.5px] text-ok">
          <Check size={13} /> {item.indexedId ? "Already in your library" : item.count && item.count > 1 ? `${item.count} videos` : `${segmentCount(item.durationS)} segments of 8 seconds`}
        </div>
      </div>
    </div>
  );
}

function ChannelPreview({ items, setItems }: { items: Candidate[]; setItems: (fn: (c: Candidate[]) => Candidate[]) => void }) {
  const all = items.every((i) => i.selected);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
          <ListVideo size={15} className="text-ink-3" />
          Latest {items.length} {items.length === 1 ? "video" : "videos"} from {items[0]?.channel}
        </div>
        <button
          onClick={() => setItems((cur) => cur.map((i) => ({ ...i, selected: !all })))}
          className="text-[12.5px] font-medium text-accent hover:text-accent-hover"
        >
          {all ? "Clear all" : "Select all"}
        </button>
      </div>
      <div className="thin-scroll max-h-[260px] overflow-y-auto rounded-lg border border-line">
        {items.map((i) => (
          <label key={i.key} className="flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2 last:border-b-0 hover:bg-wash/60">
            <input
              type="checkbox"
              checked={i.selected}
              onChange={() => setItems((cur) => cur.map((c) => (c.key === i.key ? { ...c, selected: !c.selected } : c)))}
              className="h-3.5 w-3.5 accent-[#5546ff]"
            />
            <div className="w-14 shrink-0">
              <Thumb src={i.thumbUrl} rounded />
            </div>
            <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{i.title}</span>
            <span className="w-12 text-right text-[12.5px] text-ink-2 tnum">{duration(i.durationS)}</span>
            <span className="w-14 text-right text-[12.5px] text-ink-2 tnum">{i.indexedId ? "Indexed" : usd(costOf(i))}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
