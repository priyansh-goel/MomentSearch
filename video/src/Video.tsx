import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { Countdown } from "./components/Countdown";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { zoomFade } from "./components/ZoomFade";
import { Screen, sceneFrames } from "./components/Screen";
import { SCREENS } from "./edl";
import { Hook, HOOK_FRAMES } from "./scenes/Hook";
import { Title, TITLE_FRAMES } from "./scenes/Title";
import { Pipeline, PIPELINE_FRAMES } from "./scenes/Pipeline";
import { Finale, FINALE_FRAMES } from "./scenes/Finale";
import { FPS } from "./theme";

export const XF = 15; // scene transition length in frames

type Item = { key: string; frames: number; node: React.ReactNode };

export function items(): Item[] {
  const s = (k: string): Item[] => (SCREENS[k] ? [{ key: k, frames: sceneFrames(SCREENS[k]), node: <Screen scene={SCREENS[k]} /> }] : []);
  return [
    { key: "hook", frames: HOOK_FRAMES, node: <Hook /> },
    { key: "title", frames: TITLE_FRAMES, node: <Title /> },
    ...s("home"),
    ...s("ask"),
    ...s("clips"),
    ...s("topup"),
    ...s("billing"),
    ...s("live"),
    { key: "pipeline", frames: PIPELINE_FRAMES, node: <SlowPush frames={PIPELINE_FRAMES}><Pipeline /></SlowPush> },
    { key: "finale", frames: FINALE_FRAMES, node: <SlowPush frames={FINALE_FRAMES}><Finale /></SlowPush> },
  ];
}

/** A slow push-in across a whole scene, so text-heavy holds never sit dead still. */
const SlowPush: React.FC<{ frames: number; children: React.ReactNode }> = ({ frames, children }) => {
  const f = useCurrentFrame();
  return <AbsoluteFill style={{ transform: `scale(${1 + 0.04 * (f / frames)})` }}>{children}</AbsoluteFill>;
};

export function totalFrames() {
  const it = items();
  return it.reduce((a, b) => a + b.frames, 0) - XF * (it.length - 1);
}

export const MomentSearchDemo: React.FC<{ music?: boolean }> = ({ music = true }) => {
  const it = items();
  return (
    <AbsoluteFill style={{ background: "#0D0F1C" }}>
      <TransitionSeries>
        {it.flatMap((x, i) => {
          const seq = (
            <TransitionSeries.Sequence key={x.key} durationInFrames={x.frames}>
              {x.node}
            </TransitionSeries.Sequence>
          );
          return i === 0 ? [seq] : [<TransitionSeries.Transition key={x.key + "-t"} presentation={zoomFade()} timing={linearTiming({ durationInFrames: XF })} />, seq];
        })}
      </TransitionSeries>
      <Countdown until={productStart()} />
      {starts()
        .filter((x) => WHOOSH.has(x.key))
        .map((x) => (
          <Sequence key={`w-${x.key}`} from={Math.max(0, x.from - 10)} durationInFrames={21} layout="none">
            <Audio src={staticFile("audio/sfx_whoosh.wav")} volume={0.45} />
          </Sequence>
        ))}
      {music ? <Soundtrack total={totalFrames()} /> : null}
    </AbsoluteFill>
  );
};

/** Scenes whose entrance gets a whoosh (the big shifts in the story). */
const WHOOSH = new Set(["title", "home", "live", "pipeline", "finale"]);

/** Start frame of each scene in the master timeline (crossfades overlap by XF). */
export function starts() {
  let at = 0;
  return items().map((x, i) => {
    const from = i === 0 ? 0 : at - XF;
    at = from + x.frames;
    return { key: x.key, from, frames: x.frames };
  });
}

/** The frame the first real product footage appears. */
export function productStart() {
  return starts().find((x) => x.key === "home")?.from ?? 0;
}

const Soundtrack: React.FC<{ total: number }> = ({ total }) => (
  <Audio
    src={staticFile("audio/music.wav")}
    volume={(f) => interpolate(f, [0, 20, total - 60, total], [0, 0.5, 0.5, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}
  />
);

export { FPS };
