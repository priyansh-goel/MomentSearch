"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { duration } from "@/lib/format";
import { thumbAt, videoFileUrl } from "@/lib/api";
import { cx } from "./ui";

export type PlayerSource = { id: string; title: string; durationS: number; mediaUrl?: string | null; thumbUrl?: string | null };

/**
 * Clip player on the real video file. Seeks to startS, stops at endS, and shows
 * captions from the transcript plus a red playhead on the full-video scrubber.
 *
 * `src` overrides the file (an exported clip). `fileOffsetS` is where that file
 * starts on the source video's timeline, so the scrubber and captions still line up.
 */
export function Player({
  video,
  startS,
  endS,
  transcript,
  n,
  autoPlay = true,
  className,
  onTime,
  src,
  fileOffsetS = 0,
  replay = 0,
}: {
  video: PlayerSource;
  startS: number;
  endS: number;
  transcript?: string;
  n?: number;
  autoPlay?: boolean;
  className?: string;
  onTime?: (t: number) => void;
  src?: string;
  fileOffsetS?: number;
  /** Bump to play the same range again from its start (a citation clicked twice). */
  replay?: number;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(startS);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(false);
  const file = src ?? (video.mediaUrl || videoFileUrl(video.id));
  const key = `${file}-${startS}-${endS}`;
  const toFile = (s: number) => Math.max(0, s - fileOffsetS);
  const fromFile = (s: number) => s + fileOffsetS;

  // New source or range: seek to the start and (try to) play.
  useEffect(() => {
    const el = ref.current;
    setT(startS);
    setPlaying(false);
    setFailed(false);
    setReady(false);
    if (!el) return;
    const begin = () => {
      el.currentTime = toFile(startS);
      setReady(true);
      if (autoPlay) {
        el.play().then(
          () => setPlaying(true),
          () => setPlaying(false), // autoplay blocked: show the play button
        );
      }
    };
    if (el.readyState >= 1) begin();
    else el.addEventListener("loadedmetadata", begin, { once: true });
    return () => el.removeEventListener("loadedmetadata", begin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, autoPlay, replay]);

  // Track the playhead and stop at endS.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const step = () => {
      const el = ref.current;
      if (!el) return;
      const now = fromFile(el.currentTime);
      if (now >= endS) {
        el.pause();
        setT(endS);
        setPlaying(false);
        return;
      }
      setT(now);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, endS, fileOffsetS]);

  useEffect(() => {
    onTime?.(t);
  }, [t, onTime]);

  const play = () => {
    const el = ref.current;
    if (!el) return;
    if (t >= endS - 0.05 || fromFile(el.currentTime) < startS - 0.5) el.currentTime = toFile(startS);
    el.play().then(
      () => setPlaying(true),
      () => setPlaying(false),
    );
  };
  const pause = () => {
    ref.current?.pause();
    setPlaying(false);
  };
  const seek = (s: number) => {
    const el = ref.current;
    const c = Math.max(startS, Math.min(endS, s));
    setT(c);
    if (el) el.currentTime = toFile(c);
  };

  const progress = (t - startS) / Math.max(1, endS - startS);
  const words = (transcript ?? "").split(/\s+/).filter(Boolean);
  const shown = Math.min(words.length, Math.ceil(progress * words.length * 1.08));
  const lineStart = Math.max(0, shown - 9);
  const caption = playing || t > startS ? words.slice(lineStart, shown).join(" ") : "";
  const ended = t >= endS - 0.05;
  const poster = thumbAt(video.id, startS);

  return (
    <div className={cx("overflow-hidden rounded-lg bg-black", className)}>
      <div className="relative bg-black" style={{ aspectRatio: "16 / 9" }}>
        <video
          key={file}
          ref={ref}
          src={file}
          poster={poster}
          preload="metadata"
          playsInline
          muted={muted}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-contain"
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-3">
          <div className="flex items-center gap-2">
            {n !== undefined && (
              <span className="flex h-6 min-w-6 items-center justify-center rounded bg-white px-1.5 text-[12px] font-semibold text-ink tnum">{n}</span>
            )}
            <span className="max-w-[340px] truncate rounded bg-black/45 px-2 py-0.5 text-[12px] font-medium text-white/90 backdrop-blur-sm">{video.title}</span>
          </div>
          <span className="rounded bg-black/45 px-2 py-0.5 text-[12px] font-medium text-white/90 tnum backdrop-blur-sm">
            {duration(startS)}–{duration(endS)}
          </span>
        </div>
        {caption && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-10">
            <span className="rounded bg-black/70 px-2.5 py-1 text-center text-[14px] font-medium leading-5 text-white">{caption}</span>
          </div>
        )}
        {failed ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 px-6 text-center text-white">
            <AlertCircle size={20} className="text-white/70" />
            <div className="text-[13.5px] font-medium">This video file isn&apos;t available.</div>
            <div className="text-[12.5px] text-white/60">The API serves it from /media. Check that the file is still on disk.</div>
          </div>
        ) : (
          !playing && (
            <button
              onClick={play}
              className="absolute inset-0 flex items-center justify-center bg-black/10 transition-colors hover:bg-black/20"
              aria-label={ended ? "Replay clip" : "Play clip"}
            >
              <span className={cx("flex h-12 w-12 items-center justify-center rounded-full bg-white/95 text-ink shadow-pop", !ready && "opacity-80")}>
                {ended ? <RotateCcw size={18} /> : <Play size={18} className="ml-0.5" fill="currentColor" />}
              </span>
            </button>
          )
        )}
      </div>
      <div className="flex items-center gap-3 bg-[#0c0e16] px-3 py-2 text-white">
        <button onClick={() => (playing ? pause() : play())} className="rounded p-1 text-white/85 hover:bg-white/10 hover:text-white" aria-label={playing ? "Pause" : "Play"}>
          {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
        </button>
        <span className="w-[92px] shrink-0 font-mono text-[11.5px] text-white/75 tnum">
          {duration(t)} / {duration(video.durationS)}
        </span>
        <Scrubber durationS={Math.max(video.durationS, endS)} startS={startS} endS={endS} t={t} onSeek={seek} />
        <button onClick={() => setMuted((m) => !m)} className="shrink-0 rounded p-0.5 text-white/60 hover:text-white" aria-label={muted ? "Unmute" : "Mute"}>
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
      </div>
    </div>
  );
}

function Scrubber({ durationS, startS, endS, t, onSeek }: { durationS: number; startS: number; endS: number; t: number; onSeek: (s: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const d = Math.max(1, durationS);
  const pct = (s: number) => `${(s / d) * 100}%`;
  return (
    <div
      ref={ref}
      className="relative h-5 flex-1 cursor-pointer"
      onClick={(e) => {
        const r = ref.current!.getBoundingClientRect();
        onSeek(((e.clientX - r.left) / r.width) * d);
      }}
      role="slider"
      aria-valuemin={0}
      aria-valuemax={d}
      aria-valuenow={Math.round(t)}
      aria-label="Seek"
    >
      <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/15" />
      <div className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/45" style={{ left: pct(startS), width: pct(endS - startS) }} />
      <div className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-playhead" style={{ left: pct(startS), width: pct(Math.max(0, t - startS)) }} />
      <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: pct(t) }} />
    </div>
  );
}
