import React from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { NightBackdrop } from "../components/Backdrop";
import { Wordmark } from "../components/Wordmark";
import { C, FPS, sans } from "../theme";

export const FINALE_FRAMES = Math.round(14 * FPS);

const FEATURES: { name: string; what: string; color: string }[] = [
  { name: "Meters", what: "6 meters: indexing, storage, searches, answers, clip exports, live minutes", color: C.meters.retrieval },
  { name: "Billing credits", what: "$5 free credit grant, used before any charge", color: C.meters.storage },
  { name: "Checkout", what: "Top-ups right from the 402 screen", color: C.meters.index },
  { name: "Invoicing", what: "One monthly usage invoice, previewed live", color: C.meters.answer },
  { name: "Test clocks", what: "Fast-forward a month to a finalized invoice", color: C.meters.live },
  { name: "Customer portal", what: "Cards and payment methods, hosted by Stripe", color: C.meters.clip },
];

export const Finale: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / FPS;
  const head = interpolate(t, [0, 0.5], [0, 1], { extrapolateRight: "clamp" });
  const out = interpolate(t, [7.6, 8.2], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.in(Easing.cubic) });
  const endIn = spring({ frame: frame - Math.round(8.1 * fps), fps, config: { damping: 18 } });
  const tag = interpolate(t, [9.0, 9.6], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const tag2 = interpolate(t, [9.7, 10.3], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const foot = interpolate(t, [10.6, 11.2], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill>
      <NightBackdrop />
      <AbsoluteFill style={{ opacity: out, transform: `scale(${1 + (1 - out) * 0.04})` }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: 110, textAlign: "center", fontFamily: sans, opacity: head }}>
          <div style={{ fontSize: 24, fontWeight: 600, color: "#B9B5FF" }}>Depth of Stripe</div>
          <div style={{ marginTop: 10, fontSize: 64, fontWeight: 600, letterSpacing: "-0.025em", color: "white" }}>Six Stripe features. One product.</div>
        </div>
        <div style={{ position: "absolute", left: 150, right: 150, top: 330, display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 28 }}>
          {FEATURES.map((f, i) => {
            const p = spring({ frame: frame - Math.round((0.6 + i * 0.32) * fps), fps, config: { damping: 15, mass: 0.7 } });
            return (
              <div
                key={f.name}
                style={{
                  height: 230,
                  borderRadius: 22,
                  padding: "30px 32px",
                  boxSizing: "border-box",
                  border: "1.5px solid rgba(140,134,255,.45)",
                  background: "rgba(99,91,255,.10)",
                  opacity: p,
                  transform: `translateY(${(1 - p) * 40}px)`,
                  fontFamily: sans,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <span style={{ width: 16, height: 16, borderRadius: 8, background: f.color, boxShadow: `0 0 16px ${f.color}` }} />
                  <span style={{ fontSize: 22, fontWeight: 600, color: "#B9B5FF" }}>Stripe</span>
                </div>
                <div style={{ marginTop: 10, fontSize: 42, fontWeight: 600, color: "white", letterSpacing: "-0.015em" }}>{f.name}</div>
                <div style={{ marginTop: 10, fontSize: 25, lineHeight: "33px", color: "rgba(255,255,255,.7)" }}>{f.what}</div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>

      {t > 7.9 ? (
        <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", fontFamily: sans }}>
          <div style={{ transform: `scale(${0.8 + 0.2 * endIn})`, opacity: endIn }}>
            <Wordmark size={88} p={interpolate(t, [8.1, 8.9], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })} dark />
          </div>
          <div style={{ marginTop: 60, fontSize: 80, fontWeight: 600, letterSpacing: "-0.03em", color: "white", opacity: tag, transform: `translateY(${(1 - tag) * 18}px)` }}>
            Every moment, found.
          </div>
          <div style={{ marginTop: 6, fontSize: 80, fontWeight: 600, letterSpacing: "-0.03em", color: C.flash, opacity: tag2, transform: `translateY(${(1 - tag2) * 18}px)` }}>
            Every action, counted.
          </div>
          <div style={{ marginTop: 70, fontSize: 28, fontWeight: 500, color: "rgba(255,255,255,.6)", opacity: foot }}>
            Built for Stripe × The Product Folks · Make it count
          </div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};
