import React from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { NightBackdrop } from "../components/Backdrop";
import { StripeChip } from "../components/Caption";
import { Wordmark } from "../components/Wordmark";
import { C, FPS, mono, sans } from "../theme";

export const TITLE_FRAMES = Math.round(6.4 * FPS);

const Key: React.FC<{ label: string; p: number }> = ({ label, p }) => (
  <span
    style={{
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      minWidth: 96,
      height: 92,
      padding: "0 26px",
      borderRadius: 18,
      background: "linear-gradient(#2A2E48, #1E2136)",
      border: "1.5px solid rgba(255,255,255,.18)",
      boxShadow: `0 ${8 - 5 * p}px 0 #0A0B16, 0 14px 30px rgba(0,0,0,.4)`,
      transform: `translateY(${5 * p}px)`,
      fontFamily: sans,
      fontWeight: 600,
      fontSize: 50,
      color: "white",
    }}
  >
    {label}
  </span>
);

export const Title: React.FC<{ allSources?: boolean }> = ({ allSources = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / FPS;
  const markP = interpolate(t, [0.1, 0.9], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const logo = spring({ frame, fps, config: { damping: 16, mass: 0.8 } });
  const press = (at: number) => {
    const a = interpolate(t, [at, at + 0.08], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    const b = interpolate(t, [at + 0.18, at + 0.3], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
    return Math.min(a, b);
  };
  const line1 = interpolate(t, [1.0, 1.5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const forVideo = interpolate(t, [1.75, 2.2], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const line2 = interpolate(t, [2.6, 3.1], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const meter = 0.002 + Math.max(0, t - 2.8) * 0.0137;
  const foot = interpolate(t, [3.6, 4.2], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill>
      <NightBackdrop />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", fontFamily: sans }}>
        <div style={{ transform: `scale(${0.85 + 0.15 * logo})`, opacity: logo, marginBottom: 70 }}>
          <Wordmark size={64} p={markP} dark />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 22, opacity: line1, transform: `translateY(${(1 - line1) * 20}px)` }}>
          <Key label="Ctrl" p={press(1.35)} />
          <span style={{ fontSize: 50, color: "rgba(255,255,255,.5)", fontWeight: 500 }}>+</span>
          <Key label="F" p={press(1.45)} />
          <span style={{ marginLeft: 14, fontSize: 92, fontWeight: 600, letterSpacing: "-0.03em", color: "white", opacity: forVideo, transform: `translateX(${(1 - forVideo) * -16}px)`, display: "inline-block" }}>
            {allSources ? "across your data," : "for video,"}
          </span>
        </div>
        <div style={{ marginTop: 26, display: "flex", alignItems: "center", gap: 28, opacity: line2, transform: `translateY(${(1 - line2) * 20}px)` }}>
          <span style={{ fontSize: 92, fontWeight: 600, letterSpacing: "-0.03em", color: "white" }}>
            billed like <span style={{ color: C.flash }}>electricity.</span>
          </span>
          <span
            style={{
              fontFamily: mono,
              fontSize: 40,
              fontWeight: 500,
              color: C.flash,
              padding: "10px 20px",
              borderRadius: 14,
              border: "1.5px solid rgba(255,198,92,.45)",
              background: "rgba(255,198,92,.08)",
            }}
          >
            ${meter.toFixed(3)}
          </span>
        </div>
        <div style={{ marginTop: 80, display: "flex", gap: 18, alignItems: "center", opacity: foot, transform: `translateY(${(1 - foot) * 14}px)` }}>
          <span style={{ fontSize: 30, color: "rgba(255,255,255,.72)", fontWeight: 500 }}>{allSources ? 'Video · Audio · Documents · Images · Live feeds' : "Ask your videos · Search what's on screen · Watch live cameras"}</span>
        </div>
        <div style={{ marginTop: 26, opacity: foot }}>
          <StripeChip label="usage-based billing, end to end" dark size={24} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
