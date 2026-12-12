import React from "react";
import { Easing, interpolate } from "remotion";
import { C, WIN, sans } from "../theme";
import type { ScreenScene } from "../types";

/** Renders "*word*" in the accent color. */
export function Rich({ text, color = C.accent }: { text: string; color?: string }) {
  const parts = text.split("*");
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <span key={i} style={{ color }}>
            {p}
          </span>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        ),
      )}
    </>
  );
}

const BAND_TOP = WIN.y + WIN.h;

export const CaptionBand: React.FC<{ scene: ScreenScene; t: number }> = ({ scene, t }) => {
  const caps = scene.caps.filter((c) => t >= c.at - 0.01 && t <= c.until + 0.3);
  const chips = (scene.chips ?? []).filter((c) => t >= c.at - 0.01 && t <= c.until + 0.3);
  return (
    <div style={{ position: "absolute", left: WIN.x, width: WIN.w, top: BAND_TOP, height: 1080 - BAND_TOP }}>
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 26,
          fontFamily: sans,
          fontSize: 20,
          fontWeight: 600,
          color: C.accent,
          letterSpacing: "0.01em",
          display: "flex",
          alignItems: "center",
          gap: 10,
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: 4, background: C.accent }} />
        {scene.chapter}
      </div>
      {caps.map((c, i) => {
        const inP = interpolate(t, [c.at, c.at + 0.4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
        const outP = interpolate(t, [c.until, c.until + 0.25], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        return (
          <div
            key={i + c.text}
            style={{
              position: "absolute",
              left: 0,
              top: 56,
              width: 1180,
              opacity: Math.min(inP, outP),
              transform: `translateY(${(1 - inP) * 14}px)`,
              fontFamily: sans,
            }}
          >
            <div style={{ fontSize: 44, lineHeight: "52px", fontWeight: 600, color: C.ink, letterSpacing: "-0.015em" }}>
              <Rich text={c.text} />
            </div>
            {c.sub ? (
              <div style={{ marginTop: 6, fontSize: 26, lineHeight: "34px", fontWeight: 500, color: C.ink2 }}>
                <Rich text={c.sub} />
              </div>
            ) : null}
          </div>
        );
      })}
      {chips.map((c, i) => {
        const inP = interpolate(t, [c.at, c.at + 0.4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        const outP = interpolate(t, [c.until, c.until + 0.25], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              right: 0,
              top: 60,
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-end",
              gap: 10,
              opacity: Math.min(inP, outP),
            }}
          >
            {c.items.map((it, j) => {
              const p = interpolate(t, [c.at + j * 0.12, c.at + j * 0.12 + 0.35], [0, 1], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
                easing: Easing.out(Easing.back(1.6)),
              });
              return <StripeChip key={it} label={it} style={{ transform: `scale(${0.8 + 0.2 * p})`, opacity: p }} />;
            })}
          </div>
        );
      })}
    </div>
  );
};

export const StripeChip: React.FC<{ label: string; style?: React.CSSProperties; dark?: boolean; size?: number }> = ({ label, style, dark, size = 22 }) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 10,
      padding: `${size * 0.36}px ${size * 0.7}px ${size * 0.36}px ${size * 0.5}px`,
      borderRadius: 999,
      background: dark ? "rgba(99,91,255,.18)" : "#FFFFFF",
      border: `1.5px solid ${dark ? "rgba(140,134,255,.55)" : "rgba(99,91,255,.35)"}`,
      boxShadow: dark ? "none" : "0 4px 14px -6px rgba(99,91,255,.45)",
      fontFamily: sans,
      fontSize: size,
      fontWeight: 600,
      color: dark ? "#FFFFFF" : C.ink,
      whiteSpace: "nowrap",
      transformOrigin: "right center",
      ...style,
    }}
  >
    <span style={{ width: size * 0.45, height: size * 0.45, borderRadius: size, background: C.stripe, boxShadow: `0 0 0 ${size * 0.2}px rgba(99,91,255,.22)` }} />
    <span>
      <span style={{ color: dark ? "#B9B5FF" : C.stripe }}>Stripe</span> {label}
    </span>
  </div>
);
