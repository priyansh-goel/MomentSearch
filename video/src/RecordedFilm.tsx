import React from "react";
import { AbsoluteFill, Easing, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Backdrop } from "./components/Backdrop";
import { CaptionBand } from "./components/Caption";
import { zoomFade } from "./components/ZoomFade";
import { C, FPS, WIN, sans } from "./theme";
import type { ScreenScene } from "./types";

const frames = (seconds: number) => Math.round(seconds * FPS);
type Caption = { at: number; text: string; sub?: string; stripe?: string };
export type Recording = {
  clip: string; file?: string; chapter: string; captions: Caption[];
  from?: number; rate?: number; zoom?: number; origin?: string; sourceFootage?: boolean;
};
export type FilmScene = { start: number; content: Recording | React.ReactElement; transition?: "chapter" };

function ProductShot({recording, duration, steady}: {recording: Recording; duration: number; steady: boolean}) {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [0, 42], [0, 1], {extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic)});
  const target = recording.zoom ?? 1;
  const zoom = steady ? target : target - Math.min(.035, target-1) * (1-progress);
  const band: ScreenScene = {
    id: recording.clip, chapter: recording.chapter, segs: [], cams: [],
    caps: recording.captions.map((c,i) => ({...c, until: (recording.captions[i+1]?.at ?? duration + .5) - .25})),
    chips: recording.captions.flatMap((c,i) => c.stripe ? [{at: c.at, until: (recording.captions[i+1]?.at ?? duration + .5)-.25, items:[c.stripe]}] : []),
  };
  return <AbsoluteFill style={{fontFamily: sans}}>
    <Backdrop/>
    <div style={{position:"absolute", left:WIN.x, top:WIN.y, width:WIN.w, height:WIN.h, borderRadius:16, background:C.canvas, overflow:"hidden", boxShadow:"0 0 0 1px rgba(26,29,43,.08), 0 30px 80px -20px rgba(26,29,43,.35), 0 10px 30px -10px rgba(26,29,43,.18)"}}>
      <OffthreadVideo muted src={staticFile(recording.file ?? "clips/film-"+recording.clip+".mp4")} trimBefore={frames(recording.from ?? 0)} playbackRate={recording.rate ?? 1} style={{width:"100%", height:"100%", objectFit: recording.sourceFootage ? "contain" : undefined, background: recording.sourceFootage ? "#171923" : undefined, transform:"scale("+zoom+")", transformOrigin:recording.origin ?? "center"}}/>
    </div>
    <CaptionBand scene={band} t={frame/FPS}/>
  </AbsoluteFill>;
}

export function RecordedFilm({scenes, endSeconds = 180, steady = false}: {scenes: FilmScene[]; endSeconds?: number; steady?: boolean}) {
  return <AbsoluteFill style={{background:C.night}}>
    <TransitionSeries>{scenes.flatMap((scene,i) => {
      const end = scenes[i+1]?.start ?? endSeconds;
      const overlap = scenes[i+1] ? (scenes[i+1].transition === "chapter" ? 12 : 7) : 0;
      const duration = frames(end)-frames(scene.start)+overlap;
      const view = React.isValidElement(scene.content) ? scene.content : <ProductShot recording={scene.content as Recording} duration={end-scene.start} steady={steady}/>;
      return [
        i === 0 ? null : scene.transition === "chapter"
          ? <TransitionSeries.Transition key={"transition-"+i} presentation={zoomFade()} timing={linearTiming({durationInFrames:12})}/>
          : <TransitionSeries.Transition key={"transition-"+i} presentation={fade()} timing={linearTiming({durationInFrames:7})}/>,
        <TransitionSeries.Sequence key={scene.start} durationInFrames={duration}>{view}</TransitionSeries.Sequence>,
      ];
    })}</TransitionSeries>
  </AbsoluteFill>;
}
