"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { useNow } from "@/lib/useNow";
import { dateShort, dateTime, usd } from "@/lib/format";
import { cx } from "@/components/ui/ui";

type Pt = { t: number; v: number; grant?: number };

const HOUR = 3_600_000;

/**
 * Credit balance across the billing period. One series, step-after line,
 * 10% area wash, crosshair + tooltip, endpoint label, and a table view.
 */
export function BurndownChart({ height = 232 }: { height?: number }) {
  const { state, appliedMicro } = useStore();
  const wall = useNow();
  const simNow = (wall || Date.now()) + state.account.clockOffsetMs;
  const { periodStart, periodEnd } = state.account;
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(720);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver((e) => setW(Math.max(320, Math.round(e[0].contentRect.width))));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const pts = useMemo<Pt[]>(() => {
    const before = state.grants.filter((g) => g.createdAt < periodStart).reduce((a, g) => a + g.amountMicro, 0) - appliedMicro;
    type Ev = { t: number; d: number; grant?: number };
    const evs: Ev[] = [];
    for (const g of state.grants) if (g.createdAt >= periodStart && g.createdAt < periodEnd) evs.push({ t: g.createdAt, d: g.amountMicro, grant: g.amountMicro });
    // bucket usage by hour to keep the path light
    const buckets = new Map<number, number>();
    for (const r of state.ledger) {
      if (r.occurredAt < periodStart || r.occurredAt >= periodEnd) continue;
      const b = Math.floor(r.occurredAt / HOUR) * HOUR + HOUR - 1;
      buckets.set(b, (buckets.get(b) ?? 0) + r.costMicro);
    }
    for (const [t, c] of buckets) evs.push({ t: Math.min(t, simNow), d: -c });
    evs.sort((a, b) => a.t - b.t || (b.grant ?? 0) - (a.grant ?? 0));
    const out: Pt[] = [];
    let v = before;
    if (before > 0 || evs.length === 0) out.push({ t: periodStart, v });
    for (const e of evs) {
      v += e.d;
      out.push({ t: e.t, v, grant: e.grant });
    }
    out.push({ t: Math.max(simNow, out[out.length - 1]?.t ?? simNow), v });
    return out;
  }, [state.grants, state.ledger, periodStart, periodEnd, appliedMicro, simNow]);

  const pad = { l: 44, r: 92, t: 14, b: 26 };
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const maxV = Math.max(1_000_000, ...pts.map((p) => p.v));
  const step = niceStep(maxV / 1_000_000);
  const yMax = Math.ceil(maxV / 1_000_000 / step) * step;
  const x = (t: number) => pad.l + ((t - periodStart) / (periodEnd - periodStart)) * iw;
  const y = (v: number) => pad.t + ih - (Math.max(0, v) / 1_000_000 / yMax) * ih;

  let line = "";
  pts.forEach((p, i) => {
    if (i === 0) line += `M${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
    else line += `H${x(p.t).toFixed(1)}V${y(p.v).toFixed(1)}`;
  });
  const first = pts[0];
  const last = pts[pts.length - 1];
  const area = `${line}V${pad.t + ih}H${x(first.t).toFixed(1)}Z`;

  const ticksY = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);
  const ticksX: number[] = [];
  for (const d of [1, 8, 15, 22, 29]) {
    const s = new Date(periodStart);
    const t = new Date(s.getFullYear(), s.getMonth(), d).getTime();
    if (t >= periodStart && t < periodEnd) ticksX.push(t);
  }

  const hoverPt = hover != null ? valueAt(pts, hover) : null;
  const grantsShown = pts.filter((p) => p.grant && p.t > first.t);

  return (
    <div>
      <div ref={wrap} className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
        <svg
          width={w}
          height={height}
          className="block"
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = e.clientX - r.left;
            const t = periodStart + ((px - pad.l) / iw) * (periodEnd - periodStart);
            if (t < first.t || t > last.t) return setHover(null);
            setHover(t);
          }}
          role="img"
          aria-label={`Credit balance this period, now ${usd(last.v, { decimals: 3 })}`}
        >
          {ticksY.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={pad.l + iw} y1={y(v * 1_000_000)} y2={y(v * 1_000_000)} stroke={v === 0 ? "#c2c7d1" : "#eceef2"} />
              <text x={pad.l - 8} y={y(v * 1_000_000) + 4} textAnchor="end" className="fill-ink-3 text-[11px] tnum">
                ${v % 1 === 0 ? v : v.toFixed(1)}
              </text>
            </g>
          ))}
          {ticksX.map((t) => (
            <text key={t} x={x(t)} y={height - 6} textAnchor="middle" className="fill-ink-3 text-[11px]">
              {dateShort(t)}
            </text>
          ))}
          {/* period end marker */}
          <line x1={pad.l + iw} x2={pad.l + iw} y1={pad.t} y2={pad.t + ih} stroke="#e3e6ec" strokeDasharray="0" />
          <text x={pad.l + iw + 6} y={pad.t + 10} className="fill-ink-3 text-[11px]">
            Invoice
          </text>
          <text x={pad.l + iw + 6} y={pad.t + 24} className="fill-ink-3 text-[11px]">
            {dateShort(periodEnd)}
          </text>

          <path d={area} fill="#5546ff" opacity="0.1" />
          <path d={line} fill="none" stroke="#5546ff" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />

          {grantsShown.map((g) => (
            <g key={g.t}>
              <text x={x(g.t) - 8} y={y(g.v) + 4} textAnchor="end" className="fill-ink-2 text-[11px] font-medium">
                +{usd(g.grant!, { decimals: 0 })} top-up
              </text>
            </g>
          ))}

          {/* endpoint */}
          <circle cx={x(last.t)} cy={y(last.v)} r="4.5" fill="#5546ff" stroke="#fff" strokeWidth="2" />
          <text x={x(last.t) + 10} y={y(last.v) + 4} className="fill-ink text-[12px] font-semibold tnum">
            {usd(last.v, { decimals: 3 })}
          </text>

          {hover != null && hoverPt && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#8a8f9e" strokeWidth="1" />
              <circle cx={x(hover)} cy={y(hoverPt.v)} r="4.5" fill="#5546ff" stroke="#fff" strokeWidth="2" />
            </g>
          )}
        </svg>
        {!pts.some((p) => !p.grant && p !== pts[0] && p !== last && p.v !== pts[0].v) && pts.length <= 3 && (
          <div className="pointer-events-none absolute inset-x-0 top-[44%] text-center text-[13px] text-ink-3" style={{ paddingLeft: pad.l, paddingRight: pad.r }}>
            No usage yet this period. The line drops as you index, ask, and export.
          </div>
        )}
        {hover != null && hoverPt && (
          <div
            className="pointer-events-none absolute z-10 rounded-md bg-white px-3 py-2 text-[12.5px] shadow-pop"
            style={{ left: Math.min(x(hover) + 12, w - 190), top: Math.max(0, y(hoverPt.v) - 54) }}
          >
            <div className="text-ink-3">{dateTime(hover)}</div>
            <div className="mt-0.5 flex items-center gap-2 font-medium text-ink">
              <span className="h-2 w-2 rounded-full bg-accent" />
              Credit left <span className="ml-auto tnum">{usd(hoverPt.v, { decimals: 3 })}</span>
            </div>
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-end">
        <button onClick={() => setTable((t) => !t)} className="text-[12px] font-medium text-ink-3 hover:text-ink">
          {table ? "Hide table" : "View as table"}
        </button>
      </div>
      {table && <DailyTable pts={pts} start={first.t} end={last.t} />}
    </div>
  );
}

function valueAt(pts: Pt[], t: number) {
  let cur = pts[0];
  for (const p of pts) {
    if (p.t <= t) cur = p;
    else break;
  }
  return cur;
}

function niceStep(max: number) {
  for (const s of [0.5, 1, 2, 5, 10, 20, 50, 100]) if (max / s <= 5) return s;
  return 200;
}

function DailyTable({ pts, start, end }: { pts: Pt[]; start: number; end: number }) {
  const rows: { day: number; v: number }[] = [];
  const d0 = new Date(start);
  for (let t = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate()).getTime(); t <= end; t += 24 * HOUR) {
    const eod = Math.min(end, t + 24 * HOUR - 1);
    rows.push({ day: t, v: valueAt(pts, eod).v });
  }
  return (
    <div className="mt-2 max-h-[220px] overflow-y-auto rounded-md border border-line thin-scroll">
      <table className="w-full text-[12.5px]">
        <thead className="sticky top-0 bg-wash">
          <tr>
            <th className="px-3 py-1.5 text-left font-medium text-ink-2">Day</th>
            <th className="px-3 py-1.5 text-right font-medium text-ink-2">Credit at end of day</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.day} className="border-t border-line">
              <td className="px-3 py-1.5 text-ink">{dateShort(r.day)}</td>
              <td className={cx("px-3 py-1.5 text-right tnum text-ink")}>{usd(r.v, { decimals: 3 })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
