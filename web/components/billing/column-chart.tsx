"use client";

import { useEffect, useRef, useState } from "react";
import { dateShort } from "@/lib/format";

export type Column = { t: number; value: number; label: string; sub?: string };

/**
 * Single-series column chart: bars ≤ 24px, 4px rounded tops, square at the
 * baseline, 2px surface gap, per-bar hover tooltip, recessive axes.
 */
export function ColumnChart({ data, color, height = 160, format }: { data: Column[]; color: string; height?: number; format: (v: number) => string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(480);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver((e) => setW(Math.max(240, Math.round(e[0].contentRect.width))));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const pad = { l: 40, r: 8, t: 10, b: 22 };
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const max = Math.max(...data.map((d) => d.value), 0) || 1;
  const step = nice(max / 3);
  const yMax = Math.ceil(max / step) * step || step;
  const band = iw / Math.max(1, data.length);
  const bw = Math.min(24, Math.max(4, band - 2));
  const y = (v: number) => pad.t + ih - (v / yMax) * ih;
  const ticks = [0, yMax / 2, yMax];
  const labelEvery = Math.ceil(data.length / 6);

  return (
    <div ref={wrap} className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height} className="block" role="img" aria-label="Usage per day">
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(v)} y2={y(v)} stroke={v === 0 ? "#c2c7d1" : "#eceef2"} />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="fill-ink-3 text-[10.5px] tnum">
              {format(v)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = pad.l + band * i + band / 2;
          const h = Math.max(d.value > 0 ? 2 : 0, ih - (y(d.value) - pad.t));
          const top = pad.t + ih - h;
          const r = Math.min(4, h, bw / 2);
          const x0 = cx - bw / 2;
          const path =
            h <= 0
              ? ""
              : `M${x0},${pad.t + ih}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${pad.t + ih}Z`;
          return (
            <g key={d.t} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + band * i} y={pad.t} width={band} height={ih} fill="transparent" />
              {path && <path d={path} fill={color} opacity={hover == null || hover === i ? 1 : 0.45} />}
              {i % labelEvery === 0 && (
                <text x={cx} y={height - 6} textAnchor="middle" className="fill-ink-3 text-[10.5px]">
                  {dateShort(d.t)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover != null && data[hover] && (
        <div
          className="pointer-events-none absolute z-10 rounded-md bg-white px-2.5 py-1.5 text-[12px] shadow-pop"
          style={{ left: Math.min(pad.l + band * hover + band / 2 + 8, w - 150), top: 0 }}
        >
          <div className="text-ink-3">{dateShort(data[hover].t)}</div>
          <div className="font-medium text-ink tnum">{data[hover].label}</div>
          {data[hover].sub && <div className="text-ink-2 tnum">{data[hover].sub}</div>}
        </div>
      )}
    </div>
  );
}

function nice(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (v <= m * p) return m * p;
  return 10 * p;
}
