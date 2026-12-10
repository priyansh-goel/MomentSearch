"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { METERS, type MeterKey } from "@/lib/meters";
import type { LedgerRow } from "@/lib/types";
import { dateShort, qty, usd } from "@/lib/format";
import { cx, MeterDot } from "@/components/ui/ui";

const DAY = 86_400_000;

type DayBucket = {
  start: number;
  total: number;
  byMeter: Record<MeterKey, { value: number; cost: number }>;
  future: boolean;
};

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 50].map((d) => d * 1_000_000);

function niceTicks(max: number) {
  const target = Math.max(max, 10_000);
  const step = STEPS.find((s) => target / s <= 4) ?? STEPS[STEPS.length - 1];
  const top = Math.ceil(target / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + 1; v += step) ticks.push(v);
  return { ticks, top };
}

/** Columns: total spend per day this billing period. Tooltip breaks a day down by meter. */
export function SpendChart({ rows, periodStart, periodEnd, now }: { rows: LedgerRow[]; periodStart: number; periodEnd: number; now: number }) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  const days = useMemo<DayBucket[]>(() => {
    const out: DayBucket[] = [];
    for (let t = periodStart; t < periodEnd; t += DAY) {
      const byMeter = Object.fromEntries(METERS.map((m) => [m.key, { value: 0, cost: 0 }])) as DayBucket["byMeter"];
      out.push({ start: t, total: 0, byMeter, future: t > now });
    }
    for (const r of rows) {
      const i = Math.floor((r.occurredAt - periodStart) / DAY);
      if (i < 0 || i >= out.length) continue;
      out[i].total += r.costMicro;
      out[i].byMeter[r.meter].value += r.value;
      out[i].byMeter[r.meter].cost += r.costMicro;
    }
    return out;
  }, [rows, periodStart, periodEnd, now]);

  const max = Math.max(...days.map((d) => d.total));
  const { ticks, top } = niceTicks(max);
  const H = 196;
  const padL = 52;
  const padB = 24;
  const padT = 8;
  const plotW = Math.max(0, width - padL);
  const plotH = H - padB - padT;
  const slot = days.length ? plotW / days.length : 0;
  const barW = Math.min(24, Math.max(4, slot * 0.58));
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const todayIdx = Math.floor((now - periodStart) / DAY);
  const empty = max === 0;

  const hd = hover !== null ? days[hover] : null;

  return (
    <div>
      <div className="mb-2 flex items-center justify-end">
        <button onClick={() => setAsTable((v) => !v)} className="text-[12.5px] font-medium text-ink-3 hover:text-ink">
          {asTable ? "View as chart" : "View as table"}
        </button>
      </div>
      {asTable ? (
        <div className="thin-scroll max-h-[220px] overflow-y-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr>
                <th className="h-8 border-b border-line text-left text-[12px] font-medium text-ink-2">Day</th>
                {METERS.map((m) => (
                  <th key={m.key} className="h-8 border-b border-line px-2 text-right text-[12px] font-medium text-ink-2">
                    {m.label}
                  </th>
                ))}
                <th className="h-8 border-b border-line text-right text-[12px] font-medium text-ink-2">Total</th>
              </tr>
            </thead>
            <tbody>
              {days
                .filter((d) => d.total > 0)
                .map((d) => (
                  <tr key={d.start}>
                    <td className="h-8 border-b border-line text-ink-2">{dateShort(d.start)}</td>
                    {METERS.map((m) => (
                      <td key={m.key} className="h-8 border-b border-line px-2 text-right tnum text-ink-2">
                        {d.byMeter[m.key].cost ? usd(d.byMeter[m.key].cost) : "–"}
                      </td>
                    ))}
                    <td className="h-8 border-b border-line text-right font-medium tnum">{usd(d.total)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrapRef} className="relative" style={{ height: H }} onMouseLeave={() => setHover(null)}>
          {width > 0 && (
            <svg width={width} height={H} className="block overflow-visible" role="img" aria-label="Spend by day this billing period">
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={padL} x2={width} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#c9ced8" : "#eceef2"} strokeWidth={1} shapeRendering="crispEdges" />
                  <text x={padL - 10} y={y(t) + 4} textAnchor="end" className="fill-ink-3 text-[11.5px] tnum">
                    {usd(t, { decimals: 2 })}
                  </text>
                </g>
              ))}
              {days.map((d, i) => {
                const cx0 = padL + slot * i + slot / 2;
                const h = d.total > 0 ? Math.max(2, (d.total / top) * plotH) : 0;
                const x = cx0 - barW / 2;
                const yTop = padT + plotH - h;
                const r = Math.min(4, barW / 2, h);
                const isToday = i === todayIdx;
                const showLabel = i === 0 || (i + 1) % 5 === 0 || isToday;
                return (
                  <g key={d.start}>
                    {h > 0 && (
                      <path
                        d={`M${x},${padT + plotH} L${x},${yTop + r} Q${x},${yTop} ${x + r},${yTop} L${x + barW - r},${yTop} Q${x + barW},${yTop} ${x + barW},${yTop + r} L${x + barW},${padT + plotH} Z`}
                        fill="#5546FF"
                        opacity={hover === null || hover === i ? 1 : 0.45}
                      />
                    )}
                    {d.future && <line x1={cx0} x2={cx0} y1={padT + plotH} y2={padT + plotH + 3} stroke="#d4d8e0" />}
                    {showLabel && (
                      <text x={cx0} y={H - 6} textAnchor="middle" className={cx("text-[11.5px]", isToday ? "fill-ink font-medium" : "fill-ink-3")}>
                        {isToday ? "Today" : dateShort(d.start)}
                      </text>
                    )}
                    <rect
                      x={padL + slot * i}
                      y={padT}
                      width={slot}
                      height={plotH}
                      fill="transparent"
                      onMouseEnter={() => setHover(i)}
                      style={{ cursor: d.future ? "default" : "pointer" }}
                    />
                  </g>
                );
              })}
            </svg>
          )}
          {empty && (
            <div className="pointer-events-none absolute inset-x-0 top-[38%] text-center text-[13px] text-ink-3" style={{ paddingLeft: padL }}>
              No spend yet this period. Each indexed minute and question lands here.
            </div>
          )}
          {hd && !hd.future && hover !== null && (
            <div
              className="pointer-events-none absolute z-10 w-[236px] rounded-lg bg-white p-3 shadow-pop"
              style={{
                left: Math.min(width - 236, Math.max(0, padL + slot * hover + slot / 2 + 14 - (hover > days.length * 0.6 ? 264 : 0))),
                top: 4,
              }}
            >
              <div className="flex items-baseline justify-between">
                <span className="text-[12.5px] font-medium text-ink">{dateShort(hd.start)}</span>
                <span className="text-[13px] font-semibold tnum text-ink">{usd(hd.total)}</span>
              </div>
              <div className="mt-2 space-y-1.5">
                {METERS.map((m) => {
                  const b = hd.byMeter[m.key];
                  return (
                    <div key={m.key} className="flex items-center gap-2 text-[12px]">
                      <MeterDot meter={m.key} />
                      <span className="flex-1 text-ink-2">{m.label}</span>
                      <span className="tnum text-ink-3">
                        {b.value ? `${qty(b.value, m.qtyDecimals)} ${m.key === "video_minutes_indexed" ? "min" : m.key === "storage_gb_months" ? "GB-mo" : ""}` : "–"}
                      </span>
                      <span className="w-[52px] text-right tnum text-ink">{b.cost ? usd(b.cost) : "–"}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
