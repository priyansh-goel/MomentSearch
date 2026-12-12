import React from "react";
import { AbsoluteFill, Audio, Easing, Freeze, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from "remotion";
import { CLIP_DUR } from "../clipDurations";
import { C, FPS, VH, VW, WIN, sans } from "../theme";
import type { Box, Cam, ScreenScene, Seg } from "../types";
import { Backdrop } from "./Backdrop";
import { CaptionBand } from "./Caption";

export const SFX_VOL = { click: 0.55, type: 0.35, pop: 0.4, chime: 0.55, success: 0.6, whoosh: 0.45 } as const;
const SFX_LEN = { click: 0.1, type: 0.08, pop: 0.2, chime: 1.6, success: 1.8, whoosh: 0.7 } as const;

export const segFrames = (s: Seg) => Math.round(((s.to - s.from) / (s.rate ?? 1)) * FPS);
export const sceneFrames = (sc: ScreenScene) => sc.segs.reduce((a, s) => a + segFrames(s), 0);

type CamState = { z: number; cx: number; cy: number };
const FULL: CamState = { z: 1, cx: VW / 2, cy: VH / 2 };

function camFor(c: Cam): CamState {
  if (!c.box) return FULL;
  const [x, y, w, h] = c.box;
  const pad = 28;
  const fit = Math.min(VW / (w + pad * 2), VH / (h + pad * 2));
  const z = Math.max(1, Math.min(c.zoom ?? fit, 2.1));
  const hw = VW / (2 * z);
  const hh = VH / (2 * z);
  const cx = Math.min(Math.max(x + w / 2, hw), VW - hw);
  const cy = Math.min(Math.max(y + h / 2, hh), VH - hh);
  return { z, cx, cy };
}

const ease = Easing.bezier(0.65, 0, 0.35, 1);

/** Once a move settles, the camera keeps creeping in, so a held shot never sits still. */
const DRIFT_PER_S = 0.012;
const DRIFT_MAX = 0.06;

function drift(s: CamState, held: number): CamState {
  if (held <= 0) return s;
  // Ease into the drift so it starts at zero speed right after the move lands.
  const h = held < 1 ? (held * held) / 2 : held - 0.5;
  const z = Math.min(2.25, s.z * (1 + Math.min(DRIFT_MAX, DRIFT_PER_S * h)));
  const hw = VW / (2 * z);
  const hh = VH / (2 * z);
  return { z, cx: Math.min(Math.max(s.cx, hw), VW - hw), cy: Math.min(Math.max(s.cy, hh), VH - hh) };
}

export function camAt(cams: Cam[], t: number): CamState {
  // Each keyframe moves from wherever the camera is at that moment (drift included).
  let from = FULL;
  let to = FULL;
  let start = 0;
  let dur = 0;
  const at = (x: number) => {
    const p = dur > 0 ? (x - start) / dur : 1;
    return p < 1 ? interp(from, to, p) : drift(to, x - start - dur);
  };
  for (const c of cams) {
    if (c.at > t) break;
    from = at(c.at);
    to = camFor(c);
    start = c.at;
    dur = c.dur ?? 0.9;
  }
  return at(t);
}

function interp(a: CamState, b: CamState, p: number): CamState {
  const e = ease(Math.max(0, Math.min(1, p)));
  // Interpolate zoom in log space so zooming feels even.
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * e);
  return { z, cx: a.cx + (b.cx - a.cx) * e, cy: a.cy + (b.cy - a.cy) * e };
}

/** Console px → frame px for a camera state. */
export function toFrame(cam: CamState, x: number, y: number) {
  const k = (WIN.w / VW) * cam.z;
  const left = cam.cx - VW / (2 * cam.z);
  const top = cam.cy - VH / (2 * cam.z);
  return [WIN.x + (x - left) * k, WIN.y + (y - top) * k, k] as const;
}

export const Screen: React.FC<{ scene: ScreenScene }> = ({ scene }) => {
  const frame = useCurrentFrame();
  const t = frame / FPS;
  const cam = camAt(scene.cams, t);
  const k = (WIN.w / VW) * cam.z;
  const left = cam.cx - VW / (2 * cam.z);
  const top = cam.cy - VH / (2 * cam.z);

  const layout = layoutSegs(scene.segs);
  const active = layout.find((q) => frame >= q.from && frame < q.from + q.d);
  const rate = active?.s.rate ?? 1;
  // The speed badge fades with the ramp, so it never pops.
  const badgeO = active && rate > 1.01 ? Math.min(1, (frame - active.from) / RAMP, (active.from + active.d - frame) / RAMP) : 0;

  return (
    <AbsoluteFill>
      <Backdrop />
      {/* window shadow + frame */}
      <div
        style={{
          position: "absolute",
          left: WIN.x,
          top: WIN.y,
          width: WIN.w,
          height: WIN.h,
          borderRadius: 16,
          background: C.canvas,
          boxShadow: "0 0 0 1px rgba(26,29,43,.08), 0 30px 80px -20px rgba(26,29,43,.35), 0 10px 30px -10px rgba(26,29,43,.18)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: VW,
            height: VH,
            transformOrigin: "0 0",
            transform: `scale(${k}) translate(${-left}px, ${-top}px)`,
          }}
        >
          {layout.map((q) => {
            // Fade the incoming shot in over the outgoing one at every cut.
            const o = q.fadeIn ? interpolate(frame, [q.from, q.from + q.fadeIn], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: ease }) : 1;
            return (
              <div key={q.i} style={{ position: "absolute", inset: 0, opacity: o }}>
                {q.pieces.map((p, j) => (
                  <Sequence key={j} from={p.from} durationInFrames={p.d} layout="none">
                    {p.hold ? (
                      <Freeze frame={0}>
                        <Clip clip={q.s.clip} at={p.src} rate={1} />
                      </Freeze>
                    ) : (
                      <Clip clip={q.s.clip} at={p.src} rate={p.rate} />
                    )}
                  </Sequence>
                ))}
              </div>
            );
          })}
        </div>
        {badgeO > 0 ? <SpeedBadge rate={rate} opacity={badgeO} /> : null}
      </div>
      <Notes scene={scene} t={t} cam={cam} />
      {(scene.sfx ?? []).map((x, i) => (
        <Sequence key={`sfx${i}`} from={Math.round(x.at * FPS)} durationInFrames={Math.round(SFX_LEN[x.kind] * FPS)} layout="none">
          <Audio src={staticFile(`audio/sfx_${x.kind}.wav`)} volume={SFX_VOL[x.kind]} />
        </Sequence>
      ))}
      <CaptionBand scene={scene} t={t} />
    </AbsoluteFill>
  );
};

const Clip: React.FC<{ clip: string; at: number; rate: number }> = ({ clip, at, rate }) => (
  <OffthreadVideo
    src={staticFile(`clips/${clip}.mp4`)}
    trimBefore={Math.max(0, Math.round(at * FPS))}
    playbackRate={rate}
    muted
    style={{ position: "absolute", left: 0, top: 0, width: VW, height: VH }}
  />
);

/** Frames of each speed ramp step, and steps per ramp. */
const STEP = 3;
const RAMP = STEP * 3;
/** Cross-dissolve length at a cut: a skip inside one clip, or a switch to another clip. */
const DISSOLVE_SKIP = 10;
const DISSOLVE_SWITCH = 14;

type Piece = { from: number; d: number; src: number; rate: number; hold?: boolean };
type Laid = { s: Seg; i: number; from: number; d: number; fadeIn: number; pieces: Piece[] };

/**
 * Lays segments on the scene timeline. Each segment keeps exactly segFrames(s)
 * frames, so captions and cameras keyed to scene time don't move, but:
 * - a sped-up segment eases into and out of its speed in small steps;
 * - at a cut, the outgoing shot keeps playing under the incoming one while it fades in.
 */
export function layoutSegs(segs: Seg[]): Laid[] {
  let acc = 0;
  const out: Laid[] = segs.map((s, i) => {
    const d = segFrames(s);
    const from = acc;
    acc += d;
    const prev = segs[i - 1];
    const cut = prev && (prev.clip !== s.clip || Math.abs(prev.to - s.from) > 0.05);
    const fadeIn = !cut ? 0 : Math.min(prev.clip !== s.clip ? DISSOLVE_SWITCH : DISSOLVE_SKIP, d - 1);
    return { s, i, from, d, fadeIn, pieces: piecesFor(s, from, d) };
  });
  // Extend each shot that is cut away from, so there is something under the dissolve.
  out.forEach((q, i) => {
    const next = out[i + 1];
    if (!next || !next.fadeIn) return;
    const last = q.pieces[q.pieces.length - 1];
    const srcEnd = last.src + (last.d * last.rate) / FPS;
    const room = (CLIP_DUR[q.s.clip] ?? 0) - srcEnd - 0.05;
    const need = (next.fadeIn * last.rate) / FPS;
    if (room >= need) q.pieces.push({ from: q.from + q.d, d: next.fadeIn, src: srcEnd, rate: last.rate });
    else q.pieces.push({ from: q.from + q.d, d: next.fadeIn, src: Math.max(0, srcEnd - 1 / FPS), rate: 1, hold: true });
  });
  return out;
}

function piecesFor(s: Seg, from: number, n: number): Piece[] {
  const r = s.rate ?? 1;
  if (r <= 1.01 || n < RAMP * 3) return [{ from, d: n, src: s.from, rate: r }];
  // Ramp steps run at 1/6, 1/2, 5/6 of the way to the body speed; the body
  // speed is solved so the segment still covers exactly [s.from, s.to].
  const W = [1 / 6, 1 / 2, 5 / 6];
  const nb = n - 2 * RAMP;
  const body = ((s.to - s.from) * FPS - 3 * STEP) / (nb + 3 * STEP);
  const rates = [...W.map((w) => 1 + (body - 1) * w), body, ...[...W].reverse().map((w) => 1 + (body - 1) * w)];
  const lens = [STEP, STEP, STEP, nb, STEP, STEP, STEP];
  const out: Piece[] = [];
  let f = from;
  let src = s.from;
  rates.forEach((rate, k) => {
    out.push({ from: f, d: lens[k], src, rate });
    f += lens[k];
    src += (lens[k] * rate) / FPS;
  });
  return out;
}

const SpeedBadge: React.FC<{ rate: number; opacity: number }> = ({ rate, opacity }) => (
  <div
    style={{
      opacity,
      position: "absolute",
      right: 18,
      top: 16,
      padding: "8px 14px",
      borderRadius: 999,
      background: "rgba(13,15,28,.82)",
      color: "white",
      fontFamily: sans,
      fontWeight: 600,
      fontSize: 22,
      display: "flex",
      alignItems: "center",
      gap: 8,
    }}
  >
    <svg width="22" height="16" viewBox="0 0 22 16">
      <path d="M1 1 L10 8 L1 15 Z M11 1 L20 8 L11 15 Z" fill={C.flash} />
    </svg>
    {rate}× speed
  </div>
);

const Notes: React.FC<{ scene: ScreenScene; t: number; cam: CamState }> = ({ scene, t, cam }) => {
  const live = (scene.notes ?? []).filter((n) => t >= n.at - 0.01 && t <= n.until + 0.35);
  if (!live.length) return null;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {live.map((n, i) => {
        const inP = interpolate(t, [n.at, n.at + 0.35], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
        const outP = interpolate(t, [n.until, n.until + 0.3], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        const o = Math.min(inP, outP);
        const [x0, y0] = toFrame(cam, n.box[0], n.box[1]);
        const [x1, y1] = toFrame(cam, n.box[0] + n.box[2], n.box[1] + n.box[3]);
        const pad = 8;
        const bx = Math.max(WIN.x + 2, x0 - pad);
        const by = Math.max(WIN.y + 2, y0 - pad);
        const bw = Math.min(WIN.x + WIN.w - 2, x1 + pad) - bx;
        const bh = Math.min(WIN.y + WIN.h - 2, y1 + pad) - by;
        const color = n.color ?? C.accent;
        const pos = n.pos ?? "below";
        const label: React.CSSProperties =
          pos === "above"
            ? { left: bx, top: by - 14, transform: "translateY(-100%)" }
            : pos === "left"
              ? { left: bx - 16, top: by + bh / 2, transform: "translate(-100%, -50%)" }
              : pos === "right"
                ? { left: bx + bw + 16, top: by + bh / 2, transform: "translateY(-50%)" }
                : { left: bx, top: by + bh + 14 };
        return (
          <React.Fragment key={i}>
            {n.dim ? (
              <div
                style={{
                  position: "absolute",
                  left: WIN.x,
                  top: WIN.y,
                  width: WIN.w,
                  height: WIN.h,
                  borderRadius: 16,
                  overflow: "hidden",
                  opacity: o,
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    left: bx - WIN.x,
                    top: by - WIN.y,
                    width: bw,
                    height: bh,
                    borderRadius: 12,
                    boxShadow: "0 0 0 4000px rgba(13,15,28,.38)",
                  }}
                />
              </div>
            ) : null}
            <div
              style={{
                position: "absolute",
                left: bx,
                top: by,
                width: bw,
                height: bh,
                borderRadius: 12,
                border: `3px solid ${color}`,
                boxShadow: `0 0 0 6px ${color}22`,
                opacity: o,
                transform: `scale(${0.96 + 0.04 * inP})`,
                transformOrigin: "center",
              }}
            />
            {n.label ? (
              <div
                style={{
                  position: "absolute",
                  ...label,
                  opacity: o,
                  padding: "10px 16px",
                  borderRadius: 10,
                  background: color,
                  color: "white",
                  fontFamily: sans,
                  fontWeight: 600,
                  fontSize: 25,
                  lineHeight: "30px",
                  whiteSpace: "nowrap",
                  boxShadow: "0 10px 24px -8px rgba(13,15,28,.45)",
                }}
              >
                {n.label}
              </div>
            ) : null}
          </React.Fragment>
        );
      })}
    </AbsoluteFill>
  );
};

export type { Box };
