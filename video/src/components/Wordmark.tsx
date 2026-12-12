import React from "react";
import { C, sans } from "../theme";

/** The MomentSearch mark: three bars, the last one amber (same as the console's wordmark). p animates the bars in. */
export const Mark: React.FC<{ size: number; p?: number; dark?: boolean }> = ({ size, p = 1, dark }) => {
  const u = size / 24;
  const bar = (left: number, top: number, h: number, color: string, d: number) => {
    const q = Math.max(0, Math.min(1, (p - d) / (1 - d || 1)));
    return (
      <span
        style={{
          position: "absolute",
          left: left * u,
          top: (top + h * (1 - q)) * u,
          width: 3 * u,
          height: h * q * u,
          borderRadius: 3 * u,
          background: color,
        }}
      />
    );
  };
  return (
    <span
      style={{
        position: "relative",
        display: "inline-block",
        width: size,
        height: size,
        borderRadius: 6 * u,
        background: dark ? "#FFFFFF" : C.ink,
        flexShrink: 0,
      }}
    >
      {bar(6, 6, 12, dark ? "rgba(26,29,43,.45)" : "rgba(255,255,255,.5)", 0)}
      {bar(11, 6, 12, dark ? C.ink : "#FFFFFF", 0.15)}
      {bar(16, 9, 6, C.flash, 0.3)}
    </span>
  );
};

export const Wordmark: React.FC<{ size: number; p?: number; dark?: boolean }> = ({ size, p = 1, dark }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: size * 0.38, fontFamily: sans, fontWeight: 600, letterSpacing: "-0.02em" }}>
    <Mark size={size} p={p} dark={dark} />
    <span style={{ fontSize: size * 0.92, color: dark ? "#FFFFFF" : C.ink }}>MomentSearch</span>
  </span>
);
