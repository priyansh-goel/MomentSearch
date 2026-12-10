"use client";

import { useRef, useState } from "react";
import type { TranscriptLine } from "@/lib/library";
import { SEGMENT_S } from "@/lib/library";
import { duration } from "@/lib/format";
import { thumbAt } from "@/lib/api";

/**
 * NLE-style timeline: keyframes as a film strip, 8-second segment grid on top,
 * selection drawn in accent, markers for moments, and a red playhead.
 * Click selects a segment, shift-click extends, drag selects a range.
 */
export function Filmstrip({
  videoId,
  durationS,
  selection,
  onSelect,
  t,
  lines,
  markers,
}: {
  videoId: string;
  durationS: number;
  selection: { start: number; end: number };
  onSelect: (s: { start: number; end: number }) => void;
  t?: number;
  lines: TranscriptLine[];
  markers: { startS: number; endS: number; label: string }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const segs = Math.ceil(durationS / SEGMENT_S);
  const [hover, setHover] = useState<{ idx: number; x: number } | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const keyframes = 12;

  const idxAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(0.9999, (clientX - r.left) / r.width));
    return { idx: Math.floor(f * segs), x: clientX - r.left };
  };
  const rangeOf = (a: number, b: number) => ({
    start: Math.min(a, b) * SEGMENT_S,
    end: Math.min(durationS, (Math.max(a, b) + 1) * SEGMENT_S),
  });
  const pct = (s: number) => `${(s / durationS) * 100}%`;

  const shown = drag ? rangeOf(drag.from, drag.to) : selection;
  const hoverLine = hover ? lineAt(lines, hover.idx * SEGMENT_S + SEGMENT_S / 2) : undefined;

  return (
    <div className="select-none">
      <div
        ref={ref}
        className="relative h-[52px] cursor-crosshair overflow-hidden rounded-md bg-black"
        onMouseMove={(e) => {
          const h = idxAt(e.clientX);
          setHover(h);
          if (drag) setDrag({ ...drag, to: h.idx });
        }}
        onMouseLeave={() => {
          setHover(null);
          if (drag) {
            onSelect(rangeOf(drag.from, drag.to));
            setDrag(null);
          }
        }}
        onMouseDown={(e) => {
          const { idx } = idxAt(e.clientX);
          if (e.shiftKey) {
            const anchor = Math.floor(selection.start / SEGMENT_S);
            onSelect(rangeOf(anchor, idx));
            return;
          }
          setDrag({ from: idx, to: idx });
        }}
        onMouseUp={() => {
          if (drag) {
            onSelect(rangeOf(drag.from, drag.to));
            setDrag(null);
          }
        }}
        role="slider"
        aria-label="Timeline. Click a segment, shift-click or drag to select a range."
        aria-valuemin={0}
        aria-valuemax={durationS}
        aria-valuenow={Math.round(selection.start)}
        tabIndex={0}
        onKeyDown={(e) => {
          const cur = Math.floor(selection.start / SEGMENT_S);
          if (e.key === "ArrowRight") onSelect(rangeOf(Math.min(segs - 1, cur + 1), Math.min(segs - 1, cur + 1)));
          if (e.key === "ArrowLeft") onSelect(rangeOf(Math.max(0, cur - 1), Math.max(0, cur - 1)));
        }}
      >
        {/* keyframes */}
        <div className="pointer-events-none absolute inset-0 flex opacity-80">
          {Array.from({ length: keyframes }, (_, i) => (
            <div key={i} className="h-full min-w-0 flex-1 overflow-hidden border-r border-black/60">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={thumbAt(videoId, ((i + 0.5) * durationS) / keyframes)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
            </div>
          ))}
        </div>
        {/* segment grid */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: `repeating-linear-gradient(90deg, transparent 0, transparent calc(${100 / segs}% - 1px), rgb(255 255 255 / 0.14) calc(${100 / segs}% - 1px), rgb(255 255 255 / 0.14) ${100 / segs}%)`,
          }}
        />
        {/* hover segment */}
        {hover && !drag && (
          <div className="pointer-events-none absolute inset-y-0 bg-white/20" style={{ left: pct(hover.idx * SEGMENT_S), width: pct(SEGMENT_S) }} />
        )}
        {/* selection */}
        <div
          className="pointer-events-none absolute inset-y-0 rounded-[3px] border-2 border-accent bg-accent/25 shadow-[0_0_0_1px_rgb(255_255_255/0.5)]"
          style={{ left: pct(shown.start), width: pct(Math.max(1, shown.end - shown.start)) }}
        />
        {/* moment markers */}
        {markers.map((m, i) => (
          <div key={i} className="pointer-events-none absolute top-0 h-1.5 rounded-b-sm bg-flash" style={{ left: pct(m.startS), width: pct(Math.max(4, m.endS - m.startS)) }} title={m.label} />
        ))}
        {/* playhead */}
        {t !== undefined && <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-playhead" style={{ left: pct(t) }} />}
      </div>

      {/* ruler */}
      <div className="relative mt-1.5 h-4 text-[11.5px] text-ink-3 tnum">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <span key={f} className="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full" style={{ left: `${f * 100}%` }}>
            {duration(durationS * f)}
          </span>
        ))}
      </div>

      {/* hover readout */}
      <div className="mt-1 h-5 truncate text-[12.5px] text-ink-2">
        {hover ? (
          <>
            <span className="font-medium text-ink tnum">
              {duration(hover.idx * SEGMENT_S)}–{duration(Math.min(durationS, (hover.idx + 1) * SEGMENT_S))}
            </span>
            <span className="text-ink-3"> · segment {hover.idx + 1} of {segs}</span>
            {hoverLine && <span className="text-ink-2"> · “{hoverLine.text}”</span>}
          </>
        ) : (
          <span className="text-ink-3">Click a segment to select it. Shift-click or drag to select a range. Amber marks are moments that answered past questions.</span>
        )}
      </div>
    </div>
  );
}

export function lineAt(lines: TranscriptLine[], s: number) {
  let found: TranscriptLine | undefined;
  for (const l of lines) {
    if (l.startS <= s) found = l;
    else break;
  }
  return found;
}
