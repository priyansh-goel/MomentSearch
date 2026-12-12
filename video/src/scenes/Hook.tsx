import React from "react";
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { NightBackdrop } from "../components/Backdrop";
import { Rich } from "../components/Caption";
import { C, FPS, mono, sans } from "../theme";

export const THUMBS = [
  "_x58r9TBois", "ngPkbaZliaU", "8Hx2yvWSgs0", "6D__H_DO2Xk", "3iRUwVzRDZQ", "2reQut8WNGc", "fo-uubnajWM", "o4SSoURPODY",
  "4bbfRQDC6cs", "qKcO0LbPPDE", "xW-_pCE73Po", "I9nJChaO8pk", "uP4oLIupBUE", "V6duhT0-y30", "w2TomRu54s8",
  "8YClr7M-fsI", "VCds1YJ2_LQ", "rowcC_eAUyk", "QIlkppymARA", "dodhHjDXOTM", "WH54tnYSKes", "dSS8c0ehMHQ",
];

const LINES = [
  { at: 0.2, text: "You've made *hundreds of hours* of video." },
  { at: 2.9, text: "The moment you need is in there somewhere." },
  { at: 5.6, text: "Finding it means scrubbing. *For hours.*" },
];
export const HOOK_FRAMES = Math.round(8.6 * FPS);

export const Hook: React.FC<{lines?:typeof LINES; thumbnails?:string[]}> = ({lines=LINES, thumbnails=THUMBS.map(id => "thumbs/"+id+".jpg")}) => {
  const frame = useCurrentFrame();
  const t = frame / FPS;
  const rows = [0, 1, 2, 3, 4];
  const drift = t * 38;
  return (
    <AbsoluteFill>
      <NightBackdrop glow={0.8} />
      {/* tilted wall of real library thumbnails */}
      <AbsoluteFill style={{ perspective: 1600, overflow: "hidden" }}>
        <div
          style={{
            position: "absolute",
            left: -400,
            top: -160,
            width: 2900,
            transform: `rotateX(24deg) rotateZ(-8deg) translateY(${-t * 6}px)`,
            transformOrigin: "50% 40%",
            opacity: interpolate(t, [0, 0.8], [0, 0.42], { extrapolateRight: "clamp" }),
          }}
        >
          {rows.map((r) => (
            <div key={r} style={{ display: "flex", gap: 22, marginBottom: 22, transform: `translateX(${(r % 2 ? -1 : 1) * drift - (r % 2 ? 300 : 0)}px)` }}>
              {Array.from({ length: 9 }).map((_, i) => {
                const thumb = thumbnails[(r * 5 + i * 3) % thumbnails.length];
                return (
                  <div key={i} style={{ position: "relative", width: 320, height: 180, borderRadius: 12, overflow: "hidden", flexShrink: 0, background: "#222" }}>
                    <Img src={staticFile(thumb)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 5, background: "rgba(255,255,255,.25)" }}>
                      <div style={{ width: `${(i * 37 + r * 13) % 90 + 5}%`, height: "100%", background: "#E5484D" }} />
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: "radial-gradient(1200px 700px at 50% 55%, rgba(13,15,28,.35), rgba(13,15,28,.92) 75%)" }} />

      {lines.map((l, i) => {
        const next = lines[i + 1]?.at ?? 99;
        const inP = interpolate(t, [l.at, l.at + 0.5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
        const outP = interpolate(t, [next - 0.3, next], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 400,
              textAlign: "center",
              fontFamily: sans,
              fontSize: 84,
              lineHeight: "96px",
              fontWeight: 600,
              letterSpacing: "-0.025em",
              color: "#FFFFFF",
              opacity: Math.min(inP, outP),
              transform: `translateY(${(1 - inP) * 24}px)`,
              filter: `blur(${(1 - inP) * 8}px)`,
            }}
          >
            <Rich text={l.text} color={C.flash} />
          </div>
        );
      })}
      <Scrubber t={t} />
    </AbsoluteFill>
  );
};

/** A timeline that keeps scrubbing back and forth: the pain, drawn. */
const Scrubber: React.FC<{ t: number }> = ({ t }) => {
  const { fps } = useVideoConfig();
  const appear = spring({ frame: Math.round((t - 5.4) * fps), fps, config: { damping: 18 } });
  const pos = 0.5 + 0.38 * Math.sin(t * 2.3) * Math.cos(t * 0.9 + 1) + 0.08 * Math.sin(t * 7.1);
  const secs = Math.floor(pos * 4 * 3600);
  const hh = Math.floor(secs / 3600);
  const mm = String(Math.floor((secs % 3600) / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  return (
    <div style={{ position: "absolute", left: 360, right: 360, top: 620, opacity: appear, transform: `translateY(${(1 - appear) * 20}px)` }}>
      <div style={{ position: "relative", height: 10, borderRadius: 5, background: "rgba(255,255,255,.16)" }}>
        <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${pos * 100}%`, borderRadius: 5, background: "#E5484D" }} />
        <div style={{ position: "absolute", left: `${pos * 100}%`, top: -9, width: 28, height: 28, marginLeft: -14, borderRadius: 14, background: "white", boxShadow: "0 2px 10px rgba(0,0,0,.5)" }} />
      </div>
      <div style={{ marginTop: 22, display: "flex", justifyContent: "space-between", fontFamily: mono, fontSize: 26, color: "rgba(255,255,255,.7)" }}>
        <span>
          {hh}:{mm}:{ss}
        </span>
        <span>4:00:00</span>
      </div>
    </div>
  );
};
