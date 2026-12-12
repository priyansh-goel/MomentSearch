import React from "react";
import { AbsoluteFill } from "remotion";
import { C } from "../theme";

/** Light stage behind the console window: soft wash, faint dot grid, two quiet color glows. */
export const Backdrop: React.FC = () => (
  <AbsoluteFill style={{ background: C.bg }}>
    <AbsoluteFill
      style={{
        backgroundImage: "radial-gradient(rgba(26,29,43,.075) 1.2px, transparent 1.2px)",
        backgroundSize: "26px 26px",
      }}
    />
    <AbsoluteFill
      style={{
        background:
          "radial-gradient(900px 520px at 8% 0%, rgba(85,70,255,.12), transparent 70%), radial-gradient(800px 500px at 100% 100%, rgba(255,198,92,.16), transparent 70%)",
      }}
    />
  </AbsoluteFill>
);

/** Dark stage for title cards. */
export const NightBackdrop: React.FC<{ glow?: number }> = ({ glow = 1 }) => (
  <AbsoluteFill style={{ background: C.night }}>
    <AbsoluteFill
      style={{
        backgroundImage: "radial-gradient(rgba(255,255,255,.07) 1.2px, transparent 1.2px)",
        backgroundSize: "28px 28px",
      }}
    />
    <AbsoluteFill
      style={{
        opacity: glow,
        background:
          "radial-gradient(1000px 600px at 15% 10%, rgba(85,70,255,.32), transparent 70%), radial-gradient(900px 600px at 95% 100%, rgba(99,91,255,.18), transparent 70%), radial-gradient(600px 400px at 70% 20%, rgba(255,198,92,.08), transparent 70%)",
      }}
    />
  </AbsoluteFill>
);
