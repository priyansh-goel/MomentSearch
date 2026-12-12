import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { NightBackdrop } from "../components/Backdrop";
import { Rich } from "../components/Caption";
import { C, FPS, sans } from "../theme";

export const PIPELINE_FRAMES = Math.round(14.5 * FPS);

type N = { x: number; y: number; w: number; h: number; title: string; sub: string; stripe?: boolean; warn?: boolean; at: number };
const NW = 300;
const NH = 156;
const GAP = 62;
const X0 = (1920 - (5 * NW + 4 * GAP)) / 2;
const Y1 = 250;
const Y2 = 540;
const col = (i: number) => X0 + i * (NW + GAP);

const MAIN: N[] = [
  { x: col(0), y: Y1, w: NW, h: NH, title: "Every action", sub: "search · answer · index · clip · live minute", at: 0.3 },
  { x: col(1), y: Y1, w: NW, h: NH, title: "Usage ledger", sub: "a row is written first, credit checked", at: 0.55 },
  { x: col(2), y: Y1, w: NW, h: NH, title: "Outbox", sub: "retries until Stripe confirms, once", at: 0.8 },
  { x: col(3), y: Y1, w: NW, h: NH, title: "Meter events", sub: "6 meters, one per billable thing", stripe: true, at: 1.05 },
  { x: col(4), y: Y1, w: NW, h: NH, title: "Usage invoice", sub: "monthly, on a test clock", stripe: true, at: 1.3 },
];
const LOW: N[] = [
  { x: col(1), y: Y2, w: NW, h: NH, title: "HTTP 402", sub: "not enough credit? ask first", warn: true, at: 4.6 },
  { x: col(2) + (NW + GAP) / 2, y: Y2, w: NW, h: NH, title: "Checkout", sub: "top up with a card", stripe: true, at: 4.9 },
  { x: col(4), y: Y2, w: NW, h: NH, title: "Credit grants", sub: "$5 free to start, applied first", stripe: true, at: 5.2 },
];
const PACKET_COLORS = [C.meters.retrieval, C.meters.answer, C.meters.index, C.meters.live, C.meters.clip, C.meters.storage];

const Node: React.FC<{ n: N; t: number }> = ({ n, t }) => {
  const p = interpolate(t, [n.at, n.at + 0.45], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.back(1.4)) });
  const border = n.stripe ? "rgba(140,134,255,.75)" : n.warn ? "rgba(255,120,120,.6)" : "rgba(255,255,255,.16)";
  const bg = n.stripe ? "rgba(99,91,255,.16)" : n.warn ? "rgba(194,52,59,.16)" : "rgba(255,255,255,.05)";
  return (
    <div
      style={{
        position: "absolute",
        left: n.x,
        top: n.y,
        width: n.w,
        height: n.h,
        borderRadius: 20,
        border: `1.5px solid ${border}`,
        background: bg,
        padding: "22px 24px",
        boxSizing: "border-box",
        opacity: Math.min(1, p * 1.4),
        transform: `scale(${0.85 + 0.15 * p})`,
        fontFamily: sans,
      }}
    >
      {n.stripe ? <div style={{ fontSize: 19, fontWeight: 600, color: "#B9B5FF", marginBottom: 4 }}>Stripe</div> : <div style={{ height: 27 }} />}
      <div style={{ fontSize: 31, fontWeight: 600, color: "white", letterSpacing: "-0.01em" }}>{n.title}</div>
      <div style={{ marginTop: 6, fontSize: 20, lineHeight: "26px", color: "rgba(255,255,255,.62)" }}>{n.sub}</div>
    </div>
  );
};

const Arrow: React.FC<{ x1: number; y1: number; x2: number; y2: number; at: number; t: number; dashed?: boolean }> = ({ x1, y1, x2, y2, at, t, dashed }) => {
  const p = interpolate(t, [at, at + 0.4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  return (
    <div style={{ position: "absolute", left: x1, top: y1, width: len * p, height: 3, transformOrigin: "0 50%", transform: `rotate(${ang}rad)`, opacity: p }}>
      <div style={{ position: "absolute", inset: 0, background: dashed ? "repeating-linear-gradient(90deg, rgba(255,255,255,.45) 0 10px, transparent 10px 18px)" : "rgba(255,255,255,.35)" }} />
      <div style={{ position: "absolute", right: -2, top: -7, width: 0, height: 0, borderTop: "8.5px solid transparent", borderBottom: "8.5px solid transparent", borderLeft: "14px solid rgba(255,255,255,.6)" }} />
    </div>
  );
};

export const Pipeline: React.FC = () => {
  const t = useCurrentFrame() / FPS;
  const head = interpolate(t, [0, 0.5], [0, 1], { extrapolateRight: "clamp" });
  const midY = Y1 + NH / 2;
  // packets flowing along the main row, each colored by its meter
  const packets = Array.from({ length: 14 }).map((_, i) => {
    const start = 1.9 + i * 0.55;
    const q = (t - start) / 2.6;
    if (q < 0 || q > 1) return null;
    const x = col(0) + NW - 10 + q * (col(4) - col(0) - NW + 20);
    return (
      <div
        key={i}
        style={{
          position: "absolute",
          left: x,
          top: midY - 9,
          width: 18,
          height: 18,
          borderRadius: 9,
          background: PACKET_COLORS[i % PACKET_COLORS.length],
          boxShadow: `0 0 18px ${PACKET_COLORS[i % PACKET_COLORS.length]}`,
          opacity: interpolate(q, [0, 0.05, 0.95, 1], [0, 1, 1, 0]),
        }}
      />
    );
  });
  const cap1 = interpolate(t, [2.2, 2.7, 8.6, 8.9], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const cap2 = interpolate(t, [9.0, 9.5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const stack = ["EmbeddingGemma 2", "Whisper", "Qwen3.5 VLM", "YOLO", "Qdrant", "SQLite ledger"];
  return (
    <AbsoluteFill>
      <NightBackdrop />
      <div style={{ position: "absolute", left: 0, right: 0, top: 96, textAlign: "center", fontFamily: sans, opacity: head }}>
        <div style={{ fontSize: 24, fontWeight: 600, color: "#B9B5FF" }}>Under the hood</div>
        <div style={{ marginTop: 10, fontSize: 58, fontWeight: 600, letterSpacing: "-0.025em", color: "white" }}>How every action reaches a Stripe invoice</div>
      </div>
      {[0, 1, 2, 3].map((i) => (
        <Arrow key={i} x1={col(i) + NW + 6} y1={midY} x2={col(i + 1) - 8} y2={midY} at={MAIN[i].at + 0.3} t={t} />
      ))}
      {/* low row: ledger -> 402 -> checkout -> credit grants -> invoice */}
      <Arrow x1={col(1) + NW / 2} y1={Y1 + NH + 6} x2={col(1) + NW / 2} y2={Y2 - 8} at={4.4} t={t} dashed />
      <Arrow x1={col(1) + NW + 6} y1={Y2 + NH / 2} x2={LOW[1].x - 8} y2={Y2 + NH / 2} at={4.9} t={t} />
      <Arrow x1={LOW[1].x + NW + 6} y1={Y2 + NH / 2} x2={col(4) - 8} y2={Y2 + NH / 2} at={5.2} t={t} />
      <Arrow x1={col(4) + NW / 2} y1={Y2 - 6} x2={col(4) + NW / 2} y2={Y1 + NH + 8} at={5.5} t={t} />
      {packets}
      {[...MAIN, ...LOW].map((n) => (
        <Node key={n.title} n={n} t={t} />
      ))}
      <div style={{ position: "absolute", left: 0, right: 0, top: 800, textAlign: "center", fontFamily: sans }}>
        <div style={{ opacity: cap1, fontSize: 46, fontWeight: 600, color: "white", letterSpacing: "-0.015em" }}>
          <Rich text="Ledger first, outbox second: *nothing lost, nothing billed twice.*" color={C.flash} />
          <div style={{ marginTop: 10, fontSize: 28, fontWeight: 500, color: "rgba(255,255,255,.65)" }}>Even if the network drops, every event reaches Stripe exactly once.</div>
        </div>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 790, textAlign: "center", fontFamily: sans, opacity: cap2 }}>
        <div style={{ fontSize: 46, fontWeight: 600, color: "white", letterSpacing: "-0.015em" }}>
          <Rich text="All of it runs on *one MacBook.* No third-party AI APIs." color={C.flash} />
        </div>
        <div style={{ marginTop: 22, display: "flex", justifyContent: "center", gap: 14 }}>
          {stack.map((s, i) => {
            const p = interpolate(t, [9.4 + i * 0.1, 9.75 + i * 0.1], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.back(1.6)) });
            return (
              <span
                key={s}
                style={{
                  padding: "10px 20px",
                  borderRadius: 999,
                  border: "1.5px solid rgba(255,255,255,.2)",
                  background: "rgba(255,255,255,.06)",
                  color: "white",
                  fontSize: 25,
                  fontWeight: 500,
                  opacity: p,
                  transform: `scale(${0.8 + 0.2 * p})`,
                }}
              >
                {s}
              </span>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
