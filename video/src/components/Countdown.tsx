import React from "react";
import { Easing, interpolate, useCurrentFrame } from "remotion";
import { C, FPS, sans } from "../theme";

/** Circular countdown on the intro slides: "Product demo starts in 12s", ending the frame the real product appears. */
export const Countdown: React.FC<{ until: number }> = ({ until }) => {
  const frame = useCurrentFrame();
  if (frame >= until) return null;
  const left = (until - frame) / FPS;
  const total = until / FPS;
  const secs = Math.ceil(left - 0.001);
  const progress = left / total; // 1 → 0
  const appear = interpolate(frame, [8, 26], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const leave = interpolate(left, [0, 0.45], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const o = Math.min(appear, leave);
  // a small pop each time the number changes
  const intoSecond = 1 - (left - Math.floor(left));
  const pop = 1 + 0.08 * Math.max(0, 1 - intoSecond * 5);
  const size = 112;
  const stroke = 7;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  return (
    <div
      style={{
        position: "absolute",
        right: 64,
        bottom: 56,
        display: "flex",
        alignItems: "center",
        gap: 22,
        opacity: o,
        transform: `translateY(${(1 - appear) * 14}px)`,
        fontFamily: sans,
      }}
    >
      <div style={{ textAlign: "right" }}>
        <div style={{ fontSize: 26, fontWeight: 600, color: "white", letterSpacing: "-0.01em" }}>Product demo starts in</div>
        <div style={{ marginTop: 4, fontSize: 20, fontWeight: 500, color: "rgba(255,255,255,.6)" }}>Real footage of the running app</div>
      </div>
      <div style={{ position: "relative", width: size, height: size }}>
        <svg width={size} height={size} style={{ position: "absolute", inset: 0, transform: "rotate(-90deg)" }}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="rgba(13,15,28,.55)" stroke="rgba(255,255,255,.14)" strokeWidth={stroke} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={C.flash}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={circ * (1 - progress)}
            style={{ filter: "drop-shadow(0 0 8px rgba(255,198,92,.55))" }}
          />
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "baseline",
            justifyContent: "center",
            paddingTop: 30,
            transform: `scale(${pop})`,
            color: "white",
          }}
        >
          <span style={{ fontSize: 44, fontWeight: 600, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>{secs}</span>
          <span style={{ fontSize: 22, fontWeight: 600, color: "rgba(255,255,255,.7)", marginLeft: 2 }}>s</span>
        </div>
      </div>
    </div>
  );
};
